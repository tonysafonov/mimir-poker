"""H2N (Hand2Note 4.1) compatible per-player columns.

`apply_h2n(parsed, player_stats)` is called once at the end of
`app.stat_flags.compute_stat_flags`. It adds the columns listed in
`app.h2n.columns.H2N_COLUMNS` to every player's flag dict, in place:

- `h2n_pos`: H2N column group (sequence.h2n_positions);
- `h2n_{pre,post}_{opp,case}`: one bit per matcher row (rows.py bit layout,
  definitions.py rows, matcher.py rules, sequence.py action annotations);
- `is_winner`: results.winners;
- `hv_*`: hand-value categories from `app.hand_value.apply_hand_values`
  (flop / turn / river category index, -1 = Other, NULL = not classified);
- `h2n_valid`: FALSE when the rules refuse the hand (`hand_rejection`) or
  we could not validate it. The General screen leaves such hands out.
- `h2n_seq`: the hand's sequence (app.h2n.seqcodec) in one player's row, for
  the stat popup;
- `h2n_vs_{opp,case,seat}`: vs-user bits of the General action rows against
  the hand's known-cards player (app.h2n.vs_user), for opponents' General;
- `line_{preflop,flop,turn,river}`: every seat's canonical street lines (app.h2n.lines), for
  the spot map's line levels.

Contract: CONTRACT.md in this package.

Do not import app.stat_flags or app.db from this package (circular import).
"""

from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING

from app.hand_value import apply_hand_values
from app.money import h2n_blinds_rejection
from app.h2n.columns import H2N_DEFAULTS
from app.h2n.spot_facts import pot_values, start_value
from app.h2n.definitions import COMPILED, MATCHED_KEYS
from app.h2n.first import allin_street, first_decision, report_aggression, start_family
from app.h2n.lines import dealt_streets, hand_lines
from app.h2n.matcher import (
    AMOUNT_EPS, CASE, evaluate_code, evaluate_rest, first_part_binds, gate,
)
from app.h2n.results import winners
from app.h2n.rows import ROWS
from app.h2n.seqcodec import encode_sequence
from app.h2n.vs_user import vs_columns
from app.h2n.sequence import (
    ACTION_POSSIBLE, BET, CALL, FR, OPEN, P_BET, P_CALL, P_RAISE, RAISE, HandSeq, build_sequence,
)

if TYPE_CHECKING:
    from app.parsers.common import ParsedHand

__all__ = ["apply_h2n", "compute_h2n", "compute_player_bits", "hand_rejection", "row_result"]

log = logging.getLogger(__name__)


def _plans(keys):
    return tuple((COMPILED[k], ROWS[k].mask == "pre", ROWS[k].flag) for k in keys)


# Definitions that only look at preflop, the postflop ones whose first part is preflop, and
# the postflop ones without a preflop part (the Reports' 2nd / 3rd Barrel rows).
_PRE_PLANS = _plans(k for k in MATCHED_KEYS if all(pt.street == 0 for pt in COMPILED[k].parts))
_POST_PLANS = _plans(k for k in MATCHED_KEYS
                     if COMPILED[k].street > 0 and COMPILED[k].parts[0].street == 0)
_FLOP_PLANS = _plans(k for k in MATCHED_KEYS if COMPILED[k].parts[0].street > 0)
assert len(_PRE_PLANS) + len(_POST_PLANS) + len(_FLOP_PLANS) == len(MATCHED_KEYS)
# Postflop definitions with a preflop part: those sharing that part are grouped so it is
# matched once per player (see _post_candidates). The others are matched in _post_bits
# (their result depends on more than the preflop shape).
assert all(len(d.parts) > 1 and d.parts[0].street == 0 for d, _, _ in _POST_PLANS)
assert all(not is_pre for _, is_pre, _ in _FLOP_PLANS)
_POST_GROUPS: tuple[tuple[object, tuple], ...] = tuple(
    (d0, tuple(pl for pl in _POST_PLANS if pl[0].parts[0].key == key))
    for key, d0 in {pl[0].parts[0].key: pl[0] for pl in _POST_PLANS}.items()
)

_E_FLAGS = tuple(
    (street, ROWS[f"E_{name}_ANY"].flag, ROWS[f"E_{name}_B"].flag, ROWS[f"E_{name}_R"].flag,
     ROWS[f"E_{name}_C"].flag, ROWS[f"E_{name}_BR"].flag)
    for street, name in ((1, "FLOP"), (2, "TURN"), (3, "RIVER"))
)

# Preflop results only depend on the preflop action list (actors, effective
# types, the flags the definitions test, and on which side of each amount
# filter an amount falls), the column groups and who has a preflop sequence.
# Real hands repeat these shapes a lot (under 1k distinct shapes per 20k 6-max
# hands), so preflop results are memoised per shape: the preflop masks of
# every player, and the preflop parts of the postflop definitions.
# (preflop masks per player, postflop candidates per player, vs-user preflop hits per
# player (app.h2n.vs_user.pre_hits)); the lists are filled lazily.
_SHAPES: dict[tuple, tuple[tuple[tuple[int, int], ...], list[tuple | None], list[tuple | None]]] = {}
_SHAPES_LIMIT = 100_000


def _preflop_inputs() -> tuple[int, dict[int, tuple], dict[int, tuple]]:
    """What the preflop parts of the definitions read from an action.

    (flag mask, {effective type: amount ranges}, {effective type: possible
    call ranges}); ranges are the inclusive (lo, hi) bb filters of filter
    actions (amount) and of opportunity alternatives (call amount).
    """
    # Named preflop rules also read limp, raise rights and reopening flags.
    from app.h2n.sequence import LIMP, P_LIMP, NO_REOPEN, FIRST, P_CHECK
    mask = FR | OPEN | LIMP | P_LIMP | NO_REOPEN | P_CALL | FIRST | P_RAISE | P_CHECK
    amounts: dict[int, set] = {}
    calls: dict[int, set] = {}
    for d in COMPILED.values():
        mask |= d.anchor_req
        for part in d.parts:
            if part.street != 0:
                continue
            last = part is d.parts[-1]   # alternatives only matter on the last part
            for row, alts in zip(part.rows, part.alts):
                for f in row + alts if last else row:
                    mask |= f.req
                    if f.lo is not None:
                        amounts.setdefault(f.typ, set()).add((f.lo, f.hi))
                    if f.call_lo is not None:
                        calls.setdefault(f.typ, set()).add((f.call_lo, f.call_hi))
    return (mask, {t: tuple(sorted(r)) for t, r in amounts.items()},
            {t: tuple(sorted(r)) for t, r in calls.items()})


_PRE_MASK, _PRE_AMOUNTS, _PRE_CALLS = _preflop_inputs()


def _amount_key(a) -> tuple | int:
    """Which amount / call-amount filters the action passes (0: none apply)."""
    eff = a.eff
    ranges = _PRE_AMOUNTS.get(eff)
    calls = _PRE_CALLS.get(eff)
    if ranges is None and calls is None:
        return 0
    key = []
    if ranges:
        amt = a.amt_bb
        key.extend(lo - AMOUNT_EPS <= amt <= hi + AMOUNT_EPS for lo, hi in ranges)
    if calls:
        amt = a.to_call_bb if a.to_call_bb < a.stack_left_bb else a.stack_left_bb
        key.extend(lo - AMOUNT_EPS <= amt <= hi + AMOUNT_EPS for lo, hi in calls)
    return tuple(key)


def preflop_signature(seq: HandSeq) -> tuple:
    mask = _PRE_MASK
    return (
        tuple(seq.pos),
        tuple((a.actor, a.eff, a.flags & mask, _amount_key(a)) for a in seq.streets[0]),
        tuple(h[0] for h in seq.has_seq),
    )


_PRE_INDEX = {pl[0]: j for j, pl in enumerate(_PRE_PLANS)}


def _pre_bits(seq: HandSeq, p: int) -> tuple[int, int, bytes | None]:
    """(opp mask, case mask, matcher results) of the preflop-only rows for player p. The
    results (`row_result`) are two bytes per `_PRE_PLANS` row: the code, then the hit's
    action index + 1 (0: no hit); None when an index does not fit a byte."""
    opp = case = 0
    res = bytearray(2 * len(_PRE_PLANS))
    ok = True
    for j, (d, _is_pre, flag) in enumerate(_PRE_PLANS):
        if gate(d, seq, p):
            code, hit = evaluate_code(d, seq, p)
            if code:
                opp |= flag
                if code & CASE:
                    case |= flag
                res[2 * j] = code
                if hit is not None:
                    if hit[1] >= 255:
                        ok = False
                    else:
                        res[2 * j + 1] = hit[1] + 1
    return opp, case, bytes(res) if ok else None


def _post_candidates(seq: HandSeq, p: int) -> tuple:
    """Postflop plans whose preflop part matches for player p, each with the
    villain bindings that part leaves: (def, is_pre, flag, binds).

    Depends on the preflop shape only, so compute_h2n memoises it per shape.
    """
    out = []
    for d0, plans in _POST_GROUPS:
        binds = first_part_binds(d0, seq, p)
        if binds:
            out.extend((d, is_pre, flag, binds) for d, is_pre, flag in plans)
    return tuple(out)


def _post_bits(seq: HandSeq, p: int, cands: tuple | None,
               results: dict | None = None) -> tuple[int, int, int, int]:
    """(pre_opp, pre_case, post_opp, post_case) contributions of the postflop plans.

    `cands`: `_post_candidates(seq, p)` (computed here when None). `results`: when given,
    gets {definition: (code, hit)} of every plan with an opportunity (`row_result`).
    """
    if cands is None:
        cands = _post_candidates(seq, p)
    pre_opp = pre_case = opp = case = 0
    cache: dict = {}
    for d, is_pre, flag, binds in cands:
        if not gate(d, seq, p):
            continue
        code, hit = evaluate_rest(d, seq, p, binds, cache)
        if code:
            if results is not None:
                results[d] = (code, hit)
            if is_pre:
                pre_opp |= flag
                if code & CASE:
                    pre_case |= flag
            else:
                opp |= flag
                if code & CASE:
                    case |= flag
    # Postflop definitions without a preflop part
    for d, _is_pre, flag in _FLOP_PLANS:
        if not gate(d, seq, p):
            continue
        code, hit = evaluate_code(d, seq, p, cache)
        if code:
            if results is not None:
                results[d] = (code, hit)
            opp |= flag
            if code & CASE:
                case |= flag
    # Per-street single-action E rows (Bet / Raise / Call / Bet or Raise / Any
    # action X). Use the same legal decisions as the single-step matcher.
    for street, f_any, f_b, f_r, f_c, f_br in _E_FLAGS:
        own = seq.own[p][street]
        if not own or not seq.has_seq[p][street]:
            continue
        acts = seq.streets[street]
        end = seq.seq_end[p][street]
        for i in own:
            if i >= end:
                break
            a = acts[i]
            if not a.flags & ACTION_POSSIBLE[a.eff]:
                continue
            opp |= f_any
            case |= f_any
            if a.flags & P_BET:
                opp |= f_b | f_br
            if a.flags & P_RAISE:
                opp |= f_r | f_br
            if a.flags & P_CALL:
                opp |= f_c
            if a.eff == BET:
                case |= f_b | f_br
            elif a.eff == RAISE:
                case |= f_r | f_br
            elif a.eff == CALL:
                case |= f_c
    return pre_opp, pre_case, opp, case


def row_result(seq: HandSeq, p: int, d) -> tuple[int, tuple[int, int] | None] | None:
    """`evaluate_code(d, seq, p)` of a General row definition `d` as `compute_h2n` already
    found it for player p (players with known hole cards), or None when it was not kept: the
    caller evaluates. The import's stored facts (app/hand_facts.py) read their rows' (code,
    hit) here instead of running the matcher again. Same values: the preflop-only rows come
    from the same `evaluate_code` (memoised per preflop shape like the bits: the matcher reads
    nothing outside `preflop_signature`, so a shape's hits are its hands' hits), the others
    from `evaluate_rest`, which equals `evaluate_code`."""
    rr = seq.row_results
    ent = rr.get(p) if rr else None
    if ent is None:
        return None
    j = _PRE_INDEX.get(d)
    if j is None:
        r = ent[1].get(d)
        return r      # None: no opportunity found there, or a row not evaluated: re-evaluate
    pre_res = ent[0]
    if pre_res is None:
        return None
    code = pre_res[2 * j]
    if not code:
        return None
    i = pre_res[2 * j + 1]
    return code, ((0, i - 1) if i else None)


def compute_player_bits(seq: HandSeq, p: int) -> tuple[int, int, int, int]:
    """(pre_opp, pre_case, post_opp, post_case) for player index p (no caching)."""
    pre_opp, pre_case, _res = _pre_bits(seq, p)
    if seq.has_seq[p][1]:
        a, b, post_opp, post_case = _post_bits(seq, p, None)
        return pre_opp | a, pre_case | b, post_opp, post_case
    return pre_opp, pre_case, 0, 0


_SITE_GG = 1
_RE_GG_UNKNOWN_ACTION = re.compile(r"^[^\n:]+: Bet & Muck", re.M)


_COLLECTED_TOKEN = " collected $"
_AMOUNT_CHARS = frozenset("0123456789.")


def _collected_bound(parsed: ParsedHand) -> float:
    """Cheap upper bound of `app.money.collected_total(parsed)`.

    That total is the sum of the GG body lines "<name> collected $X from pot"
    (or the parser's collected amounts when there are none). Summing every
    " collected $X" between the hole cards and the summary, and taking the
    max with the parser's amounts, can only be larger, so a hand whose bound
    is not above what was paid in needs no money replay. Returns +inf when
    the text cannot be read this way (the exact check then decides).
    """
    parser_total = float(sum(parsed.collected.values()))
    if parsed.site_id != _SITE_GG:
        return parser_total
    text = parsed.raw_text or ""
    i_hole = text.find("*** HOLE CARDS ***")
    if i_hole < 0:
        i_hole = 0
    end = text.find("*** SUMMARY ***")
    if end < 0:
        end = len(text)
    body = 0.0
    tok = _COLLECTED_TOKEN
    chars = _AMOUNT_CHARS
    i = text.find(tok, i_hole, end)
    while i >= 0:
        j = k = i + len(tok)
        while k < end and text[k] in chars:
            k += 1
        try:
            body += float(text[j:k])
        except ValueError:
            return float("inf")
        i = text.find(tok, k, end)
    return body if body > parser_total else parser_total


def hand_rejection(parsed: ParsedHand, seq: HandSeq | None = None) -> str | None:
    """Why H2N would refuse to import this hand, or None.

    Hand2Note 4.1.261 refuses a hand whose amounts do not add up
    (docs/specs/H2N-COMPATIBLE-STATS.md 2.1). For GG
    hands: an action line Hand2Note does not recognise ("Bet & Muck"), and for GG cash
    hands header blinds and blind posts it can't turn into a valid blind pair
    (`app.money.h2n_blinds_rejection`) and the amount checks of `build_sequence`
    (`app.h2n.sequence._gg_cash_reading`: a raise below the amount to call or the
    minimum raise, a call that is not the amount to call, a bet below the main
    blind, an action that puts in nothing; `build_sequence`: a raise line read as a
    call that makes Hand2Note leave the hand out of every stat, the "split raise").
    GG tournament hands keep the earlier sequence checks (a raise not above the bet,
    a call that is not the amount to call). For every room: a pot that pays out more
    than was put into it (negative pot rake).

    The GG checks are verified against Hand2Note itself on GG cash hands only; the
    pot check applies to every room.
    """
    if parsed.site_id == _SITE_GG:
        text = parsed.raw_text or ""
        if "Bet & Muck" in text and _RE_GG_UNKNOWN_ACTION.search(text):
            return "unknown GG action line (Bet & Muck)"
        why = h2n_blinds_rejection(parsed)
        if why:
            return why
        if seq is None:
            seq = build_sequence(parsed)
        if seq.reject:
            return seq.reject
    # Cheap necessary condition first: more collected than put in (net of
    # uncalled bets). Rare, so the money rules only run for a few hands.
    if seq is None:
        seq = build_sequence(parsed)
    paid_in = seq.pot_total - float(sum(parsed.uncalled_returns.values()))   # cash drop included
    if _collected_bound(parsed) <= paid_in + 0.005 - 1e-9:
        return None
    from app.money import collected_total, compute_hand_money

    if float(collected_total(parsed)) <= paid_in + 0.005:
        return None

    for pot in compute_hand_money(parsed, with_ev=False).pots:
        if pot.collected and pot.after > pot.size:
            return f"pot {pot.num} pays {pot.after} out of {pot.size}"
    return None


def _sequence_copy(parsed: ParsedHand, seq: HandSeq) -> tuple[int, bytes | None]:
    """(player index that carries the hand's h2n_seq blob, blob).

    One copy per hand: the first player (clockwise from the button) whose
    hole cards are known -- the hero in a hero's own history -- else the
    first player. The popup reads it from whichever row has it.
    """
    try:
        blob = encode_sequence(seq)
    except Exception:  # the popup falls back to re-parsing the hand
        log.warning("h2n_seq encoding failed for hand %s", parsed.hand_id, exc_info=True)
        return -1, None
    known = parsed.hero_cards or {}
    for p, name in enumerate(seq.names):
        if name in known:
            return p, blob
    return 0, blob


_lines_failed_logged = False


def _street_lines(parsed: ParsedHand, seq: HandSeq) -> list[tuple]:
    """Per seat (line_preflop, line_flop, line_turn, line_river). Isolated from the matcher
    columns: a failure here leaves the hand's lines NULL (= not stored, the readers' unknown
    line) and every other column as computed, so no General / popup / Reports number moves.
    Logged with its traceback once per process, then at debug level."""
    global _lines_failed_logged
    try:
        return hand_lines(seq, dealt_streets(parsed))
    except Exception:
        if not _lines_failed_logged:
            _lines_failed_logged = True
            log.warning("street lines failed for hand %s (stored as NULL; further failures "
                        "at debug level)", parsed.hand_id, exc_info=True)
        else:
            log.debug("street lines failed for hand %s", parsed.hand_id, exc_info=True)
        return [(None, None, None, None)] * len(seq.names)


def compute_h2n(parsed: ParsedHand, use_cache: bool = True) -> dict[str, dict]:
    """H2N columns per username (raises on malformed hands; see apply_h2n)."""
    return _compute_h2n(parsed, use_cache)[0]


def _compute_h2n(parsed: ParsedHand, use_cache: bool = True) -> tuple[dict[str, dict], HandSeq]:
    """(compute_h2n's columns, the hand's sequence)."""
    seq = build_sequence(parsed)
    won = winners(parsed)
    try:
        valid = hand_rejection(parsed, seq) is None
    except Exception:
        # Keep the hand for diagnosis and a rebuild, but exclude it from statistics.
        # Our failure policy, not checked against Hand2Note's output.
        log.warning("H2N validity check failed for hand %s", parsed.hand_id, exc_info=True)
        valid = False
    n = len(seq.names)
    if use_cache:
        sig = preflop_signature(seq)
        shape = _SHAPES.get(sig)
        if shape is None:
            if len(_SHAPES) >= _SHAPES_LIMIT:
                _SHAPES.clear()
            shape = _SHAPES[sig] = (tuple(_pre_bits(seq, p) for p in range(n)), [None] * n,
                                    [None] * n)
        pre, post_cands, vs_pre = shape
    else:
        pre = tuple(_pre_bits(seq, p) for p in range(n))
        post_cands = [None] * n
        vs_pre = None
    carrier, blob = _sequence_copy(parsed, seq)
    known = parsed.hero_cards or {}
    row_results: dict[int, tuple] = {}
    bits = []
    for p in range(n):
        pre_opp, pre_case, pre_res = pre[p]
        post_res = None
        if seq.names[p] in known:   # the stored facts' players (app/hand_facts.py)
            post_res = {}
            row_results[p] = (pre_res, post_res)
        post_opp = post_case = 0
        if seq.has_seq[p][1]:
            cands = post_cands[p]
            if cands is None:
                cands = _post_candidates(seq, p)
                if use_cache:
                    post_cands[p] = cands
            a, b, post_opp, post_case = _post_bits(seq, p, cands, post_res)
            pre_opp |= a
            pre_case |= b
        bits.append((pre_opp, pre_case, post_opp, post_case))
    seq.row_results = row_results
    # Vs-user bits against the hand's known-cards player (app.h2n.vs_user)
    vs = vs_columns(parsed, seq, [(b[0], b[2]) for b in bits], vs_pre)
    from app.reports.spots import start_faced   # lazy: app.reports.spots imports app.h2n
    pots = pot_values(seq)
    lines = _street_lines(parsed, seq)
    out: dict[str, dict] = {}
    for p, name in enumerate(seq.names):
        pre_opp, pre_case, post_opp, post_case = bits[p]
        vs_opp, vs_case, vs_seat = vs[p]
        first, first_put = first_decision(seq, p)
        first_pot = None
        if first:
            from app.popup_records import pot_at_bb   # lazy: popup_records imports app.h2n
            first_pot = pot_at_bb(seq, (0, start_family(seq, p)[1]))
        ag_br, ag_c = report_aggression(seq, p)
        out[name] = {
            "h2n_pos": seq.pos[p],
            "h2n_pre_opp": pre_opp,
            "h2n_pre_case": pre_case,
            "h2n_post_opp": post_opp,
            "h2n_post_case": post_case,
            "is_winner": name in won,
            "h2n_valid": valid,
            "h2n_seq": blob if p == carrier else None,
            # no hole cards, no hand value; apply_h2n classifies the others
            "hv_flop": None,
            "hv_turn": None,
            "hv_river": None,
            "hvm_flop": None,
            "hvm_turn": None,
            "hvm_river": None,
            "h2n_first": first,
            "h2n_first_put": first_put,
            "h2n_first_pot": first_pot,
            "h2n_ag_br": ag_br,
            "h2n_ag_c": ag_c,
            "h2n_allin_street": allin_street(seq, p),
            "h2n_vs_opp": vs_opp,
            "h2n_vs_case": vs_case,
            "h2n_vs_seat": vs_seat,
            # filled from the hand's money by import_worker.build_columns
            "h2n_won_from_ref": None,
            "h2n_start": start_value(seq, p, start_faced(seq, p)),
            "h2n_pot": pots[p],
            # the stored bet facts' count, set by import_worker after the facts (FIELD.md §6.1)
            "h2n_bets": None,
            "line_preflop": lines[p][0],
            "line_flop": lines[p][1],
            "line_turn": lines[p][2],
            "line_river": lines[p][3],
        }
    return out, seq


# Columns compute_h2n fills: every column (hand values as None), so apply_h2n
# can skip writing the defaults first (checked, not assumed).
_COMPUTED_KEYS = frozenset((
    "h2n_pos", "h2n_pre_opp", "h2n_pre_case", "h2n_post_opp", "h2n_post_case",
    "is_winner", "h2n_valid", "h2n_seq", "hv_flop", "hv_turn", "hv_river",
    "hvm_flop", "hvm_turn", "hvm_river",
    "h2n_first", "h2n_first_put", "h2n_first_pot", "h2n_ag_br", "h2n_ag_c",
    "h2n_allin_street", "h2n_vs_opp", "h2n_vs_case", "h2n_vs_seat", "h2n_won_from_ref",
    "h2n_start", "h2n_pot", "h2n_bets", "line_preflop", "line_flop", "line_turn", "line_river",
))
_COVERS_DEFAULTS = set(H2N_DEFAULTS) == _COMPUTED_KEYS


def apply_h2n(parsed: ParsedHand, player_stats: dict[str, dict]) -> HandSeq | None:
    """Fill the H2N columns for every player in `player_stats` (mutates it). Returns the
    hand's sequence (None when the H2N layer failed), for the stored facts
    (app/hand_facts.py).

    The matcher columns and the hand-value columns are computed independently:
    a failure in one still fills the other. Without matcher results the hand
    stays excluded from statistics.
    """
    hand_id = getattr(parsed, "hand_id", "?")
    seq = None
    try:
        computed, seq = _compute_h2n(parsed)
    except Exception:  # never drop a hand from the import because of this layer
        log.exception("H2N columns failed for hand %s", hand_id)
        computed = {}
    # Computed players get every column (hand values None until classified
    # below); anyone else keeps the defaults. A seat outside the sequence (sitting out) has
    # no first preflop decision: h2n_first 0, as the Reports decode path skips such a player,
    # and no street line ('': not in the hand).
    for name, flags in player_stats.items():
        cols = computed.get(name)
        if cols and _COVERS_DEFAULTS:
            flags.update(cols)
        else:
            flags.update(H2N_DEFAULTS)
            if cols:
                flags.update(cols)
            elif computed:
                flags.update(h2n_valid=next(iter(computed.values()))["h2n_valid"],
                             h2n_first=0, h2n_start=0, h2n_pot=0, line_preflop="",
                             line_flop="", line_turn="", line_river="")
            else:
                flags["h2n_valid"] = False
    try:
        # Only players with known hole cards can have a hand value.
        known = parsed.hero_cards or {}
        apply_hand_values(parsed, {u: f for u, f in player_stats.items() if u in known})
    except Exception:
        for flags in player_stats.values():
            flags.update(hv_flop=None, hv_turn=None, hv_river=None,
                         hvm_flop=None, hvm_turn=None, hvm_river=None)
        log.exception("hand values failed for hand %s", hand_id)
    return seq
