"""Vs-user (vs-hero) counters of an opponent's General cells, per hand and player.

H2N-COMPATIBLE-STATS.md 3.5: an opponent's opportunity of an action row is "vs user" when
the measured action is not the user's, the user is still in the hand, and the user is either
the only opponent left or has VPIP'd on that street before the action. `is_vs_user` is that
rule; the General API (app/api/general.py) uses it when it replays a hand from `raw_text`.

The import stores the answer instead (CONTRACT.md, `h2n_vs_*`): for every player p of a hand
it picks one reference player u among the players with known hole cards (the hero of the
history; see `vs_reference`) and writes, per row of `VS_ROWS`, whether p's opportunity / case
of that row is vs u, plus u's seat. The hero is not baked in: a reader uses the stored bits
only when u's seat is the seat of the workspace's active hero in that hand, and replays the
other hands.

Pure module (no app.db / FastAPI): it runs in the import workers.
"""

from __future__ import annotations

from app.h2n.definitions import COMPILED
from app.h2n.matcher import CASE, OPP, evaluate_code
from app.h2n.rows import ROWS
from app.h2n.sequence import FOLD, VPIP, HandSeq

__all__ = ["VS_ROWS", "VS_BIT", "is_vs_user", "active_names", "vs_reference", "pre_hits",
           "vs_masks", "vs_columns"]

# Bit order of h2n_vs_opp / h2n_vs_case: the action rows of the General screen (every
# `general_cells.ActionCell` row; tests/test_general_vs_stored.py checks the set). Append
# only, never renumber; a new row needs a STAT_VERSION bump. Bits 0..62 (bit 63 stays clear,
# as for the other masks).
VS_ROWS: tuple[str, ...] = (
    "C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C12",
    "C13", "C14", "M01", "M02", "M03", "M04", "M05", "N01", "N02", "N03", "N04",
    "V01", "V02", "P01", "P02", "P03", "P04", "P05", "P06", "P07", "P08", "P09", "P10",
    "P11", "P12", "P13", "P14", "P15", "P16", "P17", "P18", "P19", "P20", "P21", "P22",
    "P23", "P24", "P25F", "P25C", "P25R", "P26F", "P26C", "P26R",
    "C15",
)
assert len(VS_ROWS) <= 63 and len(set(VS_ROWS)) == len(VS_ROWS)
VS_BIT: dict[str, int] = {k: i for i, k in enumerate(VS_ROWS)}

# (vs bit, definition, row flag in its opportunity mask): preflop rows (every part preflop,
# bit in h2n_pre_opp) and postflop rows (bit in h2n_post_opp).
_PRE_PLANS = tuple((1 << VS_BIT[k], COMPILED[k], ROWS[k].flag) for k in VS_ROWS
                   if ROWS[k].mask == "pre")
_POST_PLANS = tuple((1 << VS_BIT[k], COMPILED[k], ROWS[k].flag) for k in VS_ROWS
                    if ROWS[k].mask != "pre")
assert all(pt.street == 0 for _, d, _ in _PRE_PLANS for pt in d.parts)


def is_vs_user(parsed_active: set[str], seq: HandSeq, hit: tuple[int, int], user: int,
               actor: int) -> bool:
    """H2N-COMPATIBLE-STATS.md 3.5: the hit action is not the user's, the user is
    still in the hand, and either he is the only opponent left or he has
    VPIP'd on this street before the action."""
    street, idx = hit
    if actor == user:
        return False
    acts = seq.streets[street]
    folded: set[int] = set()
    for p in range(len(seq.names)):
        fs = seq.fold_street[p]
        if 0 <= fs < street:
            folded.add(p)
    for a in acts[:idx]:
        if a.raw == FOLD or a.eff == FOLD:
            folded.add(a.actor)
    if user in folded:
        return False
    left = [p for p, nm in enumerate(seq.names)
            if p != actor and p not in folded and nm in parsed_active]
    if user not in left:
        return False
    if len(left) == 1:
        return True
    return any(a.actor == user and a.flags & VPIP for a in acts[:idx])


def active_names(parsed) -> set[str]:
    """Players with an action line or known hole cards (`is_vs_user`'s `parsed_active`)."""
    active = {a["username"] for street in parsed.actions_by_street.values() for a in street}
    active.update(parsed.hero_cards)
    return active


def vs_reference(seq: HandSeq, known, p: int) -> int | None:
    """Player index the vs bits of player p are stored against, or None.

    The first player other than p in `known` (the parser's `hero_cards`, in insertion order)
    who is in the sequence. The parsers fill `hero_cards` in text order, so the dealt-to
    player (the hero of the history) comes before players whose cards were shown at the
    showdown: for every other player of a hero's own history the reference is that hero.
    Only a choice of what to precompute: a reader whose hero is not the reference player
    of a row replays that hand, so any choice gives the same numbers."""
    me = seq.names[p]
    index = seq.index
    for name in known:
        if name != me:
            q = index.get(name)
            if q is not None:
                return q
    return None


def pre_hits(seq: HandSeq, p: int, pre_opp: int) -> tuple[tuple[int, int, tuple], ...]:
    """(vs bit, matcher code, hit) of p's preflop rows with an opportunity.

    Like the stored preflop masks, a function of the hand's preflop signature only
    (`app.h2n.preflop_signature`), so compute_h2n memoises it per shape."""
    out = []
    for bit, d, flag in _PRE_PLANS:
        if pre_opp & flag:
            code, hit = evaluate_code(d, seq, p)
            if code & OPP and hit is not None:
                out.append((bit, code, hit))
    return tuple(out)


def vs_masks(seq: HandSeq, active: set[str], p: int, u: int, pre_opp: int, post_opp: int,
             pre: tuple | None = None) -> tuple[int, int]:
    """(opp, case) vs-user masks of player p against player u (bit = VS_ROWS index).

    `pre_opp` / `post_opp`: p's stored opportunity masks; `pre`: `pre_hits(seq, p, pre_opp)`
    when already known. Only rows with the opportunity bit are evaluated: that bit is exactly
    `gate` plus a non-zero matcher code, which the replay requires too (equality with the
    replay is tested on the bench fixture, tests/test_general_vs_stored.py)."""
    if pre is None:
        pre = pre_hits(seq, p, pre_opp) if pre_opp else ()
    hits = list(pre)
    if post_opp:
        cache: dict = {}
        for bit, d, flag in _POST_PLANS:
            if post_opp & flag:
                code, hit = evaluate_code(d, seq, p, cache)
                if code & OPP and hit is not None:
                    hits.append((bit, code, hit))
    opp = case = 0
    vs: dict = {}   # rows share hit points: one is_vs_user per distinct hit
    for bit, code, hit in hits:
        ok = vs.get(hit)
        if ok is None:
            ok = vs[hit] = is_vs_user(active, seq, hit, u, p)
        if ok:
            opp |= bit
            if code & CASE:
                case |= bit
    return opp, case


def vs_columns(parsed, seq: HandSeq, masks, pre_memo: list | None = None,
               ) -> list[tuple[int, int, int | None]]:
    """(h2n_vs_opp, h2n_vs_case, h2n_vs_seat) per player index of `seq`.

    `masks[p]` = (pre_opp, post_opp) of player p. `pre_memo`: per player `pre_hits` (None =
    not computed yet; filled here), shared by hands with the same preflop signature. Players
    without a reference player get (0, 0, None): readers replay their hands."""
    known = parsed.hero_cards or {}
    n = len(seq.names)
    if not known:
        return [(0, 0, None)] * n
    seat_of = {s["username"]: s["seat"] for s in parsed.seats}
    if len(set(seat_of.values())) != len(parsed.seats):
        # a seat must name one player (readers match it against their hero's seat)
        return [(0, 0, None)] * n
    active = None
    out = []
    for p in range(n):
        u = vs_reference(seq, known, p)
        seat = seat_of.get(seq.names[u]) if u is not None else None
        if seat is None:
            out.append((0, 0, None))
            continue
        pre_opp, post_opp = masks[p]
        if pre_opp or post_opp:
            if active is None:
                active = active_names(parsed)
            pre = None
            if pre_memo is not None:
                pre = pre_memo[p]
                if pre is None:
                    pre = pre_memo[p] = pre_hits(seq, p, pre_opp)
            opp, case = vs_masks(seq, active, p, u, pre_opp, post_opp, pre)
        else:
            opp = case = 0
        out.append((opp, case, seat))
    return out
