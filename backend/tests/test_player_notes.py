"""Dated player notes and the name card (docs/specs/FIELD.md §14.3, §14.4, §19): the one-time
migration of players.notes, CRUD with its 422 / 404, the legacy note kept in step with the old
single text both ways, note summaries (in the players split rows, the card and the seat facts)
and the card's states (unknown id, hero account, cohort, tournaments)."""

from __future__ import annotations

import datetime as dt

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import player_markers as pm
from app import player_notes as pn
from app.api.import_hands import insert_parsed_hand
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.player_classification import batch_update_player_types
from app.reports import chain as chain_mod
from tests.test_h2n_matcher import hh


@pytest.fixture
def client(db, monkeypatch):
    pm.ensure_schema(db)
    pn.ensure_schema(db)
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()


def _player(db, pid: int, name: str, notes: str | None = None, site_id: int = 1) -> int:
    db.execute("INSERT INTO players (id, site_id, username, notes) VALUES (?, ?, ?, ?)",
               [pid, site_id, name, notes])
    return pid


def _hands(db, n: int, actions: str = "V R2.5, Hero F") -> None:
    for i in range(n):
        insert_parsed_hand(db, parse_hand_history(
            hh(["Hero", "V"], actions, max_seats=2, hand_no=1 + i, collected={"V": 2})))
    batch_update_player_types(db)


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _notes(client, pid: int) -> list[dict]:
    r = client.get(f"/api/names/{pid}/notes")
    assert r.status_code == 200, r.text
    assert r.json()["player_id"] == pid
    return r.json()["notes"]


def _legacy_text(db, pid: int):
    return db.execute("SELECT notes FROM players WHERE id = ?", [pid]).fetchone()[0]


# ── migration ───────────────────────────────────────────────────────────────────────────────


def test_migration_carries_each_old_note_once(client, db):
    db.execute("DELETE FROM settings WHERE key = ?", [pn.MIGRATED_SETTING])
    _player(db, 9001, "A", "loose passive\nnever folds")
    _player(db, 9002, "B", "   ")
    _player(db, 9003, "C", None)
    assert pn.migrate_legacy_notes(db) == 1
    notes = _notes(client, 9001)
    assert len(notes) == 1
    n = notes[0]
    assert n["legacy"] is True and n["text"] == "loose passive\nnever folds"
    assert n["created_at"] is None and n["updated_at"] is None
    assert n["hand_id"] is None and n["workspace_id"] is None
    assert _notes(client, 9002) == [] and _notes(client, 9003) == []
    # once: a later old-style text is not carried over by the migration (the mirror does it)
    db.execute("UPDATE players SET notes = 'later' WHERE id = 9003")
    assert pn.migrate_legacy_notes(db) == 0
    assert _notes(client, 9003) == []


# ── CRUD ────────────────────────────────────────────────────────────────────────────────────


def test_post_list_put_delete(client, db):
    _hands(db, 1)
    hand = db.execute("SELECT id FROM hands WHERE workspace_id = 1").fetchone()[0]
    _player(db, 9001, "A")
    r = client.post("/api/names/9001/notes",
                    json={"text": "  3-bets light from the SB  ", "hand_id": hand,
                          "workspace_id": 1})
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["text"] == "3-bets light from the SB"      # trimmed
    assert first["created_at"] == first["updated_at"] is not None
    assert (first["hand_id"], first["workspace_id"], first["legacy"]) == (hand, 1, False)
    dt.datetime.fromisoformat(first["created_at"])           # local naive ISO
    second = client.post("/api/names/9001/notes", json={"text": "tank-folds river"}).json()
    assert second["hand_id"] is None and second["workspace_id"] is None
    # newest first by updated_at (same second: the newer id first), undated last
    db.execute("UPDATE player_notes SET updated_at = TIMESTAMP '2026-01-01 10:00:00' "
               "WHERE id = ?", [first["id"]])
    db.execute("UPDATE player_notes SET updated_at = TIMESTAMP '2026-02-01 10:00:00' "
               "WHERE id = ?", [second["id"]])
    db.execute("INSERT INTO player_notes (player_id, text, legacy) VALUES (9001, 'old', TRUE)")
    assert [n["text"] for n in _notes(client, 9001)] == [
        "tank-folds river", "3-bets light from the SB", "old"]
    # PUT: new text, updated now, hand / workspace unchanged
    put = client.put(f"/api/names/notes/{first['id']}", json={"text": "4-bets light"})
    assert put.status_code == 200, put.text
    p = put.json()
    assert p["text"] == "4-bets light" and (p["hand_id"], p["workspace_id"]) == (hand, 1)
    assert p["updated_at"] > "2026-02-01T10:00:00" and p["created_at"] == first["created_at"]
    assert _notes(client, 9001)[0]["id"] == first["id"]
    # DELETE
    assert client.delete(f"/api/names/notes/{second['id']}").json() == {"ok": True}
    assert second["id"] not in [n["id"] for n in _notes(client, 9001)]


def test_422_and_404(client, db):
    _player(db, 9001, "A")
    assert client.get("/api/names/424242/notes").status_code == 404
    assert client.post("/api/names/424242/notes", json={"text": "x"}).status_code == 404
    assert client.put("/api/names/notes/424242", json={"text": "x"}).status_code == 404
    assert client.delete("/api/names/notes/424242").status_code == 404
    for bad in ({"text": ""}, {"text": "   \n "}, {"text": "x" * (pn.NOTE_MAX_CHARS + 1)}, {},
                {"text": "ok", "workspace_id": 0}):
        assert client.post("/api/names/9001/notes", json=bad).status_code == 422, bad
    # a hand_id must name a stored hand, in the note's workspace when it has one
    _hands(db, 1)
    hand = db.execute("SELECT id FROM hands WHERE workspace_id = 1").fetchone()[0]
    for bad in ({"text": "x", "hand_id": "nonexistent-hand", "workspace_id": 1},
                {"text": "x", "hand_id": "nonexistent-hand"},
                {"text": "x", "hand_id": hand, "workspace_id": 2}):
        assert client.post("/api/names/9001/notes", json=bad).status_code == 422, bad
    assert client.post("/api/names/9001/notes",
                       json={"text": "x", "hand_id": hand}).status_code == 200
    assert client.post("/api/names/424242/notes",
                       json={"text": "x", "hand_id": "nonexistent-hand"}).status_code == 404
    # the limit counts the trimmed text
    ok = client.post("/api/names/9001/notes", json={"text": "  " + "x" * pn.NOTE_MAX_CHARS + "\n"})
    assert ok.status_code == 200 and len(ok.json()["text"]) == pn.NOTE_MAX_CHARS
    assert client.put(f"/api/names/notes/{ok.json()['id']}", json={"text": " "}).status_code == 422


# ── the legacy note, both ways ──────────────────────────────────────────────────────────────


def test_patch_players_notes_mirrors_into_the_legacy_note(client, db):
    _player(db, 9001, "A")
    dated = client.post("/api/names/9001/notes", json={"text": "dated"}).json()
    assert client.patch("/api/players/9001/notes", json={"notes": "old style"}).status_code == 200
    legacy = [n for n in _notes(client, 9001) if n["legacy"]]
    assert len(legacy) == 1 and legacy[0]["text"] == "old style"
    assert legacy[0]["created_at"] is None and legacy[0]["updated_at"] is not None
    # replaced, not added
    client.patch("/api/players/9001/notes", json={"notes": "old style 2"})
    legacy = [n for n in _notes(client, 9001) if n["legacy"]]
    assert [n["text"] for n in legacy] == ["old style 2"]
    # emptied: the legacy note goes, the dated one stays
    client.patch("/api/players/9001/notes", json={"notes": ""})
    assert [n["id"] for n in _notes(client, 9001)] == [dated["id"]]
    # a colour-only PATCH leaves the notes
    client.patch("/api/players/9001/notes", json={"notes": "again"})
    client.patch("/api/players/9001/notes", json={"color_tag": "1"})
    assert [n["text"] for n in _notes(client, 9001) if n["legacy"]] == ["again"]


def test_writing_the_legacy_note_writes_players_notes(client, db):
    db.execute("DELETE FROM settings WHERE key = ?", [pn.MIGRATED_SETTING])
    _player(db, 9001, "A", "undated text")
    pn.migrate_legacy_notes(db)
    legacy = _notes(client, 9001)[0]
    r = client.put(f"/api/names/notes/{legacy['id']}", json={"text": "edited"})
    assert r.status_code == 200 and r.json()["legacy"] is True
    assert _legacy_text(db, 9001) == "edited"
    # a dated note's PUT leaves players.notes
    dated = client.post("/api/names/9001/notes", json={"text": "dated"}).json()
    client.put(f"/api/names/notes/{dated['id']}", json={"text": "dated 2"})
    assert _legacy_text(db, 9001) == "edited"
    # deleting the legacy note empties the old text too
    assert client.delete(f"/api/names/notes/{legacy['id']}").status_code == 200
    assert _legacy_text(db, 9001) is None
    assert [n["text"] for n in _notes(client, 9001)] == ["dated 2"]


# ── summaries ───────────────────────────────────────────────────────────────────────────────


def test_note_summaries(client, db):
    _player(db, 9001, "A")
    _player(db, 9002, "B")
    long = "y" * (pn.NOTE_PREVIEW_CHARS + 50)
    a = client.post("/api/names/9001/notes", json={"text": "first"}).json()
    b = client.post("/api/names/9001/notes", json={"text": long}).json()
    db.execute("UPDATE player_notes SET updated_at = TIMESTAMP '2026-03-01 09:00:00' WHERE id = ?",
               [a["id"]])
    db.execute("UPDATE player_notes SET updated_at = TIMESTAMP '2026-03-02 09:00:00' WHERE id = ?",
               [b["id"]])
    s = pn.note_summaries(db, [9001, 9002, 424242])
    assert s[9001].count == 2
    assert s[9001].latest.text == "y" * pn.NOTE_PREVIEW_CHARS
    assert s[9001].latest.updated_at == "2026-03-02T09:00:00"
    assert s[9002].model_dump() == {"count": 0, "latest": None}
    assert s[424242].count == 0
    # an undated legacy note alone: its text, no date
    db.execute("INSERT INTO player_notes (player_id, text, legacy) VALUES (9002, 'undated', TRUE)")
    s = pn.note_summaries(db, [9002])
    assert s[9002].count == 1 and s[9002].latest.model_dump() == {"text": "undated",
                                                                   "updated_at": None}


def test_players_split_rows_carry_marker_cohort_and_note(client, db):
    _hands(db, 12)   # V: 12 valid cash hands, a fish by the default rule (min_hands 10)
    vid = _pid(db, "V")
    client.post(f"/api/names/{vid}/notes", json={"text": "opens every button"})

    def split_player() -> dict:
        r = client.post("/api/reports/split", json={"workspace_id": 1, "type": "players",
                                                     "chain": []})
        assert r.status_code == 200, r.text
        rows = [row for row in r.json()["rows"] if row["player"]["id"] == vid]
        assert len(rows) == 1
        return rows[0]["player"]

    p = split_player()
    assert p["reg"] is False and p["cohort"] == "fish"
    assert p["marker"] == {"id": 1, "name": "Fish", "color": "chart-fish"}
    assert p["marker_source"] == "type"
    assert p["note"]["count"] == 1 and p["note"]["latest"]["text"] == "opens every button"
    # after the caches: a manual marker and a new note show at once
    client.patch(f"/api/players/{vid}/notes", json={"color_tag": "2"})
    client.post(f"/api/names/{vid}/notes", json={"text": "second"})
    p = split_player()
    assert p["marker"]["id"] == 2 and p["marker_source"] == "manual" and p["note"]["count"] == 2


# ── the name card ───────────────────────────────────────────────────────────────────────────


def test_name_card(client, db):
    _hands(db, 12)
    vid, hero = _pid(db, "V"), _pid(db, "Hero")
    assert client.get("/api/names/424242/card").status_code == 404
    assert client.get(f"/api/names/{vid}/card", params={"session_type": "spin"}).status_code == 422
    c = client.get(f"/api/names/{vid}/card", params={"workspace_id": 1}).json()
    assert (c["username"], c["site"], c["unstable_name"], c["is_hero"]) == (
        "V", "GG Network", True, False)
    assert c["hands"] == 12 and c["reg"] is False and c["cohort"] == "fish"
    assert c["marker"]["id"] == 1 and c["marker_source"] == "type" and c["color_tag"] is None
    st = c["stats"]
    assert st["hands"] == 12
    assert st["vpip"]["hits"] == st["vpip"]["opps"] == 12 and st["vpip"]["pct"] == 100
    lo, hi = st["vpip"]["ci"]
    assert lo < 100 and hi == 100
    assert c["hands_with_you"] == 12
    assert c["won_from_you"] is not None
    assert c["won_from_you_ci"] is not None and c["won_from_you_ci"][0] <= c["won_from_you"]
    assert c["notes"] == {"count": 0, "latest": None}
    assert c["won_from_you_unit"] == "money"
    # no tournament hands of the name: 0 hands, no figure (its unit still the session type's)
    t = client.get(f"/api/names/{vid}/card", params={"session_type": "tournament"}).json()
    assert t["hands"] == 0 and t["hands_with_you"] == 0 and t["won_from_you"] is None
    assert t["won_from_you_unit"] == "chips"
    assert t["stats"] == c["stats"]          # the cash numbers, whatever the session type
    # a hero account: no "against you" numbers
    h = client.get(f"/api/names/{hero}/card").json()
    assert h["is_hero"] is True and h["hands_with_you"] == 0
    assert h["won_from_you"] is None and h["won_from_you_ci"] is None
    assert h["cohort"] == "reg"


def test_six_max_sample_only_counts_six_seat_cash_hands(db):
    from app.config_sections import put_value, store_rebuild_fingerprint

    _hands(db, 4)
    pid = _pid(db, "V")
    assert pn.name_card(db, 1, pid, "cash").six_max_hands is None
    put_value(db, "game_types", {"reg_rule": {"six_max_profile": True}})
    assert pn.name_card(db, 1, pid, "cash").six_max_hands is None  # still the old verdict
    db.execute("UPDATE hands SET table_size = 6 WHERE id <> (SELECT max(id) FROM hands)")
    db.execute("UPDATE hand_players SET is_tournament = TRUE WHERE hand_id = (SELECT min(id) FROM hands)")
    db.execute("UPDATE hand_players SET h2n_valid = FALSE WHERE hand_id = "
               "(SELECT id FROM hands ORDER BY id LIMIT 1 OFFSET 1)")
    batch_update_player_types(db)
    store_rebuild_fingerprint(db)
    for session, total in (("cash", 2), ("tournament", 1)):
        card = pn.name_card(db, 1, pid, session)
        assert (card.hands, card.six_max_hands) == (total, 1)


def test_name_card_cohorts():
    """The cohort is the player's class (app/player_markers.py, FIELD.md §3.2)."""
    rules = pm.ClassRules(min_hands=10)
    assert pn.cohort_of(None, rules) == "untyped"
    assert pn.cohort_of({"is_reg": None, "hands": 0}, rules) == "untyped"
    assert pn.cohort_of({"is_reg": True, "hands": 3}, rules) == "untyped"   # under min_hands
    assert pn.cohort_of({"is_reg": True, "hands": 10}, rules) == "reg"
    assert pn.cohort_of({"is_reg": False, "hands": 10}, rules) == "fish"
    assert pn.cohort_of({"is_reg": False, "hands": 9}, rules) == "untyped"
    assert pn.cohort_of({"is_reg": False, "hands": None}, rules) == "untyped"
    # set by hand, and a rule of the user's
    assert pn.cohort_of({"is_reg": False, "hands": 9}, rules, "2") == "reg"
    ruled = pm.ClassRules(min_hands=10, fish={"min_hands": 3, "vpip": [50, 100]})
    assert pn.cohort_of({"is_reg": True, "hands": 3, "vpip_hits": 3, "vpip_opps": 3},
                        ruled) == "fish"


def test_name_card_without_hands(client, db):
    _player(db, 9001, "Nobody", site_id=2)
    c = client.get("/api/names/9001/card").json()
    assert c["hands"] == 0 and c["stats"] is None and c["cohort"] == "untyped"
    assert c["marker"] is None and c["marker_source"] is None
    assert c["hands_with_you"] == 0 and c["won_from_you"] is None
    assert c["unstable_name"] is False


def test_name_card_follows_the_session_type_like_the_list(client, db):
    # FIELD.md §14.1, §14.3: in tournaments the card's Won from you is chips, as the names list's
    # column (the Players split's Won From User over the tournament hands) counts it
    from pathlib import Path

    from app.api.import_hands import _process_hands, reset_import_cache
    from app.reports.split import won_from_user
    from app.targets import Target

    gg = Path(__file__).parent / "fixtures" / "ggpoker"
    texts = [(gg / f"{n}.txt").read_text() for n in (
        "sample", "tournament_basic", "tournament_headers", "tournament_allin_ev",
        "tournament_short_stacks")]
    try:
        _process_hands(db, texts, 1)
        chain_mod.clear_cache()
        invalidate_hero_cache()
        hero = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1"
                          ).fetchone()[0]
        res = chain_mod.resolve(db, 1, Target.player(hero, "tournament"), [],
                                session="tournament")
        listed = won_from_user(db, res, opponents=True)
        # an opponent of the tournament hands who won or lost chips to the hero
        vid = next(pid for pid, v in sorted(listed.items()) if abs(v) > 0)
        t = client.get(f"/api/names/{vid}/card", params={"session_type": "tournament"}).json()
        assert t["won_from_you_unit"] == "chips"
        assert t["hands_with_you"] > 0
        assert t["won_from_you"] == pytest.approx(listed[vid], abs=0.01)
        if t["hands_with_you"] >= 2:
            lo, hi = t["won_from_you_ci"]
            assert lo <= t["won_from_you"] <= hi
        c = client.get(f"/api/names/{vid}/card").json()
        assert c["won_from_you_unit"] == "money"
        assert c["hands_with_you"] != t["hands_with_you"] or c["won_from_you"] is None
    finally:
        chain_mod.clear_cache()
        reset_import_cache()


# ── "From hand" links after the hands are gone ──────────────────────────────────────────────


def _linked_note(client, db, ws: int, hand_no: int, text: str) -> dict:
    insert_parsed_hand(db, parse_hand_history(
        hh(["Hero", "V"], "V R2.5, Hero F", max_seats=2, hand_no=hand_no, collected={"V": 2})),
        workspace_id=ws)
    hand = db.execute("SELECT id FROM hands WHERE workspace_id = ? ORDER BY id DESC LIMIT 1",
                      [ws]).fetchone()[0]
    r = client.post(f"/api/names/{_pid(db, 'V')}/notes",
                    json={"text": text, "hand_id": hand, "workspace_id": ws})
    assert r.status_code == 200, r.text
    return r.json()


def test_deleting_a_workspace_drops_its_notes_hand_links(client, db):
    ws2 = client.post("/api/workspaces", json={"name": "Second"}).json()["id"]
    keep = _linked_note(client, db, 1, 1, "kept link")
    gone = _linked_note(client, db, ws2, 2, "link into the deleted workspace")
    # a link without a workspace to a hand stored only in the deleted one
    hand2 = gone["hand_id"]
    loose = client.post(f"/api/names/{_pid(db, 'V')}/notes",
                        json={"text": "loose", "hand_id": hand2}).json()
    assert client.delete(f"/api/workspaces/{ws2}").status_code == 200
    notes = {n["id"]: n for n in _notes(client, _pid(db, "V"))}
    assert (notes[keep["id"]]["hand_id"], notes[keep["id"]]["workspace_id"]) == (keep["hand_id"], 1)
    for n in (gone, loose):
        got = notes[n["id"]]
        assert got["text"] == n["text"] and got["created_at"] == n["created_at"]
        assert got["hand_id"] is None and got["workspace_id"] is None


def test_clearing_a_workspaces_hands_drops_its_notes_hand_links(client, db):
    ws2 = client.post("/api/workspaces", json={"name": "Second"}).json()["id"]
    cleared = _linked_note(client, db, 1, 1, "link into the cleared hands")
    other = _linked_note(client, db, ws2, 2, "link into the other workspace")
    assert client.post("/api/import/clear?workspace_id=1").status_code == 200
    notes = {n["id"]: n for n in _notes(client, _pid(db, "V"))}
    got = notes[cleared["id"]]
    assert got["text"] == cleared["text"]
    assert got["hand_id"] is None and got["workspace_id"] is None
    assert (notes[other["id"]]["hand_id"], notes[other["id"]]["workspace_id"]) == \
        (other["hand_id"], ws2)
