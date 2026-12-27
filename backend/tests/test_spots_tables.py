"""Check the situation table, catalog alias, display orders and money rounding in
app.reports.spots, plus constructed hands for rare cases."""
from types import SimpleNamespace as NS

from app.h2n.sequence import BET, CALL, CHECK, FOLD, P_BET, P_CALL, P_CHECK, P_RAISE, RAISE
from app.reports import spots
from app.reports.spotkit import answers, keys, situation

# The FACED_START table the Reports recipes need (SPEC 2.2).
EXPECTED_FACED_START = {
    "unopened": ("Unopened", None, 1),
    "one_limp": ("One Limp", CALL, 1),
    "two_plus_limps": ("2+ Limps", CALL, 1),
    "posted_blind": ("Posted Blind", None, 1),
    "open_raise": ("Open Raise", RAISE, 2),
    "open_raise_3bet": ("Open Raise and 3-Bet", RAISE, 3),
    "raise_and_call": ("1 Raise and 1 Call", CALL, 2),
    "raise_and_calls": ("1 Raise and 2 or 3 Calls", CALL, 2),
    "open_raise_allin": ("Open Raise All-in", RAISE, 2),
    "limp_and_raise": ("1 Limp and Raise", RAISE, 2),
    "open_complete": ("Open Complete On Blinds", CALL, 1),
}


def test_faced_start_derived_from_shapes_equals_recipe_table():
    assert spots.FACED_START == EXPECTED_FACED_START


def test_faced_start_keeps_screen_order():
    assert list(spots.FACED_START) == list(keys.START_DISPLAY)


def test_each_situation_pattern_accepts_its_own_shape():
    for sit in situation.SITUATIONS:
        assert sit.regex.fullmatch(sit.shape), sit.key


def test_no_action_situations():
    assert sorted(spots.FACED_NO_ACTION) == ["posted_blind", "unopened"]
    assert sorted(spots.FACED_SUPPORTED) == sorted(spots.FACED_CAPTIONS)


# The catalog golden (`_catalog_spots`) still reads one number per key: the alias must keep exactly
# these values (the key groups one after the other, each in display order).
CATALOG_ORDER = ("fold_vs_raise call_vs_raise raise_vs_raise fold_vs_bet call_vs_bet raise_vs_bet "
                 "fold_vs_call call_vs_call raise_vs_call check_vs_call bet_vs_call check bet fold call "
                 "raise limp_fold limp_call limp_raise all_fold villain_bet villain_raise villain_squeeze "
                 "one_call two_calls three_calls four_plus_calls villains_check villain_3bet "
                 "villain_open_4bet villain_limp_call villain_limp_raise villain_open_call unopened "
                 "one_limp two_plus_limps posted_blind open_raise open_raise_3bet raise_and_call "
                 "raise_and_calls open_raise_allin limp_and_raise open_complete "
                 "fold_vs_limp call_vs_limp raise_vs_limp check_vs_bb_limp raise_vs_bb_limp "
                 "check_vs_sb_complete raise_vs_sb_complete").split()


def test_action_rank_alias_keeps_the_catalog_values():
    assert spots.ACTION_ORDER == CATALOG_ORDER
    assert spots.ACTION_RANK == {k: i for i, k in enumerate(CATALOG_ORDER)}


def test_action_order_is_the_display_orders_concatenated():
    # The rank stays derived from the display order, not kept as a second hand-maintained list.
    assert spots.ACTION_ORDER == list(keys.NEXT_DISPLAY + keys.ANSWER_DISPLAY + keys.START_DISPLAY + tuple(keys.LIMP_CAPTIONS))
    for group in keys.KEY_GROUPS:
        ranks = [spots.ACTION_RANK[k] for k in group]
        assert ranks == list(range(ranks[0], ranks[0] + len(group)))
        assert [r - ranks[0] for r in ranks] == [keys.display_rank(k) for k in group]


def test_every_key_is_in_exactly_one_group():
    every = [k for g in keys.KEY_GROUPS for k in g]
    assert len(every) == len(set(every)) == len(spots.ACTION_RANK)
    assert set(every) == set(spots.NEXT_CAPTIONS) | set(spots.FACED_CAPTIONS)


def test_display_rank_is_the_position_inside_the_group():
    for group in keys.KEY_GROUPS:
        assert sorted(group, key=keys.display_rank) == list(group)
        assert [keys.display_rank(k) for k in group] == list(range(len(group)))


def test_display_order_is_the_screen_order_of_each_group():
    # Rows appear in the split in caption order (the Reports split of the api_* goldens, kept by the
    # integration check); the order between groups never shows.
    assert keys.NEXT_DISPLAY[:3] == ("fold_vs_raise", "call_vs_raise", "raise_vs_raise")
    assert keys.ANSWER_DISPLAY[0] == "all_fold" and keys.ANSWER_DISPLAY[-1] == "villain_open_call"
    assert keys.START_DISPLAY[:4] == ("unopened", "one_limp", "two_plus_limps", "posted_blind")


def test_next_key_action_words():
    assert keys.next_key_action("fold_vs_raise") == FOLD
    assert keys.next_key_action("limp_call") == CALL
    assert keys.next_key_action("bet_vs_call") == BET
    assert keys.next_key_action("check") == CHECK


def test_report_ap_examples():
    assert spots.report_ap(0.035, 0.5, 0.05) == 1.1999999821186067
    assert spots.report_ap(0.37, 1.0, 0.25, True) == 4.0
    assert spots.report_ap(0.004, 1.0, 0.001) == 0.0
    assert spots.report_ap(1.0, 2.5, 0.0) == 2.5


# ── constructed hands (only the attributes the rules read) ─────────────────────────────────────

OWES = P_CALL | P_RAISE


def _hand(names, preflop, flop=()):
    """Rows: (actor, eff, flags, to_call, inc, to, chips behind before acting)."""
    streets = []
    for s, rows in enumerate((preflop, flop, (), ())):
        streets.append([NS(street=s, idx=i, actor=names.index(who), eff=eff, flags=flags,
                           to_call=tc, inc=inc, to=to, is_all_in=False, stack_left=left)
                        for i, (who, eff, flags, tc, inc, to, left) in enumerate(rows)])
    return NS(streets=streets, names=list(names), index={n: i for i, n in enumerate(names)},
              pos=["SB", "BB", "EP"][:len(names)], bb=1.0)


def test_blind_call_that_leaves_something_to_call_is_no_situation():
    # the small blind "calls" past the big blind (to 3 with 0.5 in); the players behind still owe
    seq = _hand(["sb", "bb", "ep"], [("sb", CALL, OWES, 0.5, 2.5, 3.0, 50),
                                     ("bb", FOLD, OWES, 2.0, 0, 1.0, 49),
                                     ("ep", FOLD, OWES, 3.0, 0, 0, 50)])
    assert spots.start_faced(seq, 1) is None
    assert spots.start_faced(seq, 2) is None


def test_player_with_no_chips_left_has_no_hand_start_rows():
    seq = _hand(["sb", "bb", "ep"], [("ep", CALL, OWES, 1.0, 1.0, 1.0, 50),
                                     ("sb", FOLD, OWES, 0.5, 0, 0.5, 49),
                                     ("bb", FOLD, P_CHECK, 0.0, 0, 1.0, 0)])
    assert spots.start_faced(seq, 1) is None
    assert spots.eval_next(seq, 1, None, 0, "fold_vs_call") == (0, None)
    assert spots.start_faced(seq, 0) == ("one_limp", 0)
    assert spots.start_faced(seq, 2) == ("unopened", 0)


def test_anchor_takes_one_own_check():
    seq = _hand(["sb", "bb"], [("sb", CALL, OWES, 0.5, 0.5, 1.0, 49),
                               ("bb", CHECK, P_CHECK | P_RAISE, 0, 0, 1.0, 49)],
                [("bb", CHECK, P_CHECK | P_BET, 0, 0, 0, 49), ("sb", BET, P_CHECK | P_BET, 0, 1, 1, 49)])
    assert answers._anchor(seq, 1, seq.streets[0][1]) is seq.streets[1][0]
    assert answers._anchor(seq, 0, seq.streets[0][0]) is seq.streets[0][0]


def test_villain_bet_needs_a_candidate_who_could_bet():
    # the big blind is all-in from his blind: his flop check is no chance to bet
    seq = _hand(["sb", "bb"], [("sb", CALL, OWES, 0.5, 0.5, 1.0, 49), ("bb", CHECK, P_CHECK, 0, 0, 1.0, 0)],
                [("sb", CHECK, P_CHECK, 0, 0, 0, 49), ("bb", CHECK, P_CHECK, 0, 0, 0, 0)])
    assert spots.eval_faced(seq, 0, (1, 0), 1, "villain_bet") == (0, None)
    assert spots.eval_faced(seq, 0, (1, 0), 1, "villains_check") == (3, (1, 1))


def test_first_limper_who_does_not_fold_decides_both_limper_rows():
    # ep and mp limp, sb raises; bb folds, ep calls, mp re-raises: Limp-Call 3 at ep's call,
    # Limp-Raise 1 there
    seq = _hand(["sb", "bb", "ep", "mp"], [("ep", CALL, OWES, 1, 1, 1, 50), ("mp", CALL, OWES, 1, 1, 1, 50),
                                           ("sb", RAISE, OWES, 0.5, 4.5, 5, 49),
                                           ("bb", FOLD, OWES, 4, 0, 1, 49), ("ep", CALL, OWES, 4, 4, 5, 49),
                                           ("mp", RAISE, OWES, 4, 14, 15, 49)])
    assert spots.eval_faced(seq, 0, (0, 2), 0, "villain_limp_call") == (3, (0, 4))
    assert spots.eval_faced(seq, 0, (0, 2), 0, "villain_limp_raise") == (1, (0, 4))


# ── the answers memo under concurrent callers (SPEC 13) ────────────────────────────────────────

def _memo_hands():
    """Two hands whose Faced rows differ at the same hit, so a mixed-up memo shows."""
    raised = _hand(["sb", "bb", "ep"], [("ep", RAISE, OWES, 1, 3, 3, 50), ("sb", FOLD, OWES, 2.5, 0, 0.5, 49),
                                        ("bb", RAISE, OWES, 2, 9, 10, 49)])
    called = _hand(["sb", "bb", "ep"], [("ep", RAISE, OWES, 1, 3, 3, 50), ("sb", CALL, OWES, 2.5, 2.5, 3, 49),
                                        ("bb", CALL, OWES, 2, 2, 3, 49)])
    return raised, called


ASKED = [(0, k) for k in keys.ANSWER_DISPLAY] + [(1, "villains_check"), (1, "villain_bet")]


def _uncached(seq, p, hit):
    own = answers._anchor(seq, p, answers.action_at(seq, hit))
    rows = answers.answer_rows(seq, p, own)
    return [rows.get(sk, answers.NOT_IN) for sk in ASKED]


def test_memo_results_equal_uncached_whatever_the_call_order():
    import random
    import threading

    hands = _memo_hands()
    points = [(seq, p, (0, 0)) for seq in hands for p in (2,)] + [(seq, 1, (0, 2)) for seq in hands]
    expected = {(id(seq), p, hit): _uncached(seq, p, hit) for seq, p, hit in points}
    assert expected[(id(hands[0]), 2, (0, 0))] != expected[(id(hands[1]), 2, (0, 0))]
    errors = []

    def worker(seed):
        rnd = random.Random(seed)
        for _ in range(400):
            seq, p, hit = rnd.choice(points)
            got = [spots.eval_faced(seq, p, hit, s, k) for s, k in ASKED]
            if got != expected[(id(seq), p, hit)]:
                errors.append((seed, p, hit))

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []


def test_memo_entry_is_read_only():
    import pytest

    seq = _memo_hands()[0]
    spots.eval_faced(seq, 2, (0, 0), 0, "all_fold")
    entry = answers._last
    assert entry is not None and entry.is_for(seq, 2, (0, 0))
    with pytest.raises(TypeError):
        entry.rows[(0, "all_fold")] = (0, None)
