"""Showdown rates require a flop action, including checks, folds and flop all-ins."""

from app.api.general import compute_general
from app.api.import_hands import insert_parsed_hand
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain, split
from tests.test_h2n_matcher import hh


def _hero(db, *hands: str) -> int:
    for text in hands:
        insert_parsed_hand(db, parse_hand_history(text))
    return db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def test_preflop_runouts_are_excluded_in_general_and_reports(db):
    hero = _hero(
        db,
        # A split is a win for each player, even when net winnings are zero.
        hh(["Hero", "V"], "Hero R100, V C", hand_no=1,
           cards={"Hero": "AsAd", "V": "AcAh"}, shows=("Hero", "V"),
           collected={"Hero": 100, "V": 100}),
        hh(["V", "Hero"], "V R100, Hero C", hand_no=2,
           cards={"Hero": "QcQh", "V": "AsAd"}, shows=("Hero", "V"),
           collected={"V": 200}),
        hh(["Hero", "V"], "Hero R3, V C | V B4, Hero F", hand_no=3,
           board=["2c", "7d", "9h"], collected={"V": 10}),
        # Hero covers the all-in, but there is nobody left to play against.
        hh(["V", "Hero"], "V R15, Hero C", stacks={"V": 15}, hand_no=4,
           cards={"Hero": "AsAd", "V": "QcQh"}, shows=("Hero", "V"), collected={"Hero": 30}),
        # Flop action followed by a split. One showdown and one win.
        hh(["V", "Hero"], "V R3, Hero C | Hero X, V B97, Hero C", hand_no=5,
           cards={"Hero": "AsAd", "V": "AcAh"}, shows=("Hero", "V"),
           collected={"Hero": 100, "V": 100}),
    )
    cells = compute_general(db, hero).cells
    wtsd, wwsf = cells["postflop.wtsd.Total"], cells["postflop.wwsf.Total"]
    assert (wtsd.value, wtsd.sample) == (50.0, 2)
    assert wtsd.inputs == {"went_to_showdown": 1, "flop_action_hands": 2}
    assert (wwsf.value, wwsf.sample) == (50.0, 2)
    assert wwsf.inputs == {"won_hands": 1, "flop_action_hands": 2}
    assert cells["postflop.afq.Flop"].inputs["any_action_hands"] == 2
    wsd = cells["postflop.wsd.Total"]
    assert (wsd.value, wsd.sample) == (100.0, 1)

    res = chain.resolve(db, 1, hero, [])
    acc = split.plain_acc(db, res)
    assert (acc.flop, acc.flop_sd, acc.flop_win, acc.flop_win_sd) == (2, 1, 1, 1)
    for records in (chain.iter_records(db, res),
                    (chunk for chunk, _ in chain.iter_case_seqs(db, res))):
        acc = split.Acc()
        for chunk in records:
            for hand in chunk:
                acc.add(hand)
        assert (acc.flop, acc.flop_sd, acc.flop_win, acc.flop_win_sd) == (2, 1, 1, 1)


def test_no_sample_for_preflop_winner_or_player_who_folded_before_flop(db):
    # hh writes a summary board by default. A walk has no board.
    walk = hh(["V", "Hero"], "V F", hand_no=1, collected={"Hero": 1.5})
    hero = _hero(
        db, walk.replace("Board [2c 7d 9h Ks 4s]\n", ""),
        hh(["Hero", "S", "B"], "Hero F, S C, B X | S B1, B F", hand_no=2,
           board=["2c", "7d", "9h"], collected={"S": 3}),
    )
    general = compute_general(db, hero)
    assert general.hands == 2
    for key in ("postflop.wtsd.Total", "postflop.wwsf.Total"):
        cell = general.cells[key]
        assert (cell.value, cell.sample) == (None, 0)

    # The player who took the second pot on the flop won without a showdown.
    sb = db.execute("SELECT id FROM players WHERE username = 'S'").fetchone()[0]
    cells = compute_general(db, sb).cells
    assert cells["postflop.wtsd.Total"].value == 0.0
    assert cells["postflop.wwsf.Total"].value == 100.0


def test_flop_decision_is_player_specific_in_a_side_pot(db):
    hero = _hero(db, hh(["Short", "Hero", "BB"], "Short R8, Hero C, BB C | Hero B6, BB F",
                        stacks={"Short": 8}, shows=("Short", "Hero"),
                        cards={"Hero": "AsAd", "Short": "QcQh"}, collected={"Hero": 24}))
    cells = compute_general(db, hero).cells
    for stat in ("wtsd", "wsd", "wwsf"):
        cell = cells[f"postflop.{stat}.Total"]
        assert (cell.sample, cell.value) == (1, 100.0)
    short = db.execute("SELECT id FROM players WHERE username = 'Short'").fetchone()[0]
    short_cells = compute_general(db, short).cells
    for stat in ("wtsd", "wsd", "wwsf"):
        cell = short_cells[f"postflop.{stat}.Total"]
        assert (cell.sample, cell.value) == (0, None)
