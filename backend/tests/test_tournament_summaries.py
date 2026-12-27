"""Tournament summaries: storage, import paths, the merged results (app/tournament_summaries.py,
app/tournament_results.py).

Summary texts are CONSTRUCTED in the GG summary format (see
tests/test_gg_summary_parser.py); the hands are the constructed GG tournament fixture
tests/fixtures/ggpoker/tournament_basic.txt (tournament 150000001, "Bounty Hunters $3.20",
Hero in both hands). Per-account settlement and incomplete results are project rules,
not checked against Hand2Note's output.
"""

from __future__ import annotations

import io
import json
import os
import zipfile
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import auto_import, tournament_results as tr
from app.api.import_hands import _process_hands
from app.main import app
from app.parsers import ggpoker
from app.tournament_summaries import import_texts, reparse_all, summary_text

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TID = 150000001


def summary(tid=TID, place="15th", received="You received a total of $12.50.",
            buy_in="Buy-in: $1.5+$0.2+$1.5", title="Bounty Hunters $3.20, Hold'em No Limit") -> str:
    lines = [f"Tournament #{tid}, {title}", buy_in, "1,250 Players",
             "Total Prize Pool: $3,750", "Tournament started 2024/01/15 20:00:00",
             f"You finished the tournament in {place} place."]
    if received:
        lines.append(received)
    return "\n".join(lines) + "\n"


def _hands_text() -> str:
    return (GG / "tournament_basic.txt").read_text()


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _lines(r) -> list[dict]:
    assert r.status_code == 200, r.text
    return [json.loads(x) for x in r.text.splitlines() if x.strip()]


def _zip(entries: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, text in entries.items():
            zf.writestr(name, text)
    return buf.getvalue()


def _hero_id(db) -> int:
    return db.execute("SELECT id FROM players WHERE site_id = 1 AND username = 'Hero'").fetchone()[0]


# ── Upload ──────────────────────────────────────────────────────────────


def test_zip_with_hands_and_summary(client, db):
    data = _zip({"hands/GG20240115-tournament.txt": _hands_text(),
                 "summaries/150000001.txt": summary()})
    lines = _lines(client.post("/api/import/files/stream",
                               files=[("files", ("pokercraft.zip", data, "application/zip"))]))
    done = lines[-1]
    assert done["type"] == "done" and done["imported"] == 2 and done["errors"] == 0
    assert done["summaries"] == 1 and done["summary_duplicates"] == 0
    assert db.execute("SELECT buy_in, rake, currency, total_players FROM tournament_summaries"
                      ).fetchone() == (Decimal("3.00"), Decimal("0.20"), "USD", 1250)
    assert db.execute("SELECT username, place, won, bounty_won, reentries FROM tournament_results"
                      ).fetchone() == ("Hero", 15, Decimal("12.50"), None, 0)
    # A summary creates no player: Hero comes from the hands
    assert db.execute("SELECT COUNT(*) FROM players WHERE username = 'Hero'").fetchone()[0] == 1

    # Show Tournament Summary: the stored text, or null ("Tournament Summary not found")
    r = client.get(f"/api/tournaments/1/{TID}/summary", params={"workspace_id": 1}).json()
    assert r["text"].startswith(f"Tournament #{TID},")
    assert client.get("/api/tournaments/1/999/summary").json() == {"text": None}

    # The same summary again (a separate .txt named the Hand2Note way): a duplicate
    again = _lines(client.post("/api/import/files/stream", files=[(
        "files", ("GG20240115 - Tournament #150000001.txt", summary().encode(), "text/plain"))]))
    assert again[-1]["summaries"] == 0 and again[-1]["summary_duplicates"] == 1
    assert db.execute("SELECT COUNT(*) FROM tournament_results").fetchone()[0] == 1


def test_summary_alone_and_bad_summary(client, db):
    bad = summary(tid=777).replace("You finished the tournament in 15th place.", "Running")
    files = [("files", ("a.txt", summary().encode(), "text/plain")),
             ("files", ("b.txt", bad.encode(), "text/plain"))]
    done = _lines(client.post("/api/import/files/stream", files=files))[-1]
    assert done["imported"] == 0 and done["summaries"] == 1 and done["errors"] == 1
    assert "777" in done["error_details"][0]


def test_conflicting_summary_is_an_error_and_does_not_replace_the_original(client, db):
    first = summary()
    second = summary(place="20th")
    files = [("files", (f"{i}.txt", text.encode(), "text/plain"))
             for i, text in enumerate([first, second, first])]
    done = _lines(client.post("/api/import/files/stream", files=files))[-1]
    assert (done["summaries"], done["summary_duplicates"], done["errors"]) == (1, 1, 1)
    assert str(TID) in done["error_details"][0] and "conflict" in done["error_details"][0]
    assert import_texts(db, 1, [second])["errors"]
    assert summary_text(db, 1, 1, TID) == first.strip()
    assert db.execute("SELECT place FROM tournament_results").fetchone() == (15,)


def test_upgrade_reparses_summaries_before_first_hand(db):
    from app.db import _check_stat_version, STAT_VERSION

    text = ("***** Cassava Tournament Summary *****\nTournament ID: 120837346\n"
            "Buy-In: $1 + $0.10\nPrize pool: $150\nHero performed 2 rebuys\n"
            "Hero finished 12/150 and won $2.50\n")
    import_texts(db, 1, [text])
    db.execute("UPDATE tournament_results SET reentries = 2, rebuys = NULL, reentries_stated = NULL")
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', '35')")
    assert db.execute("SELECT count(*) FROM hands").fetchone()[0] == 0
    _check_stat_version(db)
    assert db.execute("SELECT reentries, rebuys, reentries_stated FROM tournament_results").fetchall() == [
        (0, 2, False)]
    assert db.execute("SELECT value FROM settings WHERE key='stat_version'").fetchone()[0] == str(STAT_VERSION)


def test_date_range_does_not_apply_to_summaries(client, db):
    """Hand2Note's date range drops every GG summary (Hand2Note shows no date for them); ours
    keeps them: a summary without hands in the workspace shows nowhere."""
    files = [("files", ("h.txt", _hands_text().encode(), "text/plain")),
             ("files", ("s.txt", summary().encode(), "text/plain"))]
    done = _lines(client.post("/api/import/files/stream", params={"date_from": "2999-01-01"},
                              files=files))[-1]
    assert done["imported"] == 0 and done["out_of_range"] == 2 and done["summaries"] == 1


def test_non_streaming_upload(db):
    r = _process_hands(db, [_hands_text(), summary()], workspace_id=1)
    assert r.imported == 2 and r.summaries == 1


def test_clear_and_workspace_delete_remove_summaries(client, db):
    import_texts(db, 1, [summary()])
    db.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Two')")
    import_texts(db, 2, [summary()])
    assert client.post("/api/import/clear", params={"workspace_id": 1}).status_code == 200
    assert db.execute("SELECT DISTINCT workspace_id FROM tournament_summaries").fetchall() == [(2,)]
    assert client.delete("/api/workspaces/2").status_code == 200
    for table in ("tournament_summaries", "tournament_results"):
        assert db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0


def test_rebuild_reparses_the_stored_text(db):
    import_texts(db, 1, [summary()])
    db.execute("UPDATE tournament_summaries SET buy_in = 99, rake = NULL")
    db.execute("UPDATE tournament_results SET place = 1, won = 0")
    assert reparse_all(db) == 1
    assert db.execute("SELECT buy_in, rake FROM tournament_summaries").fetchone() == (
        Decimal("3.00"), Decimal("0.20"))
    assert db.execute("SELECT place, won FROM tournament_results").fetchone() == (15, Decimal("12.50"))


# ── Results ─────────────────────────────────────────────────────────────


def test_hero_result_without_and_with_summary(db):
    """No finish means no net result. The summary supplies the finish, price and fee."""
    _process_hands(db, [_hands_text()], workspace_id=1)
    hero = _hero_id(db)
    t, r = tr.hero_results(db, 1, [(1, TID, hero)])[(1, TID, hero)]
    assert (t.entry_cost, t.rake, t.type) == (3.2, 0.0, tr.TYPE_KNOCKOUT)
    assert (r.has_summary, r.place, r.won, r.hands) == (False, 0, 0.0, 2)
    assert tr.net_won(r, t) is None and tr.roi(r, t) is None

    import_texts(db, 1, [summary()])
    t, r = tr.hero_results(db, 1, [(1, TID, hero)])[(1, TID, hero)]
    assert t.entry_cost == pytest.approx(3.2) and t.rake == pytest.approx(0.2)
    assert t.total_players == 1250 and t.currency == "USD"
    assert (r.has_summary, r.place, r.won, r.bounty_won) == (True, 15, 12.5, None)
    assert tr.net_won(r, t) == pytest.approx(12.5 - 3.2)
    assert tr.roi(r, t) == pytest.approx((12.5 - 3.2) / 3.2 * 100)


def test_summary_before_hands_gives_the_same_result(db):
    import_texts(db, 1, [summary()])
    _process_hands(db, [_hands_text()], workspace_id=1)
    key = (1, TID, _hero_id(db))
    t, r = tr.hero_results(db, 1, [key])[key]
    assert (r.place, r.won, r.hands, t.rake) == (15, 12.5, 2, pytest.approx(0.2))


def test_bust_outs_count_reentries(db):
    """A hand where the player ends with no chips is a bust-out (as Hand2Note counts it);
    computed re-entries = the stated count, else bust-outs - 1, so two bust-outs invest 2
    buy-ins."""
    _process_hands(db, [_hands_text()], workspace_id=1)
    hero = _hero_id(db)
    db.execute("UPDATE hand_players SET stack = 1000, won_chips = -1000 WHERE player_id = ?",
               [hero])
    t, r = tr.hero_results(db, 1, [(1, TID, hero)])[(1, TID, hero)]
    assert (r.bust_outs, r.counted_reentries) == (2, 1)
    assert tr.invested(r, t) == pytest.approx(6.4)


def test_alias_with_one_missing_result_only_settles_the_known_account(db):
    _process_hands(db, [_hands_text()], workspace_id=1)
    hero = _hero_id(db)
    other = db.execute("SELECT id FROM players WHERE username = 'p1aa'").fetchone()[0]
    seats = db.execute("SELECT COUNT(*) FROM hand_players WHERE player_id IN (?, ?)",
                       [hero, other]).fetchone()[0]
    import_texts(db, 1, [summary()])
    res = tr.hero_results(db, 1, [(1, TID, hero), (1, TID, other), (1, TID, hero)])
    assert len(res) == 2 and res[(1, TID, hero)][1].hands == 2
    s = tr.stats(res.values())
    assert (s["hands"], s["tournaments"], s["results_known"], s["paid"]) == (seats, 2, 1, 1)
    assert s["invested"] == pytest.approx(3.2) and s["net_won"] == pytest.approx(9.3)
    assert s["itm"] == [0, 0] and s["itm_not_stated"] == 2
    assert sum(tr.invested(r, t) for t, r in res.values()) == pytest.approx(6.4)


def test_stats():
    """Free prizes count in net and ITM. ROI uses paid tournaments. ABI includes fees."""
    paid = tr.Tournament(1, 1, entry_cost=10.0, rake=1.0)
    paid2 = tr.Tournament(1, 2, entry_cost=5.0, rake=0.5)
    free = tr.Tournament(1, 3, entry_cost=0.0)
    rows = [
        (paid, tr.Result(place=3, won=30.0, has_summary=True)),    # +20 = +2 BI
        (paid2, tr.Result()),                                       # unknown finish
        (free, tr.Result(place=1, won=2.0, has_summary=True)),     # BI 0: 0 Buy-Ins Won
    ]
    s = tr.stats(rows)
    assert (s["tournaments"], s["freerolls"], s["summaries_known"]) == (3, 1, 2)
    assert s["itm"] == [2, 2] and s["itm_not_stated"] == 1
    assert s["buyins_won"] == pytest.approx(2.0)
    assert s["roi"] == s["roi_invested"] == 200
    assert s["abi"] == pytest.approx(5.0)
    assert s["rake"] == pytest.approx(1.5)
    assert s["net_won"] == pytest.approx(20 + 2)
    assert s["bounty_won"] is None
    assert tr.stats([(free, tr.Result())])["roi"] is None
    simulated = tr.stats(rows, assume_losses=True)
    assert (simulated["paid"], simulated["invested"], simulated["net_won"]) == (2, 15, 17)
    assert simulated["roi"] == simulated["roi_invested"] == 100


def test_merge_and_summary_tournament():
    """Tournament merge: the summary's price, currency, players and type where it states
    them, the heads' otherwise. A 3-player summary is not a Spin by its player count."""
    three = tr.summary_tournament(1, 9, buy_in=0.98, rake=0.02, currency="USD",
                                  knockout_bounty=0.0, total_players=3, prize_pool=10.0)
    assert (three.type, three.spin_multiplier, three.entry_cost) == (tr.TYPE_DEFAULT, 0, 1.0)
    hands = tr.Tournament(1, 9, currency=None, type=tr.TYPE_SPIN, spin_multiplier=10)
    m = tr.merge(hands, three)
    assert (m.type, m.spin_multiplier, m.currency, m.rake, m.total_players) == (
        tr.TYPE_SPIN, 10, "USD", 0.02, 3)
    ko = tr.merge(tr.Tournament(1, 9, type=tr.TYPE_KNOCKOUT), three)
    assert ko.type == tr.TYPE_KNOCKOUT


# ── Auto-import ─────────────────────────────────────────────────────────


def test_auto_import_reads_a_summary_file_once_and_archives_it(db, tmp_path, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    path = tmp_path / "GG20240115 - Tournament #150000001.txt"
    path.write_text(summary())
    st = os.stat(path)
    old = st.st_mtime - 100
    os.utime(path, (old, old))
    hands, state, _, _ = auto_import.read_new_hands(str(path), None, st.st_size, old,
                                                    now=old + 100)
    assert [p for _, p in hands] == [auto_import.SUMMARY]
    assert state.offset == state.size == st.st_size
    per_file = [(str(path), hands)]
    assert auto_import._import_summaries(db, per_file, 1) == (1, [])
    assert per_file == [(str(path), [])]          # taken out: never sent to the hand import
    assert summary_text(db, 1, 1, TID) is not None

    root = tmp_path / "archive"
    assert auto_import.archive_file(str(path), st.st_size, old, 1, root) is True
    assert (root / "GGPoker" / "summaries" / path.name).read_text() == summary()
    assert not path.exists()

    # A second copy of the same file: the archived copy stays one document, not two joined
    path.write_text(summary())
    st = os.stat(path)
    assert auto_import.archive_file(str(path), st.st_size, st.st_mtime, 1, root) is True
    assert (root / "GGPoker" / "summaries" / path.name).read_text() == summary()
    assert not path.exists()


def test_auto_import_keeps_a_summary_that_is_not_stored(db, tmp_path, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    path = tmp_path / "s.txt"
    path.write_text(summary())
    st = os.stat(path)
    assert auto_import.archive_file(str(path), st.st_size, st.st_mtime, 1,
                                    tmp_path / "archive") == float("inf")
    assert path.exists()


def test_auto_import_leaves_conflicting_summary_and_archive_intact(db, tmp_path, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    import_texts(db, 1, [summary()])
    root = tmp_path / "archive"
    path = tmp_path / "s.txt"
    path.write_text(summary(place="16th"))
    assert auto_import.archive_file(str(path), path.stat().st_size, path.stat().st_mtime,
                                    1, root) == float("inf")
    assert path.read_text() == summary(place="16th")
    archived = root / "GGPoker" / "summaries" / path.name
    archived.parent.mkdir(parents=True, exist_ok=True)
    archived.write_text(summary(tid=888))
    path.write_text(summary())
    assert auto_import.archive_file(str(path), path.stat().st_size, path.stat().st_mtime,
                                    1, root) == float("inf")
    assert archived.read_text() == summary(tid=888) and path.read_text() == summary()


def test_h2n_import_only_reads_original_hands(client, db, tmp_path, monkeypatch):
    from tests.test_h2n_import import _write_h2n_db
    hands = [h.strip() for h in ggpoker.split_hands(_hands_text()) if h.strip()]
    db_dir = _write_h2n_db(tmp_path / "db", hands)
    # The fixture contains only the files needed for hands. Fail on probes for extra files.
    is_file = Path.is_file

    def check_file(path):
        if db_dir in path.parents:
            assert is_file(path), path
        return is_file(path)

    monkeypatch.setattr(Path, "is_file", check_file)
    import_texts(db, 1, [summary()])
    previous = summary_text(db, 1, 1, TID)
    assert previous
    done = _lines(client.post("/api/import/h2n", json={"path": str(db_dir)}))[-1]
    assert done["imported"] == 2 and done["errors"] == 0
    assert done["summaries"] == done["summary_duplicates"] == 0
    assert summary_text(db, 1, 1, TID) == previous


def test_auto_import_tick_stores_summaries_next_to_hands(db, tmp_path, monkeypatch):
    from app import config_sections as cs
    monkeypatch.setattr(app_db, "_conn", db)
    auto_import.reset_state()
    folder = tmp_path / "GG HH"
    folder.mkdir()
    cs.put_value(db, "auto_import", {"enabled": True, "workspace_id": None,
                                     "folders": [str(folder)], "archive_enabled": False,
                                     "archive_dir": None})
    try:
        (folder / "hands.txt").write_text(_hands_text())
        s = folder / "GG20240115 - Tournament #150000001.txt"
        s.write_text(summary())
        now = max(p.stat().st_mtime for p in folder.iterdir()) + 120
        auto_import.tick(now=now)
        assert db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == 2
        assert summary_text(db, 1, 1, TID) is not None
        assert auto_import.status()["session_summaries"] == 1
        auto_import.tick(now=now + 1)                 # read once: nothing new
        assert auto_import.status()["session_summaries"] == 1
    finally:
        auto_import.stop()
        auto_import.reset_state()
