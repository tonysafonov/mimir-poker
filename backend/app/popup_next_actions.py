"""The stat popup's Next Actions rows: what answered the measured action.

A row is (street, action type, side): the player's own rows or the villains'. For one case,
`next_action_rows` (contract name `increments`) lists the rows the answering action R counts and
the player's next decision after R. `pack` / `unpack` are a compact in-memory cache form.

What a case counts, in our words:

- R counts one row per type open at R, on R's side: a case for the type R was written as, an
  opportunity for every other open type.
- After a call of the player's that closed its street, when R is on the next street:
  - if the player opened that street himself, his opening counts as one "Hero Bet" row (a case
    when he bet, an opportunity when he checked). When he bet, that bet is R and this row is
    all the case counts. When he checked, the row joins R's rows.

The response and the following decision use the same rules as the stat summary.
See docs/specs/ACTION-CONTINUATIONS.md.
"""

from __future__ import annotations

from typing import NamedTuple

from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE, Act, HandSeq
from app.popup_flow import _Flat, _possible

_TYPES = (FOLD, CHECK, CALL, BET, RAISE)          # the type constants of app.h2n.sequence
_STREET_TITLES = ("Preflop", "Flop", "Turn", "River")
_ROW_NAMES: dict[int, tuple[str, str]] = {         # type -> (player's row, villains' row)
    FOLD: ("Hero Fold", "All Villains Fold"),
    CALL: ("Hero Call", "Villain Call"),
    RAISE: ("Hero Raise", "Villain Raise"),
    CHECK: ("Hero Check", "All Villains Check"),
    BET: ("Hero Bet", "Villain Bet"),
}


# ── row identifiers ────────────────────────────────────────────────────────
# Keys only, our numbering: side first, then street, then the type constant:
#     id = 1 + 20 * side + 5 * street + type      (side 0 = the player, 1 = the villains)
# Ids are 1..40 (0 names no row). Sorting ids is not a display order: see `display_key`.

def row_id(street: int, typ: int, villain: bool) -> int:
    """The id of a row; KeyError for an unknown type or a street outside 0..3."""
    if street not in range(4):
        raise KeyError(street)
    if typ not in _TYPES:
        raise KeyError(typ)
    return 1 + 20 * (1 if villain else 0) + 5 * street + typ


_PARTS: dict[int, tuple[int, int, bool]] = {
    row_id(s, t, v): (s, t, v) for v in (False, True) for s in range(4) for t in _TYPES}


def row_parts(rid: int) -> tuple[int, int, bool]:
    """(street, type, villain) of a row id; KeyError for an id that names no row."""
    return _PARTS[rid]


def row_label(rid: int) -> str:
    """"<Street>: <row name>"; KeyError for an id that names no row."""
    street, typ, villain = _PARTS[rid]
    return f"{_STREET_TITLES[street]}: {_ROW_NAMES[typ][villain]}"


# Listing order of the types within one street and side (the order the Next Actions block
# has always shown).
_LISTING_RANK = {FOLD: 0, CALL: 1, RAISE: 2, CHECK: 3, BET: 4}


def display_key(rid: int) -> tuple[int, int, int]:
    """The listing order of the Next Actions block: by street, the player's rows before the
    villains', then fold, call, raise, check, bet."""
    street, typ, villain = _PARTS[rid]
    return street, int(villain), _LISTING_RANK[typ]


# ── what a case counts ─────────────────────────────────────────────────────

# Order of the rows inside one case's result: fold, call, bet, check, raise, with the player's
# opening row right after the bet row (the order the recorded test outputs use).
_RESULT_RANK = {FOLD: 0, CALL: 1, BET: 2, CHECK: 4, RAISE: 5}
_OPENING_RANK = 3


class _Row(NamedTuple):
    rank: int
    typ: int
    villain: bool
    case: bool


def _rows_of_answer(ra: Act, p: int) -> list[_Row]:
    """One row per type open at R on R's side; the type R was written as is the case."""
    side = ra.actor != p
    open_ = _possible(ra)
    return [_Row(_RESULT_RANK[t], t, side, t == ra.raw) for t in _TYPES if open_ >> t & 1]


def _counted_rows(f: _Flat, m: int, r: int, p: int) -> list[_Row]:
    """The rows the case measured at `m` counts, R being the action at `r` (module docstring)."""
    ma, ra = f.acts[m], f.acts[r]
    rows = _rows_of_answer(ra, p)
    if not (ma.eff == CALL and ma.actor == p and ra.street > ma.street):
        return rows
    opener = f.acts[f.live_after[m]]           # the first live action of the new street
    if opener.actor == p:
        opening = _Row(_OPENING_RANK, BET, False, opener.eff == BET)
        return [opening] if opener.eff == BET else rows + [opening]
    return rows


def next_action_rows(seq: HandSeq, p: int, hit: tuple[int, int], flat: _Flat | None = None
                     ) -> tuple[tuple[tuple[int, bool], ...], tuple[int, int] | None]:
    """(rows, player's next decision) of the case of player `p` measured at `hit`."""
    f = flat if flat is not None else _Flat(seq)
    m = f.gidx[hit]
    r = f.answer(m, p)
    if r is None:
        return (), None
    rows = sorted(_counted_rows(f, m, r, p))
    if not rows:
        return (), None
    street = f.acts[r].street
    return (tuple((row_id(street, row.typ, row.villain), row.case) for row in rows),
            f.after_answer(r, p))


increments = next_action_rows     # contract name


# ── cache form ───────────────────────────────────────────────
# One int: the lowest 8 bits hold the decision (`_code_next` form, 0 = None), then each row
# as a 9-bit digit (id, then the case flag at the top), led by a set bit that marks the end.

_DIGIT = 9


def pack(rows: tuple[tuple[int, bool], ...], nxt: tuple[int, int] | None) -> int:
    """Rows and decision as one int; 0 for no rows."""
    if not rows:
        return 0
    v = 1
    for rid, is_case in reversed(rows):
        v = v << _DIGIT | (rid & 0xFF) | (256 if is_case else 0)
    code = 0 if nxt is None else 1 + (nxt[0] << 5 | nxt[1])
    return v << 8 | code


def unpack(v: int) -> tuple[tuple[tuple[int, bool], ...], tuple[int, int] | None]:
    """Inverse of `pack`."""
    if v == 0:
        return (), None
    code = v & 0xFF
    nxt = None if code == 0 else ((code - 1) >> 5, (code - 1) & 31)
    v >>= 8
    rows = []
    while v > 1:
        digit = v & 0x1FF
        rows.append((digit & 0xFF, bool(digit >> 8)))
        v >>= _DIGIT
    return tuple(rows), nxt
