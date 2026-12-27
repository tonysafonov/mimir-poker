"""Behaviour of the action-row matcher and of the per-action flags of the action sequence.

Each hand is a GGPoker cash hand history built by `hh()` (blinds $0.5 / $1, so amounts read
as big blinds), parsed with the real parser and turned into the sequence with
`build_sequence`. Rows use the matcher notation (`compile_def`); results are the
(code, hit) pairs of `evaluate_code`: code OPP = an opportunity only, OPP | CASE = the row
was taken, 0 = neither; hit = (street, index of the action in that street's list).
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.h2n import sequence as sq
from app.h2n.definitions import COMPILED
from app.h2n.matcher import (
    CASE, OPP, compile_def, evaluate, evaluate_code, evaluate_rest, first_part_binds, gate,
)
from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history

SIX = ["BTN", "SB", "BB", "UTG", "MP", "CO"]
BOTH = OPP | CASE


def _money(x: float) -> str:
    return f"${Decimal(str(round(x, 2))).normalize():f}"


def hh(order: list[str], script: str, stacks: dict[str, float] | None = None) -> str:
    """Hand history from a script: streets split by "|", actions by ",",
    "NAME F|X|C|B<amount>|R<raise-to>"; `order` is clockwise from the button."""
    stacks = {n: 100.0 for n in order} | (stacks or {})
    left = dict(stacks)
    lines = ["Poker Hand #RC000000001: Hold'em No Limit ($0.5/$1) - 2026/01/15 20:35:18",
             "Table 'RushAndCash9' 6-max Seat #1 is the button"]
    for s, n in enumerate(order, 1):
        lines.append(f"Seat {s}: {n} ({_money(stacks[n])} in chips)")
    sb, bb = (order[0], order[1]) if len(order) == 2 else (order[1], order[2])
    bets = {n: 0.0 for n in order}
    for name, amt, what in ((sb, 0.5, "small blind"), (bb, 1.0, "big blind")):
        amt = min(amt, left[name])
        left[name] -= amt
        bets[name] += amt
        lines.append(f"{name}: posts {what} {_money(amt)}")
    lines.append("*** HOLE CARDS ***")
    board = ["2c", "7d", "9h", "Ks", "4s"]
    for si, street in enumerate(s.strip() for s in script.split("|")):
        if si == 1:
            lines.append(f"*** FLOP *** [{' '.join(board[:3])}]")
        elif si == 2:
            lines.append(f"*** TURN *** [{' '.join(board[:3])}] [{board[3]}]")
        elif si == 3:
            lines.append(f"*** RIVER *** [{' '.join(board[:4])}] [{board[4]}]")
        if si > 0:
            bets = {n: 0.0 for n in order}
        for tok in (t.strip() for t in street.split(",")):
            name, verb = tok.split()
            kind, amt = verb[0], verb[1:]
            level = max(bets.values())
            if kind == "F":
                lines.append(f"{name}: folds")
            elif kind == "X":
                lines.append(f"{name}: checks")
            else:
                if kind == "C":
                    inc = min(level - bets[name], left[name])
                elif kind == "B":
                    inc = min(float(amt), left[name])
                else:
                    inc = min(float(amt), bets[name] + left[name]) - bets[name]
                left[name] -= inc
                tail = " and is all-in" if left[name] <= 1e-9 else ""
                if kind == "C":
                    lines.append(f"{name}: calls {_money(inc)}{tail}")
                elif kind == "B":
                    lines.append(f"{name}: bets {_money(inc)}{tail}")
                else:
                    to = bets[name] + inc
                    lines.append(f"{name}: raises {_money(to - level)} to {_money(to)}{tail}")
                bets[name] += inc
    lines.append("*** SUMMARY ***")
    return "\n".join(lines) + "\n"


def seq_of(script: str, order=SIX, stacks=None):
    return build_sequence(parse_hand_history(hh(order, script, stacks)))


def act(seq, street: int, name: str, nth: int = 0):
    """The player's nth action on a street."""
    return [a for a in seq.streets[street] if a.name == name][nth]


def res(seq, line: str, name: str):
    return evaluate_code(compile_def(line), seq, seq.index[name])


# Hands used by several tests
OPEN_TWO_CALLS = ("UTG R2.5, MP C, CO C, BTN F, SB F, BB F | UTG X, MP X, CO B2, UTG F, MP C | "
                  "MP X, CO B4, MP F")
LIMP_RAISE = "UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG R12, MP F"
STEAL_FOLD = "UTG F, MP F, CO R2.5, BTN F, SB F, BB F"
BLIND_VS_BLIND = ("UTG F, MP F, CO F, BTN F, SB C, BB X | SB X, BB B1, SB R3, BB C | SB B4, BB C | "
                  "SB X, BB X")


# ── flags of each action ─────────────────────────────────────────────────────────────


def test_flag_constants_are_distinct_single_bits_that_fit_32_bits():
    """Every exported flag is one bit of its own, low enough for the stored sequence."""
    names = ("FR", "OPEN", "FIRST", "LAST", "LIMP", "TB", "IPL", "OOPL", "IPV", "OOPV",
             "P_RAISE", "P_BET", "P_CHECK", "P_LIMP", "P_FR", "P_OPEN", "P_TB", "P_CALL",
             "ALLIN", "VPIP", "NO_REOPEN")
    bits = [getattr(sq, n) for n in names]
    assert all(b > 0 and b & (b - 1) == 0 and b < 2 ** 32 for b in bits)
    assert len(set(bits)) == len(bits)


def test_open_raise_is_first_raise_and_opening_action():
    """The first raise into an unopened pot is both the street's first raise and its
    opening action; the players behind still had a first raise possible only before it."""
    seq = seq_of(STEAL_FOLD)
    co = act(seq, 0, "CO")
    assert co.flags & sq.FR and co.flags & sq.OPEN and co.flags & sq.VPIP
    assert act(seq, 0, "UTG").flags & sq.P_FR and act(seq, 0, "UTG").flags & sq.P_OPEN
    btn = act(seq, 0, "BTN")
    assert not btn.flags & (sq.FR | sq.P_FR | sq.OPEN | sq.P_OPEN)
    assert btn.flags & sq.P_TB


def test_limp_is_the_opening_action_and_the_raise_behind_it_is_not():
    """A call with nothing but the blinds in front opens the pot as a limp; the raise over it
    is the first raise but not the opening action; the limper's re-raise is a 3-bet."""
    seq = seq_of(LIMP_RAISE)
    limp = act(seq, 0, "UTG")
    assert limp.flags & sq.LIMP and limp.flags & sq.OPEN and limp.flags & sq.P_LIMP
    raise_ = act(seq, 0, "MP")
    assert raise_.flags & sq.FR and not raise_.flags & sq.OPEN
    assert not raise_.flags & sq.TB
    reraise = act(seq, 0, "UTG", 1)
    assert reraise.flags & sq.TB and not reraise.flags & sq.FR
    assert reraise.flags & sq.LAST and not reraise.flags & sq.FIRST


def test_small_blind_completing_is_not_a_limp():
    """A player who already has chips in on the street (the small blind) cannot limp."""
    seq = seq_of(BLIND_VS_BLIND)
    sb = act(seq, 0, "SB")
    assert sb.letter == "C" and sb.flags & sq.OPEN
    assert not sb.flags & (sq.LIMP | sq.P_LIMP)


def test_big_blind_option_can_raise_and_check_but_not_bet():
    """The big blind with nothing to call may check or raise; preflop there is no bet."""
    seq = seq_of(BLIND_VS_BLIND)
    bb = act(seq, 0, "BB")
    assert bb.flags & sq.P_RAISE and bb.flags & sq.P_CHECK and bb.flags & sq.P_FR
    assert not bb.flags & (sq.P_BET | sq.P_CALL | sq.VPIP)


def test_postflop_check_opens_the_street_and_bet_is_possible():
    """Postflop the first action that is not a fold opens the street, even a check; with
    nothing to call and chips behind a bet is possible."""
    seq = seq_of(OPEN_TWO_CALLS)
    first = act(seq, 1, "UTG")
    assert first.flags & sq.OPEN and first.flags & sq.P_BET and first.flags & sq.P_CHECK
    second = act(seq, 1, "MP")
    assert not second.flags & (sq.OPEN | sq.P_OPEN)
    bet = act(seq, 1, "CO")
    assert bet.flags & sq.P_BET and not bet.flags & sq.P_RAISE


def test_facing_a_bet_a_raise_and_a_call_are_possible():
    """Facing a bet with chips behind: a call and a raise are possible, a check is not."""
    seq = seq_of(OPEN_TWO_CALLS)
    fold = act(seq, 1, "UTG", 1)
    assert fold.flags & sq.P_CALL and fold.flags & sq.P_RAISE and fold.flags & sq.P_FR
    assert not fold.flags & (sq.P_CHECK | sq.P_BET)


def test_position_to_active_players_postflop():
    """The first player to act postflop is out of position to everyone left, the last one in
    position; a player in the middle is neither."""
    seq = seq_of(OPEN_TWO_CALLS)
    assert act(seq, 1, "UTG").flags & sq.OOPL
    assert act(seq, 1, "CO").flags & sq.IPL
    middle = act(seq, 1, "MP")
    assert not middle.flags & (sq.IPL | sq.OOPL)


def test_position_to_players_who_put_money_in():
    """Preflop the button folding behind an open raise is in position to everyone active and to
    everyone who put money in voluntarily; a caller between the raiser and the players
    behind him is in position to the voluntary players only."""
    seq = seq_of(OPEN_TWO_CALLS)
    btn = act(seq, 0, "BTN")
    assert btn.flags & sq.IPL and btn.flags & sq.IPV
    mp = act(seq, 0, "MP")
    assert mp.flags & sq.IPV and not mp.flags & (sq.IPL | sq.OOPL)


def test_preflop_position_is_undefined_when_the_call_commits_the_stack():
    """Preflop a player whose call would put his whole effective stack in has no relative
    position, and no raise is possible for him."""
    seq = seq_of("UTG R3, MP F, CO F, BTN F, SB R50, BB C, UTG C", stacks={"SB": 50.0, "BB": 30.0})
    bb = act(seq, 0, "BB")
    assert bb.flags & sq.ALLIN and bb.flags & sq.P_CALL
    assert not bb.flags & (sq.P_RAISE | sq.IPL | sq.OOPL | sq.IPV | sq.OOPV)


def test_short_all_in_raise_does_not_reopen_the_betting():
    """The original raiser has chips left, but may only call or fold."""
    seq = seq_of("UTG R3, MP R4, CO C, BTN F, SB F, BB F, UTG C | UTG X, MP X, CO X",
                 stacks={"MP": 4.0})
    short = act(seq, 0, "MP")
    assert short.letter == "R" and short.flags & sq.ALLIN and short.flags & sq.TB
    again = act(seq, 0, "UTG", 1)
    assert again.flags & sq.NO_REOPEN and again.flags & sq.P_CALL
    assert not again.flags & (sq.P_RAISE | sq.P_FR | sq.P_TB)
    assert not act(seq, 0, "CO").flags & sq.NO_REOPEN


def test_all_in_player_has_no_free_decision():
    """A check recorded after going all in does not offer a choice."""
    seq = seq_of("UTG R3, MP R4, CO C, BTN F, SB F, BB F, UTG C | UTG X, MP X, CO X",
                 stacks={"MP": 4.0})
    mp = act(seq, 1, "MP")
    assert not mp.flags & (sq.P_CHECK | sq.P_BET)


def test_vpip_flag_only_on_calls_bets_and_raises():
    """Only calls, bets and raises carry the voluntary-money flag."""
    seq = seq_of(OPEN_TWO_CALLS)
    for street in seq.streets:
        for a in street:
            assert bool(a.flags & sq.VPIP) == (a.letter in "CBR")


def test_first_and_last_action_of_a_player_on_a_street():
    """A player's first action on the street is marked first, his last one last; a single
    action is both."""
    seq = seq_of(OPEN_TWO_CALLS)
    check, call = act(seq, 1, "MP"), act(seq, 1, "MP", 1)
    assert check.flags & sq.FIRST and not check.flags & sq.LAST
    assert call.flags & sq.LAST and not call.flags & sq.FIRST
    bet = act(seq, 1, "CO")
    assert bet.flags & sq.FIRST and bet.flags & sq.LAST


# ── single-street rows ───────────────────────────────────────────────────────────────


def test_single_action_row_case_and_opportunity():
    """Open raise: the opener has it as a case; players who fold before him had the
    opportunity (a first raise was possible); players who fold behind him had none."""
    seq = seq_of(STEAL_FOLD)
    assert res(seq, "pre: H:R[fr]", "CO") == (BOTH, (0, 2))
    assert res(seq, "pre: H:R[fr]", "UTG") == (OPP, (0, 0))
    assert res(seq, "pre: H:R[fr]", "BTN") == (0, None)


def test_or_rows_report_the_earliest_hit():
    """With several rows on a street the hit is the earliest action any row matched: a player
    who limps and later re-raises hits the limp."""
    seq = seq_of(LIMP_RAISE)
    assert res(seq, "pre: H:R | H:C", "UTG") == (BOTH, (0, 0))


def test_limp_then_call_after_raise_is_not_a_first_call():
    """`first` on the player's action: his call of a raise after he limped is not his first
    action, so the limper has neither the case nor the opportunity."""
    seq = seq_of("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG C")
    assert res(seq, "pre: V:R[fr] > H:C[first]", "UTG") == (0, None)
    assert res(seq, "pre: V:R[fr] > H:C[first]", "CO") == (OPP, (0, 2))


def test_later_filter_actions_skip_only_folds_and_checks():
    """Between two listed actions only folds and checks may be skipped: a call in between
    breaks the row."""
    seq = seq_of(OPEN_TWO_CALLS)
    assert res(seq, "pre: V:R[fr] > H:C", "MP") == (BOTH, (0, 1))
    assert res(seq, "pre: V:R[fr] > H:C", "CO") == (0, None)
    # the check in front of the bet is skipped
    assert res(seq, "flop: V:X > H:B", "CO") == (BOTH, (1, 2))


def test_skip_calls_and_skip_any_actions_are_opt_in():
    """`skipc` lets other players' calls be skipped before the action, `skipa` any of
    their actions; without them the multiway line breaks."""
    seq = seq_of("UTG R2.5, MP C, CO C, BTN C, SB F, BB F | "
                 "UTG B4, MP C, CO R12, BTN C, UTG C, MP F")
    line = "flop: H:B[first] > V:R[skipc] > H:C[skipa,last]"
    assert res(seq, line, "UTG") == (BOTH, (1, 4))
    assert res(seq, "flop: H:B[first] > V:R > H:C[last]", "UTG") == (0, None)


def test_amount_bounds_are_inclusive():
    """Amount conditions are in big blinds with both ends included."""
    seq = seq_of(BLIND_VS_BLIND)
    assert res(seq, "pre: H:C[amt=0.5-1]", "SB") == (BOTH, (0, 4))
    assert res(seq, "pre: H:C[amt=0.6-1]", "SB")[0] & CASE == 0
    assert res(seq, "flop: V:B[amt=1-1] > H:R", "SB") == (BOTH, (1, 2))


def test_possible_call_amount_of_the_alternatives():
    """An amount on a measured call turns, for the other choices, into the amount the player
    could have called: the button and small blind faced 2.5 and 2 to call and folded (an
    opportunity), the big blind faced only 1.5."""
    seq = seq_of(STEAL_FOLD)
    line = "pre: V:R[fr] > H:C[amt=2-4]"
    assert res(seq, line, "BTN") == (OPP, (0, 3))
    assert res(seq, line, "SB") == (OPP, (0, 4))
    assert res(seq, line, "BB") == (0, None)


def test_an_action_that_fails_the_amount_can_be_skipped_when_the_step_allows_it():
    """A step is matched by an action that fits it in full (amount included). With `skipa`
    the middle player's 2.5 bb call, too small for "5 bb or more", is passed over and the
    button's 8 bb call is the case; without a skip flag that call blocks the row. Measured
    villain steps: no shipped row has one, not checked against Hand2Note's output."""
    seq = seq_of("UTG R2.5, MP C, CO R8, BTN C, SB F, BB F, UTG C, MP C")
    assert res(seq, "pre: H:R[fr] > V:C[skipa]", "UTG") == (BOTH, (0, 1))
    assert res(seq, "pre: H:R[fr] > V:C[skipa,amt=5-]", "UTG") == (BOTH, (0, 3))
    assert res(seq, "pre: H:R[fr] > V:C[amt=5-]", "UTG") == (0, None)


def test_a_fold_without_a_raise_possible_is_passed_over():
    """The short stack's fold is the first fold after the raise, but no raise was possible for
    him, so it is no fold choice of the measured raise; folds can be passed over, and the
    cutoff's fold (with a raise possible) is the opportunity. Measured villain steps: no
    shipped row has one, not checked against Hand2Note's output."""
    seq = seq_of("UTG R20, MP F, CO F, BTN F, SB F, BB F", stacks={"UTG": 20.0, "MP": 10.0})
    assert not act(seq, 0, "MP").flags & sq.P_RAISE
    assert act(seq, 0, "CO").flags & sq.P_RAISE
    assert res(seq, "pre: H:R[fr] > V:R", "UTG") == (OPP, (0, 2))


def test_villain_side_never_matches_the_player_himself():
    """A villain filter action does not match the player the row is computed for."""
    seq = seq_of(STEAL_FOLD)
    assert res(seq, "pre: V:R[fr] > H:F", "CO") == (0, None)
    assert res(seq, "pre: V:R[fr] > H:F", "BTN") == (BOTH, (0, 3))


def test_villain_position_condition():
    """A position condition on a villain action restricts who that villain may be."""
    seq = seq_of("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    assert res(seq, "pre: V:R[open,pos=BTN] > H:F", "SB") == (BOTH, (0, 4))
    assert res(seq, "pre: V:R[open,pos=CO] > H:F", "SB") == (0, None)


def test_player_view_ends_at_his_fold():
    """Nothing after the player's own fold counts for him."""
    seq = seq_of(OPEN_TWO_CALLS)
    assert res(seq, "flop: H:F > V:C", "UTG") == (0, None)
    assert res(seq, "flop: V:B > H:F", "UTG") == (BOTH, (1, 3))


# ── the bound villain (V1) ───────────────────────────────────────────────────────────


def test_bound_villain_is_the_first_one_that_fits():
    """Two villains check to the bettor: the first checker becomes the bound villain."""
    seq = seq_of(OPEN_TWO_CALLS)
    assert res(seq, "flop: V1:X > H:B", "CO") == (BOTH, (1, 2))


def test_bound_villain_stays_for_every_start_of_the_row():
    """Preflop binds the caller in middle position; on the flop the first villain who checks
    (under the gun) is the row's villain for every start, so the middle player's later check
    never becomes a start and the row fails; with an unbound villain it matches."""
    seq = seq_of(OPEN_TWO_CALLS)
    assert first_part_binds(compile_def("pre: V1:C > H:C; flop: V1:X > H:B"),
                            seq, seq.index["CO"]) == (seq.index["MP"],)
    assert res(seq, "pre: V1:C > H:C; flop: V1:X > H:B", "CO") == (0, None)
    assert res(seq, "pre: V1:C > H:C; flop: V:X > H:B", "CO") == (BOTH, (1, 2))


def test_bound_villain_is_the_first_whose_action_fits_the_amount():
    """The limper's 1 bb call does not fit "calls 3 bb or more": the cutoff's 4 bb call is the
    earliest that does, so the cutoff is the bound villain and the big blind's raise is the
    case, as with an unbound villain. Without the amount the limper is the bound villain and
    the middle player's raise in between ends the row. Amounts on a bound villain's step: no
    shipped row has one, not checked against Hand2Note's output."""
    seq = seq_of("UTG C, MP R4, CO C, BTN F, SB F, BB R16, UTG F, MP F, CO F")
    assert res(seq, "pre: V1:C[amt=3-] > H:R", "BB") == (BOTH, (0, 5))
    assert res(seq, "pre: V:C[amt=3-] > H:R", "BB") == (BOTH, (0, 5))
    assert res(seq, "pre: V1:C > H:R", "BB") == (0, None)


def test_bound_villain_must_be_the_same_across_streets():
    """The preflop raiser who checks to the caller is the same villain: a case; the
    first-part bindings name him."""
    seq = seq_of("UTG R2.5, MP F, CO F, BTN C, SB F, BB F | UTG X, BTN B2, UTG F")
    d = COMPILED["N01"]
    p = seq.index["BTN"]
    explicit = compile_def("pre: V1:R[fr] > H:C[last]; flop: V1:X > H:B[ipl]")
    assert first_part_binds(explicit, seq, p) == (seq.index["UTG"],)
    assert evaluate_code(explicit, seq, p) == evaluate_code(d, seq, p)
    assert evaluate_code(d, seq, p) == (BOTH, (1, 1))


def test_first_part_without_bound_villain_and_unmatched_first_part():
    """A first street without a bound villain leaves the marker -1; a first street that does
    not match leaves nothing, and the row has neither case nor opportunity."""
    seq = seq_of(OPEN_TWO_CALLS)
    d = compile_def("pre: H:R[fr,last]; flop: H:B")
    assert first_part_binds(d, seq, seq.index["UTG"]) == (-1,)
    assert first_part_binds(d, seq, seq.index["MP"]) == ()
    assert evaluate_code(d, seq, seq.index["MP"]) == (0, None)


def test_rest_of_a_row_from_its_first_part_bindings_equals_the_whole_row():
    """Evaluating the later streets from the first street's bindings gives the same result
    as evaluating the whole row."""
    seq = seq_of(OPEN_TWO_CALLS)
    for key in ("C01", "C07", "N01", "M02", "C12"):
        d = COMPILED[key]
        for p in range(len(seq.names)):
            binds = first_part_binds(d, seq, p)
            if binds:
                assert evaluate_rest(d, seq, p, binds) == evaluate_code(d, seq, p)


# ── several streets ──────────────────────────────────────────────────────────────────


def test_earlier_streets_must_be_cases_and_the_last_one_may_be_an_opportunity():
    """Continuation bet: the preflop raiser who checks the flop had the opportunity; the turn
    barrel needs a flop bet that was his last flop action, so a flop check gives nothing."""
    seq = seq_of("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG X | BB B2, UTG R7, BB C | "
                 "BB X, UTG B10, BB F")
    p = seq.index["UTG"]
    assert evaluate_code(COMPILED["C01"], seq, p) == (OPP, (1, 1))
    assert evaluate_code(COMPILED["C02"], seq, p) == (0, None)


def test_row_result_wrapper_matches_the_code():
    """`evaluate` reports the same case, opportunity and hit as `evaluate_code`."""
    seq = seq_of(STEAL_FOLD)
    r = evaluate(compile_def("pre: H:R[fr]"), seq, seq.index["UTG"])
    assert (r.case, r.opp, r.hit) == (False, True, (0, 0))


@pytest.mark.parametrize("script", [OPEN_TWO_CALLS, LIMP_RAISE, STEAL_FOLD, BLIND_VS_BLIND])
def test_gate_holds_for_every_general_row_opportunity(script):
    """The cheap pre-check never rules out a General row that has an opportunity."""
    seq = seq_of(script)
    for key, d in COMPILED.items():
        for p in range(len(seq.names)):
            code, _hit = evaluate_code(d, seq, p)
            if code & OPP:
                assert gate(d, seq, p), (key, seq.names[p])


def test_raise_amount_is_the_raise_to_size():
    """`amt=` on a raise compares the size the raise goes to (the line builder's raise size),
    not the chips it adds: the big blind's raise to 8 adds 7. Not checked against Hand2Note's
    output."""
    seq = seq_of("UTG R2.5, MP F, CO F, BTN F, SB F, BB R8, UTG F")
    assert res(seq, "pre: H:R[fr] > V:R[amt=8-8] > H:F", "UTG") == (BOTH, (0, 6))
    assert res(seq, "pre: H:R[fr] > V:R[amt=7-7] > H:F", "UTG") == (0, None)


def test_amount_without_a_lower_end_starts_at_zero():
    """`amt=-3` reads as 0 to 3 big blinds."""
    seq = seq_of(BLIND_VS_BLIND)
    assert res(seq, "pre: H:C[amt=-1]", "SB") == res(seq, "pre: H:C[amt=0-1]", "SB") == (BOTH, (0, 4))


def test_a_call_of_the_player_ends_a_skipped_gap():
    """`skipa` lets other players' actions stand before a villain step, never a call, bet or
    raise of the player himself (that is another spot): the 20 bb re-raise comes after the
    player's call of the 8 bb raise. Steps with `skipa`: no shipped row has one, not checked
    against Hand2Note's output."""
    seq = seq_of("UTG R2.5, MP C, CO R8, BTN F, SB F, BB F, UTG C, MP R20, CO F, UTG F")
    assert res(seq, "pre: H:R[fr] > V:R[skipa,amt=20-20] > H:F", "UTG") == (0, None)
    assert res(seq, "pre: H:R[fr] > V:R[skipa] > H:C > V:R > V:F > H:F", "UTG") == (BOTH, (0, 9))


def test_no_chips_behind_does_not_refuse_a_player_step():
    """Only the step's own tests decide: a player action the sequence reads with nothing behind
    still matches. On doubtful hands the sequence's stack figures can be wrong (a misread stack
    leaves a player who checks the flop and bets the turn with 0 behind); his flop and turn rows
    are counted, as the matcher before the rewrite counted them. Not checked against Hand2Note's
    output on such a hand."""
    seq = seq_of(BLIND_VS_BLIND)
    for street in (1, 2):
        for a in seq.streets[street]:
            if a.name == "SB":
                a.stack_left = 0.0
    assert res(seq, "flop: H:X", "SB") == (BOTH, (1, 0))
    assert res(seq, "turn: H:B", "SB") == (BOTH, (2, 0))
    assert res(seq, "flop: H:X; turn: H:B", "SB") == (BOTH, (2, 0))
    assert gate(compile_def("turn: H:B"), seq, seq.index["SB"])


def test_a_street_without_decisions_for_the_player_has_no_player_rows():
    """A player the sequence gives no decisions on a street (`has_seq` False: all in on the
    blind, or past an action it could not read as a decision) is not in that street: no row
    with a player step matches there, as a condition or as the measured part, and the gate
    rules the measured street out."""
    seq = seq_of(BLIND_VS_BLIND)
    p = seq.index["SB"]
    seq.has_seq[p][1] = False
    assert res(seq, "flop: H:X", "SB") == (0, None)
    assert res(seq, "flop: H:X; turn: H:B", "SB") == (0, None)
    assert not gate(compile_def("flop: H:X"), seq, p)
    assert res(seq, "turn: H:B", "SB") == (BOTH, (2, 0))
