"""UTC import, room shifts, local calendar reports and session ranges."""

from __future__ import annotations

import datetime as dt

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import clock_db, config_sections as cs
from app import sessions_h2n as sh
from app.api.import_hands import _run_rebuild_sync, insert_parsed_hand
from app.date_filters import played_at_filter
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers import ggpoker, pokerstars
from app.reports import chain as chain_mod
from tests.test_clock import _gg, _ps

D = dt.datetime
MSK = "Europe/Moscow"


@pytest.fixture
def msk(monkeypatch):
    monkeypatch.setenv("OHM_LOCAL_TZ", MSK)


@pytest.fixture
def client(db, msk, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()


def _seed(db, *heads: tuple[str, str]):
    for head_time, hid in heads:
        insert_parsed_hand(db, ggpoker.parse_hand_history(_gg(head_time, hid)))
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)", [str(app_db.STAT_VERSION)])
    cs.ensure_rebuild_fingerprint(db)
    clock_db.ensure_state(db)


def _post(client, path: str, chain: list, **extra) -> dict:
    r = client.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def _rows(client, typ: str, chain=()) -> dict[str, int]:
    out = _post(client, "split", list(chain), type=typ)
    return {r["caption"]: r["values"]["hands"] for r in out["rows"]}


def _row_filter(client, typ: str, caption: str) -> dict:
    out = _post(client, "split", [], type=typ)
    return next(r["filter"] for r in out["rows"] if r["caption"] == caption)


def _hands(client, chain: list) -> int:
    return _post(client, "spot", chain)["hands"]


# ── parse and store ─────────────────────────────────────────────────────────────────────


def test_gg_2330_utc_is_0230_next_day_local(db, msk):
    p = ggpoker.parse_hand_history(_gg("2026/03/31 23:30:00"))
    assert p.played_at_utc == D(2026, 3, 31, 23, 30)
    assert p.played_at == D(2026, 4, 1, 2, 30)
    _seed(db, ("2026/03/31 23:30:00", "RC5000000001"))
    row = db.execute("SELECT played_at, played_at_utc, played_at_shifted_utc FROM hands").fetchone()
    assert row == (D(2026, 4, 1, 2, 30), D(2026, 3, 31, 23, 30), D(2026, 3, 31, 23, 30))


# ── Reports splits and steps ────────────────────────────────────────────────────────────


def test_calendar_rows_follow_local_midnight(client, db):
    # 23:30 UTC is 02:30 on the next local day in Moscow.
    _seed(db, ("2026/03/31 23:30:00", "RC5000000001"), ("2025/12/31 23:30:00", "RC5000000002"))
    assert _rows(client, "hour_of_day") == {"2": 2}
    assert _rows(client, "day_of_week") == {"Wednesday": 1, "Thursday": 1}
    assert _rows(client, "month_of_year") == {"4": 1, "1": 1}
    assert _rows(client, "month") == {"2026 January": 1, "2026 April": 1}
    assert _rows(client, "year") == {"2026": 2}
    assert _hands(client, [_row_filter(client, "year", "2026")]) == 2
    assert _hands(client, [_row_filter(client, "month", "2026 January")]) == 1


def test_calendar_rows_open_their_hands_at_the_day_start(client, db):
    # All three starts are on Jan 1 locally. Two precede the 05:00 cutoff, one is on it.
    _seed(db, ("2025/12/31 23:30:00", "RC5000000001"),
          ("2026/01/01 01:59:59", "RC5000000002"), ("2026/01/01 02:00:00", "RC5000000003"))
    assert client.patch("/api/app-settings", json={"day_start_hour": 5}).status_code == 200
    dec = {"k": "date", "from": "2025-12-31", "to": "2025-12-31"}
    jan = {"k": "date", "from": "2026-01-01", "to": "2026-01-01"}
    assert _hands(client, [dec]) == 2
    assert _hands(client, [jan]) == 1
    for typ, before, after in (("day_of_week", "Wednesday", "Thursday"),
                               ("month_of_year", "12", "1"),
                               ("month", "2025 December", "2026 January"),
                               ("year", "2025", "2026")):
        assert _rows(client, typ) == {before: 2, after: 1}
        for caption, expected, other, n in ((before, dec, jan, 2), (after, jan, dec, 1)):
            step = _row_filter(client, typ, caption)
            assert _hands(client, [step, expected]) == n
            assert _hands(client, [step, other]) == 0
    assert _rows(client, "hour_of_day", [dec]) == {"2": 1, "4": 1}
    assert _hands(client, [_row_filter(client, "hour_of_day", "5"), jan]) == 1
    money = client.post("/api/money/months", json={"workspace_id": 1, "chain": []}).json()
    assert {r["month"]: r["hands"] for r in money["rows"]} == {"2025-12": 2, "2026-01": 1}
    # Crossing the cutoff does not split the session. Its date filter counts only matching hands.
    rows = client.get("/api/sessions", params={"date_from": dec["from"], "date_to": dec["to"]})
    last = rows.json()["sessions"][0]
    assert last["hands"] == _hands(client, [last["filter"], dec]) == 1
    assert _hands(client, [last["filter"]]) == 2


def test_west_of_utc_new_year(client, db, monkeypatch):
    monkeypatch.setenv("OHM_LOCAL_TZ", "America/New_York")
    _seed(db, ("2026/01/01 04:59:59", "RC5000000001"))
    assert _rows(client, "month") == {"2025 December": 1}
    assert _hands(client, [_row_filter(client, "year", "2025")]) == 1


def test_date_filter_boundaries_are_local(client, db):
    _seed(db, ("2026/03/31 23:30:00", "RC5000000001"))
    assert played_at_filter("2026-04-01", "2026-04-01")(D(2026, 4, 1, 2, 30))
    assert _hands(client, [{"k": "date", "from": "2026-04-01", "to": "2026-04-01"}]) == 1
    assert _hands(client, [{"k": "date", "from": "2026-03-31", "to": "2026-03-31"}]) == 0
    # an exact bound (a preset resolved to local times) is local too
    assert _hands(client, [{"k": "date", "from": "2026-04-01T02:30:00"}]) == 1
    assert _hands(client, [{"k": "date", "from": "2026-04-01T02:31:00"}]) == 0


def test_shift_is_applied_before_the_day_start(client, db):
    _seed(db, ("2026/03/31 23:30:00", "RC5000000001"))
    assert client.patch("/api/app-settings", json={"day_start_hour": 4}).status_code == 200
    assert _rows(client, "day_of_week") == {"Tuesday": 1}
    clock_db.relocalize(db, {"GG": 2})
    chain_mod.clear_cache()
    row = db.execute("SELECT played_at, played_at_utc, played_at_shifted_utc FROM hands").fetchone()
    assert row == (D(2026, 4, 1, 4, 30), D(2026, 3, 31, 23, 30), D(2026, 4, 1, 1, 30))
    assert _rows(client, "day_of_week") == {"Wednesday": 1}
    assert _rows(client, "hour_of_day") == {"4": 1}


# ── sessions ────────────────────────────────────────────────────────────────────────────


def test_session_across_utc_midnight_is_one_local_session(client, db):
    _seed(db, ("2026/03/31 23:55:00", "RC5000000003"), ("2026/04/01 00:05:00", "RC5000000004"))
    j = client.get("/api/sessions", params={"workspace_id": 1}).json()
    assert len(j["sessions"]) == 1
    s = j["sessions"][0]
    assert s["start"] == "2026-04-01T02:55:00" and s["last_hand_at"] == "2026-04-01T03:05:00"
    assert s["hands"] == 2


def test_gg_and_pokerstars_hands_at_one_instant_share_a_session(msk):
    ps = pokerstars.parse_hand_history(_ps("2026/03/31 19:40:00 ET"))   # 23:40 UTC (EDT)
    gg = ggpoker.parse_hand_history(_gg("2026/03/31 23:45:00"))
    assert ps.played_at_utc == D(2026, 3, 31, 23, 40)
    assert len(sh.split_sessions([("ps", ps.played_at), ("gg", gg.played_at)], 600)) == 1


# ── existing hands: the STAT_VERSION 23 rebuild re-times them ─────────────────────────────


def test_rebuild_retimes_hands_stored_on_the_local_clock(db, msk):
    _seed(db, ("2026/03/31 23:30:00", "RC5000000001"))
    # how an older version stored it: the header read as the Moscow clock, no shifted column
    db.execute("UPDATE hands SET played_at_utc = TIMESTAMP '2026-03-31 20:30:00', "
               "played_at = TIMESTAMP '2026-03-31 23:30:00', played_at_shifted_utc = NULL")
    _run_rebuild_sync(db)
    row = db.execute("SELECT played_at, played_at_utc, played_at_shifted_utc FROM hands").fetchone()
    assert row == (D(2026, 4, 1, 2, 30), D(2026, 3, 31, 23, 30), D(2026, 3, 31, 23, 30))
    first, last = db.execute("SELECT MIN(first_seen), MAX(last_seen) FROM players").fetchone()
    assert first == last == D(2026, 4, 1, 2, 30)


def test_rebuild_retimes_gg_tournaments(db, msk):
    from tests.test_site_parsers import FIXTURES
    text = (FIXTURES / "ggpoker" / "tournament_basic.txt").read_text(encoding="utf-8-sig")
    for h in ggpoker.split_hands(text):
        insert_parsed_hand(db, ggpoker.parse_hand_history(h))
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)", [str(app_db.STAT_VERSION)])
    cs.ensure_rebuild_fingerprint(db)
    want = db.execute("SELECT MIN(played_at), MAX(played_at) FROM hands").fetchone()
    assert want[0] == D(2024, 1, 15, 23, 15, 30)   # "2024/01/15 20:15:30" UTC, Moscow +3
    # an older version's rows: the header read as the Moscow clock
    db.execute("UPDATE hands SET played_at_utc = played_at_utc - INTERVAL 3 HOUR, "
               "played_at = played_at - INTERVAL 3 HOUR, played_at_shifted_utc = NULL")
    db.execute("UPDATE tournaments SET first_hand_at = first_hand_at - INTERVAL 3 HOUR, "
               "last_hand_at = last_hand_at - INTERVAL 3 HOUR")
    _run_rebuild_sync(db)
    assert db.execute("SELECT first_hand_at, last_hand_at FROM tournaments").fetchone() == want
