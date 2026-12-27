"""Reports Next Actions / Faced Next after a hit: example-based behaviour tests.

Each test plays a short GGPoker hand ($0.5/$1 blinds, six seats BTN, SB, BB, UTG, MP, CO
unless said otherwise; 100bb stacks), picks a player and a hit action, and reads the
public evaluators `spots.eval_next` / `spots.eval_faced` for every street and action key.

Result notation: {"<street>:<key>": "oc" | "o"} for every row with a non-zero code ("oc" =
opportunity and case, "o" = opportunity only), and `at(...)` names the action the row
points at. A row that is missing counts nowhere for the hand.
"""

from __future__ import annotations

from app.h2n.sequence import BET, CALL, RAISE, build_sequence
from app.parsers.ggpoker import parse_hand_history
from app.reports import spots
from tests.test_h2n_matcher import SIX, hh

STREETS = ("preflop", "flop", "turn", "river")
NEXT_KEYS = (
    "fold_vs_raise", "call_vs_raise", "raise_vs_raise", "fold_vs_bet", "call_vs_bet",
    "raise_vs_bet", "fold_vs_call", "call_vs_call", "raise_vs_call", "check_vs_call",
    "bet_vs_call", "check", "bet", "fold", "call", "raise", "limp_fold", "limp_call",
    "limp_raise",
)
FACED_KEYS = (
    "all_fold", "villain_bet", "villain_raise", "villain_squeeze", "one_call", "two_calls",
    "three_calls", "four_plus_calls", "villains_check", "villain_3bet", "villain_open_4bet",
    "villain_limp_call", "villain_limp_raise", "villain_open_call",
)
CALL_COUNTS = ("one_call", "two_calls", "three_calls", "four_plus_calls")


def _seq(script: str, order=SIX, **kw):
    return build_sequence(parse_hand_history(hh(order, script, **kw)))


def _hit(seq, name: str, street: int = 0, n: int = 0) -> tuple[int, int]:
    """The player's n-th own action on the street."""
    return street, seq.own[seq.index[name]][street][n]


def _rows(seq, player: str, hit, which: str) -> dict[str, str]:
    p = seq.index[player]
    ev, keys = (spots.eval_next, NEXT_KEYS) if which == "next" else (spots.eval_faced,
                                                                       FACED_KEYS)
    out = {}
    for street in range(4):
        for key in keys:
            code, _h = ev(seq, p, hit, street, key)
            if code:
                out[f"{STREETS[street]}:{key}"] = "oc" if code == 3 else "o"
    return out


def _at(seq, player: str, hit, which: str, street: int, key: str) -> str | None:
    """'<actor> <type letter>' of the action row (street, key) points at."""
    ev = spots.eval_next if which == "next" else spots.eval_faced
    code, h = ev(seq, seq.index[player], hit, street, key)
    if not code:
        return None
    a = seq.streets[h[0]][h[1]]
    return f"{a.name} {'FXCBR'[a.eff]}"


# ── Next Actions after the player's own action ───────────────────────────


def test_nobody_answers_voluntarily_gives_bet_and_check_at_the_next_decision():
    """The player calls in the big blind and is first on the flop: Bet and Check on the
    flop, counted at his own flop action."""
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    hit = _hit(seq, "BB")
    assert _rows(seq, "BB", hit, "next") == {"flop:check": "oc", "flop:bet": "o"}
    assert _at(seq, "BB", hit, "next", 1, "check") == "BB X"


def test_a_villain_bet_as_the_only_answer_gives_the_vs_bet_triple():
    seq = _seq("UTG F, MP F, CO F, BTN F, SB R3, BB C | SB B2, BB F")
    assert _rows(seq, "BB", _hit(seq, "BB"), "next") == {
        "flop:fold_vs_bet": "oc", "flop:call_vs_bet": "o", "flop:raise_vs_bet": "o"}


def test_a_villain_raise_as_the_only_answer_gives_the_vs_raise_triple():
    seq = _seq("UTG R2.5, MP F, CO R8, BTN F, SB F, BB F, UTG C")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {
        "preflop:fold_vs_raise": "o", "preflop:call_vs_raise": "oc",
        "preflop:raise_vs_raise": "o"}


def test_raise_then_single_caller_gives_check_and_bet_vs_call_on_the_next_street():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB F")
    hit = _hit(seq, "UTG")
    assert _rows(seq, "UTG", hit, "next") == {"flop:check_vs_call": "o", "flop:bet_vs_call": "oc"}
    assert _at(seq, "UTG", hit, "next", 1, "bet_vs_call") == "UTG B"


def test_a_second_voluntary_answer_drops_the_hand():
    """Two callers behind the raise: no Check / Bet vs. Call rows (multiway answers are not
    split)."""
    seq = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG B2, CO F, BB F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {}


def test_a_three_bet_and_a_cold_call_behind_it_drop_the_hand():
    seq = _seq("UTG R2.5, MP F, CO R8, BTN C, SB F, BB F, UTG F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {}


def test_a_call_answered_by_a_call_gives_no_vs_call_rows():
    """The player limps, one player limps behind and the big blind checks: one voluntary
    answer that is a call after the player's own call gives nothing (his limp rows need a
    later preflop action, which he does not have)."""
    seq = _seq("UTG C, MP C, CO F, BTN F, SB F, BB X | BB X, UTG X, MP X | "
               "BB X, UTG X, MP X | BB X, UTG X, MP X")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {}


def test_limp_rows_come_with_the_vs_raise_rows():
    seq = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG C")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {
        "preflop:fold_vs_raise": "o", "preflop:call_vs_raise": "oc",
        "preflop:raise_vs_raise": "o", "preflop:limp_fold": "o", "preflop:limp_call": "oc",
        "preflop:limp_raise": "o"}


def test_limp_rows_survive_a_second_voluntary_answer():
    """A limper behind and a raise from the big blind: two voluntary answers drop the
    vs. Raise rows, but the limp rows stay."""
    seq = _seq("UTG C, MP C, CO F, BTN F, SB F, BB R4, UTG C, MP F | UTG X, BB B3, UTG F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {
        "preflop:limp_fold": "o", "preflop:limp_call": "oc", "preflop:limp_raise": "o"}


def test_no_later_own_action_gives_no_next_rows():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next") == {}


def test_a_postflop_bet_raised_gives_the_vs_raise_triple_on_that_street():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB R6, UTG F")
    assert _rows(seq, "UTG", _hit(seq, "UTG", 1), "next") == {
        "flop:fold_vs_raise": "oc", "flop:call_vs_raise": "o", "flop:raise_vs_raise": "o"}


# ── Next Actions after a villain's action ────────────────────────────────


def test_after_a_villain_raise_the_player_has_his_possible_actions():
    seq = _seq("UTG R2.5, MP R8, CO F, BTN F, SB F, BB F, UTG R20, MP R100")
    assert _rows(seq, "UTG", _hit(seq, "MP"), "next") == {
        "preflop:fold": "o", "preflop:call": "o", "preflop:raise": "oc"}


def test_after_a_villain_call_the_player_has_check_and_bet():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB F")
    hit = _hit(seq, "BB")
    assert _rows(seq, "UTG", hit, "next") == {"flop:check": "o", "flop:bet": "oc"}
    assert spots.eval_faced(seq, seq.index["UTG"], hit, 1, "villain_bet") == (0, None)


def test_the_same_villain_betting_again_gives_the_vs_bet_triple():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB B2, UTG R6, BB F")
    assert _rows(seq, "UTG", _hit(seq, "BB"), "next") == {
        "flop:fold_vs_bet": "o", "flop:call_vs_bet": "o", "flop:raise_vs_bet": "oc"}


def test_another_villain_acting_voluntarily_first_gives_nothing():
    seq = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG X, CO X | "
               "BB X, UTG X, CO X | BB X, UTG X, CO X")
    assert _rows(seq, "UTG", _hit(seq, "CO"), "next") == {}


def test_a_villain_check_then_another_villain_bet_counts_nowhere():
    seq = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG B2, CO F, BB F")
    assert _rows(seq, "CO", _hit(seq, "BB"), "next") == {}


# ── Faced Next after the player's own action ─────────────────────────────


def test_everyone_folds_to_an_open_raise():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    hit = _hit(seq, "UTG")
    assert _rows(seq, "UTG", hit, "faced") == {
        "preflop:all_fold": "oc", "preflop:villain_raise": "o", "preflop:one_call": "o",
        "preflop:two_calls": "o", "preflop:three_calls": "o", "preflop:four_plus_calls": "o",
        "preflop:villain_3bet": "o", "preflop:villain_open_call": "o"}
    # the case sits at the last fold, the opportunities at the first player who could act
    assert _at(seq, "UTG", hit, "faced", 0, "all_fold") == "BB F"
    assert _at(seq, "UTG", hit, "faced", 0, "villain_raise") == "MP F"
    assert _at(seq, "UTG", hit, "faced", 0, "one_call") == "BB F"


def test_call_and_squeeze_behind_an_open_raise():
    seq = _seq("UTG R2.5, MP F, CO C, BTN R10, SB F, BB F, UTG F, CO F")
    hit = _hit(seq, "UTG")
    rows = _rows(seq, "UTG", hit, "faced")
    assert rows == {
        "preflop:all_fold": "o", "preflop:villain_raise": "o", "preflop:villain_squeeze": "oc",
        "preflop:one_call": "o", "preflop:two_calls": "o", "preflop:three_calls": "o",
        "preflop:four_plus_calls": "o", "preflop:villain_3bet": "oc",
        "preflop:villain_open_call": "oc"}
    # Villain Raise ends at the first call (the caller could have raised)
    assert _at(seq, "UTG", hit, "faced", 0, "villain_raise") == "CO C"
    # the call counts end at the first voluntary non-call
    assert _at(seq, "UTG", hit, "faced", 0, "one_call") == "BTN R"


def test_a_caller_who_could_not_raise_ends_villain_raise_with_nothing():
    seq = _seq("UTG R10, MP C, CO F, BTN F, SB F, BB F", stacks={"MP": 10.0})
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced")
    assert "preflop:villain_raise" not in rows
    assert rows["preflop:one_call"] == "oc"


def test_fourth_call_settles_the_counts_before_the_big_blind_folds():
    seq = _seq("UTG R2.5, MP C, CO C, BTN C, SB C, BB F | SB X, UTG X, MP X, CO X, BTN X | "
               "SB X, UTG X, MP X, CO X, BTN X | SB X, UTG X, MP X, CO X, BTN X")
    hit = _hit(seq, "UTG")
    rows = _rows(seq, "UTG", hit, "faced")
    assert [rows[f"preflop:{k}"] for k in CALL_COUNTS] == ["o", "o", "o", "oc"]
    for k in CALL_COUNTS:
        assert _at(seq, "UTG", hit, "faced", 0, k) == "SB C"


def test_caller_counts_have_disjoint_cases_with_five_opponents_on_the_flop():
    # Every opponent can answer the bet, so all four rows have an opportunity.
    preflop = "UTG R2.5, MP C, CO C, BTN C, SB C, BB C | SB B5, "
    for replies, expected in (
        ("BB F, UTG F, MP F, CO F, BTN F", ["o", "o", "o", "o"]),
        ("BB C, UTG F, MP F, CO F, BTN F", ["oc", "o", "o", "o"]),
        ("BB C, UTG C, MP F, CO F, BTN F", ["o", "oc", "o", "o"]),
        ("BB C, UTG C, MP C, CO F, BTN F", ["o", "o", "oc", "o"]),
        ("BB C, UTG C, MP C, CO C, BTN F", ["o", "o", "o", "oc"]),
        ("BB C, UTG C, MP C, CO C, BTN C", ["o", "o", "o", "oc"]),
    ):
        seq = _seq(preflop + replies)
        hit = _hit(seq, "SB", 1)
        rows = _rows(seq, "SB", hit, "faced")
        assert [rows[f"flop:{k}"] for k in CALL_COUNTS] == expected, replies
        if expected[-1] == "oc":
            assert _at(seq, "SB", hit, "faced", 1, "four_plus_calls") == "CO C"


def test_two_callers_make_the_two_calls_case_and_opportunities_elsewhere():
    seq = _seq("UTG R2.5, MP C, CO C, BTN F, SB F, BB F | UTG X, MP X, CO X | "
               "UTG X, MP X, CO X | UTG X, MP X, CO X")
    hit = _hit(seq, "UTG")
    rows = _rows(seq, "UTG", hit, "faced")
    assert (rows["preflop:one_call"], rows["preflop:two_calls"],
            rows["preflop:three_calls"]) == ("o", "oc", "o")
    assert _at(seq, "UTG", hit, "faced", 0, "two_calls") == "CO C"
    assert _at(seq, "UTG", hit, "faced", 0, "three_calls") == "BB F"


def test_four_callers_still_leave_the_big_blind_a_squeeze():
    seq = _seq("UTG R2.5, MP C, CO C, BTN C, SB C, BB R20, UTG F, MP F, CO F, BTN F, SB F")
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced")
    assert rows["preflop:villain_squeeze"] == "oc"
    assert _at(seq, "UTG", (0, 0), "faced", 0, "villain_squeeze") == "BB R"
    assert rows["preflop:villain_3bet"] == "oc"


def test_a_four_bet_cannot_erase_a_squeeze():
    seq = _seq("UTG R2.5, MP C, CO R10, BTN R25, SB F, BB F, UTG F, MP F, CO F")
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced")
    assert rows["preflop:villain_squeeze"] == "oc"
    assert _at(seq, "UTG", (0, 0), "faced", 0, "villain_squeeze") == "CO R"
    assert rows["preflop:villain_3bet"] == "oc"


def test_a_squeeze_faced_after_the_players_own_call():
    seq = _seq("UTG R2.5, MP C, CO R10, BTN F, SB F, BB F, UTG F, MP F")
    rows = _rows(seq, "MP", _hit(seq, "MP"), "faced")
    assert rows["preflop:villain_squeeze"] == "oc"
    assert "preflop:villain_3bet" not in rows       # the player's call is no open raise


def test_villain_three_bet_needs_an_open_raise_after_folds_only():
    """A raise behind an out-of-turn big blind poster's check is no open raise: no
    Villain 3-Bet row, Villain Raise still counts."""
    text = hh(SIX, "UTG F, MP X, CO R3, BTN R9, SB F, BB F, MP F, CO F").replace(
        "BB: posts big blind $1\n", "BB: posts big blind $1\nMP: posts big blind $1\n")
    seq = build_sequence(parse_hand_history(text))
    rows = _rows(seq, "CO", _hit(seq, "CO"), "faced")
    assert "preflop:villain_3bet" not in rows
    assert rows["preflop:villain_raise"] == "oc"


def test_open_four_bet_after_the_players_three_bet():
    seq = _seq("UTG R2.5, MP F, CO R8, BTN R20, SB F, BB F, UTG F, CO F")
    rows = _rows(seq, "CO", _hit(seq, "CO"), "faced")
    assert rows["preflop:villain_open_4bet"] == "oc"
    assert rows["preflop:villain_raise"] == "oc"


def test_the_openers_four_bet_is_no_open_four_bet():
    seq = _seq("UTG R2.5, MP R8, CO F, BTN F, SB F, BB F, UTG R20, MP F")
    hit = _hit(seq, "MP")
    rows = _rows(seq, "MP", hit, "faced")
    assert rows["preflop:villain_open_4bet"] == "o"
    assert _at(seq, "MP", hit, "faced", 0, "villain_open_4bet") == "CO F"
    assert rows["preflop:villain_raise"] == "oc"


def test_limp_call_and_limp_raise_after_an_isolation_raise():
    called = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG C | UTG X, MP B3, UTG F")
    rows = _rows(called, "MP", _hit(called, "MP"), "faced")
    assert (rows["preflop:villain_limp_call"], rows["preflop:villain_limp_raise"]) == ("oc", "o")
    # the limper's call is no open call (he put money in before): opportunity only
    assert rows["preflop:villain_open_call"] == "o"
    raised = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG R12, MP F")
    rows = _rows(raised, "MP", _hit(raised, "MP"), "faced")
    assert (rows["preflop:villain_limp_call"], rows["preflop:villain_limp_raise"]) == ("o", "oc")


def test_faced_rows_start_from_the_players_own_check_right_after_the_hit():
    """The big blind closes preflop with a call and checks first on the flop: the Faced
    rows are read from that check."""
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    hit = _hit(seq, "BB")
    assert _rows(seq, "BB", hit, "faced") == {
        "flop:all_fold": "o", "flop:villain_bet": "oc", "flop:villains_check": "o"}
    assert _at(seq, "BB", hit, "faced", 1, "villain_bet") == "BTN B"


def test_rows_on_the_next_street_read_past_the_hit_street():
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    rows = _rows(seq, "BTN", _hit(seq, "BTN"), "faced")
    assert rows["flop:villains_check"] == "oc"
    assert "flop:all_fold" not in rows            # All Villains Fold: the hit's street only
    assert "flop:villain_bet" not in rows         # the preflop call is not fold / check / bet
    donk = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB B2, BTN F")
    assert _rows(donk, "BTN", _hit(donk, "BTN"), "faced")["flop:villains_check"] == "o"


def test_no_faced_rows_when_the_villain_answers_before_on_a_later_street_only():
    """The player calls in the big blind and the small blind bets the flop: the preflop
    All Villains Fold row has no villain action on its street."""
    seq = _seq("UTG F, MP F, CO F, BTN F, SB R3, BB C | SB B2, BB F")
    assert _rows(seq, "BB", _hit(seq, "BB"), "faced") == {
        "flop:villain_bet": "oc", "flop:villains_check": "o"}


def test_continuation_bet_folded_to_and_called():
    folded = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG B2, CO F, BB F")
    hit = _hit(folded, "UTG", 1)
    assert _rows(folded, "UTG", hit, "faced") == {
        "flop:all_fold": "oc", "flop:villain_raise": "o", "flop:one_call": "o",
        "flop:two_calls": "o"}
    called = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG B2, CO C, BB C | "
                  "BB X, UTG X, CO X | BB X, UTG X, CO X")
    rows = _rows(called, "UTG", _hit(called, "UTG", 1), "faced")
    assert rows == {"flop:all_fold": "o", "flop:villain_raise": "o", "flop:one_call": "o",
                    "flop:two_calls": "oc", "flop:three_calls": "o", "turn:villains_check": "oc"}


def test_faced_rows_exist_after_the_players_fold():
    seq = _seq("UTG F, MP R2.5, CO F, BTN F, SB F, BB F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "faced") == {
        "preflop:all_fold": "o", "preflop:villain_raise": "oc", "preflop:one_call": "o",
        "preflop:two_calls": "o", "preflop:three_calls": "o", "preflop:four_plus_calls": "o"}


def test_no_faced_rows_after_a_villain_action():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB F")
    assert _rows(seq, "UTG", _hit(seq, "BB"), "faced") == {}


def test_a_hand_start_key_is_never_a_row_after_a_hit():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    p, hit = seq.index["UTG"], _hit(seq, "UTG")
    for key in ("unopened", "open_raise", "one_limp"):
        assert spots.eval_faced(seq, p, hit, 0, key) == (0, None)
        assert spots.eval_next(seq, p, hit, 0, key) == (0, None)


# ── display order ────────────────────────────────────────────────────────


def test_display_order_of_every_key():
    assert list(spots.ACTION_ORDER) == [
        *NEXT_KEYS[:16], "limp_fold", "limp_call", "limp_raise",
        "all_fold", "villain_bet", "villain_raise", "villain_squeeze", "one_call",
        "two_calls", "three_calls", "four_plus_calls", "villains_check", "villain_3bet",
        "villain_open_4bet", "villain_limp_call", "villain_limp_raise", "villain_open_call",
        "unopened", "one_limp", "two_plus_limps", "posted_blind", "open_raise",
        "open_raise_3bet", "raise_and_call", "raise_and_calls", "open_raise_allin",
        "limp_and_raise", "open_complete", "fold_vs_limp", "call_vs_limp", "raise_vs_limp",
        "check_vs_bb_limp", "raise_vs_bb_limp", "check_vs_sb_complete", "raise_vs_sb_complete"]
    assert spots.ACTION_RANK["fold_vs_raise"] == 0 and spots.ACTION_RANK["open_complete"] == 43


def test_candidate_rows_come_in_display_order():
    assert [k for _s, k in spots.next_candidates(spots.START)] == [
        "fold_vs_raise", "call_vs_raise", "raise_vs_raise", "check", "fold", "call", "raise",
        "fold_vs_limp", "call_vs_limp", "raise_vs_limp",
        "check_vs_bb_limp", "raise_vs_bb_limp", "check_vs_sb_complete", "raise_vs_sb_complete"]
    hero = spots.SpotCtx(side="hero", typ=RAISE, street=0)
    assert spots.faced_candidates(hero) == [
        (0, "all_fold"), (0, "villain_bet"), (0, "villain_raise"), (0, "villain_squeeze"),
        (0, "one_call"), (0, "two_calls"), (0, "three_calls"), (0, "four_plus_calls"),
        (0, "villains_check"), (0, "villain_3bet"), (0, "villain_open_4bet"),
        (0, "villain_limp_call"), (0, "villain_limp_raise"), (0, "villain_open_call"),
        (1, "all_fold"), (1, "villain_bet"), (1, "villains_check")]
    flop = spots.SpotCtx(side="hero", typ=BET, street=1)
    assert spots.next_candidates(flop) == [
        (1, "fold_vs_raise"), (1, "call_vs_raise"), (1, "raise_vs_raise"),
        (1, "fold_vs_bet"), (1, "call_vs_bet"), (1, "raise_vs_bet"),
        (2, "fold_vs_bet"), (2, "call_vs_bet"), (2, "raise_vs_bet"),
        (2, "check_vs_call"), (2, "bet_vs_call"), (2, "check"), (2, "bet")]
    villain = spots.SpotCtx(side="villain", typ=CALL, street=3)
    assert spots.next_candidates(villain) == [
        (3, "check"), (3, "bet"), (3, "fold"), (3, "call"), (3, "raise")]
