"""Fictional decision prices, visible cards and sizing denominators. No user database."""
import duckdb
import pytest

from app.h2n.replay import replay
from app.h2n.seqcodec import encode_sequence
from app.platform.decisions import ACTIONS_TYPES, DECISIONS_COLUMNS, DECISIONS_SQL, action_rows

HAND = """PokerStars Hand #900001:  Hold'em No Limit ($0.50/$1 USD) - 2025/01/01 12:00:00 UTC
Table 'Example' 6-max Seat #1 is the button
Seat 1: Button ($100 in chips)
Seat 2: Small ($100 in chips)
Seat 3: Big ($18 in chips)
Small: posts small blind $0.50
Big: posts big blind $1
*** HOLE CARDS ***
Dealt to Button [Ah Ad]
Button: raises $2 to $3
Small: raises $3 to $6
Big: calls $5
Button: calls $3
*** FLOP *** [8h 3s 8c]
Small: checks
Big: checks
Button: checks
*** TURN *** [8h 3s 8c] [2s]
Small: checks
Big: checks
Button: checks
*** RIVER *** [8h 3s 8c 2s] [Js]
Small: checks
Big: checks
Button: bets $18
Small: folds
Big: calls $12 and is all-in
Uncalled bet ($6) returned to Button
*** SHOW DOWN ***
Button: shows [Ah Ad] (two pair, Aces and Eights)
Big: mucks hand
Button collected $42 from pot
*** SUMMARY ***
Total pot $42 | Rake $0
Board [8h 3s 8c 2s Js]
Seat 1: Button (button) collected ($42)
Seat 2: Small (small blind) folded on the River
Seat 3: Big (big blind) mucked
"""
IDS = {"Button": 1, "Small": 2, "Big": 3}


def test_replay_prices_and_order():
    rows = action_rows("h", HAND, IDS, 2)
    assert rows == action_rows("h", HAND, IDS, 2, encode_sequence(replay(HAND, 2)))
    events = [dict(zip(ACTIONS_TYPES, row, strict=True)) for row in rows]
    assert [v["action_index"] for v in events] == list(range(1, len(rows) + 1))
    assert [v["action"] for v in events[:4]] == ["post_sb", "post_bb", "raise", "raise"]
    assert events[3]["amount_bb"] == 6
    assert events[4]["pot_before_bb"] == 10
    assert events[6]["pot_before_bb"] == 18
    bet, fold, call, refund = events[-4:]
    assert bet["bet_pct_pot"] == 100 and bet["players_remaining"] == 3
    assert fold["pot_odds"] is None
    assert call["facing_action"] == "bet" and call["players_remaining"] == 2
    assert call["effective_stack_bb"] == call["facing_amount_bb"] == 12
    assert call["pot_odds"] == pytest.approx(12 / 42)
    assert call["facing_bet_pct"] == pytest.approx(100 * 12 / 18)
    assert refund["action"] == "uncalled" and refund["amount_bb"] == 6


def test_covering_bet_is_capped_by_largest_live_opponent():
    hand = HAND.replace("Small ($100", "Small ($18")
    events = [dict(zip(ACTIONS_TYPES, r)) for r in action_rows("h", hand, IDS, 2)]
    bet = events[-4]
    assert bet["amount_bb"] == 18 and bet["effective_amount_bb"] == 12
    assert bet["bet_pct_pot"] == pytest.approx(100 * 12 / 18)
    assert events[-3]["pot_odds"] is None


def test_decision_view_excludes_posts_and_reveals_board_one_street_at_a_time():
    with duckdb.connect(":memory:") as db:
        db.execute("CREATE TABLE actions (" + ", ".join(f"{k} {t}" for k, t in ACTIONS_TYPES.items()) + ")")
        db.executemany("INSERT INTO actions VALUES (" + ",".join("?" for _ in ACTIONS_TYPES) + ")",
                       action_rows("h", HAND, IDS, 2))
        db.execute("""
        CREATE TABLE hands AS SELECT 'h' id, 2 site_id, 'cash' session_type, '1' stakes, now() played_at;
        CREATE TABLE players AS SELECT i id, i=1 is_hero FROM range(1,4) t(i);
        CREATE TABLE hand_players AS SELECT 'h' hand_id, id player_id, '3BP' pot_type, 'x' AS position,
            CASE WHEN is_hero THEN 'Ah' END card1, CASE WHEN is_hero THEN 'Ad' END card2,
            CASE WHEN is_hero THEN 5 END hv_river, NULL hv_flop, NULL hv_turn,
            '' line_preflop, '' line_flop, '' line_turn, id != 2 went_to_showdown FROM players;
        CREATE TABLE board_cards AS SELECT 'h' hand_id, * FROM (VALUES
            ('flop',1,'8h',1),('flop',2,'3s',1),('flop',3,'8c',1),('turn',1,'2s',1),
            ('river',1,'Js',1),('river',1,'Qc',2)) t(street,card_order,card,board_number);
        """)
        db.execute("CREATE VIEW decisions AS " + DECISIONS_SQL)
        assert [v[0] for v in db.execute("SELECT * FROM decisions LIMIT 0").description] == list(DECISIONS_COLUMNS)
        assert db.execute("SELECT DISTINCT street, board, board_texture FROM decisions ORDER BY street").fetchall() == [
            ("flop", "8h 3s 8c", "paired/1"), ("preflop", None, None),
            ("river", "8h 3s 8c 2s Js", "paired/3"), ("turn", "8h 3s 8c 2s", "paired/2")]
        assert db.execute("SELECT count(*), countif(cards_known), count(hand_strength) FROM decisions").fetchone() == (15, 5, 1)
        assert db.execute("""SELECT hand_strength, count(*) FROM decisions
            WHERE street='river' AND action='bet' AND bet_pct_pot>=100 GROUP BY 1""").fetchall() == [("overpair", 1)]
