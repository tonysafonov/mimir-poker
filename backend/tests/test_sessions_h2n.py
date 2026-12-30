"""Sessions (app/sessions_h2n.py, GET /api/sessions*, GET/PATCH /api/app-settings).

Rule vectors on the pure reference, the SQL build and the API on small synthetic databases
(exact timestamps), and invariants + session pages on the 20k-hand bench sample.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import sessions_h2n as sh
from app.api.sessions import list_sessions, live_session
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from tests.test_reports_lite import bench_db, hero_id  # noqa: F401  (module fixtures)

T0 = dt.datetime(2026, 10, 17, 20, 10, 5)
MIN = dt.timedelta(minutes=1)
SEC = dt.timedelta(seconds=1)
DEFAULT_BREAK = 600


def _split(starts, max_break_s=DEFAULT_BREAK):
    return sh.split_sessions([(i, t) for i, t in enumerate(starts)], max_break_s)


# ── the rule ─────────────────────────────────────────────────────────────


def test_gap_of_12_59_joins_13_00_splits():
    assert len(_split([T0, T0 + 12 * MIN + 59 * SEC])) == 1
    assert len(_split([T0, T0 + 13 * MIN])) == 2
    # the join test is on the session end (last start + 180 s), not the first start
    chain = [T0 + i * 12 * MIN for i in range(10)]
    assert len(_split(chain)) == 1


def test_multi_table_overlap_merges():
    # two tables interleaved: hands overlap in time, one session
    a = [T0 + i * 2 * MIN for i in range(10)]
    b = [T0 + 30 * SEC + i * 2 * MIN for i in range(10)]
    s = _split(a + b)
    assert len(s) == 1 and len(s[0].members) == 20
    assert s[0].start == T0 and s[0].last_start == b[-1]


def test_max_break_setting_changes_the_split():
    starts = [T0, T0 + 13 * MIN]
    assert len(_split(starts, 600)) == 2
    assert len(_split(starts, 11 * 60)) == 1  # joins: 13:00 < 3:00 + 11:00
    assert len(_split([T0, T0 + 8 * MIN - SEC], 5 * 60)) == 1
    assert len(_split([T0, T0 + 8 * MIN], 5 * 60)) == 2  # 8:00 = 3:00 + 5:00, not less
    assert len(_split([T0, T0 + 4 * MIN], 60)) == 2  # 4:00 = 3:00 + 1:00 -> not less: splits


def test_duration_includes_the_hand_estimate():
    one = _split([T0])[0]
    assert one.end == T0 + 3 * MIN and one.duration_s == 180
    two = _split([T0, T0 + 5 * MIN])[0]
    assert two.duration_s == 8 * 60 and two.last_start == T0 + 5 * MIN


def test_explicit_end_times_and_ties():
    # a longer hand keeps the session open: end = max(end, hand end)
    s = sh.split_sessions([(1, T0, T0 + 10 * MIN), (2, T0 + MIN), (3, T0 + 19 * MIN)], 600)
    assert len(s) == 1 and s[0].end == T0 + 22 * MIN
    s = sh.split_sessions([(2, T0), (1, T0), (3, None)], 600)
    assert len(s) == 1 and s[0].members == [1, 2]  # ties by key, no-start hands skipped


def test_live_and_captions():
    end = T0 + 3 * MIN
    assert sh.is_live(end, end + 10 * MIN, 600)
    assert not sh.is_live(end, end + 10 * MIN + SEC, 600)
    now = dt.datetime(2026, 10, 24, 12, 0)
    assert sh.caption(T0, now=now) == "October 17, Saturday 20:10"
    assert sh.caption(dt.datetime(2025, 3, 7, 9, 5), now=now) == "2025 March 7, Friday 09:05"
    assert sh.caption(T0, numeric=True, now=now) == "17-10-2026, 20:10"
    assert sh.iso(T0) == "2026-10-17T20:10:05"


def test_time_stats_slots():
    """Hands / h slots (as Hand2Note counts them): a 180 s hand marks one slot per
    whole 90 s step from its start, i.e. exactly 2 slots, aligned or not."""
    aligned = dt.datetime(1970, 1, 1) + dt.timedelta(seconds=90 * 1000)
    ts = sh.time_stats([aligned], ["A"])
    assert (ts.played_slots, ts.duration_s, ts.hands_per_hour) == (2, 180, 1 / (180 / 3600))
    for off in (1, 45, 89):
        assert sh.time_stats([aligned + off * SEC], ["A"]).played_slots == 2
    assert sh.hand_slots(90 * 1000 + 1) == [1000, 1001]
    # a duration with a remainder marks one more slot (a 600 s duration, or an end time):
    # 200 s = 2 whole steps + 20 s
    assert sh.hand_slots(90 * 1000 + 1, 200) == [1000, 1001, 1002]
    # slots are aligned so 2000-01-01 starts one (Hands / h are meant to match Hand2Note's; not checked against its output beyond the parity run)
    assert sh.epoch_s(dt.datetime(2000, 1, 1)) % sh.SLOT_SECONDS == 0
    # two tables, hands every 45 s for 9 min: slots by start get 2 tables each
    starts = [aligned + dt.timedelta(seconds=45 * i) for i in range(12)]
    tables = ["A" if i % 2 else "B" for i in range(12)]
    ts = sh.time_stats(starts, tables)
    assert ts.avg_tables == 2
    # starts in slots 0..5 (two each), each marks its slot and the next: slots 0..6
    assert ts.played_slots == 7
    assert ts.duration_s == 11 * 45 + 180


def test_time_stats_duration_is_one_span():
    """Duration (as Hand2Note shows it): one start /
    end pair, earliest start to latest start + 180 s; a break is not removed."""
    t = dt.datetime(2026, 10, 17, 20, 0, 0)
    ts = sh.time_stats([t, t + 60 * MIN], ["A", "A"])
    assert ts.duration_s == 60 * 60 + 180
    assert ts.played_slots == 4
    assert sh.time_stats([], []).duration_s == 0


def test_avg_tables_integer_division():
    """Avg. Tables as Hand2Note shows it: the distinct tables per start slot, summed and
    divided by the slot count, rounded down, so 2.5 reads 2 and 2.99 reads 2."""
    t = dt.datetime(1970, 1, 1) + dt.timedelta(seconds=90 * 1000)
    # slot 0: tables A, B, C; slot 1: A, B -> 5 / 2 = 2
    ts = sh.time_stats([t, t + SEC, t + 2 * SEC, t + 90 * SEC, t + 91 * SEC],
                       ["A", "B", "C", "A", "B"])
    assert (ts.table_slots, ts.start_slots, ts.avg_tables) == (5, 2, 2)
    one = sh.time_stats([t], ["A"])
    assert one.avg_tables == 1 and isinstance(one.avg_tables, int)
    assert sh.EMPTY_TIME.avg_tables is None


def test_avg_tables_has_no_number_with_fast_fold_hands():
    """Fast-fold rooms name a new table for every hand, so their table count is the hands
    started per slot: a hand set with a fast-fold hand has no Avg. Tables (ours: Hand2Note shows
    that count). The flag survives the Summary merges; the other time stats stay."""
    t = dt.datetime(1970, 1, 1) + dt.timedelta(seconds=90 * 1000)
    starts = [t, t + SEC, t + 2 * SEC]
    fast = sh.time_stats(starts, ["RC1", "RC2", "RC3"], [True, True, True])
    assert fast.fast_fold and fast.avg_tables is None and fast.hands == 3 and fast.played_slots
    regular = sh.time_stats(starts, ["A", "A", "B"], [False, False, False])
    assert not regular.fast_fold and regular.avg_tables == 2
    assert sh.time_stats(starts, ["A", "A", "B"]).avg_tables == 2          # no flags given
    mixed = sh.time_stats(starts, ["A", "RC2", "B"], [False, True, False])
    assert mixed.avg_tables is None
    assert regular.merge(fast).avg_tables is None
    assert sh.merge_all([regular, fast]).avg_tables is None
    assert sh.merge_all([regular, regular]).avg_tables == 2


def test_time_stats_summary_merge():
    """A split's Summary merges stat values (as Hand2Note combines them): Duration spans
    join where they touch or overlap, played slots and per-slot tables are unions."""
    t = dt.datetime(1970, 1, 1) + dt.timedelta(seconds=90 * 1000)
    a = sh.time_stats([t, t + 4 * MIN], ["A", "A"])            # [0, 420]
    b = sh.time_stats([t + 2 * MIN, t + 30 * MIN], ["B", "B"])  # [120, 1980]
    m = a.merge(b)
    assert m.hands == 4
    assert m.duration_s == 30 * 60 + 180                         # one joined span
    assert m.played_slots == len(a.slots | b.slots) < a.played_slots + b.played_slots
    c = sh.time_stats([t + 2 * 3600 * SEC], ["C"])
    assert a.merge(c).duration_s == a.duration_s + c.duration_s  # apart: spans add up
    # touching spans join (a gap under 1 s)
    assert sh.join_spans([(0, 180), (180, 360)]) == ((0, 360),)
    assert sh.join_spans([(0, 180), (181, 361)]) == ((0, 180), (181, 361))
    # per-slot tables are unions: the same table in a slot counts once
    x = sh.time_stats([t], ["A"])
    y = sh.time_stats([t + SEC], ["A"])
    assert x.merge(y).table_slots == 1
    with pytest.raises(ValueError):
        sh.TimeStats(1, 2).merge(x)
    # the one-pass merge of many rows equals the pairwise one
    parts = [a, b, c, x, y]
    pair = sh.EMPTY_TIME
    for p in parts:
        pair = pair.merge(p)
    one = sh.merge_all(parts)
    assert (one.hands, one.spans, one.slots, one.table_slots, one.start_slots) == (
        pair.hands, pair.spans, pair.slots, pair.table_slots, pair.start_slots)


# ── SQL build + API on synthetic hands ───────────────────────────────────


def _seed(db, hands):
    """hands: (hand id, played_at, table, hero won $, [opponent ids]). bb = $0.10."""
    db.execute("INSERT INTO players (id, site_id, username) VALUES "
               "(1, 1, 'Hero'), (2, 1, 'Villain'), (3, 1, 'Other')")
    hp = 1
    for hid, t, table, won, opps in hands:
        db.execute("INSERT INTO hands (id, site_id, played_at, game_type, game_mode, stakes, "
                   "sb_amount, bb_amount, table_name, table_size, workspace_id) VALUES "
                   "(?, 1, ?, 'NLHE', '', '$0.05/$0.10', 0.05, 0.1, ?, 6, 1)", [hid, t, table])
        for pid, w in [(1, won)] + [(o, -won / len(opps)) for o in opps]:
            db.execute("INSERT INTO hand_players (id, hand_id, player_id, seat, position, won, "
                       "won_bb, all_in_ev_bb, workspace_id) VALUES (?, ?, ?, ?, 'BTN', ?, ?, ?, 1)",
                       [hp, hid, pid, pid, w, w * 10, w * 10 + 1, ])
            hp += 1
    invalidate_hero_cache()


@pytest.fixture
def synth(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield db, TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()


def _night(db):
    # S1 crosses midnight (16th 23:55 -> 17th 00:07), S2 on the 17th 20:10 (two tables)
    d16 = dt.datetime(2026, 10, 16, 23, 55)
    hands = [("h1", d16, "T1", 1.0, [2]), ("h2", d16 + 6 * MIN, "T1", -0.5, [2, 3]),
             ("h3", d16 + 12 * MIN, "T1", 2.0, [3])]
    hands += [(f"s2a{i}", T0 + i * 2 * MIN, "A", 0.1, [2]) for i in range(5)]
    hands += [(f"s2b{i}", T0 + 40 * SEC + i * 2 * MIN, "B", -0.2, [3]) for i in range(5)]
    _seed(db, hands)
    return d16


def test_sessions_api_shape_and_values(synth):
    db, c = synth
    d16 = _night(db)
    r = c.get("/api/sessions", params={"workspace_id": 1})
    assert r.status_code == 200
    j = r.json()
    assert set(j) == {"player", "alias", "sessions", "summary", "max_break_minutes",
                      "session_type"}
    assert j["session_type"] == "cash"
    assert j["alias"] is None
    assert j["player"] == {"id": 1, "username": "Hero", "site": "GG"}
    assert j["max_break_minutes"] == 10
    s2, s1 = j["sessions"]  # newest first
    assert set(s1) == {"id", "number", "start", "last_hand_at", "end", "duration_s", "is_live",
                       "hands", "won", "won_ev", "won_bb", "won_ev_bb", "tournaments",
                       "chipev_t", "filter", "currency"}
    assert s1["currency"] == s2["currency"] == j["summary"]["currency"] == "USD"
    assert s1["tournaments"] is None and s1["chipev_t"] is None   # cash rows
    assert (s1["number"], s2["number"]) == (1, 2)
    assert s1["start"] == "2026-10-16T23:55:00" and s1["last_hand_at"] == "2026-10-17T00:07:00"
    assert s1["end"] == "2026-10-17T00:10:00" and s1["duration_s"] == 15 * 60
    assert s1["id"] == sh.session_id(d16)
    assert s1["hands"] == 3 and s1["won"] == pytest.approx(2.5)
    assert s1["won_bb"] == pytest.approx(25) and s1["won_ev_bb"] == pytest.approx(28)
    assert s1["won_ev"] == pytest.approx(2.8)
    assert s1["is_live"] is False
    assert s1["filter"] == {"k": "session", "start": "2026-10-16T23:55:00",
                            "end": "2026-10-17T00:07:00", "label": "October 16, Friday 23:55"}
    assert s2["hands"] == 10 and s2["duration_s"] == 8 * 60 + 40 + 180
    summ = j["summary"]
    assert summ["hands"] == 13 and summ["duration_s"] == s1["duration_s"] + s2["duration_s"]
    assert summ["won"] == pytest.approx(s1["won"] + s2["won"])


def test_date_filter_semantics(synth):
    db, c = synth
    _night(db)
    j = c.get("/api/sessions", params={"date_from": "2026-10-17", "date_to": "2026-10-17"}).json()
    s2, s1 = j["sessions"]
    # S1 is listed (a hand after midnight) but counts only its in-range hands; Duration whole
    assert s1["hands"] == 2 and s1["won"] == pytest.approx(1.5)
    assert s1["duration_s"] == 15 * 60 and s1["number"] == 1
    assert s2["hands"] == 10
    assert j["summary"]["hands"] == 12
    j = c.get("/api/sessions", params={"date_to": "2026-10-16"}).json()
    assert [s["hands"] for s in j["sessions"]] == [1] and j["summary"] is None
    j = c.get("/api/sessions", params={"date_from": "2026-10-18"}).json()
    assert j["sessions"] == [] and j["player"]["username"] == "Hero" and j["summary"] is None
    assert c.get("/api/sessions", params={"date_from": "17-10-2026"}).status_code == 422
    # the session page ignores the date range: the row filter selects the whole session
    page = c.post("/api/reports/spot", json={"workspace_id": 1, "chain": [s1["filter"]],
                                             "recipe": "session"}).json()
    assert page["hands"] == 3


def test_won_ev_sum_rounds_as_hand2note_shows(synth):
    """A side-by-side check (Mar 1 22:34: exact -1.925, Hand2Note shows "$-1.92"). Our row total
    adds each hand's won EV in turn as a float and rounds the sum to cents away from zero,
    which gives Hand2Note's number: a sum that is exactly half a cent shows the side the
    float sum lands on. Here the exact sum is $0.145 (float 0.14499999999999999, "$0.14")
    while the hand-by-hand float sum is 0.14500000000000005 ("$0.15")."""
    from decimal import Decimal
    db, c = synth
    db.execute("INSERT INTO players (id, site_id, username) VALUES (1, 1, 'Hero')")
    ev_bb = [Decimal("1.7"), Decimal("2.067"), Decimal("-2.317")]
    for i, a in enumerate(ev_bb):
        hid = f"ev{i}"
        db.execute("INSERT INTO hands (id, site_id, played_at, game_type, game_mode, stakes, "
                   "sb_amount, bb_amount, table_name, table_size, workspace_id) VALUES "
                   "(?, 1, ?, 'NLHE', '', '$0.05/$0.10', 0.05, 0.1, 'T', 6, 1)",
                   [hid, T0 + i * MIN])
        db.execute("INSERT INTO hand_players (id, hand_id, player_id, seat, position, won, "
                   "won_bb, all_in_ev_bb, workspace_id) VALUES (?, ?, 1, 1, 'BTN', 0, 0, ?, 1)",
                   [i + 1, hid, a])
    invalidate_hero_cache()
    (s,) = c.get("/api/sessions", params={"workspace_id": 1}).json()["sessions"]
    want = 0.0
    for a in ev_bb:
        want += float(a * Decimal("0.1"))      # each hand's EV in $, a double, in hand order
    assert s["won_ev"] == want == 0.14500000000000005
    assert float(sum(a * Decimal("0.1") for a in ev_bb)) != want   # not the exact sum
    assert s["won_ev_bb"] == pytest.approx(1.45)


def test_no_hero_and_unknown_player(synth):
    db, c = synth
    j = c.get("/api/sessions").json()
    assert j == {"player": None, "alias": None, "sessions": [], "summary": None,
                 "max_break_minutes": 10, "session_type": "cash"}
    assert c.get("/api/sessions/live").json() == {"live": False, "session_id": None,
                                                  "start": None}
    assert c.get("/api/sessions", params={"player_id": 999}).status_code == 404


def test_other_player_sessions(synth):
    db, c = synth
    _night(db)
    j = c.get("/api/sessions", params={"player_id": 2}).json()
    assert j["player"]["username"] == "Villain"
    assert sum(s["hands"] for s in j["sessions"]) == 2 + 5


def test_live(synth):
    db, c = synth
    now = dt.datetime.now().replace(microsecond=0)
    _seed(db, [("old", now - dt.timedelta(days=1), "T", 1.0, [2]),
               ("a", now - 5 * MIN, "T", 1.0, [2]), ("b", now - 2 * MIN, "T", 1.0, [2])])
    live = c.get("/api/sessions/live").json()
    assert live["live"] is True and live["start"] == sh.iso(now - 5 * MIN)
    assert live["session_id"] == sh.session_id(now - 5 * MIN)
    rows = c.get("/api/sessions").json()["sessions"]
    assert [r["is_live"] for r in rows] == [True, False]
    # boundary: now - end <= max break
    last_end = now - 2 * MIN + 3 * MIN
    assert live_session(db, 1, now=last_end + 10 * MIN)["live"] is True
    assert live_session(db, 1, now=last_end + 10 * MIN + SEC)["live"] is False
    rows = list_sessions(db, 1, now=last_end + 11 * MIN)["sessions"]
    assert not any(r["is_live"] for r in rows)


def test_live_follows_the_dashboard_player_and_date_filter(synth):
    """The rail badge is the Sessions dashboard's (as Hand2Note
    shows it): live when a session of the player
    picked on Sessions, listed under its date filter, is live."""
    db, c = synth
    now = dt.datetime(2026, 10, 24, 12, 0, 0)
    # Hero played yesterday only; Villain (player 3 seat-mate "Other") is playing now
    _seed(db, [("y", now - dt.timedelta(days=1), "T", 1.0, [2])])
    db.execute("INSERT INTO hands (id, site_id, played_at, game_type, game_mode, stakes, "
               "sb_amount, bb_amount, table_name, table_size, workspace_id) VALUES "
               "('v1', 1, ?, 'NLHE', '', '$0.05/$0.10', 0.05, 0.1, 'T', 6, 1)",
               [now - 4 * MIN])
    db.execute("INSERT INTO hand_players (id, hand_id, player_id, seat, position, won, won_bb, "
               "all_in_ev_bb, workspace_id) VALUES (100, 'v1', 3, 3, 'BTN', 0, 0, 0, 1)")
    assert live_session(db, 1, now=now)["live"] is False                 # the hero's dashboard
    other = live_session(db, 1, now=now, player_id=3)
    assert other["live"] is True and other["start"] == sh.iso(now - 4 * MIN)
    # the live session is listed only when it has a hand in the date range
    assert live_session(db, 1, now=now, player_id=3, date_from="2026-10-24")["live"] is True
    assert live_session(db, 1, now=now, player_id=3, date_to="2026-10-23")["live"] is False
    assert live_session(db, 1, now=now, player_id=3,
                        date_from="2026-10-24T11:57:00")["live"] is False
    r = c.get("/api/sessions/live", params={"player_id": 3, "date_from": "24-10-2026"})
    assert r.status_code == 422
    # a stored player gone from the database (clear, restore): not live, no error for the rail poll
    gone = c.get("/api/sessions/live", params={"player_id": 999})
    assert gone.status_code == 200 and gone.json()["live"] is False


def test_app_settings_and_max_break(synth):
    db, c = synth
    _seed(db, [("a", T0, "T", 1.0, [2]), ("b", T0 + 13 * MIN, "T", 1.0, [2])])
    assert c.get("/api/app-settings").json() == {"session_max_break_minutes": 10,
                                                 "day_start_hour": 0}
    assert len(c.get("/api/sessions").json()["sessions"]) == 2
    r = c.patch("/api/app-settings", json={"session_max_break_minutes": 11})
    assert r.status_code == 200 and r.json()["session_max_break_minutes"] == 11
    j = c.get("/api/sessions").json()
    assert j["max_break_minutes"] == 11 and len(j["sessions"]) == 1
    r = c.patch("/api/app-settings", json={"day_start_hour": 6})
    assert r.json() == {"session_max_break_minutes": 11, "day_start_hour": 6}
    for bad in ({"session_max_break_minutes": 0}, {"session_max_break_minutes": 241},
                {"session_max_break_minutes": "5"}, {"session_max_break_minutes": 5.5},
                {"day_start_hour": 24}, {"day_start_hour": -1}, {"nope": 1}):
        assert c.patch("/api/app-settings", json=bad).status_code == 422, bad
    assert c.get("/api/app-settings").json()["session_max_break_minutes"] == 11


def test_the_retired_numeric_date_format_is_gone(synth):
    """The numeric date format setting is retired: not returned, not stored, an old client's
    write of it is accepted and does nothing, and a value stored before is dropped."""
    db, c = synth
    _seed(db, [("a", T0, "T", 1.0, [2])])
    # a value stored by an older version
    db.execute("INSERT OR REPLACE INTO settings VALUES ('numeric_date_format', 'true')")
    assert "numeric_date_format" not in c.get("/api/app-settings").json()
    assert c.get("/api/sessions").json()["sessions"][0]["filter"]["label"] != "17-10-2026, 20:10"
    # an old client still sending it, alone or with a real setting: harmless
    for body in ({"numeric_date_format": True}, {"numeric_date_format": 1},
                 {"numeric_date_format": True, "day_start_hour": 3}):
        r = c.patch("/api/app-settings", json=body)
        assert r.status_code == 200, body
        assert "numeric_date_format" not in r.json()
    assert c.get("/api/app-settings").json() == {"session_max_break_minutes": 10,
                                                 "day_start_hour": 3}
    # the write dropped the stored value
    assert db.execute("SELECT COUNT(*) FROM settings "
                      "WHERE key = 'numeric_date_format'").fetchone()[0] == 0


def test_session_pages_on_synthetic_hands(synth):
    db, c = synth
    _night(db)
    s2 = c.get("/api/sessions").json()["sessions"][0]
    chain = [s2["filter"]]

    def post(path, **kw):
        r = c.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **kw})
        assert r.status_code == 200, r.text
        return r.json()

    page = post("spot", recipe="session")
    stats = {s["id"]: s for s in page["stats"]}
    assert page["hands"] == 10
    assert stats["duration"]["value"] == s2["duration_s"]
    assert stats["avg_tables"]["value"] in (1, 2)
    assert stats["won"]["value"] == pytest.approx(s2["won"])
    tables = post("split", type="tables")
    assert [r["caption"] for r in tables["rows"]] == ["A", "B"]
    a = tables["rows"][0]
    assert a["filter"] == {"k": "table", "v": ["A"], "label": "A"}
    assert a["values"]["hands"] == 5 and a["values"]["duration"] == 8 * 60 + 180
    assert tables["summary"]["hands"] == 10
    # Summary merges as Hand2Note merges stat values: A's and B's spans overlap and join
    # (T0 .. B's last start + 180 s), played slots are a union (H2N-COMPATIBLE-STATS.md §10.2)
    assert tables["summary"]["duration"] == 40 + 8 * 60 + 180 == s2["duration_s"]
    starts = [T0 + i * 2 * MIN for i in range(5)] + [T0 + 40 * SEC + i * 2 * MIN for i in range(5)]
    union = sh.time_stats(starts, None)
    assert tables["summary"]["hands_h"] == pytest.approx(union.hands_per_hour)
    assert union.played_slots < sum(sh.time_stats(starts[i:i + 5], None).played_slots
                                    for i in (0, 5))
    # Avg. Tables on the session page: an integer (int / int)
    assert isinstance(stats["avg_tables"]["value"], int)
    players = post("split", type="players")
    assert [(r["player"]["username"], r["values"]["hands"]) for r in players["rows"]] == [
        ("Other", 5), ("Villain", 5)]
    v = players["rows"][1]
    assert v["filter"] == {"k": "with", "player_id": 1, "label": "Villain"}
    # Players rows: the villain kind's columns (Win Rate bb/100, no Won): -0.5 $ at $0.10 bb
    # over 5 hands
    assert v["values"]["bb100"] == pytest.approx(-100.0)
    # the opened villain page shows the row's numbers
    vchain = chain + [v["filter"]]
    vp = c.post("/api/reports/spot", json={"workspace_id": 1, "player_id": v["player"]["id"],
                                           "chain": vchain, "recipe": "villain"}).json()
    assert vp["hands"] == 5
    # EV diff. = won - won EV (each seeded hand has EV = won + 1 bb, 5 hands at bb $0.10)
    assert {s["id"]: s["value"] for s in vp["stats"]}["ev_diff"] == pytest.approx(-0.5)
    # table page then players
    tchain = chain + [a["filter"]]
    assert c.post("/api/reports/spot", json={"workspace_id": 1, "chain": tchain,
                                             "recipe": "table"}).json()["hands"] == 5
    h = c.get("/api/hands", params={"chain": json.dumps(tchain + [v["filter"]])}).json()
    assert h["total"] == 5


# ── bench sample ─────────────────────────────────────────────────────────


@pytest.fixture
def bench_client(bench_db, monkeypatch):  # noqa: F811
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


def _hero_valid_hands(db, pid):
    return db.execute(
        "SELECT h.id, h.played_at FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND "
        "h.workspace_id = hp.workspace_id WHERE hp.player_id = ? AND "
        "COALESCE(hp.h2n_valid, TRUE)", [pid]).fetchall()


def test_bench_invariants(bench_db, hero_id):  # noqa: F811
    hands = _hero_valid_hands(bench_db, hero_id)
    rows = sh.build_sessions(bench_db, 1, hero_id, DEFAULT_BREAK)
    assert len(rows) > 50
    assert sum(r.total_hands for r in rows) == len(hands)
    ref = sh.split_sessions(hands, DEFAULT_BREAK)
    assert [(r.start, r.last_start, r.end, len(r.members)) for r in ref] == [
        (r.start, r.last_start, r.end, r.total_hands) for r in rows]
    for a, b in zip(rows, rows[1:]):
        assert a.end <= b.start  # no overlap
        assert (b.start - a.last_start).total_seconds() >= 13 * 60
        assert b.number == a.number + 1
    for r in rows:
        assert r.end == r.last_start + dt.timedelta(seconds=180)
    # every gap inside a session is < 13 min between starts
    by_start = sorted(t for _, t in hands)
    gaps_inside = [(b - a).total_seconds() for a, b in zip(by_start, by_start[1:])
                   if (b - a).total_seconds() < 13 * 60]
    assert len(gaps_inside) == len(hands) - len(rows)
    # The fictional sessions are a day apart. Only a full day joins them.
    assert len(sh.build_sessions(bench_db, 1, hero_id, 30 * 60)) == len(rows)
    assert len(sh.build_sessions(bench_db, 1, hero_id, 24 * 3600)) == 1


def test_bench_session_pages(bench_client, bench_db, hero_id):  # noqa: F811
    c = bench_client
    j = c.get("/api/sessions").json()
    rows = j["sessions"]
    assert j["player"]["username"] == "Hero"
    assert sum(r["hands"] for r in rows) == j["summary"]["hands"] == len(
        _hero_valid_hands(bench_db, hero_id))
    assert [r["start"] for r in rows] == sorted((r["start"] for r in rows), reverse=True)
    big = max(rows, key=lambda r: r["hands"])
    chain = [big["filter"]]
    page = c.post("/api/reports/spot", json={"workspace_id": 1, "chain": chain,
                                             "recipe": "session"}).json()
    stats = {s["id"]: s for s in page["stats"]}
    assert page["hands"] == big["hands"]
    assert stats["duration"]["value"] == big["duration_s"]
    assert stats["won"]["value"] == pytest.approx(big["won"])
    assert stats["won_ev"]["value"] == pytest.approx(big["won_ev"])
    assert 0 < stats["hands_h"]["value"]
    # the bench sample is Rush & Cash: a table name per session, so no Avg. Tables
    assert stats["avg_tables"]["value"] is None and stats["avg_tables"]["fast_fold"] is True
    # the plain Reports page of the same chain agrees on the shared stats
    plain = {s["id"]: s for s in c.post("/api/reports/spot", json={
        "workspace_id": 1, "chain": chain}).json()["stats"]}
    for k in ("vpip", "pfr", "threebet", "ag", "wtsd", "wsd", "wwsf"):
        assert stats[k]["value"] == plain[k]["value"], k
    g = c.get("/api/reports/graph", params={"chain": json.dumps(chain)}).json()
    assert g["hands"] == big["hands"]
    h = c.get("/api/hands", params={"chain": json.dumps(chain), "per_page": 5}).json()
    assert h["total"] == big["hands"]


# ── M5 fix round: live check, live cost, day start hour ──────────────────


def test_is_live_hand2note_rule():
    # Live as Hand2Note shows it: live <=> now - end <= max break, nothing else (every room's
    # times are on one clock, so there is no guard for hands in the future)
    now = dt.datetime(2026, 10, 24, 12, 0, 0)
    assert sh.is_live(now + 180 * SEC, now, 600)   # being played: end = last start + 180 s
    assert sh.is_live(now + 100 * SEC, now, 600)
    # an end dated in the future is live too
    assert sh.is_live(now + 181 * SEC, now, 600)
    assert sh.is_live(now + 2 * 3600 * SEC, now, 600)
    assert sh.is_live(now - 600 * SEC, now, 600)
    assert not sh.is_live(now - 601 * SEC, now, 600)


def test_live_counts_future_hand(synth):
    db, _c = synth
    now = dt.datetime(2026, 10, 24, 12, 0, 0)
    _seed(db, [("a", now - 5 * MIN, "T", 1.0, [2]), ("f", now + 3 * 3600 * SEC, "T", 1.0, [2])])
    got = live_session(db, 1, now=now)
    assert got["live"] is True and got["start"] == sh.iso(now + 3 * 3600 * SEC)
    rows = list_sessions(db, 1, now=now)["sessions"]
    assert [r["is_live"] for r in rows] == [True, True]  # future session (newest first), a


def _full_live(db, now):
    rows = sh.build_sessions(db, 1, 1, DEFAULT_BREAK)
    last = max(rows, key=lambda r: r.end)
    if sh.is_live(last.end, now, DEFAULT_BREAK):
        return {"live": True, "session_id": last.id, "start": sh.iso(last.start)}
    return {"live": False, "session_id": None, "start": None}


def test_live_fast_path_equals_full_synthetic(synth):
    db, _c = synth
    now = dt.datetime(2026, 10, 24, 12, 0, 0)
    # a 30 h session (hand every 10 min) ending now: forces the window to extend
    hands = [(f"x{i}", now - 30 * 3600 * SEC + i * 10 * MIN, "T", 1.0, [2]) for i in range(181)]
    hands += [("early", now - 80 * 3600 * SEC, "T", 1.0, [2])]
    _seed(db, hands)
    for shift in (0 * SEC, 2 * MIN, 12 * MIN, 14 * MIN, -3 * SEC):
        t = now + shift
        assert live_session(db, 1, now=t) == _full_live(db, t), shift
    assert live_session(db, 1, now=now)["start"] == sh.iso(now - 30 * 3600 * SEC)


def test_live_fast_path_equals_full_bench(bench_db, hero_id):  # noqa: F811
    rows = sh.build_sessions(bench_db, 1, hero_id, DEFAULT_BREAK)
    for r in (rows[-1], rows[len(rows) // 2], rows[10]):
        for now in (r.end - 60 * SEC, r.end + 5 * MIN, r.end + 11 * MIN):
            got = live_session(bench_db, 1, now=now)
            # only the newest session can be live (later sessions end after `now`: live)
            want = sh.is_live(rows[-1].end, now, DEFAULT_BREAK)
            assert got["live"] is want
            if want:
                assert got["start"] == sh.iso(rows[-1].start)
    assert live_session(bench_db, 1, now=rows[-1].end + 5 * MIN) == {
        "live": True, "session_id": rows[-1].id, "start": sh.iso(rows[-1].start)}


def _set_day_start(c, h):
    assert c.patch("/api/app-settings", json={"day_start_hour": h}).status_code == 200


def _day_start_hands(db):
    _seed(db, [("late17", dt.datetime(2026, 10, 17, 23, 0), "T", 1.0, [2]),
               ("early18", dt.datetime(2026, 10, 18, 2, 0), "T", 1.0, [2]),
               ("morn18", dt.datetime(2026, 10, 18, 5, 0), "T", 1.0, [2])])


def test_day_start_hour_sessions_date_filter(synth):
    db, c = synth
    _day_start_hands(db)

    def counts(d):
        j = c.get("/api/sessions", params={"date_from": d, "date_to": d}).json()
        return sum(s["hands"] for s in j["sessions"])
    assert (counts("2026-10-17"), counts("2026-10-18")) == (1, 2)  # default hour 0
    _set_day_start(c, 4)
    try:
        assert (counts("2026-10-17"), counts("2026-10-18")) == (2, 1)
        for path in ("/api/sessions", "/api/sessions/live"):
            params = {"date_from": "2026-10-18T02:00:00", "date_to": "2026-10-17"}
            assert c.get(path, params=params).status_code == 200
            params["date_from"] = "2026-10-18T04:00:00"
            assert c.get(path, params=params).status_code == 422
    finally:
        _set_day_start(c, 0)


def test_day_start_hour_general_and_reports_steps(synth):
    db, c = synth
    _day_start_hands(db)

    def general(**p):
        return c.get("/api/general", params=p).json()["hands"]
    chain = lambda f, t: json.dumps([{"k": "date", "from": f, "to": t}])  # noqa: E731
    assert general(date_from="2026-10-17", date_to="2026-10-17") == 1
    _set_day_start(c, 4)
    try:
        assert general(date_from="2026-10-17", date_to="2026-10-17") == 2
        assert general(date_from="2026-10-18", date_to="2026-10-18") == 1
        assert general(chain=chain("2026-10-17", "2026-10-17")) == 2
        assert general(chain=chain("2026-10-18", "2026-10-18")) == 1
        # datetime bounds are used as-is
        assert general(date_from="2026-10-18 01:00:00", date_to="2026-10-18 03:00:00") == 1
        # popup and hands list follow the same rule
        d = c.get("/api/general/cell/preflop.open_raise.EP/detail",
                  params={"date_from": "2026-10-17", "date_to": "2026-10-17"})
        assert d.status_code == 200
        hl = c.get("/api/hands", params={"date_from": "2026-10-17", "date_to": "2026-10-17"}).json()
        assert hl["total"] == 2
        graph = c.get("/api/reports/graph", params={"date_from": "2026-10-17",
                                                   "date_to": "2026-10-17"}).json()
        assert graph["hands"] == 2
    finally:
        _set_day_start(c, 0)


def test_day_start_hour_reports_cache_key(synth):
    """Changing the day start invalidates an already cached date range."""
    db, c = synth
    _day_start_hands(db)
    from app.reports.chain import parse_chain, resolve
    ch = parse_chain(json.dumps([{"k": "date", "from": "2026-10-17", "to": "2026-10-17"}]))
    assert len(resolve(db, 1, None, ch).hands) == 1
    _set_day_start(c, 4)
    try:
        assert len(resolve(db, 1, None, ch).hands) == 2
    finally:
        _set_day_start(c, 0)


def test_exact_time_bounds(synth):
    """A date bound with a time part ("Last 24 Hours", "Last N hours") is exact, in the sessions
    list and in chain date steps (General, Reports)."""
    db, c = synth
    _night(db)  # S1: 16th 23:55, 17th 00:01, 00:07; S2: 17th 20:10:05 - 20:18:45 (10 hands)
    j = c.get("/api/sessions", params={"date_from": "2026-10-17T00:00:00"}).json()
    assert sum(s["hands"] for s in j["sessions"]) == 12
    assert c.get("/api/sessions", params={"date_from": "2026-10-17T25:00"}).status_code == 422

    def general(chain):
        return c.get("/api/general", params={"chain": json.dumps(chain)}).json()["hands"]
    assert general([{"k": "date", "from": "2026-10-17T00:00:00", "to": "2026-10-17T00:06:59"}]) == 1
    assert general([{"k": "date", "from": "2026-10-16T23:55:00", "to": "2026-10-17T00:07:00"}]) == 3
    assert general([{"k": "date", "to": "2026-10-16"}]) == 1  # a plain date is still a whole day


def test_last_session_date_step(synth):
    """`last_session` = the player's latest session (first to last hand start), in General, the
    stat popup and Reports; the popup echoes the step unexpanded; no session selects nothing."""
    db, c = synth
    _night(db)
    ls = [{"k": "date", "last_session": True, "label": "Last Session"}]
    assert c.get("/api/general", params={"chain": json.dumps(ls)}).json()["hands"] == 10
    spot = c.post("/api/reports/spot", json={"workspace_id": 1, "chain": ls}).json()
    assert spot["hands"] == 10
    d = c.get("/api/general/cell/preflop.open_raise.EP/detail", params={"chain": json.dumps(ls)})
    assert d.status_code == 200
    assert d.json()["chain"][0] == ls[0]
    # another player: their own latest session (Other plays S1's h2/h3 and S2's table B)
    assert c.get("/api/general", params={"chain": json.dumps(ls), "player_id": 3}).json()["hands"] == 5
    from app.reports.chain import DateStep, expand_last_session, parse_chain, plain_sql
    ch = parse_chain(json.dumps(ls))
    assert expand_last_session(db, 1, 1, ch)[0].model_dump(by_alias=True, exclude_none=True) == {
        "k": "date", "from": "2026-10-17T20:10:05", "to": "2026-10-17T20:18:45",
        "last_session": False, "label": "Last Session"}
    assert expand_last_session(db, 1, 999, ch) == ch          # no hands: stays a Last Session step
    assert "FALSE" in plain_sql([DateStep(k="date", last_session=True)])[0]


def test_tournament_sessions_sum_chips(db):
    """A tournament list's Won / Won EV are chips (frontend/src/lib/sessions/types.ts): Won EV
    adds `won_ev_chips` (a NULL counts the hand's `won_chips`), never all_in_ev_bb x the big
    blind; the bb sums are as for cash, and `tournaments` counts each tournament once. A cash
    target of the same player sees none of these hands."""
    from app.targets import Target
    db.execute("INSERT INTO players (id, site_id, username) VALUES (1, 1, 'Hero')")
    # (hand id, start, tournament, big blind, won_chips, won_ev_chips, won_bb, all_in_ev_bb)
    hands = [("t1", T0, "100", 200, -400, -400.0, -2.0, -2.001),        # no all-in
             ("t2", T0 + MIN, "100", 200, 1000, 512.25, 5.0, 2.561),     # all-in, EV below won
             ("t3", T0 + 2 * MIN, "200", 300, 600, None, 2.0, 2.0)]      # EV not stored
    for hp_id, (hid, t, tid, bb, won, won_ev, won_bb, ev_bb) in enumerate(hands, start=1):
        db.execute("INSERT INTO hands (id, site_id, played_at, game_type, game_mode, stakes, "
                   "sb_amount, bb_amount, table_name, table_size, workspace_id, session_type, "
                   "tournament_id) VALUES (?, 1, ?, 'NLHE', '', '', ?, ?, 'T', 6, 1, "
                   "'tournament', ?)", [hid, t, bb / 2, bb, tid])
        db.execute("INSERT INTO hand_players (id, hand_id, player_id, seat, position, won, won_bb, "
                   "all_in_ev_bb, won_chips, won_ev_chips, is_tournament, workspace_id) VALUES "
                   "(?, ?, 1, 1, 'BTN', 0, ?, ?, ?, ?, TRUE, 1)",
                   [hp_id, hid, won_bb, ev_bb, won, won_ev])
    (row,) = sh.build_sessions(db, 1, Target.player(1, "tournament"), DEFAULT_BREAK)
    assert (row.hands, row.total_hands, row.tournaments) == (3, 3, 2)
    assert row.won == 1200.0
    assert row.won_ev == -400.0 + 512.25 + 600.0          # not -400.2 + 512.2 + 600
    assert row.won_bb == 5.0 and row.won_ev_bb == pytest.approx(2.56)
    assert sh.build_sessions(db, 1, 1, DEFAULT_BREAK) == []
