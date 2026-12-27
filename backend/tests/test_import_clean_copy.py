"""A stored refused hand is replaced by a clean copy of the same hand (app/api/import_hands
_clean_copy, contract frontend/src/lib/import/types.ts section 1, `replaced`).

In the synthetic fixture the small blind reads $0.15 at a $0.05/$0.10
table. A second copy of the same hand has the correct $0.05 post.
"""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.main import app

FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r1.txt"
HAND_ID = "RC9600000113"


def _hand(hand_id: str) -> str:
    text = FIXTURE.read_text(encoding="utf-8")
    return next(c for c in re.split(r"\n(?=Poker Hand #)", text)
                if c.startswith(f"Poker Hand #{hand_id}:")).strip()


DAMAGED = _hand(HAND_ID)
CLEAN = DAMAGED.replace("posts small blind $0.15", "posts small blind $0.05")
OTHER = _hand("RC9600000112")   # a valid hand


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _upload(client, *texts: str) -> dict:
    files = {"files": ("hands.txt", "\n\n\n".join(texts).encode(), "text/plain")}
    resp = client.post("/api/import/files/stream", files=files)
    assert resp.status_code == 200, resp.text
    return [json.loads(line) for line in resp.text.splitlines() if line.strip()][-1]


def _stored(db, hand_id: str):
    return db.execute(
        "SELECT h.raw_text, bool_and(hp.h2n_valid), count(*) FROM hands h "
        "JOIN hand_players hp ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id "
        "WHERE h.id = ? GROUP BY h.raw_text", [hand_id]).fetchall()


def test_clean_copy_replaces_a_refused_hand(client, db):
    first = _upload(client, DAMAGED, OTHER)
    assert (first["imported"], first["replaced"]) == (2, 0)
    [(_, valid, players)] = _stored(db, HAND_ID)
    assert valid is False
    db.execute("INSERT INTO hand_notes (hand_id, workspace_id, note) VALUES (?, 1, 'keep me')",
               [HAND_ID])

    again = _upload(client, CLEAN, OTHER)
    assert (again["imported"], again["duplicates"], again["replaced"]) == (0, 1, 1)
    [(raw, valid, players_after)] = _stored(db, HAND_ID)
    assert raw.strip() == CLEAN and valid is True and players_after == players
    # one row per table, nothing left over from the damaged copy
    assert db.execute("SELECT count(*) FROM hands WHERE id = ?", [HAND_ID]).fetchone()[0] == 1
    # the hand's note is keyed by its id and stays
    assert db.execute("SELECT note FROM hand_notes WHERE hand_id = ?", [HAND_ID]).fetchone()[0] == "keep me"


def test_a_damaged_copy_never_replaces_a_stored_hand(client, db):
    _upload(client, CLEAN)
    again = _upload(client, DAMAGED)
    assert (again["duplicates"], again["replaced"]) == (1, 0)
    assert _stored(db, HAND_ID)[0][0].strip() == CLEAN


def test_a_second_damaged_copy_is_a_duplicate(client, db):
    _upload(client, DAMAGED)
    again = _upload(client, DAMAGED)
    assert (again["imported"], again["duplicates"], again["replaced"]) == (0, 1, 0)
    assert _stored(db, HAND_ID)[0][1] is False


def test_one_replacement_per_hand_in_one_upload(client, db):
    _upload(client, DAMAGED)
    again = _upload(client, CLEAN, CLEAN)
    assert (again["duplicates"], again["replaced"]) == (1, 1)
    assert db.execute("SELECT count(*) FROM hands WHERE id = ?", [HAND_ID]).fetchone()[0] == 1
