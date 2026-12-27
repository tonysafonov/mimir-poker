"""Reading damaged GGPoker hands repaired (app/hand_repair.py, setting `hand_repair`, off by
default; docs/specs/H2N-COMPATIBLE-STATS.md 2.1).

Off: a refused hand stays left out of every number, as Hand2Note does. On: a refused GG cash
hand whose damage can be undone is read repaired; hands.raw_text keeps the downloaded text and
hands.text_repair says what was read differently; a rebuild repeats it, and a rebuild with the
setting off gives the refused hand back. Not checked against Hand2Note's output.
"""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import config_sections as cs
from app.api.import_hands import _run_rebuild_sync
from app.h2n import hand_rejection
from app.hand_repair import repair
from app.main import app
from app.parsers.ggpoker import parse_hand_history

FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r1.txt"


def _hand(hand_id: str) -> str:
    text = FIXTURE.read_text(encoding="utf-8")
    return next(c for c in re.split(r"\n(?=Poker Hand #)", text)
                if c.startswith(f"Poker Hand #{hand_id}:")).strip()


BET_AND_MUCK = _hand("HD9600000114")   # "Ivy: Bet & Muck folds" on the river


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _upload(client, *texts: str) -> dict:
    files = {"files": ("hands.txt", "\n\n\n".join(texts).encode(), "text/plain")}
    resp = client.post("/api/import/files/stream", files=files)
    assert resp.status_code == 200, resp.text
    return [json.loads(line) for line in resp.text.splitlines() if line.strip()][-1]


def _row(db, hand_id: str):
    return db.execute(
        "SELECT h.raw_text, h.text_repair, bool_and(hp.h2n_valid) FROM hands h "
        "JOIN hand_players hp ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id "
        "WHERE h.id = ? GROUP BY ALL", [hand_id]).fetchone()


def test_bet_and_muck_is_read_as_a_fold():
    assert hand_rejection(parse_hand_history(BET_AND_MUCK)) == "unknown GG action line (Bet & Muck)"
    fix = repair(BET_AND_MUCK)
    assert fix is not None and fix.note == '"Bet & Muck folds" read as a fold'
    assert "Ivy: folds" in fix.text and "Bet & Muck" not in fix.text
    assert hand_rejection(parse_hand_history(fix.text)) is None


def test_a_hand_that_is_not_damaged_has_no_repair():
    assert repair(_hand("RC9600000112")) is None


def test_setting_is_off_by_default_and_off_keeps_the_refusal(client, db):
    assert cs.hand_repair_enabled(db) is False
    _upload(client, BET_AND_MUCK)
    raw, note, valid = _row(db, "HD9600000114")
    assert (note, valid) == (None, False)


def test_setting_on_reads_the_hand_repaired_and_keeps_the_download(client, db):
    assert client.put("/api/config/hand_repair", json={"enabled": True}).status_code == 200
    _upload(client, BET_AND_MUCK)
    raw, note, valid = _row(db, "HD9600000114")
    assert raw.strip() == BET_AND_MUCK          # the downloaded text is what is stored
    assert note == '"Bet & Muck folds" read as a fold'
    assert valid is True


def test_rebuild_follows_the_setting(client, db):
    _upload(client, BET_AND_MUCK)
    cs.put_value(db, "hand_repair", {"enabled": True})
    _run_rebuild_sync(db)
    assert _row(db, "HD9600000114")[1:] == ('"Bet & Muck folds" read as a fold', True)
    cs.put_value(db, "hand_repair", {"enabled": False})
    _run_rebuild_sync(db)
    assert _row(db, "HD9600000114")[1:] == (None, False)


def test_fingerprint_unchanged_while_off_and_moves_when_on(db):
    off = cs.current_fingerprint(db)
    cs.put_value(db, "hand_repair", {"enabled": False})
    assert cs.current_fingerprint(db) == off
    cs.put_value(db, "hand_repair", {"enabled": True})
    assert cs.current_fingerprint(db) != off


# ── One damaged amount, repaired from its other record ─────────────────────────────────────
# The fixture includes damaged posts and wagers. Start with a clean hand for
# the edits that should be reversible byte for byte.

CLEAN = _hand("RC9600000112")


@pytest.mark.parametrize("hand_id, note", [
    ("RC9600000101", 'big blind post from the header: "Hero: posts big blind $1.5" read as '
                     '"Hero: posts big blind $0.1"'),
    ("RC9600000104", 'call from the amount to call: "Hero: calls $0.9" read as "Hero: calls $0.2"'),
    ("RC9600000102", 'bet from the call that answers it: "Clay: bets $2.5" read as '
                     '"Clay: bets $1.5"'),
    ("RC9600000113", 'small blind post from the header: "Plum: posts small blind $0.15" read as '
                     '"Plum: posts small blind $0.05"'),
])
def test_damaged_amounts(hand_id, note):
    text = _hand(hand_id)
    assert hand_rejection(parse_hand_history(text)) is not None
    fix = repair(text)
    assert fix is not None and fix.note == note
    assert hand_rejection(parse_hand_history(fix.text)) is None


@pytest.mark.parametrize("damage, fixed_line, why", [
    (("($0.02/$0.05)", "($0.92/$0.05)"), "($0.02/$0.05)", "header blinds from the blind posts"),
    (("($0.02/$0.05)", "($0.05/$0.0)"), "($0.02/$0.05)", "header blinds from the blind posts"),
    (("posts big blind $0.05", "posts big blind $005"), "Hero: posts big blind $0.05",
     "big blind post from the header"),
    (("raises $0.15 to $0.2", "raises $0.15 to $0.03"), "Stone: raises $0.15 to $0.2",
     "raise total from its size"),
    (("Hero: calls $0.15", "Hero: calls $0.8"), "Hero: calls $0.15", "call from the amount to call"),
    (("Stone collected $0.4", "Stone collected $04"), "Stone collected $0.4 from pot",
     "collected amount from the summary"),
])
def test_one_damaged_amount_is_read_back(damage, fixed_line, why):
    damaged = CLEAN.replace(*damage)
    assert damaged != CLEAN and hand_rejection(parse_hand_history(damaged)) is not None
    fix = repair(damaged)
    assert fix is not None and fix.note.startswith(why)
    assert fix.text == CLEAN and fixed_line in fix.text


def test_two_damaged_amounts_stay_refused():
    damaged = CLEAN.replace("posts big blind $0.05", "posts big blind $005").replace(
        "Hero: calls $0.15", "Hero: calls $0.8")
    assert hand_rejection(parse_hand_history(damaged)) is not None
    assert repair(damaged) is None


def test_a_damaged_stack_is_not_repaired():
    """A stack the rules don't refuse stays as downloaded: the hand is not refused."""
    damaged = CLEAN.replace("Seat 4: Stone ($9 in chips)", "Seat 4: Stone ($90 in chips)")
    assert damaged != CLEAN
    assert hand_rejection(parse_hand_history(damaged)) is None
    assert repair(damaged) is None


def test_import_reads_an_amount_repair_and_stores_the_download(client, db):
    cs.put_value(db, "hand_repair", {"enabled": True})
    damaged = _hand("RC9600000113")
    _upload(client, damaged)
    raw, note, valid = _row(db, "RC9600000113")
    assert raw.strip() == damaged and valid is True
    assert note.startswith("small blind post from the header")
    stakes = db.execute("SELECT stakes FROM hands WHERE id = 'RC9600000113'").fetchone()[0]
    assert stakes == "$0.05/$0.10"   # not the $0.05/$0.30 the damaged post gave


# ── Databases › Damaged hands (GET /api/damaged-hands) ────────────────────────────────────


def test_damaged_hands_lists_refused_hands_days_and_what_repair_would_do(client, db):
    _upload(client, BET_AND_MUCK, _hand("RC9600000113"), CLEAN)
    body = client.get("/api/damaged-hands", params={"workspace_id": 1}).json()
    assert body["repair_enabled"] is False
    assert (body["refused_count"], body["repairable_count"], body["repaired_count"]) == (2, 2, 0)
    by_id = {r["id"]: r for r in body["refused"]}
    assert by_id["HD9600000114"]["reason"] == "unknown GG action line (Bet & Muck)"
    assert by_id["RC9600000113"]["repairable"] is True
    assert sum(d["hands"] for d in body["days"]) == 2

    cs.put_value(db, "hand_repair", {"enabled": True})
    _run_rebuild_sync(db)
    body = client.get("/api/damaged-hands", params={"workspace_id": 1}).json()
    assert (body["refused_count"], body["repaired_count"]) == (0, 2)
    notes = {r["id"]: r["note"] for r in body["repaired"]}
    assert notes["HD9600000114"] == '"Bet & Muck folds" read as a fold'
    assert body["days"] == []
