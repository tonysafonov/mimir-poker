"""GET /api/opponents/composition (app/field_composition.py; docs/specs/FIELD.md §5.2, §19).

Hand2Note shows no field: the expected values are the rules the spec chose. Buckets add up to
the total; week and month keys follow local time shifted by the day start hour; each bucket's
date step selects exactly its hands (the field endpoint with that step counts the same hands),
with a day start hour of 0 and of 6, and clipped to the filter's own date range; the cap keeps
the newest buckets; tournaments have no rake or EV; the bb/100 interval is 1.96 x SD per hand /
sqrt(hands) x 100; a bad `by` is a 422.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import statistics
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app import field_composition as fcomp
from app.api import opponents as api
from app.api.import_hands import _process_hands, reset_import_cache
from app.app_settings import AppSettingsPatch, update_app_settings
from app.db import init_schema
from app.heroes import invalidate_hero_cache
from app.opponents_field import clear_cache as clear_field_cache
from tests.test_field_cohorts import at, classify, import_texts, pid, ready
from tests.test_h2n_matcher import hh

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")

SIX = ["Hero", "A", "B", "C", "D", "E"]
OPEN = "C F, D F, E F, Hero R3, A F, B F"

# (start, hand): Hero opens and takes the blinds, except hand 6, which he does not collect
# (a loss of his 3 bb: the won bb vary); hand 2 is three-handed with two regs only.
HANDS: list[tuple[dt.datetime, str]] = [
    (dt.datetime(2026, 3, 1, 5, 30), hh(SIX, OPEN, hero="Hero", cards={"Hero": "AhKd"},
                                        collected={"Hero": 4.5}, hand_no=1)),
    (dt.datetime(2026, 3, 2, 7, 0), hh(["Hero", "A", "R2"], "Hero R3, A F, R2 F", hero="Hero",
                                       cards={"Hero": "AhKd"}, collected={"Hero": 4.5},
                                       hand_no=2)),
    (dt.datetime(2026, 3, 9, 3, 0), hh(SIX, OPEN, hero="Hero", cards={"Hero": "AhKd"},
                                       collected={"Hero": 4.5}, hand_no=3)),
    (dt.datetime(2026, 3, 31, 23, 0), hh(SIX, OPEN, hero="Hero", cards={"Hero": "AhKd"},
                                         collected={"Hero": 4.5}, hand_no=4)),
    (dt.datetime(2026, 4, 1, 5, 0), hh(SIX, OPEN, hero="Hero", cards={"Hero": "AhKd"},
                                       collected={"Hero": 4.5}, hand_no=5)),
    (dt.datetime(2026, 4, 15, 12, 0), hh(SIX, OPEN, hero="Hero", cards={"Hero": "AhKd"},
                                         hand_no=6)),
]

# Keys and hands per bucket, by day start hour
EXPECTED: dict[tuple[int, str], dict[str, int]] = {
    (0, "month"): {"2026-03": 4, "2026-04": 2},
    (0, "week"): {"2026-02-23": 1, "2026-03-02": 1, "2026-03-09": 1, "2026-03-30": 2,
                  "2026-04-13": 1},
    # 6:00: 1 Mar 05:30 is still 28 Feb, 9 Mar 03:00 is 8 Mar, 1 Apr 05:00 is 31 Mar
    (6, "month"): {"2026-02": 1, "2026-03": 4, "2026-04": 1},
    (6, "week"): {"2026-02-23": 1, "2026-03-02": 2, "2026-03-30": 2, "2026-04-13": 1},
}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    fcomp.clear_cache()
    clear_field_cache()


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    ready(db)
    import_texts(db, [at(text, when) for when, text in HANDS])
    # A and R2 regs, B a fish with enough hands, C-E untyped (no row / a short fish)
    classify(db, {"Hero": (True, 6), "A": (True, 40), "R2": (True, 40), "B": (False, 50),
                  "C": (False, 3), "D": None, "E": None})
    _clear()
    yield _app()
    _clear()
    invalidate_hero_cache()


def _get(client, by: str, **params) -> dict:
    if "chain" in params:
        params["chain"] = json.dumps(params["chain"])
    r = client.get("/api/opponents/composition", params={"workspace_id": 1, "by": by, **params})
    assert r.status_code == 200, r.text
    return r.json()


def _field_hands(client, steps) -> tuple[int, int]:
    r = client.get("/api/opponents/field", params={"workspace_id": 1, "chain": json.dumps(steps)})
    assert r.status_code == 200, r.text
    out = r.json()
    return out["hands"], out["groups"][0]["seats"]


def _set_day_start(db, hour: int) -> None:
    update_app_settings(db, AppSettingsPatch(day_start_hour=hour))
    _clear()


def _sum_types(buckets, part: str) -> dict[str, int]:
    return {k: sum(b[part][k] for b in buckets) for k in ("reg", "fish", "untyped")}


@pytest.mark.parametrize("day_start", [0, 6])
@pytest.mark.parametrize("by", ["week", "month"])
def test_buckets_add_up_and_their_steps_select_their_hands(client, db, day_start, by):
    _set_day_start(db, day_start)
    out = _get(client, by)
    assert out["by"] == by and out["session_type"] == "cash" and out["capped"] is False
    buckets = out["buckets"]
    assert {b["key"]: b["hands"] for b in buckets} == EXPECTED[(day_start, by)]
    assert [b["key"] for b in buckets] == sorted(b["key"] for b in buckets)   # oldest first
    total = out["total"]
    assert total["key"] == "total" and total["steps"] == []
    assert total["hands"] == sum(b["hands"] for b in buckets) == len(HANDS)
    assert _sum_types(buckets, "seats") == total["seats"]
    for part in ("hands_with_fish", "hands_regs_only"):
        assert sum(b[part] for b in buckets) == total[part], part
    for b in buckets:
        assert len(b["steps"]) == 1 and b["steps"][0]["k"] == "date"
        hands, seats = _field_hands(client, b["steps"])
        assert hands == b["hands"], (b["key"], b["steps"])
        assert seats == sum(b["seats"].values()), b["key"]
        assert b["from"] <= b["to"]


def test_type_counts(client):
    total = _get(client, "month")["total"]
    # five six-max hands (B fish, A reg, C D E untyped) and one hand of two regs
    assert total["seats"] == {"reg": 5 + 2, "fish": 5, "untyped": 15}
    assert total["players"] == {"reg": 2, "fish": 1, "untyped": 3}
    assert total["hands_with_fish"] == 5
    assert total["hands_regs_only"] == 1
    assert total["from"] == "2026-03-01T05:30:00" and total["to"] == "2026-04-15T12:00:00"


def test_steps_are_whole_days_or_exact_bounds(client, db):
    out = _get(client, "week")
    assert [b["steps"][0] for b in out["buckets"]][:2] == [
        {"k": "date", "from": "2026-02-23", "to": "2026-03-01"},
        {"k": "date", "from": "2026-03-02", "to": "2026-03-08"}]
    _set_day_start(db, 6)
    out = _get(client, "month")
    assert out["buckets"][1]["steps"] == [
        {"k": "date", "from": "2026-03-01", "to": "2026-03-31"}]


def test_steps_are_clipped_to_the_filters_dates(client, db):
    chain = [{"k": "date", "from": "2026-03-02", "to": "2026-03-31"}]
    month = _get(client, "month", chain=chain)
    assert [(b["key"], b["hands"], b["steps"]) for b in month["buckets"]] == [
        ("2026-03", 3, [{"k": "date", "from": "2026-03-02", "to": "2026-03-31"}])]
    week = _get(client, "week", chain=chain)
    assert [b["steps"][0] for b in week["buckets"]] == [
        {"k": "date", "from": "2026-03-02", "to": "2026-03-08"},
        {"k": "date", "from": "2026-03-09", "to": "2026-03-15"},
        {"k": "date", "from": "2026-03-30", "to": "2026-03-31"}]
    for b in week["buckets"]:
        assert _field_hands(client, b["steps"])[0] == b["hands"]
    assert week["total"]["hands"] == 3

    _set_day_start(db, 6)
    month = _get(client, "month", chain=chain)
    assert [(b["key"], b["hands"], b["steps"]) for b in month["buckets"]] == [
        ("2026-03", 4, [{"k": "date", "from": "2026-03-02", "to": "2026-03-31"}])]
    week = _get(client, "week", chain=chain)
    last = week["buckets"][-1]
    assert last["key"] == "2026-03-30" and last["hands"] == 2
    assert last["steps"] == [{"k": "date", "from": "2026-03-30", "to": "2026-03-31"}]
    for b in week["buckets"]:
        assert _field_hands(client, b["steps"])[0] == b["hands"]

    # a filter with exact bounds that cut inside days
    _set_day_start(db, 0)
    exact = [{"k": "date", "from": "2026-03-09T02:00:00", "to": "2026-04-01T04:00:00"}]
    month = _get(client, "month", chain=exact)
    assert [(b["key"], b["hands"], b["steps"]) for b in month["buckets"]] == [
        ("2026-03", 2, [{"k": "date", "from": "2026-03-09T02:00:00", "to": "2026-03-31"}])]
    assert _field_hands(client, month["buckets"][0]["steps"])[0] == 2


def test_the_cap_keeps_the_newest(client, monkeypatch):
    monkeypatch.setitem(fcomp.COMPOSITION_MAX_BUCKETS, "week", 2)
    out = _get(client, "week")
    assert out["capped"] is True
    assert [b["key"] for b in out["buckets"]] == ["2026-03-30", "2026-04-13"]
    assert out["total"]["hands"] == len(HANDS)          # the total covers every hand
    monkeypatch.setitem(fcomp.COMPOSITION_MAX_BUCKETS, "month", 2)
    _clear()
    assert _get(client, "month")["capped"] is False


def test_bb100_and_its_interval(client, db):
    hero = pid(db, "Hero")
    won = [float(r[0]) for r in db.execute(
        "SELECT won_bb FROM hand_players WHERE workspace_id = 1 AND player_id = ? "
        "AND COALESCE(h2n_valid, TRUE)", [hero]).fetchall()]
    ev = [float(r[0]) for r in db.execute(
        "SELECT COALESCE(all_in_ev_bb, won_bb, 0) FROM hand_players WHERE workspace_id = 1 "
        "AND player_id = ? AND COALESCE(h2n_valid, TRUE)", [hero]).fetchall()]
    assert len(won) == len(HANDS) and len(set(won)) > 1
    total = _get(client, "month")["total"]
    mean = statistics.fmean(won) * 100
    half = 1.96 * statistics.stdev(won) / math.sqrt(len(won)) * 100
    assert total["bb100"] == pytest.approx(mean)
    assert total["bb100_ci"] == pytest.approx([mean - half, mean + half])
    assert total["ev_bb100"] == pytest.approx(statistics.fmean(ev) * 100)
    ev_half = 1.96 * statistics.stdev(ev) / math.sqrt(len(ev)) * 100
    assert total["ev_bb100_ci"] == pytest.approx(
        [total["ev_bb100"] - ev_half, total["ev_bb100"] + ev_half])
    # no rake in these hands: 0 with a zero-width interval
    assert total["rake_bb100"] == pytest.approx(0.0)
    assert total["rake_bb100_ci"] == pytest.approx([0.0, 0.0])


def test_no_interval_under_two_hands(client):
    first = _get(client, "week")["buckets"][0]
    assert first["hands"] == 1
    assert first["bb100"] is not None
    assert first["bb100_ci"] is None and first["rake_bb100_ci"] is None
    assert first["ev_bb100_ci"] is None


def test_by_is_required(client):
    for params in ({}, {"by": "day"}, {"by": "Week"}, {"by": ""}):
        r = client.get("/api/opponents/composition", params={"workspace_id": 1, **params})
        assert r.status_code == 422, params


def test_errors_are_the_field_endpoints(client):
    base = {"workspace_id": 1, "by": "month"}
    assert client.get("/api/opponents/composition",
                      params={**base, "player_id": 99_999_999}).status_code == 404
    assert client.get("/api/opponents/composition",
                      params={**base, "session_type": "spin"}).status_code == 422
    assert client.get("/api/opponents/composition", params={
        **base, "chain": json.dumps([{"k": "row", "key": "V01"}])}).status_code == 422


def test_a_filter_without_hands(client):
    out = _get(client, "month", chain=[{"k": "date", "from": "2020-01-01", "to": "2020-01-31"}])
    assert out["buckets"] == [] and out["capped"] is False
    assert out["total"]["hands"] == 0 and out["total"]["bb100"] is None


def test_no_hero_is_empty(db, monkeypatch):
    ready(db)
    db.execute("DELETE FROM hero_accounts")
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    out = _get(_app(), "week")
    assert out["buckets"] == [] and out["total"]["hands"] == 0
    invalidate_hero_cache()


# ── pure parts ──────────────────────────────────────────────────────────────


def test_bucket_range():
    assert fcomp.bucket_range(dt.date(2026, 12, 1), "month", 0) == (
        dt.datetime(2026, 12, 1), dt.datetime(2027, 1, 1))
    assert fcomp.bucket_range(dt.date(2026, 3, 2), "week", 6) == (
        dt.datetime(2026, 3, 2, 6), dt.datetime(2026, 3, 9, 6))
    assert fcomp.bucket_key(dt.date(2026, 3, 1), "month") == "2026-03"
    assert fcomp.bucket_key(dt.date(2026, 3, 2), "week") == "2026-03-02"


def test_bucket_step_clipping():
    start, end = dt.datetime(2026, 3, 2), dt.datetime(2026, 3, 9)
    assert fcomp.bucket_step(start, end, None) == {"k": "date", "from": "2026-03-02",
                                                   "to": "2026-03-08"}
    # an inclusive datetime upper bound inside the bucket stays as it is
    window = (dt.datetime(2026, 3, 4), dt.datetime(2026, 3, 6, 12), True)
    assert fcomp.bucket_step(start, end, window) == {"k": "date", "from": "2026-03-04",
                                                     "to": "2026-03-06T12:00:00"}
    # an exclusive bound on the bucket's own end changes nothing
    window = (None, dt.datetime(2026, 3, 9), False)
    assert fcomp.bucket_step(start, end, window)["to"] == "2026-03-08"
    # an inclusive bound on the bucket's end is past it: the bucket's end wins
    window = (None, dt.datetime(2026, 3, 9), True)
    assert fcomp.bucket_step(start, end, window)["to"] == "2026-03-08"
    # an exclusive bound inside a day: the microsecond before it
    window = (None, dt.datetime(2026, 3, 5, 6), False)
    assert fcomp.bucket_step(start, end, window)["to"] == "2026-03-05T05:59:59.999999"


# ── tournaments ─────────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def mixed_db():
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    ready(conn)
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")
    texts = [(GG / f"{n}.txt").read_text(encoding="utf-8") for n in ("sample", *TOURNAMENT_FILES)]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    yield conn
    conn.close()
    invalidate_hero_cache()


def test_tournaments_have_no_rake_or_ev(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    invalidate_hero_cache()
    _clear()
    client = _app()
    out = _get(client, "month", session_type="tournament")
    assert out["session_type"] == "tournament"
    total = out["total"]
    assert total["hands"] > 0 and out["buckets"]
    for b in (total, *out["buckets"]):
        assert b["rake_bb100"] is None and b["rake_bb100_ci"] is None
        assert b["ev_bb100"] is None and b["ev_bb100_ci"] is None
    cash = _get(client, "month")["total"]
    assert cash["hands"] > 0 and cash["rake_bb100"] is not None
    assert cash["hands"] + total["hands"] == mixed_db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username = 'Hero' AND COALESCE(hp.h2n_valid, TRUE)").fetchone()[0]
    _clear()
