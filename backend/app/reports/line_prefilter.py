"""SQL prefilter of a custom action line (`line` chain step), from stored per-hand facts.

A line is arbitrary matcher DSL (`app.h2n.matcher`), so its answer is not stored: the Reports
chain decodes the hand's action sequence and runs the matcher on it (`chain.evaluate_spot`).
Decoding is most of that cost (~13 µs per hand), and most hands cannot match a given line.
`line_prefilter(d, need_case)` derives from the compiled line a SQL condition over the reporting
player's `hand_players` row that every hand the line can match satisfies, so only those hands
are decoded. It is conservative by construction: it only states facts the matcher itself
requires, through stored columns computed from the same action sequence. Skipping a hand that
fails it cannot change a result (the line's code there is 0, or not a case where a case is
needed); tests/test_reports_line_prefilter.py checks it on generated and real lines.

What a line implies (`need_case`: the chain needs the line as a case, see `line_modes`):

1. Streets reached. Every street part needs the player to have a sequence on that street
   (`HandSeq.has_seq`: `evaluate_code` returns 0 otherwise). On the flop / turn / river that
   implies `saw_flop` / `saw_turn` / `saw_river`: both come from the same parsed actions (the
   player is seated and did not fold earlier; a street with actions has its board dealt), so
   ``hp.saw_<street> IS NOT FALSE``.
2. The player's own actions. A row matches only when each of its hero filter actions fits one
   of the player's actions on that street (the last one as a case, or, for an opportunity on
   the line's last street, as one of its `_alternatives`). Such an action has the filter's
   effective type and at least its required flags. Single-action General rows whose stored bit
   is exactly "the player has such an action" (`_SINGLE`) are then implied:
   - preflop V01 / V02 / V03 / P01 / P02 / P07 / P22 (definitions of one hero action, no
     position or amount): their `h2n_pre_case` bit when every possible hit fits one of the row's
     own actions, their `h2n_pre_opp` bit when every possible hit fits one of the row's actions
     or alternatives (the stored bits are `evaluate_code` of the definition, `app.h2n._pre_bits`);
   - postflop E rows (`E_<STREET>_B/R/C/BR/ANY`, `app.h2n._post_bits`: case = an own action of
     that effective type before `seq_end`, which is where the matcher looks too): their
     `h2n_post_case` bit. Postflop bits are only computed for players with a flop sequence, so
     they are used only when the line has a flop part.
3. The player's position. A hero filter action with ``pos=...`` fits only actions of a player
   in those H2N positions (`Act.pos` = `seq.pos[p]` = the stored `h2n_pos`), alternatives
   included: ``hp.h2n_pos IN (...)``.

4. The player's first preflop decision (`hand_players.h2n_first`: family, effective type,
   possible-types mask, `app.h2n.first.first_decision` = the player's first action on the
   preflop street, `seq.own[p][0][0]`). A preflop row fixes it when its first hero filter
   action `h` surely hits the player's first action, up to earlier own actions of known
   types D:
   - `h` has the `first` flag (or an alternative of it: they keep it). FIRST = no own non-fold
     action before on the street (`build_sequence`: `acted_mask` only takes non-folds), so
     every own action before the hit is a fold: D = {fold}.
   - the row's first filter action carries `open` (its opportunity alternatives: the
     "was possible" `P_OPEN`): preflop, no VPIP action (raw call / bet / raise) comes before
     the opening action, so every action before the row's start is a raw fold or check
     (effective type = raw type for those). From the start to the hit the scan skips only
     effective folds / checks, or other players' actions (`skipc` / `skipa`); the player's
     own actions never fit a villain filter action. D = {fold, check}.
   A `fr` start does not fix it (the player may limp before the first raise).
   Then the player's first action is the hit (type = the fit's type) or has a type in D. For
   the hit, its required flags give the family (`first.start_family`: `vs_raise` = an
   effective raise before it) and possible types (`first.possible_mask`, from the
   P_CHECK / P_CALL / P_RAISE flags), all from `build_sequence`'s flag rules:
   - a villain R filter action before `h` in the row, TB / P_TB (one effective raise
     before): `vs_raise`;
   - FR / P_FR / LIMP / P_LIMP (no raw raise before), OPEN / P_OPEN (no VPIP before): not
     `vs_raise`;
   - P_CHECK: not `open`; P_CALL, LIMP, P_LIMP (facing a bet): not `option`;
   - possible types: P_CHECK -> check, P_CALL / LIMP / P_LIMP -> call, P_RAISE and every flag
     set only when a raise is possible (FR, P_FR, LIMP, P_LIMP, TB, P_TB) and an effective
     raise itself -> raise.
   Term: ``type IN D OR (family, type) IN (...) AND mask has (...)``, OR-ed over the fits
   (the action, or for an opportunity each alternative). `h2n_first` 0 (no decision) has type
   0 = fold, which D always holds; NULL (not computed) never excludes.

A row's conditions are AND-ed, the OR-ed rows of a street part OR-ed, the parts AND-ed.
Hands whose H2N columns were never computed (an `apply_h2n` failure keeps the defaults:
`h2n_pos` NULL, bits 0, `h2n_first` NULL) are kept by ``hp.h2n_pos IS NULL OR ...``, because
the chain then replays them from `raw_text` and the bits say nothing. NULL bits or flags never
exclude a hand.

Not used (no stored fact says enough): other villain actions, amounts, binding (`V1`); the
`skipc` / `skipa` scan options only allow more matches (item 4 holds with them).
"""

from __future__ import annotations

from functools import lru_cache

from app.h2n.definitions import COMPILED
from app.h2n.first import FAMILY_CODE
from app.h2n.matcher import FilterAct, StatDef
from app.h2n.rows import ROWS
from app.h2n.sequence import (
    BET, CALL, CHECK, FIRST, FOLD, FR, LIMP, OPEN, P_BET, P_CALL, P_CHECK, P_FR, P_LIMP, P_OPEN,
    P_RAISE, P_TB, RAISE, STREET_NAMES, TB,
)

__all__ = ["line_prefilter", "line_modes", "line_key"]

_PRE, _PRE_OPP, _POST = 0, 1, 2
_COLUMNS = ("h2n_pre_case", "h2n_pre_opp", "h2n_post_case")


def _is_single(d: StatDef) -> bool:
    """One street, every row one hero action without position / amount conditions."""
    if d.builtin is not None or len(d.parts) != 1:
        return False
    for row in d.parts[0].rows:
        if len(row) != 1:
            return False
        f = row[0]
        if not f.hero or f.bound or f.pos is not None or f.lo is not None:
            return False
    return True


def _single_rows() -> list[tuple[int, int, int, tuple, tuple]]:
    """(street, mask kind, bit flag, case fits, opp fits) of every single-action General row.
    A fit is (effective type, required flags)."""
    out = []
    for key, d in COMPILED.items():
        slot = ROWS.get(key)
        if slot is None or not _is_single(d):
            continue
        part = d.parts[0]
        fits = tuple((row[0].typ, row[0].req) for row in part.rows)
        alts = tuple((a.typ, a.req) for al in part.alts for a in al)
        if slot.hits_only:
            # E rows are computed directly (case = an own action of these types); their opp bit
            # follows H2N's single-action rule, not the alternatives: use the case bit only.
            if part.street == 0 or any(req for _t, req in fits):
                continue
            out.append((part.street, _POST, slot.flag, fits, ()))
        elif slot.mask == "pre" and part.street == 0:
            out.append((0, _PRE, slot.flag, fits, fits + alts))
    return out


_SINGLE = _single_rows()


def _covered(hits: tuple, fits: tuple) -> bool:
    """Every possible hit (type, flags it surely has) fits one of `fits`."""
    return all(any(t == ft and (req & freq) == freq for ft, freq in fits) for t, req in hits)


def _bits(street: int, hits: tuple, post_ok: bool) -> list[int]:
    """[pre case, pre opp, post case] masks implied by a hero action that is one of `hits`."""
    m = [0, 0, 0]
    for s, kind, flag, fits, opp_fits in _SINGLE:
        if s != street:
            continue
        if _covered(hits, fits):
            if kind == _POST and not post_ok:
                continue
            m[kind] |= flag
        elif kind == _PRE and _covered(hits, opp_fits):
            m[_PRE_OPP] |= flag
    return m


def _row_terms(street: int, row: tuple[FilterAct, ...], alts: tuple[FilterAct, ...],
               opp: bool, post_ok: bool):
    """(bit masks, allowed positions or None, first-decision SQL or None) one row needs; None:
    the row can never match."""
    masks = [0, 0, 0]
    pos: frozenset | None = None
    for i, f in enumerate(row):
        if not f.hero:
            continue
        hits = ((f.typ, f.req),)
        if opp and i == len(row) - 1:
            hits += tuple((a.typ, a.req) for a in alts)
        for k, m in enumerate(_bits(street, hits, post_ok)):
            masks[k] |= m
        if f.pos is not None:   # alternatives keep the measured action's positions
            pos = f.pos if pos is None else pos & f.pos
    if pos is not None and not pos:
        return None
    first = _first_term(row, alts, opp) if street == 0 else None
    return masks, pos, first


# h2n_first families (first.FAMILY_CODE) and what a hit action's flags say about them
# (module docstring, item 4)
_VS_RAISE, _OPTION, _OPEN_FAM = FAMILY_CODE["vs_raise"], FAMILY_CODE["option"], FAMILY_CODE["open"]
_ALL_FAMS = frozenset((_VS_RAISE, _OPTION, _OPEN_FAM))
_NO_RAISE_BEFORE = FR | P_FR | LIMP | P_LIMP | OPEN | P_OPEN   # not vs_raise
_ONE_RAISE_BEFORE = TB | P_TB                                   # vs_raise
_FACING = P_CALL | LIMP | P_LIMP                                # not option
_RAISE_POSSIBLE = P_RAISE | FR | P_FR | LIMP | P_LIMP | TB | P_TB
# possible_mask bits a flag guarantees
_POSSIBLE = ((P_CHECK, 1 << CHECK), (_FACING, 1 << CALL), (P_BET, 1 << BET),
             (_RAISE_POSSIBLE, 1 << RAISE))


def _first_fit(typ: int, req: int, raise_before: bool) -> tuple[frozenset, int]:
    """(families, possible-types mask) the player's first decision has when it is this hit
    (an action of effective type `typ` with at least the flags `req`)."""
    fams = set(_ALL_FAMS)
    if raise_before or req & _ONE_RAISE_BEFORE:
        fams &= {_VS_RAISE}
    if req & _NO_RAISE_BEFORE:
        fams.discard(_VS_RAISE)
    if req & P_CHECK:
        fams.discard(_OPEN_FAM)
    if req & _FACING:
        fams.discard(_OPTION)
    mask = 1 << RAISE if typ == RAISE else 0      # an effective raise needs a raise possible
    for flags, bit in _POSSIBLE:
        if req & flags:
            mask |= bit
    return frozenset(fams), mask


def _first_term(row: tuple[FilterAct, ...], alts: tuple[FilterAct, ...], opp: bool) -> str | None:
    """SQL over `hp.h2n_first` that holds when this preflop row hits (module docstring, item 4);
    None when the row does not fix the player's first decision."""
    k = next((i for i, f in enumerate(row) if f.hero), None)
    if k is None:
        return None
    h = row[k]
    fits = [h] + (list(alts) if opp and k == len(row) - 1 else [])
    raise_before = any(f.typ == RAISE for f in row[:k])     # villain filter actions only
    # earlier own action types the player may have (D), per fit; None: not fixed
    terms = []
    for f in fits:
        start = f if k == 0 else row[0]
        if f.req & FIRST:
            d = (FOLD,)
        elif start.req & (OPEN | P_OPEN):
            d = (FOLD, CHECK)
        else:
            return None
        fams, mask = _first_fit(f.typ, f.req, raise_before)
        terms.append((d, f.typ, fams, mask))
    # type IN D (every fit) OR one of the fits as the first decision
    d_all = sorted(set().union(*(set(t[0]) for t in terms)))
    ors = [f"((hp.h2n_first >> 2) & 7) IN ({', '.join(map(str, d_all))})"]
    seen = set()
    for _d, typ, fams, mask in terms:
        if typ in d_all or not fams:
            continue
        key = (typ, fams, mask)
        if key in seen:
            continue
        seen.add(key)
        vals = ", ".join(str(fam | typ << 2) for fam in sorted(fams))
        cond = f"(hp.h2n_first & 31) IN ({vals})"
        if mask:
            cond += f" AND (hp.h2n_first & {mask << 5}) = {mask << 5}"
        ors.append(f"({cond})")
    return f"COALESCE({' OR '.join(ors)}, TRUE)"


_POS_ORDER = ("EP", "MP", "CO", "BTN", "SB", "BB")


def _row_sql(masks: list[int], pos: frozenset | None, first: str | None) -> str | None:
    terms = []
    for col, m in zip(_COLUMNS, masks):
        if m:
            terms.append(f"COALESCE((hp.{col} & {m}) = {m}, TRUE)")
    if pos is not None:
        names = ", ".join(f"'{p}'" for p in _POS_ORDER if p in pos)
        terms.append(f"hp.h2n_pos IN ({names})")
    if first is not None:
        terms.append(first)
    return " AND ".join(terms) if terms else None


@lru_cache(maxsize=1024)
def _prefilter(d: StatDef, need_case: bool) -> str:
    streets = {part.street for part in d.parts}
    post_ok = 1 in streets   # postflop bits exist only for players with a flop sequence
    parts_sql = []
    for n, part in enumerate(d.parts):
        opp = not need_case and n == len(d.parts) - 1
        rows = []
        unconstrained = False
        for row, alts in zip(part.rows, part.alts):
            terms = _row_terms(part.street, row, alts, opp, post_ok)
            if terms is None:
                continue                      # this row can never match
            sql = _row_sql(*terms)
            if sql is None:
                unconstrained = True
                break
            rows.append(sql)
        if unconstrained:
            continue
        if not rows:
            return "FALSE"
        parts_sql.append(rows[0] if len(rows) == 1 else "(" + " OR ".join(f"({r})" for r in rows) + ")")
    out = [f"hp.saw_{STREET_NAMES[s]} IS NOT FALSE" for s in sorted(streets) if s > 0]
    if parts_sql:
        out.append("(hp.h2n_pos IS NULL OR (" + " AND ".join(parts_sql) + "))")
    return " AND ".join(out)


def line_prefilter(d: StatDef, need_case: bool) -> str:
    """SQL condition over `hp` (the reporting player's `hand_players` row) that every hand
    where line `d` is an opportunity (`need_case` False) or a case (True) satisfies; "" when
    nothing is implied. Module docstring."""
    return "" if d.builtin is not None else _prefilter(d, need_case)


def line_modes(chain) -> list[tuple[int, bool]]:
    """(index in `chain`, need_case) of every line step: what `chain.evaluate_spot` needs of it.

    A line that sets the hit point (no row / line / next / faced step before it) decides the
    code: a case only when a later row / line / next / faced step follows (they need a case
    before them; a betsize step keeps an opportunity). A line after a hit-moving step only
    filters and must be a case."""
    moving = ("row", "line", "next", "faced")
    out = []
    seen_moving = False
    for i, st in enumerate(chain):
        k = st.k
        if k == "line":
            later = any(s.k in moving for s in chain[i + 1:])
            out.append((i, seen_moving or later))
        if k in moving:
            seen_moving = True
    return out


def line_key(d: StatDef) -> tuple:
    """Canonical form of a compiled line: equal for notations that differ only in spacing,
    flag order or repeated flags (the matcher sees the same filter actions)."""
    if d.builtin is not None:
        return (d.text,)
    return tuple(
        (part.street, tuple(
            tuple((f.hero, f.typ, f.req, None if f.pos is None else tuple(sorted(f.pos)),
                   f.lo, f.hi, f.bound, f.skip) for f in row)
            for row in part.rows))
        for part in d.parts)
