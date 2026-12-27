"""Reports Next Actions / Faced Next: which rows a hand is in and how it counts there.

Written from the rows, row names and Summary that Hand2Note 4.1 shows in its Next Actions
and Faced Next reports, except for Mimir Poker's disjoint caller counts. Hand histories use
`tests.test_h2n_matcher.hh` (blinds $0.5/$1, six seats: BTN, SB, BB, UTG, MP, CO).
Expectations: "oc" = opportunity and case, "o" =
opportunity only; a row that is missing is not generated for the hand (or does not count).
"""

from __future__ import annotations

from app.h2n.first import decode_first, first_decision, start_group
from app.h2n.sequence import BET, CALL, RAISE, build_sequence
from app.parsers.ggpoker import parse_hand_history
from app.reports import spots
from tests.test_h2n_matcher import SIX, hh

START = spots.START
HERO_RAISE = spots.SpotCtx(side="hero", typ=RAISE, street=0)
HERO_CALL = spots.SpotCtx(side="hero", typ=CALL, street=0)


def _seq(script: str):
    return build_sequence(parse_hand_history(hh(SIX, script)))


def _hit(seq, name: str, street: int = 0, n: int = 0) -> tuple[int, int]:
    return street, seq.own[seq.index[name]][street][n]


def _rows(seq, name: str, hit, which: str, ctx) -> dict[str, str]:
    """{"<street>:<key>": "oc" | "o"} of the rows with a non-zero code."""
    p = seq.index[name]
    if which == "next":
        cands, ev = spots.next_candidates(ctx), spots.eval_next
    else:
        cands, ev = spots.faced_candidates(ctx), spots.eval_faced
    out = {}
    for street, key in cands:
        code, _h = ev(seq, p, hit, street, key)
        if code:
            out[f"{spots.STREETS[street]}:{key}"] = "oc" if code == 3 else "o"
    return out


# ── 5.2 item 4: hand start ───────────────────────────────────────────────


def test_hand_start_first_in_gives_the_action_and_its_alternatives():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    # a raise's alternatives are fold, call and check; check was not possible
    assert _rows(seq, "UTG", None, "next", START) == {
        "preflop:raise": "oc", "preflop:fold": "o", "preflop:call": "o"}
    # MP faces the open raise alone: the vs. Raise triple
    assert _rows(seq, "MP", None, "next", START) == {
        "preflop:fold_vs_raise": "oc", "preflop:call_vs_raise": "o",
        "preflop:raise_vs_raise": "o"}


def test_hand_start_after_a_limp_is_the_vs_call_triple():
    seq = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F")
    assert _rows(seq, "MP", None, "next", START) == {
        "preflop:fold_vs_limp": "o", "preflop:call_vs_limp": "o", "preflop:raise_vs_limp": "oc"}


def test_raise_over_own_full_post_is_not_a_missed_fold():
    from types import SimpleNamespace
    from app.h2n.first import possible_mask
    from app.h2n.sequence import CHECK, FOLD, P_CHECK, P_RAISE
    from app.reports.spotkit.walk import opening_types

    first = SimpleNamespace(raw=RAISE, eff=RAISE, flags=P_CHECK | P_RAISE)
    assert opening_types(first) == {CHECK, RAISE}
    assert not possible_mask(first) & (1 << FOLD)


def test_big_blind_option_after_a_limp_is_check_or_raise():
    # The BB can raise or check for free. There is no wager to fold to.
    seq = _seq("UTG C, MP F, CO F, BTN F, SB F, BB X | BB X, UTG X | BB X, UTG X | BB X, UTG X")
    assert _rows(seq, "BB", None, "next", START) == {
        "preflop:check_vs_bb_limp": "oc", "preflop:raise_vs_bb_limp": "o"}


def test_small_blind_complete_has_its_own_big_blind_option():
    seq = _seq("UTG F, MP F, CO F, BTN F, SB C, BB R3, SB F")
    assert _rows(seq, "BB", None, "next", START) == {
        "preflop:check_vs_sb_complete": "o", "preflop:raise_vs_sb_complete": "oc"}


def test_two_vpip_actions_in_front_count_nowhere():
    # raise + call, raise + 3-bet, limp + raise, two limps: the first VPIP is not followed
    # by the player's own action, so the hand is in no hand-start row
    for script, name in (("UTG R2.5, MP C, CO F, BTN F, SB F, BB F", "CO"),
                         ("UTG R2.5, MP R8, CO F, BTN F, SB F, BB F, UTG F", "CO"),
                         ("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F", "CO"),
                         ("UTG C, MP C, CO F, BTN F, SB F, BB X | BB X, UTG X, MP X | "
                          "BB X, UTG X, MP X | BB X, UTG X, MP X", "CO")):
        seq = _seq(script)
        assert _rows(seq, name, None, "next", START) == {}, script
        assert start_group(seq, seq.index[name])[0] is None


def test_stored_first_decision_carries_the_start_group():
    seq = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F")
    code, _put = first_decision(seq, seq.index["MP"])
    assert decode_first(code)[3] == "vs_call"
    code, _put = first_decision(seq, seq.index["CO"])
    assert code and decode_first(code)[3] is None
    code, _put = first_decision(seq, seq.index["UTG"])
    assert decode_first(code)[3] == "plain"


# ── 5.2 item 1: after a hero action ──────────────────────────────────────


def test_continuation_bet_rows_are_heads_up_only():
    hu = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB F")
    assert _rows(hu, "UTG", _hit(hu, "UTG"), "next", HERO_RAISE) == {
        "flop:check_vs_call": "o", "flop:bet_vs_call": "oc"}
    # a second caller (a second voluntary answer) drops the hand
    mw = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG B2, CO F, BB F")
    assert _rows(mw, "UTG", _hit(mw, "UTG"), "next", HERO_RAISE) == {}


def test_three_bet_then_cold_call_drops_the_hand():
    seq = _seq("UTG R2.5, MP F, CO R8, BTN C, SB F, BB F, UTG F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next", HERO_RAISE) == {}


def test_limp_rows_come_with_the_vs_raise_rows():
    seq = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F")
    assert _rows(seq, "UTG", _hit(seq, "UTG"), "next", HERO_CALL) == {
        "preflop:fold_vs_raise": "oc", "preflop:call_vs_raise": "o",
        "preflop:raise_vs_raise": "o", "preflop:limp_fold": "oc", "preflop:limp_call": "o",
        "preflop:limp_raise": "o"}


def test_nobody_answers_gives_bet_and_check_at_the_next_decision():
    # hero calls from the big blind and acts first on the flop: Bet / Check, no vs. Bet
    # (the villain's bet comes after hero's next decision)
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    assert _rows(seq, "BB", _hit(seq, "BB"), "next", HERO_CALL) == {
        "flop:check": "oc", "flop:bet": "o"}
    # in position: the villain's bet is the answer
    ip = _seq("UTG F, MP F, CO F, BTN F, SB R3, BB C | SB B2, BB F")
    assert _rows(ip, "BB", _hit(ip, "BB"), "next", HERO_CALL) == {
        "flop:fold_vs_bet": "oc", "flop:call_vs_bet": "o", "flop:raise_vs_bet": "o"}


# ── 5.2 item 2: after a villain action ───────────────────────────────────


def test_after_a_villain_call_hero_has_plain_check_and_bet():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB X, UTG B2, BB F")
    vctx = spots.SpotCtx(side="villain", typ=CALL, street=0)
    assert _rows(seq, "UTG", _hit(seq, "BB"), "next", vctx) == {
        "flop:check": "o", "flop:bet": "oc"}


def test_after_a_villain_call_and_a_donk_bet_hero_answers_the_bet():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB C | BB B2, UTG F")
    vctx = spots.SpotCtx(side="villain", typ=CALL, street=0)
    assert _rows(seq, "UTG", _hit(seq, "BB"), "next", vctx) == {
        "flop:fold_vs_bet": "oc", "flop:call_vs_bet": "o", "flop:raise_vs_bet": "o"}


def test_another_villain_acting_voluntarily_first_gives_nothing():
    seq = _seq("UTG R2.5, MP F, CO C, BTN F, SB F, BB C | BB X, UTG X, CO X | "
               "BB X, UTG X, CO X | BB X, UTG X, CO X")
    vctx = spots.SpotCtx(side="villain", typ=CALL, street=0)
    assert _rows(seq, "UTG", _hit(seq, "CO"), "next", vctx) == {}


# ── 5.3: Faced Next after a hero action ──────────────────────────────────


def test_faced_rows_are_added_independently():
    # UTG opens, CO calls, BTN squeezes: Villain Raise (its opportunity ends at the first
    # non-fold answer, the call), Villain 3-Bet and Villain Squeeze are separate rows
    seq = _seq("UTG R2.5, MP F, CO C, BTN R10, SB F, BB F, UTG F, CO F")
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced", HERO_RAISE)
    assert rows["preflop:all_fold"] == "o"
    assert rows["preflop:villain_raise"] == "o"
    assert rows["preflop:villain_3bet"] == "oc"
    assert rows["preflop:villain_squeeze"] == "oc"
    assert rows["preflop:villain_open_call"] == "oc"
    assert rows["preflop:one_call"] == "o"


def test_faced_limp_call_after_an_iso_raise():
    seq = _seq("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG C | UTG X, MP B3, UTG F")
    rows = _rows(seq, "MP", _hit(seq, "MP"), "faced", HERO_RAISE)
    assert rows["preflop:villain_limp_call"] == "oc"
    assert rows["preflop:villain_limp_raise"] == "o"
    assert rows["preflop:one_call"] == "oc"
    # the limper's call is not an open call (he put money in before): opportunity only
    assert rows["preflop:villain_open_call"] == "o"


def test_faced_open_four_bet():
    seq = _seq("UTG R2.5, MP F, CO R8, BTN R20, SB F, BB F, UTG F, CO F")
    rows = _rows(seq, "CO", _hit(seq, "CO"), "faced", HERO_RAISE)
    assert rows["preflop:villain_open_4bet"] == "oc"
    assert rows["preflop:villain_raise"] == "oc"


def test_faced_all_fold():
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced", HERO_RAISE)
    assert rows["preflop:all_fold"] == "oc"
    assert rows["preflop:villain_raise"] == "o"
    assert rows["preflop:villain_3bet"] == "o"


def test_faced_starts_from_hero_check_after_a_closing_call():
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    assert _rows(seq, "BB", _hit(seq, "BB"), "faced", HERO_CALL) == {
        "flop:all_fold": "o", "flop:villain_bet": "oc", "flop:villains_check": "o"}


def test_faced_rows_on_the_next_street_read_past_the_hit_street():
    """Hand2Note: a row only misses when the first villain action after the measured action is
    on a later street than the row; Villains Check skips the earlier streets' actions. On the
    page BTN, Raise, Preflop Hand2Note shows Villains Check, Flop 1.3k hands / 1.5k
    opportunities."""
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB X, BTN B2, BB F")
    rows = _rows(seq, "BTN", _hit(seq, "BTN"), "faced", HERO_RAISE)
    assert rows["flop:villains_check"] == "oc"
    assert "flop:all_fold" not in rows   # only on the hit's street
    assert "flop:villain_bet" not in rows        # the preflop call: not all fold / check / bet
    # the big blind bets the flop: an opportunity
    seq = _seq("UTG F, MP F, CO F, BTN R2.5, SB F, BB C | BB B2, BTN F")
    rows = _rows(seq, "BTN", _hit(seq, "BTN"), "faced", HERO_RAISE)
    assert rows["flop:villains_check"] == "o"


def test_villain_3bet_needs_a_raise_first_after_folds():
    """An out-of-turn poster checks before the open. Only Villain Raise applies."""
    text = hh(SIX, "UTG F, MP X, CO R3, BTN R9, SB F, BB F, MP F, CO F").replace(
        "BB: posts big blind $1\n", "BB: posts big blind $1\nMP: posts big blind $1\n")
    seq = build_sequence(parse_hand_history(text))
    rows = _rows(seq, "CO", _hit(seq, "CO"), "faced", HERO_RAISE)
    assert "preflop:villain_3bet" not in rows
    assert rows["preflop:villain_raise"] == "oc"


def test_four_callers_are_only_a_case_of_four_plus():
    seq = _seq("UTG R2.5, MP C, CO C, BTN C, SB C, BB F | SB X, UTG X, MP X, CO X, BTN X | "
               "SB X, UTG X, MP X, CO X, BTN X | SB X, UTG X, MP X, CO X, BTN X")
    rows = _rows(seq, "UTG", _hit(seq, "UTG"), "faced", HERO_RAISE)
    for k in ("one_call", "two_calls", "three_calls"):
        assert rows[f"preflop:{k}"] == "o", k
    assert rows["preflop:four_plus_calls"] == "oc"


def test_no_faced_rows_after_a_villain_action():
    # the hand start has the faced preflop situations instead (test_reports_faced_start.py)
    assert [k for _s, k in spots.faced_candidates(START)] == list(spots.FACED_START)
    vctx = spots.SpotCtx(side="villain", typ=CALL, street=0)
    assert spots.faced_candidates(vctx) == []


def test_every_faced_key_is_supported():
    assert spots.FACED_SUPPORTED == set(spots.FACED_CAPTIONS)


# ── 5.4: names ───────────────────────────────────────────────────────────


def test_hand_start_rows_have_generic_names_and_so_do_later_rows():
    raise_ = spots.next_spot(START, 0, "raise")
    assert raise_.name == "Raise, Preflop"
    assert spots.next_spot(START, 0, "fold_vs_raise").name == "Fold vs. Raise, Preflop"
    assert spots.next_spot(START, 0, "raise_vs_call").name == "Raise vs. Call, Preflop"
    # after a generically named row the rows are named generically too
    assert spots.next_spot(raise_, 0, "fold_vs_raise").name == "Fold vs. Raise, Preflop"
    assert spots.next_spot(raise_, 1, "bet_vs_call").name == "Bet vs. Call, Flop"
    assert spots.faced_spot(raise_, 0, "villain_raise").name == "Villain Raises, Preflop"


def test_raise_names_count_up_without_a_cap():
    """Our naming rule past 5-Bet (not checked against Hand2Note's output): every level keeps
    its "<level>-Bet" name, never the plain "Raise" of the generic row."""
    from dataclasses import replace
    deep = replace(spots.row_ctx("P01"), level=11)     # the hero's raise was an 11-bet
    assert spots.faced_spot(deep, 0, "villain_raise").name == "Villain 12-Bet"
    assert spots.next_spot(deep, 0, "fold_vs_raise").name == "Fold to 12-Bet"
    assert spots.next_spot(deep, 0, "raise_vs_raise").name == "13-Bet"


def test_named_spots_after_quick_filters():
    p01 = spots.row_ctx("P01")
    assert spots.next_spot(p01, 0, "fold_vs_raise").name == "Fold to 3-Bet"
    assert spots.next_spot(p01, 1, "bet_vs_call").name == "Continuation Bet"
    # villain answers carry the "Villain " prefix
    assert spots.faced_spot(p01, 0, "villain_raise").name == "Villain 3-Bet"
    # only Villain Raise / Bet / Check have named spots; the rest read "<caption>, <street>"
    assert spots.faced_spot(p01, 0, "villain_3bet").name == "Villain 3-Bet, Preflop"
    assert spots.faced_spot(p01, 0, "all_fold").name == "All Villains Fold, Preflop"
    c01 = spots.row_ctx("C01")
    assert spots.faced_spot(c01, 1, "all_fold").name == "All Villains Fold, Flop"
    assert spots.faced_spot(c01, 1, "one_call").name == "One Villain Call, Flop"
    assert spots.faced_spot(c01, 1, "villain_raise").name == "Raise Continuation Bet"


def test_villain_continuation_bet_names():
    p06 = spots.row_ctx("P06")      # Call Open Raise
    vcb = spots.faced_spot(p06, 1, "villain_bet")
    assert vcb.name == "Villain Continuation Bet"
    assert spots.faced_spot(p06, 1, "villains_check").name == "Villain Missed Continuation Bet"
    # hero's answer to the villain's c-bet: the inner name has no prefix
    assert spots.next_spot(vcb, 1, "fold").name == "Fold to Continuation Bet"
    assert spots.next_spot(vcb, 1, "call").name == "Call Continuation Bet"
    assert spots.next_spot(vcb, 1, "raise").name == "Raise Continuation Bet"
    # after a villain raise Hand2Note has no named answer
    vr = spots.faced_spot(spots.row_ctx("C01"), 1, "villain_raise")
    assert spots.next_spot(vr, 1, "fold").name == "Fold, Flop"


def test_order_follows_the_spec():
    keys = [k for k in spots.ACTION_ORDER]
    assert keys.index("raise_vs_bet") < keys.index("fold_vs_call") < keys.index("check_vs_call")
    assert [k for _s, k in spots.next_candidates(START)] == [
        "fold_vs_raise", "call_vs_raise", "raise_vs_raise", "check", "fold", "call", "raise",
        "fold_vs_limp", "call_vs_limp", "raise_vs_limp",
        "check_vs_bb_limp", "raise_vs_bb_limp", "check_vs_sb_complete", "raise_vs_sb_complete"]


def test_stored_codes_fit():
    # hp_row_facts.nf holds at most 32 two-bit codes per hit context
    for side in ("hero", "villain"):
        for street in range(4):
            ctx = spots.SpotCtx(side=side, typ=BET if street else RAISE, street=street)
            assert len(spots.next_candidates(ctx)) + len(spots.faced_candidates(ctx)) <= 32


def test_heads_up_button_completion_is_a_small_blind_completion():
    seq = build_sequence(parse_hand_history(hh(["BTN", "BB"], "BTN C, BB X | BB X, BTN X")))
    assert _rows(seq, "BB", None, "next", START) == {
        "preflop:check_vs_sb_complete": "oc", "preflop:raise_vs_sb_complete": "o"}


def test_paid_short_call_counts_once_and_forced_big_blind_check_never_counts():
    short = build_sequence(parse_hand_history(hh(
        SIX, "UTG C, MP C, CO F, BTN F, SB F, BB X", stacks={"MP": 0.75})))
    assert _rows(short, "MP", None, "next", START) == {
        "preflop:fold_vs_limp": "o", "preflop:call_vs_limp": "oc", "preflop:raise_vs_limp": "o"}
    forced = build_sequence(parse_hand_history(hh(
        SIX, "UTG F, MP F, CO F, BTN F, SB C, BB X", stacks={"SB": 1})))
    assert _rows(forced, "BB", None, "next", START) == {}
