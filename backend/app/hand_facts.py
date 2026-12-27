"""Stored per-hand facts: the `hp_row_facts` rows of one player in one hand.

Computed at import (app/import_worker.py, in the worker processes) from the sequence and the
parsed hand the import already has, so the stat popups and the Reports read integers instead
of decoding `h2n_seq` per hand. Layout, rules and the measurements behind the layout:
app/h2n/CONTRACT.md "Stored facts". The first-decision columns (`hand_players.h2n_first`,
`h2n_first_put`) come from app.h2n.first via `compute_h2n`.

One row per (hand_players row with known hole cards, popup row whose stored opportunity bit is
set), plus `FIRST_ROW` (the player's first preflop decision as a hit, for pages opened from the
Reports page-0 Next Actions). Columns (`FACT_COLUMNS`):

- `row_id`: index of the row in `FACT_ROWS` (append-only), or `FIRST_ROW`;
- `code`: the matcher's OPP | CASE bits for the row (0: the matcher found no opportunity);
- `rec_lo`, `rec_hi`: the popup record (`app.popup_records._pack`) split into two uint64;
  0 = no record (counted as a failed replay, like the decode path); NULL = not stored (more
  than 128 bits): readers decode that hand. NULL for `FIRST_ROW`;
- `size_case`, `size_opp`: the bet-size buckets of the hit (`_size_hits` over every bucket of
  its street stage), bit i = `popup_records._BUCKETS[i]`; NULL when there is no hit;
- `hit` (street << 8 | action index), `hit_eh` (effective type | hit actor is the player << 3),
  `put` (chips the player had put in before the hit, bb, `committed_bb`: the Action Profit
  base; NULL for a villain action): every row with a hit (the stat popups' Action Profit reads
  them for every popup row) and `FIRST_ROW`; NULL without a hit;
- `nf` (2-bit OPP | CASE code of every Next candidate then every Faced candidate after the
  hit, in `spots.next_candidates(ctx) + spots.faced_candidates(ctx)` order), `put_same` /
  `put_next` (chips put in before the Next case action on the hit street / the next street):
  only for the quick-filter rows (`spots.ROW_SPOTS`) and `FIRST_ROW`, NULL elsewhere. `nf`, `put_same` and
  `put_next` are NULL when a hand breaks the invariants they rely on (a Next case action that
  is not the player's own, two Next case actions on one street with different puts): readers
  decode such hands.
- `pot` (the pot at the hit, bb, `popup_records.pot_at_bb`: the Reports' Average Pot Size):
  every row with a hit; `pot_same` / `pot_next` (the pot at the Next case action on the hit
  street / the next street) and `fpot` (per Faced candidate, in `faced_candidates` order: the
  pot at its case action, NULL where it is no case): with `nf`, NULL when `nf` is.

Pure: no FastAPI, DuckDB or app.db (worker processes import it).
"""

from __future__ import annotations

import logging

from app.h2n import row_result
from app.h2n.first import committed_bb, start_family
from app.h2n.matcher import CASE, OPP
from app.h2n.rows import ROWS
from app.popup_records import _pack, hit_sizes, pot_at_bb, record_at, size_masks
from app.reports import spots

log = logging.getLogger(__name__)

# Popup rows with stored facts. row_id = index. APPEND ONLY: never reorder or remove (a stored
# row_id must keep naming the same row; a new row needs a STAT_VERSION bump to be filled).
FACT_ROWS: tuple[str, ...] = (
    "V01", "V02", "P01", "P02", "P03", "P04", "P05", "P06", "P07", "P08", "P09", "P10",
    "P11", "P12", "P13", "P14", "P15", "P16", "P17", "P18", "P19", "P20", "P21", "P22",
    "P23", "P24", "P25F", "P25C", "P25R", "P26F", "P26C", "P26R",
    "C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C12",
    "C13", "C14", "M01", "M02", "M03", "M04", "M05", "N01", "N02", "N03", "N04",
    # the Reports' quick actions (app.h2n.rows `_R_ROWS`), STAT_VERSION 30
    "RC01", "RC02", "RC03", "RM01", "RC07", "RC08",
    "C15",
)
ROW_ID: dict[str, int] = {k: i for i, k in enumerate(FACT_ROWS)}
FIRST_ROW = 255
assert len(FACT_ROWS) < FIRST_ROW

# Columns of an hp_row_facts row as the worker builds it (hp_id = the hand_players row's
# batch position, workspace_id added by build_columns).
FACT_COLUMNS = ("row_id", "code", "rec_lo", "rec_hi", "size_case", "size_opp", "hit", "hit_eh",
                "put", "nf", "put_same", "put_next", "pot", "pot_same", "pot_next", "fpot")
M64 = (1 << 64) - 1

# Per row: (row key, preflop mask?, bit, street index, quick-filter context or None)
_ROW_PLANS = tuple(
    (k, ROWS[k].mask == "pre", ROWS[k].bit, spots.STREET_INDEX[ROWS[k].street],
     spots.row_ctx(k) if k in spots.ROW_SPOTS else None)
    for k in FACT_ROWS
)
_COMPILED = None   # app.h2n.definitions.COMPILED, bound lazily (import order)
FIRST_CTX = spots.next_spot(spots.START, 0, "raise")   # after the first decision: hero, preflop
assert FIRST_CTX.side == "hero" and FIRST_CTX.street == 0


def _compiled():
    global _COMPILED
    if _COMPILED is None:
        from app.h2n.definitions import COMPILED
        _COMPILED = COMPILED
    return _COMPILED


_CANDS: dict = {}


def candidates(ctx) -> tuple[list, list]:
    """(Next candidates, Faced candidates) after a hit with this context (they depend only on
    its side and street): the order of the `nf` codes."""
    key = (ctx.side, ctx.street)
    c = _CANDS.get(key)
    if c is None:
        c = _CANDS[key] = (spots.next_candidates(ctx), spots.faced_candidates(ctx))
    return c


def hit_facts(seq, p: int, hit: tuple[int, int], ctx) -> tuple:
    """(hit, hit_eh, put, nf, put_same, put_next, pot, pot_same, pot_next, fpot) of a hit point
    (module docstring); `ctx` None (a row without a quick-filter context): the Next / Faced
    columns stay NULL."""
    s, i = hit
    a = seq.streets[s][i]
    hero = a.actor == p
    put = committed_bb(seq, p, hit) if hero else None
    pot = pot_at_bb(seq, hit)
    if ctx is None:
        return (s << 8 | i, a.eff | hero << 3, put, None, None, None, pot, None, None, None)
    ncand, fcand = candidates(ctx)
    nf = 0
    put_same = put_next = pot_same = pot_next = None
    ok = True
    k = 0
    for street, key in ncand:
        code, nh = spots.eval_next(seq, p, hit, street, key)
        nf |= (code & 3) << (2 * k)
        k += 1
        if code & CASE:
            b = seq.streets[nh[0]][nh[1]]
            if b.actor != p or b.eff != spots.MEASURED_TYPE[key]:
                ok = False
                continue
            v = committed_bb(seq, p, nh)
            w = pot_at_bb(seq, nh)
            if nh[0] == s:
                if put_same is not None and (put_same != v or pot_same != w):
                    ok = False
                put_same, pot_same = v, w
            else:
                if put_next is not None and (put_next != v or pot_next != w):
                    ok = False
                put_next, pot_next = v, w
    fpot: list = []
    for street, key in fcand:
        code, nh = spots.eval_faced(seq, p, hit, street, key)
        nf |= (code & 3) << (2 * k)
        k += 1
        fpot.append(pot_at_bb(seq, nh) if code & CASE and nh is not None else None)
    if k > 32 or not ok:
        return (s << 8 | i, a.eff | hero << 3, put, None, None, None, pot, None, None, None)
    return (s << 8 | i, a.eff | hero << 3, put, nf, put_same, put_next, pot, pot_same,
            pot_next, fpot or None)


def player_facts(parsed, seq, username: str, pre_opp: int, post_opp: int) -> list[tuple]:
    """The hp_row_facts rows (`FACT_COLUMNS` tuples) of `username` in this hand: one per
    `FACT_ROWS` row whose stored opportunity bit is set, then `FIRST_ROW` when the player has
    a first preflop decision. Each row's (code, hit) is the one `compute_h2n` found for its bit
    (`app.h2n.row_result`; the matcher runs again only when the sequence did not come from
    there). Records are memoised per (hit, case, street) and hit facts per (hit, side, street)
    (a player's rows share ~1.1 distinct hits per hand)."""
    p = seq.index.get(username)
    if p is None:
        return []
    compiled = _compiled()
    out: list[tuple] = []
    recs: dict = {}
    hfs: dict = {}
    cache: dict = {}
    memo: dict = {}     # record parts shared by this player's rows (record_at)
    for key, pre, bit, street, ctx in _ROW_PLANS:
        if not ((pre_opp if pre else post_opp) >> bit) & 1:
            continue
        d = compiled[key]
        r = row_result(seq, p, d)
        code, hit = r if r is not None else spots.evaluate_code(d, seq, p, cache)
        lo = hi = sc = so = None
        hf = (None,) * 10
        if code & OPP and hit is not None:
            case = bool(code & CASE)
            mk = (hit, case, street)
            r = recs.get(mk)
            if r is None:
                r = recs[mk] = _record(parsed, seq, p, username, case, hit, street, memo)
            lo, hi, sc, so = r
            hk = (hit, ctx.side, ctx.street) if ctx is not None else (hit, None)
            hf = hfs.get(hk)
            if hf is None:
                hf = hfs[hk] = hit_facts(seq, p, hit, ctx)
        else:
            lo = hi = 0     # no record: what the popup's replay gives (a failed replay)
        out.append((ROW_ID[key], code, lo, hi, sc, so, *hf))
    fam = start_family(seq, p)
    if fam is not None:
        h0 = (0, fam[1])
        sc, so = size_masks(hit_sizes(seq, h0, True, memo))
        hk = (h0, FIRST_CTX.side, FIRST_CTX.street)
        hf = hfs.get(hk)
        if hf is None:
            hf = hit_facts(seq, p, h0, FIRST_CTX)
        out.append((FIRST_ROW, OPP | CASE, None, None, sc, so, *hf))
    return out


def _record(parsed, seq, p: int, username: str, case: bool, hit, street: int,
            memo: dict) -> tuple:
    """(rec_lo, rec_hi, size_case, size_opp) of one (hit, case, street). A record that can't be
    built or packed is stored as 0 (the decode path's `_safe_pack` gives 0 too); one wider than
    128 bits as NULL (readers decode it)."""
    try:
        rec = record_at(parsed, seq, p, username, case, hit, street, memo=memo)
    except Exception:
        log.warning("popup record of hand %s failed", getattr(parsed, "hand_id", "?"),
                    exc_info=True)
        return 0, 0, None, None
    sc, so = size_masks(rec.sizes)
    try:
        v = _pack(rec)
    except ValueError:
        return 0, 0, sc, so
    if v >> 128:
        return None, None, sc, so
    return v & M64, v >> 64, sc, so


def hand_facts(parsed, seq, player_stats: dict) -> dict[str, list[tuple]]:
    """{username: hp_row_facts rows} of every player with known hole cards (empty when the
    sequence is missing). A failure leaves that player without rows (readers decode)."""
    out: dict[str, list[tuple]] = {}
    if seq is None:
        return out
    known = parsed.hero_cards or {}
    for name, cards in known.items():
        if not cards or not cards[0]:
            continue
        st = player_stats.get(name)
        if st is None or st.get("h2n_first") is None:   # the H2N layer failed for the hand
            continue
        try:
            out[name] = player_facts(parsed, seq, name, st.get("h2n_pre_opp") or 0,
                                     st.get("h2n_post_opp") or 0)
        except Exception:
            log.warning("stored facts of %s in hand %s failed", name,
                        getattr(parsed, "hand_id", "?"), exc_info=True)
    return out


__all__ = ["FACT_ROWS", "ROW_ID", "FIRST_ROW", "FACT_COLUMNS", "FIRST_CTX", "player_facts",
           "hand_facts", "hit_facts", "candidates"]
