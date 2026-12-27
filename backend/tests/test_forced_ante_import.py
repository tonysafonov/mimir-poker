"""An automatic board and a voluntary all-in stay distinct after a rebuild."""

import pytest

from app.api.import_hands import _run_rebuild_sync, insert_parsed_hand
from app.parsers.ggpoker import parse_hand_history
from tests.forced_ante import ANTE_ONLY
from tests.test_h2n_matcher import hh


@pytest.mark.slow
def test_forced_ante_flag_and_chips_survive_rebuild(db):
    # Some tournament histories list zero blinds after all stacks were posted.
    text = ANTE_ONLY.replace("*** HOLE CARDS ***", "Hero: posts small blind 0\n"
                              "Middle: posts big blind 0\n*** HOLE CARDS ***")
    forced = insert_parsed_hand(db, parse_hand_history(text))
    regular = insert_parsed_hand(db, parse_hand_history(hh(
        ["Hero", "V"], "Hero R100, V C", hand_no=39,
        cards={"Hero": "AsAd", "V": "QcQh"}, shows=("Hero", "V"), collected={"Hero": 200})))

    def results():
        assert dict(db.execute("SELECT id, forced_ante_all_in FROM hands").fetchall()) == {
            forced: True, regular: False,
        }
        rows = db.execute("""
            SELECT p.username, hp.won_chips, hp.won_ev_chips FROM hand_players hp
            JOIN players p ON p.id = hp.player_id
            WHERE hp.workspace_id = 1 AND hp.hand_id = ? AND hp.is_tournament
            ORDER BY p.username
        """, [forced]).fetchall()
        assert {name: won for name, won, _ in rows} == {"Hero": 20, "Middle": 0, "Deep": -20}
        assert sum(ev for _, _, ev in rows) == pytest.approx(0, abs=1e-8)
        # Independent enumeration of all C(46, 5) boards with all six known
        # cards removed. Split ties separately in the main and side pots.
        assert {name: ev for name, _, ev in rows} == pytest.approx({
            "Hero": 27827780 / 1370754 - 10,
            "Middle": 29544540 / 1370754 - 20,
            "Deep": 11165380 / 1370754 - 20,
        })
        return rows

    expected = results()
    db.execute("UPDATE hands SET forced_ante_all_in = NOT forced_ante_all_in")
    _run_rebuild_sync(db)
    assert results() == expected
