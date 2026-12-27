"""Hands of rooms no longer read (iPoker, site id 6): app/unsupported_hands.py and
GET / DELETE /api/unsupported-hands (contract: frontend/src/lib/databases/unsupported-hands.ts).

A database written by an older version holds iPoker hands with all their derived rows. The
iPoker parser is gone, so the rows are seeded directly (a minimal hand text). init_schema moves
them out of every number once: the hand and everything derived from it goes, the text is kept
in `unsupported_hands` for export or deletion, the player-level rows are refreshed, and a
second run (or a database without such hands) changes nothing.
"""

from __future__ import annotations

from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation, unsupported_hands
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.heroes import invalidate_hero_cache
from app.main import app

FIX = Path(__file__).parent / "fixtures"
IP_TEXT = '<session sessioncode="777"><game gamecode="9123456789"><general></general></game></session>'
IP_HAND = "9123456789"


def _gg_texts() -> list[str]:
    return [(FIX / "ggpoker" / "h2n_parity_r1.txt").read_text(encoding="utf-8")]


def _seed_ipoker_hand(db, ws: int = 1) -> int:
    """An iPoker hand as an older version stored it: hands row, two hand_players rows (the user
    with known cards and an opponent), an action, a board card, stored facts, a note, a mark, a
    legacy tag, a tournament, a player note linked to the hand. Returns the user's player id."""
    pid = db.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM players").fetchone()[0]
    db.execute("INSERT INTO players (id, site_id, username) VALUES (?, 6, 'IpHero'), (?, 6, 'IpVillain')",
               [pid, pid + 1])
    db.execute(
        "INSERT INTO hands (id, workspace_id, site_id, played_at, game_type, stakes, sb_amount, "
        "bb_amount, raw_text, imported_at, session_type, tournament_id) VALUES "
        "(?, ?, 6, TIMESTAMP '2024-02-01 10:00:00', 'NLH', '$0.05/$0.10', 0.05, 0.10, ?, "
        "TIMESTAMP '2024-02-02 09:00:00', 'cash', NULL)", [IP_HAND, ws, IP_TEXT])
    hp_id = db.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM hand_players").fetchone()[0]
    db.execute(
        "INSERT INTO hand_players (id, hand_id, workspace_id, player_id, seat, position, card1, card2) "
        "VALUES (?, ?, ?, ?, 1, 'BTN', 'Ah', 'Kd'), (?, ?, ?, ?, 2, 'BB', NULL, NULL)",
        [hp_id, IP_HAND, ws, pid, hp_id + 1, IP_HAND, ws, pid + 1])
    act_id = db.execute("SELECT COALESCE(MAX(id), 0) + 1 FROM actions").fetchone()[0]
    db.execute("INSERT INTO actions (id, hand_id, workspace_id, player_id, street, action_order, "
               "action_type) VALUES (?, ?, ?, ?, 'preflop', 1, 'raise')", [act_id, IP_HAND, ws, pid])
    db.execute("INSERT INTO board_cards (hand_id, workspace_id, street, card, card_order) "
               "VALUES (?, ?, 'flop', '2c', 1)", [IP_HAND, ws])
    db.execute("INSERT INTO hp_row_facts (workspace_id, hp_id, row_id, code) VALUES (?, ?, 255, 0)",
               [ws, hp_id])
    db.execute("INSERT INTO hand_notes (hand_id, workspace_id, note) VALUES (?, ?, 'ip note')", [IP_HAND, ws])
    db.execute("INSERT INTO hand_tags (hand_id, workspace_id, tag) VALUES (?, ?, 'old')", [IP_HAND, ws])
    db.execute("INSERT INTO marked_hands (workspace_id, hand_id, player_id) VALUES (?, ?, ?)",
               [ws, IP_HAND, pid])
    db.execute("INSERT INTO tournaments (workspace_id, site_id, tournament_id, name) "
               "VALUES (?, 6, 612345678, 'Twister')", [ws])
    db.execute("INSERT INTO player_notes (player_id, text, created_at, updated_at, hand_id, "
               "workspace_id, legacy) VALUES (?, 'from the iPoker hand', now(), now(), ?, ?, FALSE)",
               [pid, IP_HAND, ws])
    return pid


def _stat_rows(db) -> dict[str, int]:
    q = {
        "hands": "SELECT COUNT(*) FROM hands WHERE site_id = 6",
        "hand_players": f"SELECT COUNT(*) FROM hand_players WHERE hand_id = '{IP_HAND}'",
        "actions": f"SELECT COUNT(*) FROM actions WHERE hand_id = '{IP_HAND}'",
        "board_cards": f"SELECT COUNT(*) FROM board_cards WHERE hand_id = '{IP_HAND}'",
        "hp_row_facts": "SELECT COUNT(*) FROM hp_row_facts WHERE hp_id NOT IN (SELECT id FROM hand_players)",
        "hand_notes": f"SELECT COUNT(*) FROM hand_notes WHERE hand_id = '{IP_HAND}'",
        "hand_tags": f"SELECT COUNT(*) FROM hand_tags WHERE hand_id = '{IP_HAND}'",
        "marked_hands": f"SELECT COUNT(*) FROM marked_hands WHERE hand_id = '{IP_HAND}'",
        "tournaments": "SELECT COUNT(*) FROM tournaments WHERE site_id = 6",
        "note_links": f"SELECT COUNT(*) FROM player_notes WHERE hand_id = '{IP_HAND}'",
        "hero_accounts": "SELECT COUNT(*) FROM hero_accounts WHERE site_id = 6",
        "classifications": "SELECT COUNT(*) FROM player_classifications WHERE player_id IN "
                           "(SELECT id FROM players WHERE site_id = 6)",
    }
    return {k: db.execute(v).fetchone()[0] for k, v in q.items()}


@pytest.fixture
def seeded(monkeypatch):
    """A database with GG hands and one iPoker hand stored by an older version (the player
    pass and hero detection ran over both)."""
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    _process_hands(conn, _gg_texts(), 1)
    pid = _seed_ipoker_hand(conn)
    from app.api.import_hands import finalize_import
    finalize_import(conn, workspace_id=1)
    invalidate_hero_cache()
    reset_import_cache()
    monkeypatch.setattr(app_db, "_conn", conn)
    yield conn, pid
    conn.close()


def test_move_takes_the_hands_out_of_every_number_and_keeps_their_text(seeded):
    db, pid = seeded
    before = _stat_rows(db)
    assert before["hands"] == 1 and before["hand_players"] == 2 and before["hero_accounts"] == 1
    assert before["classifications"] > 0
    gg_hands = db.execute("SELECT COUNT(*) FROM hands WHERE site_id = 1").fetchone()[0]
    gg_hp = db.execute("SELECT COUNT(*) FROM hand_players WHERE hand_id <> ?", [IP_HAND]).fetchone()[0]
    gen = data_generation.current()

    assert unsupported_hands.move_unsupported(db) == 1

    assert set(_stat_rows(db).values()) == {0}
    assert data_generation.current() > gen
    assert unsupported_hands.pop_startup_change() is True
    # The other rooms' hands are untouched
    assert db.execute("SELECT COUNT(*) FROM hands WHERE site_id = 1").fetchone()[0] == gg_hands
    assert db.execute("SELECT COUNT(*) FROM hand_players").fetchone()[0] == gg_hp
    # The note keeps its text, without the link
    assert db.execute("SELECT text, workspace_id FROM player_notes WHERE player_id = ?",
                      [pid]).fetchone() == ("from the iPoker hand", None)
    row = db.execute("SELECT workspace_id, id, site_id, played_at, imported_at, raw_text "
                     "FROM unsupported_hands").fetchall()
    assert len(row) == 1 and row[0][:3] == (1, IP_HAND, 6) and row[0][5] == IP_TEXT
    assert str(row[0][3]) == "2024-02-01 10:00:00" and str(row[0][4]) == "2024-02-02 09:00:00"


def test_second_run_and_a_database_without_such_hands_change_nothing(seeded):
    db, _ = seeded
    unsupported_hands.move_unsupported(db)
    unsupported_hands.pop_startup_change()
    gen = data_generation.current()
    assert unsupported_hands.move_unsupported(db) == 0
    assert data_generation.current() == gen and unsupported_hands.pop_startup_change() is False
    assert db.execute("SELECT COUNT(*) FROM unsupported_hands").fetchone()[0] == 1
    # init_schema runs it too: still one kept hand, nothing else moves
    init_schema(db)
    assert db.execute("SELECT COUNT(*) FROM unsupported_hands").fetchone()[0] == 1
    fresh = duckdb.connect(":memory:")
    init_schema(fresh)
    assert unsupported_hands.move_unsupported(fresh) == 0
    assert fresh.execute("SELECT COUNT(*) FROM unsupported_hands").fetchone()[0] == 0
    fresh.close()


def test_init_schema_moves_them_before_a_rebuild_could_meet_them(seeded):
    db, _ = seeded
    init_schema(db)
    assert db.execute("SELECT COUNT(*) FROM hands WHERE site_id = 6").fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM unsupported_hands").fetchone()[0] == 1


def test_endpoints_count_export_and_delete(seeded):
    db, _ = seeded
    client = TestClient(app)
    assert client.get("/api/unsupported-hands", params={"workspace_id": 1}).json() == {
        "count": 0, "rooms": []}
    assert client.get("/api/unsupported-hands/export", params={"workspace_id": 1}).status_code == 404
    unsupported_hands.move_unsupported(db)
    assert client.get("/api/unsupported-hands", params={"workspace_id": 1}).json() == {
        "count": 1, "rooms": [{"site_id": 6, "room": "iPoker", "count": 1}]}
    assert client.get("/api/unsupported-hands", params={"workspace_id": 2}).json()["count"] == 0
    r = client.get("/api/unsupported-hands/export", params={"workspace_id": 1})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/plain")
    assert "attachment" in r.headers["content-disposition"]
    assert r.text == IP_TEXT + "\n"
    assert client.delete("/api/unsupported-hands", params={"workspace_id": 1}).json() == {"deleted": 1}
    assert client.get("/api/unsupported-hands", params={"workspace_id": 1}).json()["count"] == 0
    assert client.delete("/api/unsupported-hands", params={"workspace_id": 1}).json() == {"deleted": 0}


def test_export_separates_hands_oldest_first(seeded):
    db, _ = seeded
    unsupported_hands.move_unsupported(db)
    db.execute("INSERT INTO unsupported_hands (workspace_id, id, site_id, played_at, raw_text) "
               "VALUES (1, 'older', 6, TIMESTAMP '2023-01-01 00:00:00', '<session>older</session>')")
    r = TestClient(app).get("/api/unsupported-hands/export", params={"workspace_id": 1})
    assert r.text == "<session>older</session>\n\n\n" + IP_TEXT + "\n"


def test_clearing_the_workspace_drops_them(seeded):
    db, _ = seeded
    unsupported_hands.move_unsupported(db)
    assert TestClient(app).post("/api/import/clear", params={"workspace_id": 1}).status_code == 200
    assert db.execute("SELECT COUNT(*) FROM unsupported_hands").fetchone()[0] == 0
