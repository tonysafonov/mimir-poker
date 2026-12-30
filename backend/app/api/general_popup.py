"""Stat popup and hands list of the Hand2Note-compatible General screen.

    GET /api/general/cell/{cell_id}/detail
    GET /api/general/cell/{cell_id}/hands

Behaviour spec: docs/specs/H2N-COMPATIBLE-STATS.md section 6 (stat popup) and section 5
(winner, showdown). Same filters as
GET /api/general (app/api/general.py).

Data sources:

- Cases / opportunities, Won Hand / WTSD / W%SD and the Range histogram come
  straight from `hand_players` (H2N bitmasks, `is_winner`,
  `went_to_showdown`, `hv_*`), like the General grid.
- Everything that needs individual actions (hero's next decision, Boards,
  Bet Sizes) comes from one packed record per (hand, player, row)
  (`app.popup_records`). The import stores it for every player with known hole
  cards and every popup row with an opportunity (`hp_row_facts`,
  app/hand_facts.py, app/h2n/CONTRACT.md "Stored facts"), so a popup is a
  GROUP BY over (record, case bit) counts feeding `_aggregate`, and the Hands
  tab's board / bet size selection is decided once per distinct record and
  paged in SQL. Hands without a stored record (opponents' hands without known
  cards, records wider than 128 bits, rows written before the facts existed)
  are decoded: the stored sequence (`h2n_seq`), or a re-parse of `raw_text`
  (`app.h2n.replay`). Decoded records are kept per (workspace, player, row) and
  hand (`_DecodedRecords`, byte-bounded, dropped on a reset), so a second visit
  or another filter decodes only hands it has not seen; `replayed` counts the
  hands this answer decoded.
- Hand rows re-parse the page's hands.

Only action cells (one matcher row) have a popup. Expression cells (4-Bet
Range, Aggression, WTSD, ...) are answered with 400.
"""

from __future__ import annotations

import gc
import logging
import math
import os
import threading
from collections import Counter, OrderedDict
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Iterable, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from app.session_scope import session_query
from app.app_settings import get_app_settings
from app.date_filters import bound_sql
from app import data_generation, marked_hands
from app.concurrency import heavy_slot
from app.hand_facts import ROW_ID
from app.models import TagRef
from app.db import get_hero_player_id, get_read_cursor
from app.models_general import AliasRef
from app.targets import Target, alias_ref, request_target, scoped, usernames as target_usernames
from app.general_cells import GENERAL_CELLS, ActionCell
from app.general_filters import cell_steps, resolve_filters
from app.h2n.definitions import COMPILED
from app.h2n.first import committed_bb
from app.h2n.replay import match_row, parser_for, replay_parsed
from app.h2n.seqcodec import decode_sequence
from app.h2n.rows import ROWS, sql_case, sql_opp
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE, STREET_NAMES, TYPE_LETTERS, Act, HandSeq
from app.no_allin import NAME as NO_ALLIN_NAME, NO_ALLIN_ROWS, decision_allins
from app.action_parser import runout_cut
from app.rake_rules import street_rake, street_rake_rule
from app.hand_value import (
    BOARD_CATEGORIES,
    OTHER,
    STREET_CATEGORIES,
    category_info,
    classify_boards_for_player,
    parse_card,
    player_boards,
)
# The per-hand record computation lives in a pure module (the import worker stores the
# records, app/hand_facts.py); its names stay importable from here.
from app.popup_records import (  # noqa: F401  (_Flat .. _size_hits: tests and callers)
    _BUCKET_BY_ID, _BUCKETS, buckets_for, _NONE, _TYPE_KEYS, _Bucket, _Flat, _Rec, _compute_record,
    _count_mask, _hero_next, _pack, _size_hits, _unpack, compute_record_ap,
)

from app.popup_next_actions import (
    display_key as next_display_key, increments as next_increments, pack as pack_next,
    row_label as next_row_label, row_parts as next_row_parts, unpack as unpack_next,
)

router = APIRouter()
log = logging.getLogger(__name__)

# ── response models (mirrored by frontend/src/lib/api-general.ts) ─────────


class Ratio(BaseModel):
    """cases / opps * 100; value null when opps == 0."""

    value: Optional[float] = None
    cases: int = 0
    opps: int = 0


class NextActions(BaseModel):
    """Hero's next decision after the stat action (H2N-COMPATIBLE-STATS.md 6.3).

    Display rule: Fold / Call / Raise only when `show_fold_call_raise`
    (fold opportunities > 0), Bet / Check only when `show_bet_check`
    (bet opportunities > 0); order Fold, Call, Raise, Bet, Check.
    """

    model_config = ConfigDict(populate_by_name=True)

    fold: Ratio = Ratio()
    call: Ratio = Ratio()
    raise_: Ratio = Field(default_factory=Ratio, alias="raise")
    bet: Ratio = Ratio()
    check: Ratio = Ratio()
    show_fold_call_raise: bool = False
    show_bet_check: bool = False


class StrengthBucket(BaseModel):
    """One hand-value category of the stat street (H2N-COMPATIBLE-STATS.md 6.4)."""

    index: int            # index in the street's category list, -1 = Other
    key: str
    label: str
    color: str
    weak: bool
    description: str
    count: int = 0
    pct: Optional[float] = None   # count x 100 / total (Range tab "Frequency, %")
    # Summed Action Profit of the category's hands, bb (the Range tab shows ap_bb / count as
    # "Action Profit, bb/hand"). 0 in the Boards / Bet Sizes mini bars (not drawn there).
    ap_bb: float = 0.0


class Strength(BaseModel):
    """Strength bar / Range histogram. `buckets` lists every category of the
    street in display order (zero counts included); "Other" only when it has
    hands. `weak_pct` is null when the histogram is empty. `show_ap`: some category has a
    non-zero Action Profit (the Range tab's "Action Profit, bb/hand" column; Hand2Note also
    hides it under a database option we don't have)."""

    street: str
    total: int = 0
    weak: int = 0
    weak_pct: Optional[float] = None
    show_ap: bool = False
    buckets: list[StrengthBucket] = []


class ProfitRate(BaseModel):
    """An Action Profit rate in bb/hand (`value`, null without hands) over `sample` hands."""

    value: Optional[float] = None
    sample: int = 0


class Summary(BaseModel):
    """Header stats. `ap`: Action Profit, bb/hand over the cases (a case's Action Profit = 0
    after a fold, else all-in EV won + the chips put in before the measured action, antes and
    blinds included). `ap_weak`: the same over the cases in weak hand-value categories
    (postflop stats only, else null)."""

    won_hand: Ratio = Ratio()
    wtsd: Ratio = Ratio()
    wsd: Ratio = Ratio()
    next: NextActions = NextActions()
    ap: ProfitRate = ProfitRate()
    ap_weak: Optional[ProfitRate] = None


class SplitRow(BaseModel):
    """One row of the Boards or Bet Sizes tab."""

    key: str
    label: str
    value: Optional[float] = None
    cases: int = 0
    opps: int = 0
    strength: Optional[Strength] = None
    next: NextActions = NextActions()
    action: Optional[str] = None      # bet sizes: measured action type of the bucket
    # Summed Action Profit of the row's cases, bb ("Action Profit, bb/hand" = ap_bb / cases)
    ap_bb: float = 0.0


class CellDetail(BaseModel):
    cell_id: str
    row: str
    notation: str
    street: str                        # stat street: preflop / flop / turn / river
    player: Optional[str] = None       # an alias: its name
    player_id: Optional[int] = None    # an alias: null
    alias: Optional[AliasRef] = None   # the alias report target (app/targets.py)
    value: Optional[float] = None
    cases: int = 0
    opps: int = 0
    # The stat over the hands against the user's own accounts (the active hero): an
    # opponent's popup only; null on the hero's own stats (Hand2Note shows "--" there).
    vs_user: Optional[Ratio] = None
    # The Vs-User mini bar (postflop stats, opponent's popup): the hand values of those cases.
    vs_user_strength: Optional[Strength] = None
    strength: Optional[Strength] = None
    summary: Summary = Summary()
    boards: list[SplitRow] = []
    bet_sizes: list[SplitRow] = []
    replayed: int = 0                  # hands whose actions were replayed for this answer
    replay_failed: int = 0
    chain: list[dict] = []             # the cell as a Reports chain: filters + pos + row


class NoAllinStat(BaseModel):
    """A preflop stat's second number (app/no_allin.py): never a cell. `cases` / `opps` as the
    stat's; `faced_allin`: opportunities left out, the raise he answered was all-in; `own_allin`:
    cases no longer counted, his raise was all-in and the hand stays an opportunity;
    `replay_failed`: hands with an all-in that could not be read and stay as counted."""

    name: str = NO_ALLIN_NAME
    value: float | None = None
    cases: int = 0
    opps: int = 0
    faced_allin: int = 0
    own_allin: int = 0
    replay_failed: int = 0


class ActionToken(BaseModel):
    """One action in a street cell: letter + amount in bb (H2N-COMPATIBLE-STATS.md 6.7).

    `t`: X check, B bet, C call, R raise, F fold (raw type as written in the
    history). `amt_bb`: chips put in for B / C, the raise-to total for R,
    null for X / F. `allin` adds the apostrophe. `pos` is the actor's H2N
    column group (token colour), `hero` marks the stat owner's actions
    (dashed underline)."""

    t: str
    amt_bb: Optional[float] = None
    allin: bool = False
    pos: str = ""
    hero: bool = False
    player: str = ""
    # Display only (Hand2Note's finer Positions): "STD" for a straddler, "UTG1".."UTG6" for the early
    # seats before the matcher's EP seat; "" = same as `pos`. The matcher position stays `pos`.
    pos_detail: str = ""


class StreetCell(BaseModel):
    street: str
    cards: list[list[str]] = []       # one group per distinct board (run it twice)
    pot_bb: Optional[float] = None    # initial pot of the street (gross), bb
    pot: Optional[float] = None       # same, money
    actions: list[ActionToken] = []


class HandValueLabel(BaseModel):
    index: int
    key: str
    label: str
    color: str


class HandRow(BaseModel):
    hand_id: str
    player_id: Optional[int] = None    # the row's player (an alias: one of its accounts)
    played_at: Optional[str] = None
    stakes: Optional[str] = None
    site_id: Optional[int] = None
    position: Optional[str] = None
    hand_value: list[HandValueLabel] = []   # stat street category, one per board
    hole_cards: list[str] = []
    streets: list[Optional[StreetCell]] = []   # preflop, flop, turn, river; null after hero folded
    won: Optional[float] = None
    won_bb: Optional[float] = None
    # All-in EV difference = won - all-in EV (Hand2Note's sign: a lucky all-in is positive);
    # 0 for a hand without an all-in EV. `ev_diff` in money, `ev_diff_bb` in big blinds.
    ev_diff: Optional[float] = None
    ev_diff_bb: Optional[float] = None
    marked: bool = False                     # marked for this player (marked hands)
    tags: list[TagRef] = []                  # the mark's tags, catalogue order
    error: Optional[str] = None


class CellHands(BaseModel):
    cell_id: str
    total: int = 0
    offset: int = 0
    limit: int = 50
    rows: list[HandRow] = []


class NextActionRow(BaseModel):
    """One row of the popup's Next Actions tab (as Hand2Note's Next Actions grid shows it,
    app/popup_next_actions.py): the first relevant action after the stat's measured action.

    `id`: the row id (`popup_next_actions.row_id`: 1 + 20 * villain + 5 * street + action type,
    fold 0 / check 1 / call 2 / bet 3 / raise 4; ids 1..40, 0 unused), the `next` filter of the
    hands list. Rows come in the listing order (`popup_next_actions.display_key`), not by id.
    `value`: how often that action was taken where it was possible (cases of opportunities). `ap`: the cases' Action Profit, bb/hand (the stat's own per-case Action
    Profit), sample = cases. `next`: the hero's next decision after that action."""

    id: int
    street: str
    action: str                 # fold / call / raise / check / bet
    villain: bool
    label: str                  # "Preflop: All Villains Fold"
    value: Ratio = Ratio()
    ap: ProfitRate = ProfitRate()
    next: NextActions = NextActions()


class CellNextActions(BaseModel):
    cell_id: str
    rows: list[NextActionRow] = []     # Hand2Note's row order (= `id` order); empty: nothing follows


# ── stat metadata ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class _Stat:
    cell_id: str
    cell: ActionCell
    row: str
    street: int
    types: frozenset[int]         # effective types of the measured (last) filter actions


def _resolve(cell_id: str) -> _Stat:
    cell = GENERAL_CELLS.get(cell_id)
    if cell is None:
        raise HTTPException(status_code=404, detail=f"Unknown cell {cell_id}")
    if not isinstance(cell, ActionCell):
        raise HTTPException(status_code=400,
                            detail=f"Cell {cell_id} is an expression and has no stat popup")
    row = cell.ref.row
    d = COMPILED[row]
    types = frozenset(r[-1].typ for r in d.parts[-1].rows)
    return _Stat(cell_id, cell, row, d.street, types)


def _stat_buckets(stat: _Stat) -> tuple[_Bucket, ...]:
    """Buckets whose action type and street stage match the measured action."""
    pre = stat.street == 0
    return buckets_for(pre, stat.types)


class _NextCounter:
    __slots__ = ("cases", "opps")

    def __init__(self):
        self.cases = [0] * 5
        self.opps = [0] * 5

    def add(self, nxt: tuple[int, int] | None, n: int = 1) -> None:
        if nxt is None:
            return
        eff, mask = nxt
        self.cases[eff] += n
        for t in range(5):
            if mask >> t & 1:
                self.opps[t] += n

    def model(self) -> NextActions:
        r = {_TYPE_KEYS[t]: _ratio(self.cases[t], self.opps[t]) for t in range(5)}
        return NextActions(fold=r["fold"], call=r["call"], raise_=r["raise"], bet=r["bet"],
                           check=r["check"], show_fold_call_raise=self.opps[FOLD] > 0,
                           show_bet_check=self.opps[BET] > 0)


def _ratio(cases: int, opps: int) -> Ratio:
    return Ratio(value=cases / opps * 100.0 if opps else None, cases=cases, opps=opps)



def _parse(raw_text: str, site_id: int):
    parsed = parser_for(int(site_id)).parse_hand_history(raw_text)
    return parsed, replay_parsed(parsed)


def _fetch_raw(db, workspace_id: int, ids: list[str]) -> dict[str, tuple[str, int]]:
    out: dict[str, tuple[str, int]] = {}
    for i in range(0, len(ids), 5000):
        chunk = ids[i:i + 5000]
        for hid, raw, site in db.execute(
            "SELECT id, raw_text, site_id FROM hands "
            "WHERE workspace_id = ? AND id IN (SELECT UNNEST(?::VARCHAR[]))",
            [workspace_id, chunk],
        ).fetchall():
            out[hid] = (raw, site)
    return out


def _fetch_seqs(db, workspace_id: int, ids: list[str]) -> dict[str, bytes]:
    """Stored H2N sequences (`hand_players.h2n_seq`, one row per hand) by hand id."""
    out: dict[str, bytes] = {}
    for i in range(0, len(ids), 5000):
        chunk = ids[i:i + 5000]
        for hid, blob in db.execute(
            "SELECT hand_id, h2n_seq FROM hand_players "
            "WHERE workspace_id = ? AND h2n_seq IS NOT NULL "
            "AND hand_id IN (SELECT UNNEST(?::VARCHAR[]))",
            [workspace_id, chunk],
        ).fetchall():
            out[hid] = blob
    return out


def _records(db, workspace_id: int, username: str, row: str, street: int,
             hand_ids: Iterable[str], scope: "_Scope | None" = None,
             bases: dict[str, float | None] | None = None
             ) -> tuple[dict[str, int], int, int]:
    """Packed records of hands without stored facts, by decoding: (by hand id, replayed,
    failed). The decode fallback of the stored records (opponents' hands without known cards,
    hands imported before the stored facts, records wider than 128 bits). Records decoded
    before for this (workspace, player, row) come from `_DECODED`; `replayed` counts the hands
    decoded now.

    The result holds no entry for a hand whose replay failed or that is no opportunity.
    Preflop rows only need the action sequence, which the import stored
    (`hand_players.h2n_seq`): decoding it is ~25x cheaper than re-parsing the
    hand history. Postflop rows also need the boards and hole cards, and
    hands without a usable stored sequence (older imports) are re-parsed.
    `scope` (the query that selected `hand_ids`) lets a big batch fetch the stored
    sequences / histories with one join instead of id lists. `bases`: filled with each
    returned hand's Action Profit base (`popup_records.compute_record_ap`).
    """
    wanted = list(dict.fromkeys(hand_ids))
    out: dict[str, int] = {}
    failed = 0
    cache = _DECODED.lookup((workspace_id, username, row))
    missing = wanted
    if cache is not None:
        known, epoch = cache
        missing = []
        for hid in wanted:
            v = known.get(hid)
            if v is None:
                missing.append(hid)
            elif v[0]:
                out[hid] = v[0]
                if bases is not None:
                    bases[hid] = v[1]
            else:
                failed += 1
    if missing:
        # The only bulk Python work of a popup request: throttled here, so popups answered
        # from stored records take no slot (PLAN 3.7).
        with heavy_slot(), _gc_paused():
            done = _replay_missing(db, workspace_id, username, row, street, missing, scope)
        for hid, (v, base) in done:
            if v:
                out[hid] = v
                if bases is not None:
                    bases[hid] = base
            else:
                failed += 1
        if cache is not None:
            _DECODED.store((workspace_id, username, row), epoch, done)
    return out, len(missing), failed


class _DecodedRecords:
    """Records decoded by `_records`, per (workspace, username, row): hand id -> (packed record
    (0: none), Action Profit base). Opponents without known cards have no stored records, so without this every
    visit of their popups decodes every opportunity again.

    A record is a function of the hand's own rows (its sequence or history, boards, hand
    values: `_replay_missing`), whichever query selected it. An append only adds hands and a
    derived change only touches per-player data, so entries stay valid across both (the new
    hands decode on their first request); a reset (`data_generation.on_reset`: delete, clear,
    rebuild, restore, ...) drops everything and makes results computed across it unstorable.
    Not used during a background rebuild (it rewrites the sequences). LRU over keys, bounded
    by an estimate of the resident bytes (a hand id string, a record int, a dict slot: ~150 B
    per hand measured) to `OHM_POPUP_CACHE_MB`."""

    BYTES_PER_HAND = 220
    BYTES_PER_KEY = 1024

    def __init__(self, max_bytes: int, capacity: int):
        self.max_bytes = max_bytes
        self.capacity = capacity
        self._d: "OrderedDict[tuple, dict[str, tuple]]" = OrderedDict()
        self._bytes = 0
        self._epoch = 0
        self._lock = threading.Lock()

    def _size(self, ent: dict) -> int:
        return self.BYTES_PER_KEY + self.BYTES_PER_HAND * len(ent)

    def lookup(self, key) -> tuple[dict[str, tuple], int] | None:
        """(the entry's records, the reset epoch to store with), or None: don't cache now.
        The dict is shared: read it only."""
        from app.db import get_rebuild_status
        if self.max_bytes <= 0 or get_rebuild_status().get("active"):
            return None
        with self._lock:
            ent = self._d.get(key)
            if ent is not None:
                self._d.move_to_end(key)
            return (ent if ent is not None else {}), self._epoch

    def store(self, key, epoch: int, done: Iterable[tuple[str, tuple]]) -> None:
        with self._lock:
            if epoch != self._epoch:        # a reset happened while decoding
                return
            ent = self._d.pop(key, None)
            if ent is None:
                ent = {}
            else:
                self._bytes -= self._size(ent)
            new = dict(ent)                  # readers may hold the old dict
            new.update(done)
            size = self._size(new)
            if size > self.max_bytes:
                return
            self._d[key] = new
            self._bytes += size
            while self._d and (len(self._d) > self.capacity or self._bytes > self.max_bytes):
                _k, e = self._d.popitem(last=False)
                self._bytes -= self._size(e)

    def clear(self) -> None:
        with self._lock:
            self._d.clear()
            self._bytes = 0
            self._epoch += 1

    def __len__(self) -> int:
        return len(self._d)


def _budget_from_env(default_mb: float = 64) -> int:
    """`OHM_POPUP_CACHE_MB` (default 64; 0 turns the cache off), in bytes."""
    try:
        mb = float(os.environ.get("OHM_POPUP_CACHE_MB", default_mb))
    except ValueError:
        mb = default_mb
    return int(mb * 1024 * 1024)


_DECODED = _DecodedRecords(_budget_from_env(), 256)
data_generation.on_reset(_DECODED.clear)


def clear_decoded_cache() -> None:
    _DECODED.clear()


def _facts_join(row: str, outer: bool = True) -> str:
    """Join of the cell row's stored facts (app/hand_facts.py) to `hp`, as `r`."""
    return (f"{'LEFT ' if outer else ''}JOIN hp_row_facts r ON r.hp_id = hp.id "
            f"AND r.row_id = {ROW_ID[row]}")


def _no_stored_record(row: str) -> str:
    """Condition (any scope): the row has no usable stored record (no facts, not storable,
    or a case without its stored Action Profit facts: `_stored_ok`)."""
    return ("NOT EXISTS (SELECT 1 FROM hp_row_facts nr WHERE nr.hp_id = hp.id "
            f"AND nr.row_id = {ROW_ID[row]} AND {_stored_ok('nr', sql_case(row))})")


def _record_value(lo, hi) -> int:
    return int(hi) << 64 | int(lo)


@contextmanager
def _gc_paused():
    """Pause the cyclic GC while replaying a batch of hands.

    The replay allocates many short-lived objects; with large record caches
    alive, the collections it triggers cost more than the replay itself.
    Nothing it builds is cyclic garbage, so collection can wait.
    """
    was_enabled = gc.isenabled()
    gc.disable()
    try:
        yield
    finally:
        if was_enabled:
            gc.enable()


def _decoded(hid: str, rec_base: tuple[_Rec | None, float | None]) -> tuple[int, float | None]:
    """(packed record, Action Profit base) of a decoded hand, as `_DECODED` keeps it."""
    v = _safe_pack(hid, rec_base[0])
    return v, (rec_base[1] if v else None)


def _safe_pack(hid: str, rec: _Rec | None) -> int:
    try:
        return _pack(rec)
    except ValueError:
        log.warning("popup record of hand %s cannot be stored", hid)
        return _NONE


# Above this many hands to fetch, the stored sequences / histories come from one join over
# the selecting query instead of an id list (04/F5: 42 chunked queries at 214k).
_JOIN_FETCH_MIN = 2000


def _stream(db, sql: str, params: list, batch: int = 8192):
    """Rows of `sql`, fetched lazily in batches on a cursor of their own: the consumer runs
    other queries on `db` while it iterates, and a second `execute` on the same cursor would
    silently end this result (DuckDB 1.x and 2.0). `sql` must not read relations registered
    on `db` (registrations are per cursor); the popup scopes are plain SQL."""
    cur = db.cursor()
    try:
        cur.execute(sql, params)
        while True:
            rows = cur.fetchmany(batch)
            if not rows:
                return
            yield from rows
    finally:
        cur.close()


def _seq_rows(db, workspace_id: int, ids: list[str], scope: "_Scope | None"):
    """(hand id, stored sequence) for `ids` (hands without one are left out)."""
    if scope is None or len(ids) < _JOIN_FETCH_MIN:
        return list(_fetch_seqs(db, workspace_id, ids).items())
    want = set(ids)
    sql, params = scope.sql(
        "hp.hand_id, s.h2n_seq",
        join="JOIN hand_players s ON s.hand_id = hp.hand_id AND s.workspace_id = hp.workspace_id "
             "AND s.h2n_seq IS NOT NULL")
    return ((hid, blob) for hid, blob in _stream(db, sql, params) if hid in want)


def _raw_rows(db, workspace_id: int, ids: list[str], scope: "_Scope | None"):
    """(hand id, (raw_text, site_id)) for `ids`."""
    if scope is None or len(ids) < _JOIN_FETCH_MIN:
        return list(_fetch_raw(db, workspace_id, ids).items())
    want = set(ids)
    sql, params = scope.sql(
        "hp.hand_id, hr.raw_text, hr.site_id",
        join="JOIN hands hr ON hr.id = hp.hand_id AND hr.workspace_id = hp.workspace_id")
    return ((hid, (raw, site)) for hid, raw, site in _stream(db, sql, params) if hid in want)


_STREET_ORDER = {"flop": 0, "turn": 1, "river": 2}


def _stored_postflop(db, workspace_id: int, missing: list[str], scope: "_Scope", street: int
                     ) -> dict[str, tuple[bytes, list[str], int | None]]:
    """Postflop inputs from stored columns (04/F4), for the hands that can use them:
    hand id -> (stored sequence, board, hp.hv_<street>).

    Only single-board hands (`hands.rit_boards` = 1 and no board_cards row of a later
    board) with a stored sequence and board cards qualify. For them player_boards(parsed)
    is the one board as board_cards holds it (written from parsed.board_cards), and
    classify_boards_for_player gives exactly the hand value the import stored
    (classify_for_player, same board). Every other hand is re-parsed.
    """
    if len(missing) < _JOIN_FETCH_MIN:
        scope = scope.narrow("hp.hand_id IN (SELECT UNNEST(?::VARCHAR[]))", [missing])
    want = set(missing)
    hv = f"hp.hv_{STREET_NAMES[street]}"
    sql, params = scope.sql(
        f"hp.hand_id, s.h2n_seq, {hv}",
        join="JOIN hands hr ON hr.id = hp.hand_id AND hr.workspace_id = hp.workspace_id "
             "AND hr.rit_boards = 1 "
             "JOIN hand_players s ON s.hand_id = hp.hand_id AND s.workspace_id = hp.workspace_id "
             "AND s.h2n_seq IS NOT NULL")
    seqs: dict[str, tuple[bytes, int | None]] = {}
    for hid, blob, val in _stream(db, sql, params):
        if hid in want:
            seqs[hid] = (blob, None if val is None else int(val))
    if not seqs:
        return {}
    sql, params = scope.sql(
        "bc.hand_id, bc.board_number, bc.street, bc.card_order, bc.card",
        join="JOIN board_cards bc ON bc.hand_id = hp.hand_id AND bc.workspace_id = hp.workspace_id")
    cards: dict[str, list[tuple[int, int, str]]] = {}
    multi: set[str] = set()
    for hid, number, st, order, card in _stream(db, sql, params):
        if hid not in seqs:
            continue
        if number != 1:
            multi.add(hid)
            continue
        k = _STREET_ORDER.get(st)
        if k is not None:
            cards.setdefault(hid, []).append((k, order, card))
    out: dict[str, tuple[bytes, list[str], int | None]] = {}
    for hid, (blob, val) in seqs.items():
        cs = cards.get(hid)
        if cs is None or hid in multi:
            continue
        cs.sort()
        out[hid] = (blob, [c for _, _, c in cs], val)
    return out


def _replay_missing(db, workspace_id: int, username: str, row: str, street: int,
                    missing: list[str], scope: "_Scope | None" = None
                    ) -> list[tuple[str, tuple[int, float | None]]]:
    """(hand id, (packed record, Action Profit base)) for every hand not in the cache."""
    none = (None, None)
    done: list[tuple[str, tuple[int, float | None]]] = []
    todo: list[str]
    if street == 0:
        decoded: set[str] = set()
        for hid, blob in _seq_rows(db, workspace_id, missing, scope):
            if hid in decoded:
                continue
            try:
                seq = decode_sequence(blob)
            except Exception:
                log.warning("stored sequence of hand %s is unreadable", hid, exc_info=True)
                continue
            if seq is None:
                continue
            decoded.add(hid)
            rec = none
            try:
                rec = compute_record_ap(None, seq, username, row, street)
            except Exception:
                log.warning("popup replay failed for hand %s", hid, exc_info=True)
            done.append((hid, _decoded(hid, rec)))
        todo = [hid for hid in missing if hid not in decoded]
    elif scope is not None:
        decoded = set()
        for hid, (blob, board, val) in _stored_postflop(db, workspace_id, missing, scope,
                                                         street).items():
            try:
                seq = decode_sequence(blob)
            except Exception:
                log.warning("stored sequence of hand %s is unreadable", hid, exc_info=True)
                continue
            if seq is None:
                continue
            decoded.add(hid)
            rec = none
            try:
                rec = compute_record_ap(None, seq, username, row, street, (board, val))
            except Exception:
                log.warning("popup replay failed for hand %s", hid, exc_info=True)
            done.append((hid, _decoded(hid, rec)))
        todo = [hid for hid in missing if hid not in decoded]
    else:
        todo = missing
    if todo:
        found: set[str] = set()
        for hid, src in _raw_rows(db, workspace_id, todo, scope):
            if hid in found:
                continue
            found.add(hid)
            rec = none
            if src[0]:
                try:
                    parsed, seq = _parse(*src)
                    rec = compute_record_ap(parsed, seq, username, row, street)
                except Exception:
                    log.warning("popup replay failed for hand %s", hid, exc_info=True)
            done.append((hid, _decoded(hid, rec)))
        done.extend((hid, (_NONE, None)) for hid in todo if hid not in found)
    return done


# ── SQL ───────────────────────────────────────────────────────────────────


def _filters(stakes, game_mode, date_from, date_to, day_start: int = 0) -> tuple[str, list]:
    """Same filters as GET /api/general."""
    sql = ""
    params: list = []
    if stakes:
        sql += " AND h.stakes = ?"
        params.append(stakes)
    if game_mode is not None:
        sql += " AND h.game_mode = ?"
        params.append(game_mode)
    if date_from:
        frag, val = bound_sql("from", date_from, day_start)
        sql += " AND " + frag
        params.append(val)
    if date_to:
        frag, val = bound_sql("to", date_to, day_start)
        sql += " AND " + frag
        params.append(val)
    return sql, params


class _Scope:
    """FROM / WHERE / params of a cell's rows: `hand_players hp` of one player in a workspace,
    joined to `hands h` only when a filter reads it (hp.workspace_id already holds the
    workspace; same rows, 04/F9). The request filter (`fsql`, leading " AND ") goes last,
    verbatim, as in GET /api/general."""

    __slots__ = ("where", "params", "fsql", "fparams")

    def __init__(self, where: list[str], params: list, fsql: str, fparams: list):
        self.where = where
        self.params = params
        self.fsql = fsql
        self.fparams = fparams

    def narrow(self, cond: str, params: Iterable = ()) -> "_Scope":
        return _Scope([*self.where, cond], [*self.params, *params], self.fsql, self.fparams)

    def sql(self, select: str, *, join: str = "", join_params: Iterable = (), hands: bool = False,
            tail: str = "", tail_params: Iterable = ()) -> tuple[str, list]:
        frm = "hand_players hp"
        if self.fsql.strip() or hands:
            frm += " JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id"
        if join:
            frm += " " + join
        return (f"SELECT {select} FROM {frm} WHERE {' AND '.join(self.where)}{self.fsql} {tail}",
                [*join_params, *self.params, *self.fparams, *tail_params])


def _cell_scope(stat: _Stat, player_id, workspace_id: int, filters: tuple[str, list],
                bit_sql: str) -> _Scope:
    """The player's (or alias's: every account's) rows of the cell (position group, H2N-valid
    hands, filters) whose `bit_sql` (opportunity or case bit) is set."""
    ref = stat.cell.ref
    t = _as_target(player_id)
    where = [t.pred("hp.player_id"), "hp.workspace_id = ?", t.hp_scope("hp"),
             "COALESCE(hp.h2n_valid, TRUE)", f"{bit_sql} = 1"]
    params: list = [t.param, workspace_id]
    if ref.positions is not None:
        marks = ", ".join("?" for _ in ref.positions)
        if ref.exclude:
            where.append(f"(hp.h2n_pos IS NULL OR hp.h2n_pos NOT IN ({marks}))")
        else:
            where.append(f"hp.h2n_pos IN ({marks})")
        params.extend(ref.positions)
    fsql, fparams = filters
    return _Scope(where, params, fsql, list(fparams))


def _summary_counts(db, stat: _Stat, scope: _Scope):
    """(opps, cases, flop actions, qualified showdowns, wins, qualified wins, hand values)
    over the cell's opportunity rows, counted in SQL (04/F3)."""
    hv = f"hp.hv_{STREET_NAMES[stat.street]}" if stat.street > 0 else "NULL"
    sql, params = scope.sql(
        f"{sql_case(stat.row)}, COALESCE(hp.went_to_showdown, FALSE), "
        f"COALESCE(hp.is_winner, FALSE), {hv}, {sql_case('E_FLOP_ANY')}, COUNT(*)",
        tail="GROUP BY ALL")
    opps = cases = acted = sd = won = won_sd = 0
    hv_counts: dict[int, int] = {}
    for case, is_sd, win, val, flop, n in db.execute(sql, params).fetchall():
        opps += n
        if not case:
            continue
        cases += n
        if flop:
            acted += n
            if is_sd:
                sd += n
                if win:
                    won_sd += n
        if win:
            won += n
        if val is not None:
            hv_counts[int(val)] = hv_counts.get(int(val), 0) + n
    return opps, cases, acted, sd, won, won_sd, hv_counts


def _as_target(player_id) -> Target:
    return player_id if isinstance(player_id, Target) else Target.player(player_id)


def _username(db, player_id) -> str | None:
    """Display name of the target: the player's username, an alias's name (None: an unknown
    player, or an alias without players here)."""
    t = _as_target(player_id)
    if t.is_alias:
        return (t.alias_name or "Alias") if t.ids else None
    r = db.execute("SELECT username FROM players WHERE id = ?", [t.single]).fetchone()
    return r[0] if r else None


def _target_player(db, workspace_id: int, player_id: int | None,
                   alias_id: int | None = None, session: str = "cash", player_ids=None):
    """The request's target: an alias or a multi-select (`Target`, 404 "Alias not found" /
    "Player not found"), a player id (404 "Player not found"), or the active hero's id (None
    without one); a `Target` of the session type for a tournament request."""
    group = request_target(db, workspace_id, alias_id, player_ids, session)
    if group is not None:
        return group
    if player_id is not None:
        if not db.execute("SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone():
            raise HTTPException(status_code=404, detail="Player not found")
        return player_id if session == "cash" else Target.player(player_id, session)
    hero = get_hero_player_id(db, workspace_id)
    return hero if session == "cash" else scoped(hero, session)


def _decode_records(db, workspace_id: int, player_id, row: str, street: int, rows: list,
                    scope: _Scope, bases: dict | None = None
                    ) -> tuple[dict[tuple[str, int], int], int, int]:
    """`_records` of the rows `rows` ((hand id, player id, ...) rows of `scope`), keyed by
    (hand id, player id): a single player decodes from his seat; an alias decodes each row
    from its own account's seat (one `_records` call per account, on the scope narrowed to that
    account), so two of its accounts in one hand keep their own records. `bases` gets each
    row's Action Profit base under the same key."""
    t = _as_target(player_id)
    names = target_usernames(db, t)
    by_pid: dict[int, list[str]] = {}
    for r in rows:
        by_pid.setdefault(int(r[1]), []).append(r[0])
    one = t.single is not None and not t.is_alias
    out: dict[tuple[str, int], int] = {}
    replayed = failed = 0
    for pid, hids in by_pid.items():
        name = names.get(pid)
        if name is None:
            continue
        b: dict[str, float | None] | None = {} if bases is not None else None
        recs, n, f = _records(db, workspace_id, name, row, street, hids,
                              scope if one else scope.narrow("hp.player_id = ?", [pid]), b)
        for hid, v in recs.items():
            out[(hid, pid)] = v
        if b:
            for hid, base in b.items():
                bases[(hid, pid)] = base
        replayed += n
        failed += f
    return out, replayed, failed


# ── aggregation ───────────────────────────────────────────────────────────


# A summed Action Profit within this of 0 counts as 0 (float noise of the bb divisions).
_AP_EPS = 1e-9


def _strength(street: int, counts: dict[int, int], ap: dict[int, int] | None = None
              ) -> Strength:
    """`ap`: summed Action Profit per category in nano-bb (the Range histogram), None for the
    mini bars."""
    sname = STREET_NAMES[street]
    total = sum(counts.values())
    buckets: list[StrengthBucket] = []
    weak = 0
    indices = list(range(len(STREET_CATEGORIES[sname])))
    if counts.get(OTHER):
        indices.append(OTHER)
    for i in indices:
        info = category_info(sname, i)
        n = counts.get(i, 0)
        if info["weak"]:
            weak += n
        buckets.append(StrengthBucket(index=i, count=n,
                                      pct=n * 100.0 / total if total else None,
                                      ap_bb=(ap or {}).get(i, 0) / 1e9, **info))
    return Strength(street=sname, total=total, weak=weak,
                    weak_pct=100.0 * weak / total if total else None,
                    show_ap=any(abs(b.ap_bb) > _AP_EPS for b in buckets), buckets=buckets)


def _ap_weak(strength: Strength) -> ProfitRate:
    """Action Profit, bb/hand over the hands of the weak categories (Hand2Note "Action Profit
    Weak" of the stat popup header)."""
    n = sum(b.count for b in strength.buckets if b.weak)
    ap = sum(b.ap_bb for b in strength.buckets if b.weak)
    return ProfitRate(value=ap / n if n else None, sample=n)


def _aggregate(stat: _Stat, groups: Counter, buckets: tuple[_Bucket, ...],
               ap: dict[int, int] | None = None
               ) -> tuple[_NextCounter, list[SplitRow], list[SplitRow]]:
    """Summary next decision, Boards and Bet Sizes rows from the replayed hands.

    `groups` counts the replayed hands by (packed record << 1 | case bit of the cell): equal
    records add up in one step. `ap`: summed Action Profit (nano-bb) of the cases per such key.
    """
    ap = ap or {}
    street = stat.street
    post = street > 0
    summary_next = _NextCounter()
    if post:
        cats = BOARD_CATEGORIES[STREET_NAMES[street]]
        b_opps = [0] * len(cats)
        b_cases = [0] * len(cats)
        b_bars: list[dict[int, int]] = [{} for _ in cats]
        b_next = [_NextCounter() for _ in cats]
        b_ap = [0] * len(cats)
    ids = {b.id for b in buckets}
    s_opps = {b.id: 0 for b in buckets}
    s_cases = {b.id: 0 for b in buckets}
    s_ap = {b.id: 0 for b in buckets}
    s_bars: dict[str, dict[int, int]] = {b.id: {} for b in buckets}
    s_next = {b.id: _NextCounter() for b in buckets}
    for key, n in groups.items():
        case = key & 1
        rec = _unpack(key >> 1)
        key_ap = ap.get(key, 0)
        if case:
            summary_next.add(rec.nxt, n)
        if post:
            seen: set[int] = set()
            for tex in rec.textures:
                seen.update(tex)
            for c in seen:
                b_opps[c] += n
                if case:
                    b_cases[c] += n
                    b_ap[c] += key_ap
                    b_next[c].add(rec.direct, n)
            if case:
                for tex, cat in zip(rec.textures, rec.cats):
                    if cat is None:
                        continue
                    for c in tex:
                        b_bars[c][cat] = b_bars[c].get(cat, 0) + n
        if buckets:
            for bid, is_case in rec.sizes:
                if bid not in ids:
                    continue
                s_opps[bid] += n
                if is_case and case:
                    s_cases[bid] += n
                    s_ap[bid] += key_ap
                    s_next[bid].add(rec.direct, n)
                    for cat in rec.cats:
                        if cat is not None:
                            s_bars[bid][cat] = s_bars[bid].get(cat, 0) + n

    boards: list[SplitRow] = []
    if post:
        for c, bc in enumerate(cats):
            if not b_opps[c]:
                continue
            boards.append(SplitRow(
                key=bc.key, label=bc.label, cases=b_cases[c], opps=b_opps[c],
                value=b_cases[c] / b_opps[c] * 100.0, strength=_strength(street, b_bars[c]),
                next=b_next[c].model(), ap_bb=b_ap[c] / 1e9,
            ))

    sizes: list[SplitRow] = []
    for b in buckets:
        opps = s_opps[b.id]
        # bet / raise buckets need a case; call / fold buckets any sample
        visible = s_cases[b.id] > 0 if b.typ in (BET, RAISE, CHECK) else opps > 0
        if not visible:
            continue
        sizes.append(SplitRow(
            key=b.id, label=b.label, action=_TYPE_KEYS[b.typ], cases=s_cases[b.id],
            opps=opps, value=s_cases[b.id] / opps * 100.0 if opps else None,
            strength=_strength(street, s_bars[b.id]) if post else None,
            next=s_next[b.id].model(), ap_bb=s_ap[b.id] / 1e9,
        ))
    return summary_next, boards, sizes


# A case's Action Profit from its stored facts (app/hand_facts.py): 0 after a fold (or a
# villain's hit, which popup rows never have), else all-in EV won + `put`, in bb. Summed as
# whole nano-bb (`_nano`, the same rounding in SQL and Python): integer sums don't depend on the
# order of the rows, so stored and decoded hands, warm and cold caches give the same bits.
_EV_BB = "CAST(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) AS DOUBLE)"
_STORED_AP = (f"COALESCE({_EV_BB} + CASE WHEN (r.hit_eh >> 3) = 1 AND (r.hit_eh & 7) <> {FOLD} "
              "THEN r.put END, 0.0)")
_STORED_AP_NANO = f"CAST(FLOOR(({_STORED_AP}) * 1e9 + 0.5) AS BIGINT)"


def _nano(ap: float) -> int:
    """An Action Profit in whole nano-bb (as `_STORED_AP_NANO` rounds it in SQL)."""
    return int(math.floor(ap * 1e9 + 0.5))


def _stored_ok(alias: str, case_sql: str) -> str:
    """The stored facts row `alias` answers the popup: a record, plus the hit's type and
    `put` on a case (rows written before STAT_VERSION 11 stored them only for the quick-filter
    rows; such cases are decoded). A record of 0 (no record) needs nothing more."""
    return (f"{alias}.rec_lo IS NOT NULL AND ({alias}.hit_eh IS NOT NULL OR {case_sql} = 0 "
            f"OR ({alias}.rec_lo = 0 AND {alias}.rec_hi = 0))")


def _vs_user(db, stat: _Stat, player_id, workspace_id: int, filters: tuple[str, list]
             ) -> tuple[Ratio | None, Strength | None]:
    """The stat over the hands the player shared with the active hero (the General grid's
    vs-user counts, same cache) and, on a postflop stat, the stat-street hand values of those
    cases (Hand2Note's Vs-User mini bar); (None, None) for the hero himself."""
    from app.api.general import _vs_user_cell, _vs_user_counts, _vs_user_hv
    hero_id = get_hero_player_id(db, workspace_id)
    t = _as_target(player_id)
    if hero_id is None or hero_id in t.ids:   # the hero, or an alias holding his account
        return None, None
    fsql, fparams = filters
    where = (f"{t.pred('hp.player_id')} AND hp.workspace_id = ? AND {t.hp_scope('hp')} "
             "AND COALESCE(hp.h2n_valid, TRUE)" + fsql)
    params = [t.param, workspace_id, *fparams]
    hands_join = bool(fsql.strip())
    ref = stat.cell.ref
    vs = _vs_user_counts(db, where, params, t, hero_id, hands_join=hands_join)
    c = _vs_user_cell(ref, vs)
    strength = None
    if stat.street > 0:
        counts: dict[int, int] = {}
        if c.cases:
            hv = f"hp.hv_{STREET_NAMES[stat.street]}"
            for (pos, val), n in _vs_user_hv(db, where, params, t, hero_id, stat.row,
                                             hv, hands_join=hands_join).items():
                if ref.includes(pos):
                    counts[val] = counts.get(val, 0) + n
        strength = _strength(stat.street, counts)
    return _ratio(c.cases, c.opps), strength


def compute_detail(db, stat: _Stat, player_id, workspace_id: int,
                   filters: tuple[str, list], filter_steps: list[dict] | None = None) -> CellDetail:
    player = _username(db, player_id)
    scope = _cell_scope(stat, player_id, workspace_id, filters, sql_opp(stat.row))
    opps = n_cases = acted = sd = won = won_sd = 0
    hv_counts: dict[int, int] = {}
    hv_ap: dict[int, int] = {}          # nano-bb
    groups: Counter = Counter()
    ap_groups: dict[int, int] = {}      # nano-bb
    replayed = failed = 0
    if player is not None:
        opps, n_cases, acted, sd, won, won_sd, hv_counts = _summary_counts(db, stat, scope)

    buckets = _stat_buckets(stat)
    if player is not None and opps:
        # Boards and Bet Sizes count opportunities too; otherwise only cases are needed.
        case_sql = sql_case(stat.row)
        ok_sql = _stored_ok("r", case_sql)
        rec_scope = scope if (stat.street > 0 or buckets) else scope.narrow(f"{case_sql} = 1")
        # Stored records (hp_row_facts): integer counts per (record, case bit), so the order
        # of the rows can't change the result; the cases' Action Profit summed per record.
        sql, params = rec_scope.sql(
            f"r.rec_lo, r.rec_hi, {case_sql}, COALESCE({ok_sql}, FALSE), COUNT(*), "
            f"SUM(CASE WHEN {case_sql} = 1 THEN {_STORED_AP_NANO} END)",
            join=_facts_join(stat.row), tail="GROUP BY ALL")
        undecided = False
        for lo, hi, case, ok, n, ap in db.execute(sql, params).fetchall():
            if lo is None or not ok:
                undecided = True
                continue
            v = _record_value(lo, hi)
            if v:
                key = v << 1 | case
                groups[key] += n
                if case and ap:
                    ap_groups[key] = ap_groups.get(key, 0) + int(ap)
            else:
                failed += n
        if stat.street > 0 and n_cases:
            # Range histogram: the stored cases' Action Profit per stat-street hand value
            hv = f"hp.hv_{STREET_NAMES[stat.street]}"
            sql, params = scope.narrow(f"{case_sql} = 1").narrow(ok_sql).narrow(
                f"{hv} IS NOT NULL").sql(f"{hv}, SUM({_STORED_AP_NANO})",
                                         join=_facts_join(stat.row, outer=False),
                                         tail="GROUP BY 1")
            for val, ap in db.execute(sql, params).fetchall():
                hv_ap[int(val)] = int(ap or 0)
        if undecided:
            # Hands without a usable stored record: decode them (module docstring)
            hv = f"hp.hv_{STREET_NAMES[stat.street]}" if stat.street > 0 else "NULL"
            dscope = rec_scope.narrow(_no_stored_record(stat.row))
            sql, params = dscope.sql(f"hp.hand_id, hp.player_id, {case_sql}, {_EV_BB}, {hv}")
            rows = db.execute(sql, params).fetchall()
            bases: dict[tuple[str, int], float | None] = {}
            recs, replayed, failed_d = _decode_records(db, workspace_id, player_id, stat.row,
                                                       stat.street, rows, dscope, bases)
            failed += failed_d
            get = recs.get
            for hid, pid, case, ev_bb, val in rows:
                v = get((hid, pid))
                if not v:
                    continue
                key = v << 1 | case
                groups[key] += 1
                if case:
                    base = bases.get((hid, pid))
                    ap = 0 if base is None else _nano(float(ev_bb) + base)
                    ap_groups[key] = ap_groups.get(key, 0) + ap
                    if val is not None:
                        hv_ap[int(val)] = hv_ap.get(int(val), 0) + ap
    summary_next, boards, sizes = _aggregate(stat, groups, buckets, ap_groups)
    strength = _strength(stat.street, hv_counts, hv_ap) if stat.street > 0 else None
    total_ap = sum(ap_groups.values())
    vs_user, vs_strength = (_vs_user(db, stat, player_id, workspace_id, filters)
                            if player else (None, None))

    # The echoed player id: a tournament request's one-player target is a `Target` of that
    # session type, so read its id from the target (None for an alias or a multi-select)
    t = _as_target(player_id)
    return CellDetail(
        cell_id=stat.cell_id, row=stat.row,
        notation=ROWS[stat.row].notation, street=STREET_NAMES[stat.street],
        player=player, player_id=None if t.is_alias else t.single,
        alias=alias_ref(db, t),
        value=n_cases / opps * 100.0 if opps else None, cases=n_cases, opps=opps,
        vs_user=vs_user, vs_user_strength=vs_strength,
        strength=strength,
        summary=Summary(won_hand=_ratio(won, n_cases), wtsd=_ratio(sd, acted),
                        wsd=_ratio(won_sd, sd), next=summary_next.model(),
                        ap=ProfitRate(value=total_ap / 1e9 / n_cases if n_cases else None,
                                      sample=n_cases),
                        ap_weak=_ap_weak(strength) if strength is not None else None),
        boards=boards, bet_sizes=sizes, replayed=replayed, replay_failed=failed,
        chain=[*(filter_steps or []), *cell_steps(stat.cell.ref.positions, stat.cell.ref.exclude,
                                                  stat.row, ROWS[stat.row].notation)],
    )


# ── preflop heat maps (Fold / Raise / Call / Check tabs) ────────────────

# Effective types of the hero's action at the opportunity -> heat map key (a preflop bet is a raise)
_HEAT_KEYS = {FOLD: "fold", CALL: "call", RAISE: "raise", BET: "raise", CHECK: "check"}
HeatAction = Literal["fold", "raise", "call", "check"]
# The rows a heat map counts: a stored hit of the hero's own action (`hit_eh` = 8 | effective type)
_HEAT_HIT = "r.hit_eh IS NOT NULL AND (r.hit_eh >> 3) = 1"


def _heat_scope(stat: _Stat, player_id, workspace_id: int, filters: tuple[str, list],
                action: str, classes: list[str] | None) -> _Scope:
    """The opportunities one heat map counts (compute_action_ranges), optionally narrowed to
    some hand classes: the scope of the map's hands page. Join `_facts_join(row, outer=False)`."""
    from app.reports.chain import card_class_sql
    types = sorted(t for t, k in _HEAT_KEYS.items() if k == action)
    scope = _cell_scope(stat, player_id, workspace_id, filters, sql_opp(stat.row)).narrow(
        f"{_HEAT_HIT} AND (r.hit_eh & 7) IN ({', '.join(str(t) for t in types)}) "
        f"AND {card_class_sql()} IS NOT NULL")
    if classes is not None:
        scope = scope.narrow(f"{card_class_sql()} IN (SELECT UNNEST(?::VARCHAR[]))", [classes])
    return scope


def compute_action_ranges(db, stat: _Stat, player_id, workspace_id: int,
                          filters: tuple[str, list]) -> dict[str, dict]:
    """Preflop popup heat maps (as Hand2Note's preflop popup tabs): the cell's whole
    opportunity range of known hands, split by the hero's own action at the opportunity (the
    stored hit's effective type, `hp_row_facts.hit_eh`). Each entry has the Range response shape
    (`reports.views.range_response`); `fold` / `check` are empty when no hand took them (the tabs
    are then not shown). Guesses: opportunities whose hit is a villain action, or whose facts
    predate STAT_VERSION 11 (NULL `hit_eh`), count in no map."""
    from app.reports.chain import CLASSES, card_class_sql
    from app.reports.views import range_response

    counts = {k: {c: 0 for c in CLASSES} for k in ("fold", "raise", "call", "check")}
    ap = {k: {c: 0.0 for c in CLASSES} for k in counts}
    totals = dict.fromkeys(counts, 0)
    if stat.street == 0 and _username(db, player_id) is not None:
        scope = _cell_scope(stat, player_id, workspace_id, filters, sql_opp(stat.row))
        sql, params = scope.sql(
            f"{card_class_sql()}, r.hit_eh & 7, SUM({_STORED_AP}), COUNT(*)",
            join=_facts_join(stat.row, outer=False),
            tail=f"AND {_HEAT_HIT} AND hp.card1 IS NOT NULL GROUP BY 1, 2")
        for cls, eff, a, n in db.execute(sql, params).fetchall():
            key = _HEAT_KEYS.get(int(eff))
            if key is None or cls not in counts[key]:
                continue
            counts[key][cls] += int(n)
            ap[key][cls] += float(a or 0.0)
            totals[key] += int(n)
    return {k: range_response(counts[k], ap[k], totals[k]) for k in counts}


# ── hand rows (H2N-COMPATIBLE-STATS.md 6.7) ─────────────────────────────

_SUIT_INDEX = {"h": 0, "d": 1, "c": 2, "s": 3}


def sort_hole_cards(cards: Iterable[str]) -> list[str]:
    """High rank first; a pair in suit order hearts, diamonds, clubs, spades."""
    def key(c: str):
        rank, suit = parse_card(c)
        return -(rank * 100 - _SUIT_INDEX.get(suit, 3))
    return sorted(cards, key=key)


def detail_positions(parsed, seq: HandSeq) -> dict[int, str]:
    """Display positions finer than the matcher's (player index -> label): the straddle poster
    "STD", and the early seats counted back from the MP seat (the EP seat next to it keeps "EP",
    then "UTG1", "UTG2", ...), as Hand2Note names them. A straddler leaves the early count (guess: it is the first seat to act, so
    the others' numbers don't move)."""
    from app.h2n.sequence import _posts
    n = len(seq.names)
    out: dict[int, str] = {}
    straddlers = {seq.index[name] for name, kind, _ in _posts(parsed)
                  if kind == "straddle" and name in seq.index}
    for i in straddlers:
        out[i] = "STD"
    mp = next((i for i in range(n) if seq.pos[i] == "MP"), None)
    if mp is not None:
        early = sorted((i for i in range(n) if seq.pos[i] == "EP" and i not in straddlers),
                       key=lambda i: (mp - i) % n)
        for k, i in enumerate(early):
            if k:
                out[i] = f"UTG{k}"
    return out


def _token(a: Act, hero: int, bb: float, detail: dict[int, str] | None = None) -> ActionToken:
    """A bet / raise shows its amount capped at the biggest stack among the players left
    (as Hand2Note does: an amount above the effective stack among the players left shows
    the effective stack; `Act.amt_bb` is that cap), so an all-in bet shows what could be called."""
    t = TYPE_LETTERS[a.raw]
    amt = None
    if a.raw in (BET, RAISE) and a.eff in (BET, RAISE):
        amt = a.amt_bb
    elif a.raw == RAISE:
        amt = a.to / bb
    elif a.raw in (BET, CALL):
        amt = a.inc / bb
    return ActionToken(t=t, amt_bb=amt, allin=bool(a.is_all_in), pos=a.pos,
                       hero=a.actor == hero, player=a.name,
                       pos_detail=(detail or {}).get(a.actor, ""))


def _street_pots(parsed, seq: HandSeq) -> list[float]:
    """Initial pot of each street (money): everything put in on earlier streets,
    after uncalled bets are returned, minus the rake taken by then (the room's
    per-street rake rule, app/rake_rules.py: PokerStars; GG and the rooms that
    rake at the end of the hand show the gross pot; H2N-COMPATIBLE-STATS.md 6.7),
    except the run-out streets after an all-in, net of the rake + jackpot."""
    last = max((s for s in range(4) if seq.streets[s]), default=0)
    # Bets can only be left uncalled on the last street with actions (later
    # streets are an all-in run-out): the top street total minus the next one.
    totals: dict[int, float] = {}
    for a in seq.streets[last]:
        totals[a.actor] = a.to
    ranked = sorted(totals.values(), reverse=True)
    uncalled = ranked[0] - ranked[1] if len(ranked) > 1 else 0.0
    if parsed.uncalled_returns:
        uncalled = max(uncalled, float(sum(parsed.uncalled_returns.values())))
    rule = street_rake_rule(parsed)
    # A street dealt after an all-in with no action on it is net of the hand's rake + jackpot
    # (the hand list's rule, action_parser.runout_cut; rooms without a per-street rake rule)
    cut = runout_cut(parsed.raw_text or "") if rule is None else 0.0
    pots = []
    for s in range(4):
        nxt = next((seq.streets[k][0].pot for k in range(s, 4) if seq.streets[k]), None)
        pot = seq.pot_total if nxt is None else nxt
        if s > last:
            pot -= uncalled
            if cut > 0:
                pot = max(pot - cut, 0.0)
        if s > 0:   # preflop has no pot cell and nothing raked yet
            pot -= street_rake(rule, pot)
        pots.append(pot)
    return pots


def build_row(parsed, seq: HandSeq, username: str, street: int) -> HandRow:
    """Hand-list row for `username` (cards, per-street pots and action tokens)."""
    p = seq.index[username]
    bb = seq.bb
    hole = list((parsed.hero_cards or {}).get(username) or ())
    boards = player_boards(parsed)
    pots = _street_pots(parsed, seq)
    detail = detail_positions(parsed, seq)
    fold_street = seq.fold_street[p]
    streets: list[Optional[StreetCell]] = []
    for s in range(4):
        if 0 <= fold_street < s:
            streets.append(None)
            continue
        cell = StreetCell(street=STREET_NAMES[s])
        if s > 0:
            lo, hi = {1: (0, 3), 2: (3, 4), 3: (4, 5)}[s]
            groups: list[list[str]] = []
            for b in boards:
                g = list(b[lo:hi])
                if len(g) == hi - lo and g not in groups:
                    groups.append(g)
            if not groups:
                streets.append(None)
                continue
            cell.cards = groups
            cell.pot = pots[s]
            cell.pot_bb = pots[s] / bb
        tokens = []
        for a in seq.streets[s]:
            if a.raw == FOLD and s == 0 and a.actor != p:
                continue
            tokens.append(_token(a, p, bb, detail))
            if a.raw == FOLD and a.actor == p:
                break
        cell.actions = tokens
        streets.append(cell)
    values: list[HandValueLabel] = []
    if len(hole) == 2:
        for c in classify_boards_for_player(parsed, username):
            if street > 0:
                sname = STREET_NAMES[street]
                idx = c.get(f"hv_{sname}")
            else:
                # A preflop stat has no stat street: the player's last seen street, as the Reports
                # hands list (as Hand2Note does with no relevant street; categories
                # stop at his last seen street, classify_boards_for_player). Other is blank there.
                sname, idx = next(((n, c.get(f"hv_{n}")) for n in ("river", "turn", "flop")
                                   if c.get(f"hv_{n}") is not None), ("flop", None))
                if idx is not None and idx < 0:
                    idx = None
            if idx is None:
                continue
            info = category_info(sname, idx)
            values.append(HandValueLabel(index=idx, key=info["key"], label=info["label"],
                                         color=info["color"]))
    return HandRow(hand_id=str(parsed.hand_id), hole_cards=sort_hole_cards(hole) if hole else [],
                   streets=streets, hand_value=values, position=seq.pos[p])


def _record_passes(rec: _Rec | None, street: int, tex: int | None, cat: int | None,
                   size: str | None) -> bool:
    """The Hands tab's board / hand value / bet size selection on one case's record."""
    if rec is None or not rec.case:
        return False
    if size is not None and (size, True) not in rec.sizes:
        return False
    if tex is not None or cat is not None:
        boards_ok = [
            (tex is None or tex in t) and (cat is None or c == cat)
            for t, c in zip(rec.textures, rec.cats or (None,) * len(rec.textures))
        ] if street > 0 else [True]
        if not any(boards_ok):
            return False
    return True


def _category_index(street: int, bucket: str) -> int:
    sname = STREET_NAMES[street]
    if bucket.lstrip("-").isdigit():
        idx = int(bucket)
        if idx == OTHER or 0 <= idx < len(STREET_CATEGORIES[sname]):
            return idx
    elif bucket == "other":
        return OTHER
    else:
        for i, c in enumerate(STREET_CATEGORIES[sname]):
            if c.key == bucket:
                return i
    raise HTTPException(status_code=400, detail=f"Unknown hand value {bucket!r} on the {sname}")


def _order_sql(sort: str, order: str) -> str:
    """ORDER BY of the hands list: the shown Won (money, 0 when unknown) / the shown EV diff.
    (won - all-in EV in money, 0 without an all-in EV) / nothing, then played_at, then hand
    id, all in the requested direction. Both keys are the money values the columns draw, so a
    mixed-stakes list orders by what the user reads (sorting by bb would not). The money
    columns are DECIMAL(18,3); their DOUBLE cast equals Python's float()."""
    d = "ASC" if order == "asc" else "DESC"
    keys = []
    if sort == "won":
        keys.append(f"COALESCE({_WON}, 0) {d}")
    elif sort == "ev":
        keys.append(f"COALESCE({_WON} - hp.all_in_ev_bb::DOUBLE * h.bb_amount::DOUBLE,"
                    f" 0) {d}")
    keys += [f"h.played_at {d}", f"hp.hand_id {d}"]
    return "ORDER BY " + ", ".join(keys)


# Won of a row: a tournament row's chips (won_chips; NULL on cash rows, whose DOUBLE cast of
# hp.won is unchanged)
_WON = "COALESCE(hp.won_chips, hp.won::DOUBLE)"

# raw_text is fetched by id for the page only: selecting it in the ordered query makes
# DuckDB carry every case's history through the sort (~45 vs ~10 ms at 214k).
_PAGE_COLUMNS = ("hp.hand_id, h.played_at, h.stakes, h.site_id, hp.h2n_pos, "
                 "COALESCE(hp.won_chips, hp.won), hp.won_bb, "
                 "hp.all_in_ev_bb, h.bb_amount, hp.player_id")


def compute_hands(db, stat: _Stat, player_id, workspace_id: int, filters: tuple[str, list],
                  *, bucket: str | None = None, board: str | None = None, size: str | None = None,
                  action: str | None = None, classes: list[str] | None = None,
                  next_id: int | None = None,
                  offset: int = 0, limit: int = 50, sort: str = "date",
                  order: str = "desc") -> CellHands:
    """The cell's cases, or with `action` (preflop only) one heat map's opportunities: those
    where the hero took that action (as Hand2Note splits them), narrowed to
    `classes` (13x13 keys) when given. `next_id`: the cases of one Next Actions row
    (`NextActionRow.id`, the row Hand2Note's Next Actions tab opens)."""
    if next_id is not None and (action is not None or bucket is not None or board is not None
                                or size is not None):
        raise HTTPException(status_code=400, detail="A Next Actions row takes no other filter")
    if action is not None:
        if stat.street != 0:
            raise HTTPException(status_code=400, detail="Only preflop stats have action maps")
        if action not in ("fold", "raise", "call", "check"):
            raise HTTPException(status_code=400, detail=f"Unknown action {action!r}")
        if bucket is not None or board is not None or size is not None:
            raise HTTPException(status_code=400, detail="An action map takes no other filter")
    elif classes is not None:
        raise HTTPException(status_code=400, detail="Hand classes need an action map")
    cat = None
    if bucket is not None:
        if stat.street == 0:
            raise HTTPException(status_code=400, detail="Preflop stats have no hand values")
        cat = _category_index(stat.street, bucket)
    tex = None
    if board is not None:
        if stat.street == 0:
            raise HTTPException(status_code=400, detail="Preflop stats have no boards")
        keys = [c.key for c in BOARD_CATEGORIES[STREET_NAMES[stat.street]]]
        if board not in keys:
            raise HTTPException(status_code=400, detail=f"Unknown board category {board!r}")
        tex = keys.index(board)
    if size is not None:
        if size not in _BUCKET_BY_ID or _BUCKET_BY_ID[size] not in _stat_buckets(stat):
            raise HTTPException(status_code=400, detail=f"Bet size {size} does not apply")

    username = _username(db, player_id)
    if username is None:
        return CellHands(cell_id=stat.cell_id, total=0, offset=offset, limit=limit)
    target = _as_target(player_id)
    join = ""
    if action is not None:
        scope = _heat_scope(stat, player_id, workspace_id, filters, action, classes)
        join = _facts_join(stat.row, outer=False)
    else:
        scope = _cell_scope(stat, player_id, workspace_id, filters, sql_case(stat.row))
    order_sql = _order_sql(sort, order)

    if next_id is not None:
        # One Next Actions row: decided per case from its decoded Next Actions rows
        sql, params = scope.sql("hp.hand_id, hp.player_id", hands=True, tail=order_sql)
        rows = db.execute(sql, params).fetchall()
        vals = _next_values(db, workspace_id, player_id, stat.row, rows, scope)
        kept = [(hid, pid) for hid, pid in rows
                if _next_case(vals.get((hid, int(pid)), (0, None))[0], next_id)]
        total = len(kept)
        page_keys = kept[offset:offset + limit]
        page = []
        if page_keys:
            sql, params = scope.narrow("hp.hand_id IN (SELECT UNNEST(?::VARCHAR[]))",
                                       [[k[0] for k in page_keys]]).sql(_PAGE_COLUMNS, hands=True)
            by_id = {(r[0], r[9]): r for r in db.execute(sql, params).fetchall()}
            page = [by_id[k] for k in page_keys if k in by_id]
    elif tex is not None or size is not None:
        # Board / bet size filters read every case's record. Stored records (hp_row_facts):
        # the filter is decided once per distinct record, then SQL counts, orders and pages the
        # cases whose record passes. Cases without a stored record: the ordered list is
        # filtered here, decoding those hands.
        unpacked: dict[int, bool] = {}

        def passes(v: int) -> bool:
            ok = unpacked.get(v)
            if ok is None:
                ok = unpacked[v] = _record_passes(_unpack(v), stat.street, tex, cat, size)
            return ok

        sql, params = scope.sql("r.rec_lo, r.rec_hi, COUNT(*)", join=_facts_join(stat.row),
                                tail="GROUP BY ALL")
        groups = db.execute(sql, params).fetchall()
        page: list = []
        if all(lo is not None for lo, _hi, _n in groups):
            keep = [(lo, hi, n) for lo, hi, n in groups if passes(_record_value(lo, hi))]
            total = sum(n for _lo, _hi, n in keep)
            if keep and offset < total:
                sql, params = scope.sql(
                    _PAGE_COLUMNS, hands=True,
                    join=_facts_join(stat.row, outer=False)
                    + " JOIN (SELECT UNNEST(?::UBIGINT[]) AS lo, UNNEST(?::UBIGINT[]) AS hi) kr"
                    " ON kr.lo = r.rec_lo AND kr.hi = r.rec_hi",
                    join_params=[[k[0] for k in keep], [k[1] for k in keep]],
                    tail=f"{order_sql} LIMIT ? OFFSET ?", tail_params=[limit, offset])
                page = db.execute(sql, params).fetchall()
        else:
            sql, params = scope.sql("hp.hand_id, hp.player_id, r.rec_lo, r.rec_hi", hands=True,
                                    join=_facts_join(stat.row), tail=order_sql)
            rows = db.execute(sql, params).fetchall()
            recs, _, _ = _decode_records(db, workspace_id, player_id, stat.row, stat.street,
                                         [r for r in rows if r[2] is None], scope)
            kept = []
            for hid, pid, lo, hi in rows:
                v = recs.get((hid, pid), 0) if lo is None else _record_value(lo, hi)
                if v and passes(v):
                    kept.append((hid, pid))
            total = len(kept)
            page_keys = kept[offset:offset + limit]
            if page_keys:
                sql, params = scope.narrow("hp.hand_id IN (SELECT UNNEST(?::VARCHAR[]))",
                                           [[k[0] for k in page_keys]]).sql(_PAGE_COLUMNS,
                                                                            hands=True)
                by_id = {(r[0], r[9]): r for r in db.execute(sql, params).fetchall()}
                page = [by_id[k] for k in page_keys if k in by_id]
    else:
        # Plain list (04/F10): count, order and page in SQL; only the page's rows are fetched.
        if cat is not None:
            scope = scope.narrow(f"hp.hv_{STREET_NAMES[stat.street]} = ?", [cat])
        sql, params = scope.sql("COUNT(*)", join=join)
        total = int(db.execute(sql, params).fetchone()[0])
        page = []
        if offset < total:
            sql, params = scope.sql(_PAGE_COLUMNS, hands=True, join=join,
                                    tail=f"{order_sql} LIMIT ? OFFSET ?",
                                    tail_params=[limit, offset])
            page = db.execute(sql, params).fetchall()

    rows = [row for row, _, _ in hand_page(db, workspace_id, target, page, stat.street)]
    return CellHands(cell_id=stat.cell_id, total=total, offset=offset, limit=limit, rows=rows)


def hand_page(db, workspace_id: int, target: Target, page: list, street: int):
    """Render the scoped page once. Keep the sequence available to explain its decision."""
    names = target_usernames(db, target)
    page_ids = [r[0] for r in page]
    raw = _fetch_raw(db, workspace_id, page_ids)
    marked_set: set = set()     # (hand id, player id): an alias's rows are its accounts'
    tags_map: dict = {}
    for pid in {r[9] for r in page}:
        ms, tm = marked_hands.marks_for(db, workspace_id, pid,
                                        [r[0] for r in page if r[9] == pid])
        marked_set |= {(h, pid) for h in ms}
        tags_map.update({(h, pid): t for h, t in tm.items()})
    for hid, played_at, stakes, site_id, pos, won, won_bb, ev_bb, bb_amount, row_pid in page:
        raw_text, raw_site = raw.get(hid, (None, None))
        won = None if won is None else float(won)
        won_bb = None if won_bb is None else float(won_bb)
        ev_bb = None if ev_bb is None else float(ev_bb)
        bb_amount = None if bb_amount is None else float(bb_amount)
        row = seq = name = None
        err = None
        if raw_text:
            try:
                parsed, seq = _parse(raw_text, raw_site)
                name = names.get(row_pid)
                if name is not None and name in seq.index:
                    row = build_row(parsed, seq, name, street)
                else:
                    err = "player not in hand"
            except Exception as e:  # keep the row so the list length stays right
                log.warning("hand row replay failed for %s", hid, exc_info=True)
                err = f"replay failed: {e}"
        else:
            err = "no hand history"
        if row is None:
            row = HandRow(hand_id=hid, position=pos, error=err)
        row.hand_id = hid
        row.played_at = str(played_at) if played_at is not None else None
        row.stakes = stakes
        row.site_id = site_id
        row.won = won
        row.won_bb = won_bb
        if won_bb is None:
            row.ev_diff_bb = row.ev_diff = None
        elif ev_bb is None:     # no all-in EV: EV = won
            row.ev_diff_bb, row.ev_diff = 0.0, (0.0 if won is not None else None)
        else:
            row.ev_diff_bb = won_bb - ev_bb
            row.ev_diff = (won - ev_bb * bb_amount
                           if won is not None and bb_amount is not None else None)
        row.player_id = row_pid
        row.marked = (hid, row_pid) in marked_set
        row.tags = [TagRef(**t) for t in tags_map.get((hid, row_pid), [])]
        yield row, seq if not err else None, name


# ── "Without all-ins" second number ──────────────────────────────────────

# Hands where somebody put the effective stack in preflop: that action left nothing behind, so
# the stored almost-all-in street of its player is preflop. The other hands keep their counts
# undecoded. Rows without stored facts can't say, so they are read too.
_PREFLOP_ALLIN = ("EXISTS (SELECT 1 FROM hand_players ai WHERE ai.workspace_id = hp.workspace_id "
                  "AND ai.hand_id = hp.hand_id AND (ai.h2n_allin_street = 0 "
                  "OR ai.h2n_first IS NULL))")


def _hand_seqs(db, workspace_id: int, ids: list[str], scope: _Scope) -> dict[str, HandSeq]:
    """The action sequence of the hands `ids`: stored, else re-parsed. A hand that can't be read
    is left out."""
    out: dict[str, HandSeq] = {}
    for hid, blob in _seq_rows(db, workspace_id, ids, scope):
        if hid not in out:
            try:
                seq = decode_sequence(blob)
            except Exception:
                log.warning("stored sequence of hand %s is unreadable", hid, exc_info=True)
                continue
            if seq is not None:
                out[hid] = seq
    todo = [hid for hid in ids if hid not in out]
    if todo:
        for hid, (raw, site) in _raw_rows(db, workspace_id, todo, scope):
            if hid not in out:
                try:
                    out[hid] = _parse(raw, site)[1]
                except Exception:
                    log.warning("replay failed for hand %s", hid, exc_info=True)
    return out


def compute_no_allin(db, stat: _Stat, player_id, workspace_id: int,
                     filters: tuple[str, list]) -> NoAllinStat | None:
    """The stat's "without all-ins" number over the cell's hands; None for a stat without one.
    Counted as the cell, less the hands with a preflop all-in that the rule takes out, so with
    no all-in in the sample it equals the cell."""
    if stat.row not in NO_ALLIN_ROWS or _username(db, player_id) is None:
        return None
    scope = _cell_scope(stat, player_id, workspace_id, filters, sql_opp(stat.row))
    opps, cases, *_ = _summary_counts(db, stat, scope)
    sql, params = scope.narrow(_PREFLOP_ALLIN).sql(f"hp.hand_id, hp.player_id, {sql_case(stat.row)}")
    rows = db.execute(sql, params).fetchall()
    names = target_usernames(db, _as_target(player_id))
    faced = own = failed = 0
    if rows:
        with heavy_slot(), _gc_paused():
            seqs = _hand_seqs(db, workspace_id, list(dict.fromkeys(r[0] for r in rows)),
                              scope.narrow(_PREFLOP_ALLIN))
            for hid, pid, case in rows:
                seq, name = seqs.get(hid), names.get(int(pid))
                try:
                    got = decision_allins(seq, stat.row, name) if seq and name else None
                except Exception:
                    log.warning("all-in check failed for hand %s", hid, exc_info=True)
                    got = None
                if got is None:
                    failed += 1
                elif got[0]:
                    faced += 1
                    opps -= 1
                    cases -= case
                elif got[1] and case:
                    own += 1
                    cases -= 1
    return NoAllinStat(value=cases / opps * 100.0 if opps else None, cases=cases, opps=opps,
                       faced_allin=faced, own_allin=own, replay_failed=failed)


# ── Next Actions tab ─────────────────────────────────────────────────────


def _next_missing(db, workspace_id: int, username: str, row: str, missing: list[str],
                  scope: "_Scope | None") -> list[tuple[str, tuple[int, float | None]]]:
    """(hand id, (packed Next Actions rows, Action Profit base)) of each hand in `missing`:
    the stored sequence decoded, else the history re-parsed; (0, None) when the hand is no
    case, its measured action is followed by nothing relevant, or it can't be replayed."""
    done: list[tuple[str, tuple[int, float | None]]] = []

    def one(hid: str, seq) -> None:
        val: tuple[int, float | None] = (0, None)
        try:
            res = match_row(seq, row, username)
            if res is not None and res.case and res.hit is not None:
                p = seq.index[username]
                rows, nxt = next_increments(seq, p, res.hit)
                a = seq.streets[res.hit[0]][res.hit[1]]
                base = committed_bb(seq, p, res.hit) if a.actor == p and a.eff != FOLD else None
                val = (pack_next(rows, nxt), base)
        except Exception:
            log.warning("next actions replay failed for hand %s", hid, exc_info=True)
        done.append((hid, val))

    seen: set[str] = set()
    for hid, blob in _seq_rows(db, workspace_id, missing, scope):
        if hid in seen:
            continue
        try:
            seq = decode_sequence(blob)
        except Exception:
            log.warning("stored sequence of hand %s is unreadable", hid, exc_info=True)
            continue
        if seq is None or username not in seq.index:
            continue
        seen.add(hid)
        one(hid, seq)
    todo = [hid for hid in missing if hid not in seen]
    if todo:
        for hid, (raw, site) in _raw_rows(db, workspace_id, todo, scope):
            if hid in seen:
                continue
            seen.add(hid)
            try:
                _parsed, seq = _parse(raw, site)
            except Exception:
                log.warning("next actions replay failed for hand %s", hid, exc_info=True)
                done.append((hid, (0, None)))
                continue
            if username in seq.index:
                one(hid, seq)
            else:
                done.append((hid, (0, None)))
        done.extend((hid, (0, None)) for hid in todo if hid not in seen)
    return done


def _next_values(db, workspace_id: int, player_id, row: str, rows: list, scope: _Scope
                 ) -> dict[tuple[str, int], tuple[int, float | None]]:
    """(packed Next Actions rows, Action Profit base) per (hand id, player id) of the case rows
    `rows` ((hand id, player id, ...) of `scope`). Decoded per hand and kept in `_DECODED`
    under ("next", workspace, username, row): a function of the hand alone, like the records."""
    t = _as_target(player_id)
    names = target_usernames(db, t)
    one_player = t.single is not None and not t.is_alias
    by_pid: dict[int, list[str]] = {}
    for r in rows:
        by_pid.setdefault(int(r[1]), []).append(r[0])
    out: dict[tuple[str, int], tuple[int, float | None]] = {}
    for pid, hids in by_pid.items():
        name = names.get(pid)
        if name is None:
            continue
        key = ("next", workspace_id, name, row)
        cache = _DECODED.lookup(key)
        known: dict = cache[0] if cache is not None else {}
        missing = [h for h in dict.fromkeys(hids) if h not in known]
        for h in hids:
            v = known.get(h)
            if v is not None:
                out[(h, pid)] = v
        if missing:
            with heavy_slot(), _gc_paused():
                done = _next_missing(db, workspace_id, name, row, missing,
                                     scope if one_player else scope.narrow("hp.player_id = ?", [pid]))
            for h, v in done:
                out[(h, pid)] = v
            if cache is not None:
                _DECODED.store(key, cache[1], done)
    return out


def compute_next_actions(db, stat: _Stat, player_id, workspace_id: int,
                         filters: tuple[str, list]) -> CellNextActions:
    """The Next Actions tab of the stat popup (`NextActionRow`, app/popup_next_actions.py)."""
    if _username(db, player_id) is None:
        return CellNextActions(cell_id=stat.cell_id)
    scope = _cell_scope(stat, player_id, workspace_id, filters, sql_case(stat.row))
    sql, params = scope.sql(f"hp.hand_id, hp.player_id, {_EV_BB}")
    rows = db.execute(sql, params).fetchall()
    vals = _next_values(db, workspace_id, player_id, stat.row, rows, scope)
    acc: dict[int, list] = {}       # id -> [cases, opps, ap nano-bb, _NextCounter]
    for hid, pid, ev_bb in rows:
        v, base = vals.get((hid, int(pid)), (0, None))
        incs, nxt = unpack_next(v)
        for rid, case in incs:
            a = acc.get(rid)
            if a is None:
                a = acc[rid] = [0, 0, 0, _NextCounter()]
            a[1] += 1
            if case:
                a[0] += 1
                a[2] += 0 if base is None else _nano(float(ev_bb) + base)
                a[3].add(nxt)
    out = []
    for rid in sorted(acc, key=next_display_key):
        cases, opps, ap, nc = acc[rid]
        street, typ, villain = next_row_parts(rid)
        out.append(NextActionRow(
            id=rid, street=STREET_NAMES[street], action=_TYPE_KEYS[typ], villain=villain,
            label=next_row_label(rid), value=_ratio(cases, opps),
            ap=ProfitRate(value=ap / 1e9 / cases if cases else None, sample=cases),
            next=nc.model()))
    return CellNextActions(cell_id=stat.cell_id, rows=out)


def _next_case(v: int, rid: int) -> bool:
    return (rid, True) in unpack_next(v)[0]


# ── endpoints ─────────────────────────────────────────────────────────────


@router.get("/general/cell/{cell_id}/detail", response_model=CellDetail)
def get_cell_detail(
    cell_id: str,
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
):
    stat = _resolve(cell_id)
    session = session_query(session_type)
    # No heavy slot here: only the decode of hands without stored records takes one.
    db = get_read_cursor()
    target = _target_player(db, workspace_id, player_id, alias_id, session, player_ids)
    fsql, fparams, fsteps = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                            int(get_app_settings(db)["day_start_hour"]),
                                            db, workspace_id,
                                            target if isinstance(target, Target) or session != "cash"
                                            else player_id, session)
    if target is None:
        return CellDetail(cell_id=cell_id, row=stat.row,
                          notation=ROWS[stat.row].notation, street=STREET_NAMES[stat.street],
                          chain=[*fsteps, *cell_steps(stat.cell.ref.positions,
                                                      stat.cell.ref.exclude,
                                                      stat.row, ROWS[stat.row].notation)])
    return compute_detail(db, stat, target, workspace_id, (fsql, fparams), fsteps)


@router.get("/general/cell/{cell_id}/no-allin", response_model=NoAllinStat | None)
def get_cell_no_allin(
    cell_id: str,
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
):
    """The stat's "without all-ins" second number (app/no_allin.py); null for a stat without one
    or no player. Its own request: the decode stays out of the popup's first answer."""
    stat = _resolve(cell_id)
    session = session_query(session_type)
    db = get_read_cursor()
    target = _target_player(db, workspace_id, player_id, alias_id, session, player_ids)
    fsql, fparams, _ = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                       int(get_app_settings(db)["day_start_hour"]),
                                       db, workspace_id,
                                       target if isinstance(target, Target) or session != "cash"
                                       else player_id, session)
    if target is None:
        return None
    return compute_no_allin(db, stat, target, workspace_id, (fsql, fparams))


@router.get("/general/cell/{cell_id}/action-ranges")
def get_cell_action_ranges(
    cell_id: str,
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
) -> dict:
    """Preflop popup heat maps: {fold, raise, call, check} each a Range response."""
    from app.reports.chain import CLASSES
    from app.reports.views import range_response
    stat = _resolve(cell_id)
    session = session_query(session_type)
    db = get_read_cursor()
    target = _target_player(db, workspace_id, player_id, alias_id, session, player_ids)
    if target is None:
        empty = range_response({c: 0 for c in CLASSES}, {c: 0.0 for c in CLASSES}, 0)
        return {k: empty for k in ("fold", "raise", "call", "check")}
    fsql, fparams, _ = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                       int(get_app_settings(db)["day_start_hour"]),
                                       db, workspace_id,
                                       target if isinstance(target, Target) or session != "cash"
                                       else player_id, session)
    return compute_action_ranges(db, stat, target, workspace_id, (fsql, fparams))


@router.get("/general/cell/{cell_id}/next-actions", response_model=CellNextActions)
def get_cell_next_actions(
    cell_id: str,
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
):
    """The stat popup's Next Actions tab."""
    stat = _resolve(cell_id)
    session = session_query(session_type)
    # No heavy slot here: only the decode takes one (_next_values).
    db = get_read_cursor()
    target = _target_player(db, workspace_id, player_id, alias_id, session, player_ids)
    fsql, fparams, _ = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                       int(get_app_settings(db)["day_start_hour"]),
                                       db, workspace_id,
                                       target if isinstance(target, Target) or session != "cash"
                                       else player_id, session)
    if target is None:
        return CellNextActions(cell_id=cell_id)
    return compute_next_actions(db, stat, target, workspace_id, (fsql, fparams))


@router.get("/general/cell/{cell_id}/hands", response_model=CellHands)
def get_cell_hands(
    cell_id: str,
    bucket: str | None = Query(None, description="Hand value key (e.g. 'top_pair') or current street index"),
    board: str | None = Query(None, description="Board category key (e.g. 'paired')"),
    size: str | None = Query(None, description="Bet size bucket key"),
    action: HeatAction | None = Query(None, description="Preflop heat map: the opportunities "
                                      "where the player took this action, instead of the cases"),
    classes: str | None = Query(None, description="With `action`: comma-separated hand "
                                "classes of the map (e.g. 'AKs,QQ')"),
    next: int | None = Query(None, ge=0, le=255, description="A Next Actions row id: its cases"),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=512),
    sort: Literal["date", "won", "ev"] = Query("date"),
    order: Literal["desc", "asc"] = Query("desc"),
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
):
    stat = _resolve(cell_id)
    session = session_query(session_type)
    # No heavy slot here: only the decode of hands without stored records takes one.
    db = get_read_cursor()
    target = _target_player(db, workspace_id, player_id, alias_id, session, player_ids)
    fsql, fparams, _ = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                       int(get_app_settings(db)["day_start_hour"]),
                                       db, workspace_id,
                                       target if isinstance(target, Target) or session != "cash"
                                       else player_id, session)
    if target is None:
        return CellHands(cell_id=cell_id, offset=offset, limit=limit)
    return compute_hands(db, stat, target, workspace_id,
                         (fsql, fparams),
                         bucket=bucket, board=board, size=size, action=action,
                         classes=[c for c in classes.split(",") if c] if classes else None,
                         next_id=next, offset=offset, limit=limit,
                         sort=sort, order=order)


__all__ = ["router", "compute_detail", "compute_hands", "compute_next_actions", "build_row",
           "sort_hole_cards"]
