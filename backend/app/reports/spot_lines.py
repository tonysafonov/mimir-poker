"""Focus data: the lines of one spot (contract: frontend/src/lib/focus/types.ts).

    POST /api/reports/spot-lines   SpotLinesQuery -> SpotLinesResponse   (app/api/spot_tree.py)

Below a spot, the unit is the line and its size. For one node of the spot tree this says what the
player does there, what every other player does in the same spot, and, per bet size, what a bet
needs and what it gets. Mimir Poker's own analytics: no number here has a Hand2Note reference.

Lines (`spot_tree.VIEW_LINES`) are read in SQL for the player and the field alike: the stored
first preflop decision in the `start` view, the General and Reports row bits in the `pot` view,
all of which `compute_h2n` fills for every seat.

Two baselines, kept apart:

- `field`: the other players in the same spot and games, against anyone (rules in
  app/reports/spot_tree.py). It counts rows, so it needs no stable names.
- `vs_me`: the same rows, only in the hands where the raiser in front of them (`start`) or the
  one opponent left (`pot`) was the target, within the chain's hands. Not checked against
  Hand2Note: chosen: a plain reading of the seats, not its vs-user rule, because that rule's
  stored bits exist for the General rows only. No such hand exists in an unopened or a multiway
  spot: `vs_me` is null there.

Sizes (`sized` lines) need the amounts, which only the action sequence holds, so these rows are
decoded. `hp_row_facts` could answer for the target but not for the field (an opponent's rows
there are his showdowns), and the two sides must be read the same way. The most recent
`SIZE_ROWS_TARGET` / `SIZE_ROWS_FIELD` rows of each line are read, in a heavy slot.

- `required_fold`: the fold share at which a bet with nothing behind it breaks even: chips risked
  / (chips risked + the pot before them), ignoring rake and later streets. Chips risked and the
  pot are read on the same cap: a bet above what anyone can call risks only what can be called
  (`popup_records.pot_parts_bb`). Shown as the band the bets of the bucket span, because a bucket
  is a range of sizes.
- `share`: each sized action counts once. First raises use bb, re-raises use the live raise-to.
- A `bet` line: `count` the target's bets of the size, `fold` how often everyone folded to them,
  `field_fold` the same for other players' bets of that size in this spot. Field gave against
  needed is the comparison the numbers are for.
- An `answer` line: `count` the bets of the size he faced, `fold` how often he folded,
  `field_fold` how often other players folded to such bets.

Line nodes (`node` with line levels, `<street>_first` / `<street>_line` of the view's streets,
as the spot tree's `under` answers name them; spec docs/specs/MODERN-UI.md "Spots" › "Lines").
Not checked against Hand2Note: our own.

- The node is its levels (`node_pred`) and one `sline` step per street: the open streets' exact
  lines, then the last street's line, or its group as a prefix (`xB*`).
- `lines`: one `bet` line per bet or raise of the player in the last street's key (`B`, `R`),
  none otherwise (the regular lines above are not read). Each is read over the line through that
  action (`XbR*`, the multiway mark kept), not over the node: a `…c` node alone holds only the
  bets that were called. `key` / `label` that prefix (display key); the frequency is the fold the
  bet got, in SQL from the keys: hits the prefix + `f` (everyone folded), opps the prefix; `field`
  the same over the other players' rows with that prefix, per cohort; `vs_me` null; `steps` the
  prefix's `sline`.
- Sizes: the player's k-th capital letter on a street is his k-th action there in the decoded
  sequence (`bet_at`), the bet `pot_parts_bb` and the buckets read; a bet's fold is that every
  later action of the street was a fold (`folded_to`), which is what the trailing `f` stores, so
  the decoded folds equal the SQL fold on the rows read. `share` is of the bets read; a bet in no
  bucket (a postflop bet the pot buckets leave out: too little behind it) is in none. Postflop
  raises are read in `LINE_RAISE_BUCKETS` (multiples of the bet raised, all-ins included), not
  the stat popup's one min-raise bucket. Same caps and heavy slot as above.
- 'other' or 'more' (merged lines: the keys are not in `node`) in the node: no lines, 0 hands.
"""

from __future__ import annotations

from dataclasses import dataclass

from pydantic import model_validator

from app.concurrency import heavy_slot
from app.h2n import lines as street_lines
from app.h2n.matcher import CASE
from app.h2n.sequence import BET, FOLD, RAISE, STREET_NAMES
from app.h2n.spot_facts import MULTIWAY_SQL, OPP_SQL, POS_CODE, RAISER_SQL
from app.popup_records import _BUCKET_BY_ID, _size_hits, buckets_for, pot_parts_bb
from app.popup_records import _Bucket as _SizeBucket
from app.reports import spots
from app.reports.chain import (
    COMPILED, ReportQuery, Resolution, SeqSource, StreetLineStep, fetch_seqs, plain_sql,
    spot_steps,
)
from app.reports.spot_tree import (
    COHORT_CASH, COHORT_TOURNAMENT, MORE, OTHER, ROWS_FROM, VIEW_DIMS, VIEW_LINES, VIEW_STREETS,
    Line, Others, Source, SpotView, _LINES, _N, _NO_DECISION, _RAISER_SPOTS, _case, _groups,
    _line_ends, _line_step, _sum_cells, baseline_frequency, frequency, line_group, node_pred,
    others_scope, row_source,
)
from app.session_scope import SESSION_CASH

# Not checked against Hand2Note: chosen: enough for the hundreds of samples a frequency needs per
# size bucket, while one request stays near a second of decoding.
SIZE_ROWS_TARGET = 20_000
SIZE_ROWS_FIELD = 5_000
# Not checked against Hand2Note: chosen: the band of a size bucket leaves out the 10% extreme bets
# on each side, so one odd bet does not stretch it.
REQUIRED_BAND = 0.10

_NO_ANSWER_ROWS = frozenset(("unopened", "posted_blind"))   # their `faced` hit is his own action


def _raise_bucket(key: str, label: str, lo: float, hi: float) -> _SizeBucket:
    """A postflop raise sized as a multiple of the bet or raise it raises (raise-to / that
    amount), all-ins included, for a line node's "Your bet" only (not stored, not in the stat
    popup's buckets)."""
    return _SizeBucket(key, label, RAISE, False, lo, hi, "prev", False, 0.0)


# Line nodes include all-in raises. Shared endpoints go to the smaller band.
LINE_RAISE_BUCKETS: tuple[_SizeBucket, ...] = (
    _raise_bucket("line_raise_le_25x", "Raise up to 2.5x", 0.0, 2.5),
    _raise_bucket("line_raise_25_35x", "Raise 2.5-3.5x", 2.5, 3.5),
    _raise_bucket("line_raise_35_5x", "Raise 3.5-5x", 3.5, 5.0),
    _raise_bucket("line_raise_gt_5x", "Raise over 5x", 5.0, float("inf")),
)
_LINE_BUCKET_BY_ID = {**_BUCKET_BY_ID, **{b.id: b for b in LINE_RAISE_BUCKETS}}


class SpotLinesQuery(ReportQuery):
    """`chain`: the filter chain, plain steps only. `node`: `SpotNode.keys` of the spot."""

    view: SpotView = "start"
    node: dict[str, str]

    @model_validator(mode="after")
    def _check(self):
        if spot_steps(self.chain):
            raise ValueError("spot lines take plain steps only: the spot is `node`")
        top = _top(self.view)
        if top not in self.node:
            raise ValueError(f"node needs its {top!r} key")
        line_dims = _line_dims(self.view)
        bad = [d for d in self.node
               if d != top and d not in VIEW_DIMS[self.view] and d not in line_dims]
        if bad:
            raise ValueError(f"node keys {bad} do not belong to the {self.view} view")
        node_lines(self.view, self.node)
        return self


def _top(view: str) -> str:
    return "spot" if view == "start" else "pot"


def _line_dims(view: str) -> frozenset[str]:
    return frozenset(f"{s}_{part}" for s in VIEW_STREETS[view] for part in ("first", "line"))


@dataclass(frozen=True)
class NodeLines:
    """The line levels of a node: `levels` its other keys, `open` the (street, exact line) of
    the streets before the last, `street` / `key` the last street's line or, `group`, its
    first-decision group."""

    levels: dict[str, str]
    open: tuple[tuple[str, str], ...]
    street: str
    key: str
    group: bool


def node_lines(view: str, node: dict[str, str]) -> NodeLines | None:
    """The line levels of `node` (None without any); ValueError (422) for a skipped street, a
    level under a group or under a line that ends, a line outside its group or a bad key."""
    line_dims = _line_dims(view)
    levels = {d: v for d, v in node.items() if d not in line_dims}
    taken: list[tuple[str, str, bool]] = []
    for s in VIEW_STREETS[view]:
        line, first = node.get(f"{s}_line"), node.get(f"{s}_first")
        if line is None and first is None:
            break
        if taken and (taken[-1][2] or _line_ends(taken[-1][1])):
            raise ValueError(f"node: nothing opens under the {taken[-1][0]} "
                             f"{'group' if taken[-1][2] else 'line'}")
        if line is not None:
            if line not in (OTHER, MORE):
                if (line.endswith("*") or line in _NO_DECISION
                        or not street_lines.valid_key(s, line)):
                    raise ValueError(f"node: {line!r} is no {s} line")
                if first is not None and first != line_group(s, line):
                    raise ValueError(f"node: {s}_line {line!r} is not under {s}_first {first!r}")
            taken.append((s, line, False))
        else:
            if first != OTHER and (first.endswith("*") or line_group(s, first) != first
                                   or not street_lines.valid_key(
                                       s, first if first in _NO_DECISION else f"{first}*")):
                raise ValueError(f"node: {first!r} is no {s} group")
            taken.append((s, first, True))
    used = {f"{s}_{part}" for s, _k, _g in taken for part in ("first", "line")}
    skipped = sorted(d for d in node if d in line_dims and d not in used)
    if skipped:
        raise ValueError(f"node: {skipped} skip a street")
    if not taken:
        return None
    *before, (street, key, group) = taken
    return NodeLines(levels, tuple((s, k) for s, k, _g in before), street, key, group)


def bet_prefixes(key: str) -> list[tuple[str, int]]:
    """(display key through the action, its rank among the player's actions on the street) of
    every bet or raise in a line or group key: `xBrRc` -> [('xB', 1), ('xBrR', 2)]."""
    out, mine = [], 0
    for i, t in enumerate(key):
        if t.isupper():
            mine += 1
            if t in "BR":
                out.append((key[:i + 1], mine))
    return out


def bet_at(seq, p: int, street: int, k: int) -> tuple[int, int] | None:
    """The player's `k`-th action on `street` (1-based), when it is a bet or a raise: what his
    `k`-th capital letter in a display key of that street names."""
    own = seq.own[p][street]
    if len(own) < k:
        return None
    i = own[k - 1]
    return (street, i) if seq.streets[street][i].eff in (BET, RAISE) else None


def folded_to(seq, at: tuple[int, int]) -> bool:
    """Everyone folded to the bet at `at`: every later action of its street is a fold (the
    trailing `f` of a line key)."""
    s, i = at
    after = seq.streets[s][i + 1:]
    return bool(after) and all(a.eff == FOLD for a in after)


def lines_kind(q: SpotLinesQuery, hero_ids) -> tuple:
    return ("spot_lines", q.view, tuple(sorted(q.node.items())), tuple(hero_ids))


def _facing_me(res: Resolution, q: SpotLinesQuery) -> tuple[str, list] | None:
    """SQL (leading " AND ") and params keeping a field row whose raiser in front (`start`) or one
    opponent left (`pot`) was the target, in the chain's hands; None where no such player exists.
    The subquery reads the target's rows under the same aliases, shadowing the outer ones."""
    mine = f"SELECT hp.hand_id, hp.h2n_pos {ROWS_FROM} WHERE {res.where}"
    if q.view == "start":
        if q.node["spot"] not in _RAISER_SPOTS:
            return None
        seat = _case(RAISER_SQL, POS_CODE)
        return f" AND (hp.hand_id, {seat}) IN ({mine})", list(res.params)
    if q.node["pot"] == "no_flop" or q.node.get("pair") == "multiway":
        return None
    seat = _case(OPP_SQL, POS_CODE)
    return f" AND NOT {MULTIWAY_SQL} AND (hp.hand_id, {seat}) IN ({mine})", list(res.params)


def _line_steps(q: SpotLinesQuery, ln: Line) -> list[dict] | None:
    """Steps that open the line after the node's own. A hand-start row's `next` reads the decision
    after its hit, which on an unopened hand is his own first action: no step there."""
    if ln.row is None:
        if q.node.get("spot") in _NO_ANSWER_ROWS:
            return None
        return [{"k": "next", "street": "preflop", "a": ln.key, "label": ln.label}]
    return [{"k": "row", "key": ln.row, "label": ln.label}] if ln.row in COMPILED else None


def _sizes_rows(db, src: Source, where: str, params: list, limit: int
                ) -> list[tuple[str, str]]:
    """(hand id, username) of the most recent rows of `where` a size table reads. `src`: the
    node's rows, as the line's own counts read them."""
    return db.execute(
        f"{src.with_sql}SELECT hp.hand_id, pl.username {src.from_sql} "
        f"JOIN players pl ON pl.id = hp.player_id "
        f"WHERE {where} ORDER BY h.rowid DESC LIMIT {int(limit)}",
        [*src.params, *params]).fetchall()


def _line_on(ln: Line) -> str:
    """The rows a line's size table reads: his bets, or every spot where he answered a bet."""
    return f" AND {ln.hit if ln.sized == 'bet' else ln.opp} = 1"


def _hit(seq, p: int, ln: Line) -> tuple[int, int] | None:
    if ln.row is None:
        own = seq.own[p][0]
        return (0, own[0]) if own else None
    code, hit = spots.eval_row(seq, p, ln.row)
    return hit if code else None


def _required(seq, at: tuple[int, int]) -> float | None:
    """Fold share a bet at `at` needs: the chips it risks over the pot once they are in."""
    before, risked = pot_parts_bb(seq, at)
    pot = before + risked
    return risked / pot if pot > 0 else None


def _bet_faced(seq, hit: tuple[int, int], p: int) -> tuple[int, int] | None:
    """The bet or raise the player answers at `hit`: the last one in front of him on the street."""
    s, i = hit
    acts = seq.streets[s]
    return next(((s, j) for j in range(i - 1, -1, -1)
                 if acts[j].actor != p and acts[j].eff in (BET, RAISE)), None)


class _Bucket:
    __slots__ = ("count", "hits", "opps", "required")

    def __init__(self):
        self.count = self.hits = self.opps = 0
        self.required: list[float] = []


def _read_side(rows, src: SeqSource, ln: Line, buckets: tuple, out: dict) -> int:
    """Add the hands of `rows` to `out` ({bucket id: _Bucket}); the bets that landed in a bucket,
    each once whatever the number of buckets it is in."""
    read = 0
    for hid, username in rows:
        seq = src.get(hid)
        p = seq.index.get(username) if seq is not None else None
        hit = _hit(seq, p, ln) if p is not None else None
        if hit is None:
            continue
        counted = False
        for bid, is_case in _size_hits(seq, hit, buckets):
            b = out.setdefault(bid, _Bucket())
            if ln.sized == "bet":
                # the size table of a bet line: only the bets he made
                if not is_case:
                    continue
                b.count += 1
                counted = True
                need = _required(seq, hit)
                code, _at = spots.eval_faced(seq, p, hit, hit[0], "all_fold")
                if code:
                    b.opps += 1
                    b.hits += 1 if code & CASE else 0
            else:
                b.count += 1
                counted = True
                b.opps += 1
                b.hits += 1 if is_case else 0
                faced = _bet_faced(seq, hit, p)
                need = _required(seq, faced) if faced is not None else None
            if need is not None:
                b.required.append(need)
        read += counted
    return read


def _band(values: list[float]) -> list[float] | None:
    if not values:
        return None
    values = sorted(values)
    cut = int(len(values) * REQUIRED_BAND)
    return [round(values[cut] * 100.0, 2), round(values[len(values) - 1 - cut] * 100.0, 2)]


def _size_buckets(ln: Line) -> tuple:
    """The buckets of a sized line: his bets, or the folds to a bet of each size."""
    pre = ln.street == "preflop"
    if ln.sized == "answer":
        return buckets_for(pre, {FOLD})
    return buckets_for(pre, {RAISE} if pre else {BET})


def _sizes(db, res: Resolution, src: Source, others: Others | None, ln: Line, pred: str,
           params: list) -> tuple[list[dict], bool]:
    """(size rows of a line, whether a cap cut the rows read)."""
    buckets = _size_buckets(ln)
    if not buckets:
        return [], False
    on = _line_on(ln)
    mine_rows = _sizes_rows(db, src, res.where + pred + on, [*res.params, *params],
                            SIZE_ROWS_TARGET)
    field_rows = [] if others is None else _sizes_rows(
        db, src, others.where + pred + on, [*others.params, *params], SIZE_ROWS_FIELD)
    ids = list({r[0] for r in mine_rows} | {r[0] for r in field_rows})
    blobs = fetch_seqs(db, res.workspace_id, ids)
    mine: dict[str, _Bucket] = {}
    field: dict[str, _Bucket] = {}
    with heavy_slot():
        seqs = SeqSource(db, res.workspace_id, blobs)
        seqs.prefetch_missing([h for h in ids if blobs.get(h) is None])
        total = _read_side(mine_rows, seqs, ln, buckets, mine)
        _read_side(field_rows, seqs, ln, buckets, field)
    out = []
    for bk in buckets:
        m, f = mine.get(bk.id), field.get(bk.id)
        if m is None or not m.count:
            continue
        out.append({
            "bucket": bk.id, "label": _BUCKET_BY_ID[bk.id].label, "count": m.count,
            "share": round(m.count * 100.0 / total, 4) if total else None,
            "required_fold": _band(m.required + (f.required if f else [])),
            "fold": frequency(m.hits, m.opps) if m.opps else None,
            "field_fold": frequency(f.hits, f.opps) if f is not None and f.opps else None,
        })
    capped = len(mine_rows) >= SIZE_ROWS_TARGET or len(field_rows) >= SIZE_ROWS_FIELD
    return out, capped


def _empty(q: SpotLinesQuery) -> dict:
    return {"view": q.view, "node": q.node, "hands": 0, "lines": [], "sizes_capped": False,
            "ignored_steps": [], "blocked_steps": []}


def build(db, res: Resolution, q: SpotLinesQuery) -> dict:
    """The response of a plain chain's resolution."""
    if (res.target is None or not res.n_cases or OTHER in q.node.values()
            or MORE in q.node.values()):
        return _empty(q)
    at = node_lines(q.view, q.node)
    if at is not None:
        return _build_bets(db, res, q, at)
    session = res.target.session
    cohort = COHORT_CASH if session == SESSION_CASH else COHORT_TOURNAMENT
    src = row_source(res.workspace_id, session, q.node)
    lines = VIEW_LINES[q.view]
    pred, params = node_pred(q.node)
    mine = {c: cell for _k, c, cell in _groups(db, src, [], cohort, lines, res.where + pred,
                                               [*res.params, *params])}
    total = _sum_cells(mine)
    if total is None or not total[_N]:
        return _empty(q)
    others = others_scope(db, res, cohort, mine)
    usable = None if others.blocked else others
    field: dict = {}
    against: list[float] | None = None
    if usable is not None:
        field = {c: cell for _k, c, cell in _groups(
            db, src, [], cohort, lines, others.where + pred, [*others.params, *params])}
        facing = _facing_me(res, q)
        if facing is not None:
            rows = _groups(db, src, [], (), lines, others.where + pred + facing[0],
                           [*others.params, *params, *facing[1]])
            against = rows[0][2] if rows else None
    out = []
    capped = False
    for i, ln in enumerate(lines):
        hit, opp = _LINES + 2 * i, _LINES + 2 * i + 1
        if not total[opp]:
            continue
        sizes: list[dict] = []
        if ln.sized:
            sizes, cut = _sizes(db, res, src, usable, ln, pred, params)
            capped = capped or cut
        out.append({
            "key": ln.key, "label": ln.label, "street": ln.street, "sized": ln.sized,
            **frequency(total[hit], total[opp]),
            "field": baseline_frequency(mine, field, hit, opp) if usable is not None else None,
            "vs_me": frequency(against[hit], against[opp]) if against and against[opp] else None,
            "steps": _line_steps(q, ln), "sizes": sizes,
        })
    return {"view": q.view, "node": q.node, "hands": int(total[_N]), "lines": out,
            "sizes_capped": capped, "ignored_steps": others.ignored,
            "blocked_steps": others.blocked}


# ── line nodes: the player's bets on the last street (module docstring) ──


def _sline(street: str, keys: list[str]) -> tuple[str, list]:
    """SQL (leading " AND ") and params of an `sline` step."""
    return plain_sql([StreetLineStep(k="sline", street=street, v=keys)])


def _node_sql(at: NodeLines) -> tuple[str, list, str, list]:
    """SQL (leading " AND ") and params of the node's levels and open streets, then of the last
    street's own line or group."""
    pred, params = node_pred(at.levels)
    params = list(params)
    for s, k in at.open:
        sql, ps = _sline(s, [k])
        pred += sql
        params += ps
    own = at.key if not at.group or at.key in _NO_DECISION else f"{at.key}*"
    return (pred, params, *_sline(at.street, [own]))


def _fold_cells(db, src: Source, cohort: tuple[str, ...], street: str, prefix: str, where: str,
                params: list) -> dict[tuple, list[float]]:
    """{cohort: [folds, bets]} of the rows of `where` whose line goes through the bet `prefix`."""
    fold = street_lines.display_regex(street, f"{prefix}f")
    on, on_params = _sline(street, [f"{prefix}*"])
    cols = ", ".join(f"{c} AS c_{i}" for i, c in enumerate(cohort))
    rows = db.execute(
        f"{src.with_sql}SELECT {cols}, "
        f"SUM(CASE WHEN regexp_full_match(hp.line_{street}, ?) THEN 1 ELSE 0 END), COUNT(*) "
        f"{src.from_sql} WHERE {where}{on} GROUP BY ALL",
        [*src.params, fold, *params, *on_params]).fetchall()
    n = len(cohort)
    return {tuple(r[:n]): [float(r[n] or 0), float(r[n + 1])] for r in rows}


def _read_bets(rows, seqs: SeqSource, street: int, k: int, buckets: tuple, out: dict,
               first_only: bool = False) -> tuple[int, int, int]:
    """Add the bets of `rows` (the player's `k`-th action on `street`) to `out` ({bucket id:
    _Bucket}): (bets read, of them folded to, rows whose action was no bet). `first_only`: a bet
    goes into the first of `buckets` it is in (buckets whose bounds touch)."""
    read = folds = missed = 0
    for hid, username in rows:
        seq = seqs.get(hid)
        p = seq.index.get(username) if seq is not None else None
        hit = bet_at(seq, p, street, k) if p is not None else None
        if hit is None:
            missed += 1
            continue
        read += 1
        folded = folded_to(seq, hit)
        folds += folded
        need = None
        for bid, is_case in _size_hits(seq, hit, buckets):
            if not is_case:
                continue
            b = out.setdefault(bid, _Bucket())
            b.count += 1
            b.opps += 1
            b.hits += folded
            if need is None:
                need = _required(seq, hit)
            if need is not None:
                b.required.append(need)
            if first_only:
                break
    return read, folds, missed


def _build_bets(db, res: Resolution, q: SpotLinesQuery, at: NodeLines) -> dict:
    """The response for a line node (module docstring)."""
    session = res.target.session
    cohort = COHORT_CASH if session == SESSION_CASH else COHORT_TOURNAMENT
    src = row_source(res.workspace_id, session, at.levels)
    pred, params, own, own_params = _node_sql(at)
    mine_where, mine_params = res.where + pred, [*res.params, *params]
    cols = ", ".join(f"{c} AS c_{i}" for i, c in enumerate(cohort))
    node_rows = db.execute(
        f"{src.with_sql}SELECT {cols}, COUNT(*) {src.from_sql} WHERE {mine_where}{own} "
        "GROUP BY ALL", [*src.params, *mine_params, *own_params]).fetchall()
    hands = sum(int(r[-1]) for r in node_rows)
    out = {**_empty(q), "hands": hands}
    bets = [] if at.key in _NO_DECISION or at.key == OTHER else bet_prefixes(at.key)
    if not hands or not bets:
        return out
    mine = [_fold_cells(db, src, cohort, at.street, prefix, mine_where, mine_params)
            for prefix, _k in bets]
    others = others_scope(db, res, cohort, {c for cells in mine for c in cells})
    usable = None if others.blocked else others
    field_where, field_params = (others.where + pred, [*others.params, *params]) \
        if usable is not None else ("", [])
    field = [] if usable is None else [
        _fold_cells(db, src, cohort, at.street, prefix, field_where, field_params)
        for prefix, _k in bets]
    s = STREET_NAMES.index(at.street)
    buckets = [buckets_for(True, {RAISE}) if s == 0
               else LINE_RAISE_BUCKETS if prefix[-1] == "R" else buckets_for(False, {BET})
               for prefix, _k in bets]
    # the most recent rows of each bet, the player's and the field's, decoded in one slot
    rows = []
    for prefix, _k in bets:
        on, on_params = _sline(at.street, [f"{prefix}*"])
        rows.append((
            _sizes_rows(db, src, mine_where + on, [*mine_params, *on_params], SIZE_ROWS_TARGET),
            [] if usable is None else _sizes_rows(
                db, src, field_where + on, [*field_params, *on_params], SIZE_ROWS_FIELD)))
    ids = list({r[0] for pair in rows for side in pair for r in side})
    blobs = fetch_seqs(db, res.workspace_id, ids)
    read: list[tuple[int, dict, dict]] = []
    with heavy_slot():
        seqs = SeqSource(db, res.workspace_id, blobs)
        seqs.prefetch_missing([h for h in ids if blobs.get(h) is None])
        for (prefix, k), bks, (mine_rows, field_rows) in zip(bets, buckets, rows):
            m: dict[str, _Bucket] = {}
            f: dict[str, _Bucket] = {}
            one = bks is LINE_RAISE_BUCKETS
            total, _folds, _missed = _read_bets(mine_rows, seqs, s, k, bks, m, one)
            _read_bets(field_rows, seqs, s, k, bks, f, one)
            read.append((total, m, f))
    capped = any(len(a) >= SIZE_ROWS_TARGET or len(b) >= SIZE_ROWS_FIELD for a, b in rows)
    lines = []
    for i, (prefix, _k) in enumerate(bets):
        cells = mine[i]
        hits, opps = (sum(c[j] for c in cells.values()) for j in (0, 1))
        total, m, f = read[i]
        sizes = []
        for bk in buckets[i]:
            mb, fb = m.get(bk.id), f.get(bk.id)
            if mb is None or not mb.count:
                continue
            sizes.append({
                "bucket": bk.id, "label": _LINE_BUCKET_BY_ID[bk.id].label, "count": mb.count,
                "share": round(mb.count * 100.0 / total, 4) if total else None,
                "required_fold": _band(mb.required + (fb.required if fb else [])),
                "fold": frequency(mb.hits, mb.opps),
                "field_fold": frequency(fb.hits, fb.opps) if fb is not None and fb.opps else None,
            })
        lines.append({
            "key": prefix, "label": prefix, "street": at.street, "sized": "bet",
            **frequency(hits, opps),
            "field": baseline_frequency(cells, field[i], 0, 1) if usable is not None else None,
            "vs_me": None, "steps": [_line_step(at.street, [f"{prefix}*"])], "sizes": sizes,
        })
    out.update(lines=lines, sizes_capped=capped, ignored_steps=others.ignored,
               blocked_steps=others.blocked)
    return out


__all__ = ["SpotLinesQuery", "NodeLines", "build", "lines_kind", "node_lines", "node_pred",
           "bet_prefixes", "bet_at", "folded_to", "SIZE_ROWS_TARGET", "SIZE_ROWS_FIELD",
           "REQUIRED_BAND"]
