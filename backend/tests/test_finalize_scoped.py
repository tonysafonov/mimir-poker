"""Scoped finalize == full finalize.

Small imports and auto-import ticks recompute only the players they wrote rows for, and hero
detection skips its workspace scan when an append can't change the auto-detected accounts.
Property: after any sequence of small imports (files, ticks + deferred pass, uploads, a clear)
into a database, every table the finalize writes holds what full passes over every workspace
give.
"""

import asyncio
import glob
import random
from pathlib import Path

import pytest

import app.api.import_hands as ih
from app import auto_import as ai
from app import heroes
from app import db as app_db
from app.parsers import detect_parser, ggpoker

BACKEND = Path(__file__).resolve().parent.parent
FIXTURE_20K = BACKEND / "tests" / "fixtures" / "bench_sample_20k.txt"

pytestmark = pytest.mark.slow   # repeated imports of 20k-fixture slices (10-25 s a test)


def _pool() -> list[tuple[str, object]]:
    """Hands of every site fixture (heroes with different names and counts: the auto-detected
    top-N moves) plus a slice of the 20k fixture (opponents with enough hands to classify).
    Hands with a 'Player1' are left out: that name is the hero on several sites, and players
    with equal counts and equal names tie in detect_heroes' ranking (either may be kept, in a
    full scan as well)."""
    out: list[tuple[str, object]] = []
    for f in sorted(glob.glob(str(BACKEND / "tests" / "fixtures" / "*" / "*.txt"))):
        if "bench_sample" in f or "/money/" in f:
            continue
        text = Path(f).read_text(encoding="utf-8", errors="replace")
        parser = detect_parser(text[:500])
        if parser is None:
            continue
        out += [(h, parser) for h in ih._split_upload_text(parser, [text]) if "Player1" not in h]
    with open(FIXTURE_20K, encoding="utf-8") as f:
        head = f.read(700 * 1600)
    out += [(h.strip(), ggpoker) for h in ggpoker.split_hands(head) if h.strip()][:600]
    return out


def _state(db):
    return (
        db.execute("SELECT id, first_seen, last_seen FROM players ORDER BY id").fetchall(),
        db.execute("SELECT player_id, workspace_id, player_type, is_reg FROM player_classifications "
                   "ORDER BY player_id, workspace_id").fetchall(),
        db.execute("SELECT workspace_id, site_id, username, source FROM hero_accounts "
                   "ORDER BY ALL").fetchall(),
        db.execute("SELECT COUNT(*) FROM hands WHERE imported_at IS NULL").fetchone()[0],
    )


def _full_state(db):
    """What full finalize passes over every workspace give, without changing the database."""
    db.execute("BEGIN TRANSACTION")
    try:
        for ws in (1, 2):
            ih._finalize_writes(db, ws)  # every player, full hero scan
        return _state(db)
    finally:
        db.execute("ROLLBACK")


@pytest.fixture
def two_ws(db, monkeypatch):
    db.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Two') ON CONFLICT DO NOTHING")
    # Small thresholds so is_reg and player_type vary; few auto accounts so the top-N moves
    from app import player_classification
    real_rule = player_classification.get_reg_rule
    monkeypatch.setattr(player_classification, "get_reg_rule",
                        lambda conn: real_rule(conn).model_copy(update={"min_hands": 2, "auto_reg_hands": 6}))
    monkeypatch.setattr(heroes, "MAX_AUTO_ACCOUNTS", 4)
    monkeypatch.setattr(app_db, "_conn", db)
    return db


def _spy_detection(monkeypatch) -> dict:
    """Counts hero detections: full scans vs skipped (append that can't change the result)."""
    n = {"calls": 0, "scans": 0}
    real_detect, real_mark = heroes.detect_heroes, heroes._mark_detected

    def detect(*a, **kw):
        n["calls"] += 1
        return real_detect(*a, **kw)

    def mark(*a, **kw):
        n["scans"] += 1
        return real_mark(*a, **kw)
    monkeypatch.setattr(heroes, "detect_heroes", detect)
    monkeypatch.setattr(heroes, "_mark_detected", mark)
    return n


@pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")
@pytest.mark.parametrize("seed", [1, 2, 3])
def test_random_small_imports_equal_full_finalize(two_ws, monkeypatch, seed):
    db = two_ws
    rng = random.Random(seed)
    pool = _pool()
    det = _spy_detection(monkeypatch)
    # A big-ish base first (one upload per workspace), then small imports of random hands:
    # new ones, duplicates, several sites per import
    for ws in (1, 2):
        base = rng.sample(pool, 250)
        ih.import_hand_texts(db, base, ws)
    assert _state(db) == _full_state(db)
    pending: dict[int, set[int]] = {}
    ops = ["import"] * 4 + ["tick"] * 4 + ["pass"] * 2 + ["upload"] * 2 + ["clear"]
    for step in range(40):
        op = rng.choice(ops)
        ws = rng.choice((1, 2))
        hands = rng.sample(pool, rng.randint(1, 60))
        if op == "import":
            ih.import_hand_texts(db, hands, ws)
        elif op == "tick":
            r = ih.import_hand_texts(db, hands, ws, full_finalize=False)
            pending.setdefault(ws, set()).update(r["touched"])
        elif op == "pass":
            for w, players in pending.items():
                ih.finalize_import(db, workspace_id=w, player_ids=players, heroes_appended=set())
            pending.clear()
        elif op == "upload":
            ih._process_hands(db, [h for h, _ in hands], ws)  # one "file" per hand
        elif op == "clear":
            # A pending player pass stays pending (as auto_import.forget_workspace keeps it)
            asyncio.run(ih.clear_hands(workspace_id=2))
        got, full = _state(db), _full_state(db)
        assert got[2:] == full[2:], (seed, step, op)  # heroes and imported_at: after every tick too
        if not pending:  # ticks leave their player pass pending until "pass"
            assert got[:2] == full[:2], (seed, step, op)
    for w, players in pending.items():
        ih.finalize_import(db, workspace_id=w, player_ids=players, heroes_appended=set())
    assert _state(db) == _full_state(db)
    assert len({r[2] for r in _state(db)[1]}) > 1  # player types vary
    assert len(_state(db)[2]) > 3                  # several auto-detected accounts
    # Both detection paths ran
    assert det["scans"] > 0 and det["calls"] - det["scans"] > 10, det


@pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")
def test_rolled_back_import_forgets_its_detection(two_ws, monkeypatch):
    db = two_ws
    pool = _pool()
    ih.import_hand_texts(db, pool[:100], 1)
    assert heroes._is_detected(db, 1)
    # A fresh process: the first detection scans again
    heroes._next_epoch()
    assert not heroes._is_detected(db, 1)
    real = ih._finalize_writes

    def fail(*a, **kw):
        real(*a, **kw)  # scans and records the detection, then the import fails
        raise RuntimeError("disk full")
    monkeypatch.setattr(ih, "_finalize_writes", fail)
    n = db.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    with pytest.raises(RuntimeError):
        ih.import_hand_texts(db, pool[100:150], 1)
    assert db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == n
    assert not heroes._is_detected(db, 1)  # rolled back with the import


@pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")
def test_stale_auto_accounts_are_repaired_by_the_first_import_of_a_run(two_ws):
    db = two_ws
    pool = _pool()
    ih.import_hand_texts(db, pool[:200], 1)
    good = _state(db)[2]
    # An older version left wrong auto accounts (e.g. it crashed between commit and finalize)
    db.execute("DELETE FROM hero_accounts WHERE source = 'auto'")
    db.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) VALUES (1, 1, 'nobody', 'auto')")
    heroes._next_epoch()  # the next app start
    ih.import_hand_texts(db, [h for h in pool[200:] if h[1] is ggpoker][:5], 1)
    assert _state(db)[2] == _full_state(db)[2]
    assert ("nobody",) not in {(r[2],) for r in _state(db)[2]}
    assert {r for r in good if r[3] == "auto"} <= set(_state(db)[2])


# ── auto-import: the deferred player pass covers the players the ticks wrote ──

def _join(hands: list[str]) -> str:
    return "".join(h + "\n\n\n" for h in hands)


@pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")
def test_deferred_pass_recomputes_the_ticks_players(two_ws, monkeypatch, tmp_path):
    db = two_ws
    from app import config_sections as cs
    ai.reset_state()
    folder = tmp_path / "hh"
    folder.mkdir()
    cs.put_value(db, "auto_import", {"enabled": True, "workspace_id": None, "folders": [str(folder)],
                                     "archive_enabled": False, "archive_dir": None})
    calls = []
    real = ih.finalize_import
    monkeypatch.setattr(ih, "finalize_import", lambda d, workspace_id=None, **kw: (
        calls.append(kw.get("player_ids")), real(d, workspace_id=workspace_id, **kw)))
    gg = [h for h, p in _pool() if p is ggpoker]
    ih.import_hand_texts(db, [(h, ggpoker) for h in gg[:300]], 1)
    try:
        touched = set()
        t = 0.0
        for i, chunk in enumerate((gg[300:340], gg[330:380])):  # overlapping: duplicates
            f = folder / f"t{i}.txt"
            f.write_text(_join(chunk))
            t = f.stat().st_mtime + ai.IDLE_COMPLETE_SECONDS + 0.5
            assert ai.tick(now=t) > 0
            touched |= ai._pending_players[1]
        assert calls == []
        assert _state(db)[2:] == _full_state(db)[2:]
        ai.tick(now=t + ai.FINALIZE_QUIET_SECONDS + 1)
        assert len(calls) == 1 and calls[0] == touched and len(touched) > 10
        assert _state(db) == _full_state(db)
        assert 1 not in ai._pending_players and 1 not in ai._pending_finalize

        # A crash with a pass pending: the next run doesn't know the players, full pass
        f = folder / "t9.txt"
        f.write_text(_join(gg[380:400]))
        t = f.stat().st_mtime + ai.IDLE_COMPLETE_SECONDS + 0.5
        assert ai.tick(now=t) == 20
        ai.reset_state()
        ai.tick(now=t + 1)  # loads the pending pass from settings: due at once
        assert calls[1] is None
        assert _state(db) == _full_state(db)
    finally:
        ai.reset_state()
