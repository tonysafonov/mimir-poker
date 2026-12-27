"""Import failures are Mimir Poker's own policy, not checked against Hand2Note's output."""

import pytest

import app.h2n as h2n
from app.api import damaged_hands
from app.api.import_hands import _process_hands, _run_rebuild_sync
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import SIX, hh


TEXT = hh(SIX, "UTG F, MP F, CO F, BTN F, SB F", collected={"BB": 1.5})


def _fail(*args, **kwargs):
    raise RuntimeError("validation test")


def test_failed_check_keeps_the_text_and_a_rebuild_can_recover(db, monkeypatch, caplog):
    monkeypatch.setattr(damaged_hands, "get_read_cursor", lambda: db)
    with monkeypatch.context() as patch:
        patch.setattr(h2n, "hand_rejection", _fail)
        result = _process_hands(db, [TEXT])
        assert (result.imported, result.errors) == (1, 0)
        hid, raw = db.execute("SELECT id, raw_text FROM hands").fetchone()
        assert raw.strip() == TEXT.strip()
        assert f"H2N validity check failed for hand {hid}" in caplog.text
        assert db.execute(
            "SELECT count(*), count(*) FILTER (WHERE h2n_valid IS FALSE), count(h2n_seq) "
            "FROM hand_players").fetchone() == (len(SIX), len(SIX), 1)
        row, = damaged_hands.damaged_hands(1)["refused"]
        assert row["reason"] == "Hand validation failed"
        assert row["repairable"] is False

    row, = damaged_hands.damaged_hands(1)["refused"]
    assert "passed validation on recheck" in row["reason"]
    _run_rebuild_sync(db)
    assert db.execute("SELECT count(*) FROM hand_players WHERE h2n_valid").fetchone() == (len(SIX),)
    assert damaged_hands.damaged_hands(1)["refused_count"] == 0


@pytest.mark.parametrize("step", ["hand_rejection", "build_sequence"])
def test_unverified_hand_is_excluded_for_every_seat(step, monkeypatch):
    parsed = parse_hand_history(TEXT)
    stats = {name: {} for name in [*SIX, "SittingOut"]}
    monkeypatch.setattr(h2n, step, _fail)
    h2n.apply_h2n(parsed, stats)
    assert all(flags["h2n_valid"] is False for flags in stats.values())
