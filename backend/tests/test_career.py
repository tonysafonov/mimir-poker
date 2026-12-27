"""The Home screen's career figures (app/career.py, contract frontend/src/lib/home/types.ts).

Mimir Poker's own numbers, with nothing to match in Hand2Note: the checks are against the hands
themselves, counted a second way, and against the screens that show the same figure.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import career as career_mod
from app.api.import_hands import _process_hands, reset_import_cache
from app.hand_value import MADE_QUADS, MADE_STRAIGHT_FLUSH, STREET_CATEGORIES, hand_facts
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")
CASH_FILES = ("sample", "h2n_parity_r1", "ante_table", "split_pot")


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    texts = [(GG / f"{n}.txt").read_text() for n in (*CASH_FILES, *TOURNAMENT_FILES)]
    _process_hands(db, texts, 1)
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _career(client) -> dict:
    res = client.get("/api/home/career", params={"workspace_id": 1})
    assert res.status_code == 200, res.text
    return res.json()


def test_each_session_type_is_counted_apart(client):
    body = _career(client)
    counts = client.get("/api/session-types", params={"workspace_id": 1}).json()
    assert body["cash"]["hands"] == counts["cash_hands"]
    assert body["tournament"]["hands"] == counts["tournament_hands"]


def test_session_figures_are_the_review_list(client):
    body = _career(client)
    for session in ("cash", "tournament"):
        listed = client.get("/api/sessions", params={"workspace_id": 1, "session_type": session}).json()
        rows = listed["sessions"]
        facts = body[session]
        assert facts["sessions"] == len(rows)
        assert facts["played_s"] == sum(r["duration_s"] for r in rows)
        assert facts["winning_sessions"] == sum(1 for r in rows if (r["won_bb"] or 0) > 0)
        best = facts["best_session"]
        if session == "cash":
            top = max(rows, key=lambda r: r["won"] or 0)
            assert best["won"] == pytest.approx(top["won"]) and best["start"] == top["start"]
        else:
            assert best is None or best["won"] is None
            if best:
                assert best["won_bb"] == pytest.approx(max(r["won_bb"] or 0 for r in rows))


def test_cash_records_are_the_most_money_and_tournament_records_the_most_bb(client, db):
    body = _career(client)
    pid = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1").fetchone()[0]
    most, least = db.execute(
        "SELECT MAX(CAST(won AS DOUBLE)), MIN(CAST(won AS DOUBLE)) FROM hand_players "
        "WHERE player_id = ? AND is_tournament IS NOT TRUE AND COALESCE(h2n_valid, TRUE)",
        [pid]).fetchone()
    cash = {r["kind"]: r for r in body["records"] if r["session_type"] == "cash"}
    assert cash["biggest_pot"]["won"] == pytest.approx(most)
    assert cash["biggest_loss"]["won"] == pytest.approx(least)
    tour = {r["kind"]: r for r in body["records"] if r["session_type"] == "tournament"}
    assert tour["biggest_pot"]["won_bb"] == pytest.approx(body["tournament"]["biggest_pot_bb"])
    assert tour["biggest_loss"]["won_bb"] == pytest.approx(-body["tournament"]["biggest_loss_bb"])
    assert all(r["won"] is None and r["ev"] is None for r in tour.values())


def test_record_hands_stay_in_their_session_type(client, db):
    body = _career(client)
    for session, flag in (("cash", False), ("tournament", True)):
        records = {r["kind"]: r for r in body["records"] if r["session_type"] == session}
        ids = [r["hand_id"] for r in records.values()]
        found = db.execute(
            "SELECT DISTINCT is_tournament IS TRUE FROM hand_players WHERE hand_id IN "
            f"({','.join('?' * len(ids))})", ids).fetchall()
        assert found == [(flag,)]


def test_luck_is_won_minus_ev(client, db):
    body = _career(client)
    cash = body["cash"]
    assert cash["best_suckout_bb"] >= 0 and cash["worst_beat_bb"] >= 0
    for record in body["records"]:
        if record["session_type"] == "tournament" and record["kind"] in ("best_suckout", "worst_beat"):
            gap = record["won_bb"] - record["ev_bb"]
            expected = (body["tournament"]["best_suckout_bb"] if record["kind"] == "best_suckout"
                        else -body["tournament"]["worst_beat_bb"])
            assert gap == pytest.approx(expected)
        if record["kind"] == "best_suckout":
            assert record["won_bb"] > record["ev_bb"]
        if record["kind"] == "worst_beat":
            assert record["won_bb"] < record["ev_bb"]


def _hero_row(db, hand_id: str) -> dict:
    cur = db.execute(
        "SELECT hp.*, h.raw_text FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "JOIN players p ON p.id = hp.player_id WHERE hp.hand_id = ? AND p.username = 'Hero'",
        [hand_id])
    names = [d[0] for d in cur.description]
    return dict(zip(names, cur.fetchone()))


def test_every_record_kind_is_known_and_once_per_session_type(client):
    records = _career(client)["records"]
    assert {r["kind"] for r in records} <= set(career_mod.RECORD_KINDS)
    for session in ("cash", "tournament"):
        kinds = [r["kind"] for r in records if r["session_type"] == session]
        assert len(kinds) == len(set(kinds))
        assert kinds == [k for k in career_mod.RECORD_KINDS if k in kinds]


def test_biggest_bluff_excludes_weak_pairs():
    river = STREET_CATEGORIES["river"]
    assert {river[i].key for i in career_mod._RIVER_AIR} == {
        "nut_flush_blocker", "busted_draw", "unpaired_ace", "high_card",
    }


def test_play_records_hold_their_definition(client, db):
    body = _career(client)
    air = {"nut_flush_blocker", "busted_draw", "unpaired_ace", "high_card"}
    for r in body["records"]:
        hp = _hero_row(db, r["hand_id"])
        if r["kind"] == "biggest_bluff":
            assert hp["is_winner"] and not hp["went_to_showdown"]
            assert STREET_CATEGORIES["river"][hp["hv_river"]].key in air
            assert (hp["river_bets"] or 0) + (hp["river_raises"] or 0) > 0
            assert r["won_bb"] > 0
        elif r["kind"] == "best_call":
            assert hp["won_at_showdown"] and hp["river_calls"] > 0 and r["won_bb"] > 0
            assert (hp["river_bets"] or 0) + (hp["river_raises"] or 0) == 0
        elif r["kind"] == "biggest_fold":
            assert hp["river_folds"] > 0 and r["won_bb"] < 0
        elif r["kind"] == "aces_cracked":
            assert r["card1"][0] == r["card2"][0] == "A" and hp["vpip"] and r["won_bb"] < 0
        elif r["kind"] == "hammer_win":
            assert {r["card1"][0], r["card2"][0]} == {"7", "2"} and r["card1"][1] != r["card2"][1]
            assert r["won_bb"] > 0
        if r["kind"] == "best_hand":
            assert r["made"] in career_mod.BEST_HANDS
        else:
            assert r["made"] is None


def test_the_best_hand_is_the_strongest_then_the_most_won(db, monkeypatch):
    calls = iter(["flush", "quads", "straight", "quads"])
    monkeypatch.setattr(career_mod, "hand_facts", lambda hole, board: type("F", (), {"made": next(calls)}))

    class Rows:
        def fetchall(self):
            return [(f"h{i}", "As", "Ks", won, ["2c", "3c", "4c", "5c", "6c"])
                    for i, won in enumerate((50.0, 10.0, 99.0, 30.0))]

    fake = type("Db", (), {"execute": lambda self, sql, params: Rows()})()
    target = type("T", (), {"pred": lambda self, col: "TRUE", "hp_scope": lambda self, a: "TRUE",
                            "param": 1})()
    counts, best = career_mod._made_hands(fake, 1, target, "0")
    assert counts["quads"] == 2
    assert best == ("h3", "quads")


def test_a_player_with_no_tournament_hands_has_no_tournament_block(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _process_hands(db, [(GG / "sample.txt").read_text()], 1)
    body = TestClient(app).get("/api/home/career", params={"workspace_id": 1}).json()
    assert body["cash"]["hands"] > 0
    assert body["tournament"] is None
    assert all(r["session_type"] == "cash" for r in body["records"])
    invalidate_hero_cache()
    reset_import_cache()


def test_an_empty_database_answers_an_empty_career(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    body = TestClient(app).get("/api/home/career", params={"workspace_id": 1}).json()
    assert body["cash"] is None and body["tournament"] is None and body["player"] is None
    assert body["records"] == []
    assert body["study"]["notes"] == 0


def test_the_card_names_the_room_and_stake_with_the_most_hands(client, db):
    body = _career(client)
    pid = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1").fetchone()[0]
    stakes = db.execute(
        "SELECT CAST(h.bb_amount AS DOUBLE), COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "WHERE hp.player_id = ? AND hp.is_tournament IS NOT TRUE AND COALESCE(hp.h2n_valid, TRUE) "
        "GROUP BY 1 ORDER BY 2 DESC, 1 DESC", [pid]).fetchall()
    assert body["cash"]["main_stake_bb"] == pytest.approx(stakes[0][0])
    site = db.execute("SELECT name FROM sites WHERE id = 1").fetchone()[0]
    assert body["cash"]["main_room"] == site and body["tournament"]["main_room"] == site
    assert body["tournament"]["main_stake_bb"] is None


def test_unknown_player_is_404(client):
    res = client.get("/api/home/career", params={"workspace_id": 1, "player_id": 999_999})
    assert res.status_code == 404


def test_milestones_are_in_order_and_only_reached_counts(client, monkeypatch):
    monkeypatch.setattr(career_mod, "MILESTONE_HANDS", (1, 2, 10_000_000))
    miles = _career(client)["cash"]["milestones"]
    assert [m["hands"] for m in miles] == [1, 2]
    assert miles[0]["at"] <= miles[1]["at"]


def test_saved_spots_and_notes_count_as_study(client, db):
    hand = db.execute("SELECT id FROM hands WHERE workspace_id = 1 LIMIT 1").fetchone()[0]
    db.execute("INSERT INTO hand_notes (hand_id, note, workspace_id) VALUES (?, 'read this', 1)", [hand])
    db.execute("INSERT INTO settings (key, value) VALUES (?, ?)",
               [career_mod.settings_key(1), '{"spots": [{"id": "a"}, {"id": "b"}]}'])
    study = _career(client)["study"]
    assert study["notes"] == 1
    assert study["saved_spots"] == 2


@pytest.mark.parametrize("hole,board,made", [
    (("Ks", "Kh"), ("Kd", "Kc", "2h", "7d", "9s"), MADE_QUADS),
    (("9s", "8s"), ("7s", "6s", "5s", "2d", "3c"), MADE_STRAIGHT_FLUSH),
    (("As", "Ks"), ("Qs", "Js", "Ts", "2d", "3c"), MADE_STRAIGHT_FLUSH),
])
def test_the_evaluator_names_the_hands_the_badges_count(hole, board, made):
    assert hand_facts(hole, board).made == made
