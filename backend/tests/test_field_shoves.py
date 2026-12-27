"""Calling all-ins (app/field_shoves.py, GET /api/field/shoves; docs/specs/FIELD.md §13, §19).

Hand2Note shows no such block: the expected values are the rules §13 chose, on small hands built
per case (tests/test_h2n_matcher.py `hh`: blinds $0.5/$1, so dollars are big blinds; the order
is BTN, SB, BB, then the seats after the big blind), checked against what the rows' steps open
through the Reports chain (POST /api/reports/spot). The screen asks in tournaments; the cash
hands here read the same way (the block's cash answer has no bounty rows), and the GG tournament
fixtures check the tournament scope.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app import field_shoves as fs
from app.api import field_more, reports_lite
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.heroes import invalidate_hero_cache
from app.reports import chain as chain_mod
from app.reports import responses
from tests.test_field_cohorts import add_hero_account, import_texts, ready
from tests.test_h2n_matcher import hh

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")

# ── open shoves ─────────────────────────────────────────────────────────────────────────────
# A seat faces an open all-in when the shove is the only action in front of his first decision
# but folds (the hand-start row "Open Raise All-in"): after a call of the shove, the seats behind
# face "1 Raise and 1 Call" instead and are not counted.

# S1: C (EP, 20 bb) shoves first in; D, E fold; Hero (BTN, 100 bb) calls; A, B fold behind the
#     call. Hero: you, covers, 100+; D E: field, covers, 100+
S1 = hh(["Hero", "A", "B", "C", "D", "E"], "C R20, D F, E F, Hero C, A F, B F",
        stacks={"C": 20.0}, hero="Hero", cards={"Hero": "KhKd", "C": "AhAd"},
        shows=("C", "Hero"), collected={"C": 41.5}, hand_no=501)
# S2: Hero (EP, 15 bb) shoves first in; P folds, Q (CO) calls; the rest fold behind the call.
#     P Q: vs_me, covers, 100+. Hero faces no all-in.
S2 = hh(["X", "Y", "Z", "Hero", "P", "Q"], "Hero R15, P F, Q C, X F, Y F, Z F",
        stacks={"Hero": 15.0}, hero="Hero", cards={"Hero": "AhAd", "Q": "KhKd"},
        shows=("Hero", "Q"), collected={"Hero": 31.5}, hand_no=502)
# S3 (nine seated): U1 (first seat after the big blind, 20 bb) shoves; Hero (the next seat, the
#     same EP position) folds; U3 (EP too) calls. Hero: you (fold), covers; U3: field, not
#     vs_me although the shover sits in Hero's position name.
S3 = hh(["P1", "P2", "P3", "U1", "Hero", "U3", "U4", "U5", "U6"],
        "U1 R20, Hero F, U3 C, U4 F, U5 F, U6 F, P1 F, P2 F, P3 F",
        stacks={"U1": 20.0}, hero="Hero", cards={"Hero": "7c2d", "U1": "AhAd", "U3": "KhKd"},
        shows=("U1", "U3"), collected={"U1": 41.5}, hand_no=503, max_seats=9)
# S4: C folds, D (MP, 100 bb) shoves; E folds; Hero (BTN, 30 bb) calls all-in. Hero: you,
#     covered, 20-40; E (100 bb): field, equal stacks, 100+
S4 = hh(["Hero", "A", "B", "C", "D", "E"], "C F, D R100, E F, Hero C, A F, B F",
        stacks={"Hero": 30.0}, hero="Hero", cards={"Hero": "KhKd", "D": "AhAd"},
        shows=("D", "Hero"), collected={"D": 61.5}, hand_no=504)

# ── re-shoves over a first raise ────────────────────────────────────────────────────────────

# R1: Hero opens the BTN; B (big blind, 25 bb) re-shoves; Hero folds: you 0/1, 100+
R1 = hh(["Hero", "A", "B", "C", "D", "E"], "C F, D F, E F, Hero R2.5, A F, B R25, Hero F",
        stacks={"B": 25.0}, hero="Hero", cards={"Hero": "7c2d"}, collected={"B": 4.0},
        hand_no=601)
# R2: C opens; Hero (big blind, 20 bb) re-shoves; C calls: vs_me 1/1, 100+
R2 = hh(["X", "Y", "Hero", "C", "P", "Q"], "C R2.5, P F, Q F, X F, Y F, Hero R20, C C",
        stacks={"Hero": 20.0}, hero="Hero", cards={"Hero": "AhAd", "C": "KhKd"},
        shows=("Hero", "C"), collected={"Hero": 40.5}, hand_no=602)
# R3: C opens; B (big blind, 30 bb) re-shoves; C folds; Hero folded the button first:
#     field 0/1, 100+
R3 = hh(["Hero", "A", "B", "C", "D", "E"], "C R2.5, D F, E F, Hero F, A F, B R30, C F",
        stacks={"B": 30.0}, hero="Hero", cards={"Hero": "7c2d"}, collected={"B": 6.0},
        hand_no=603)

HANDS = [S1, S2, S3, S4, R1, R2, R3]
# Labelled with the Faced Next row's name, as the Spots tree labels it (§2.6 "Pill labels")
FACED = {"k": "faced", "street": "preflop", "a": "open_raise_allin",
         "label": "Open Raise All-in"}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(field_more.router, prefix="/api")
    app.include_router(reports_lite.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    fs.clear_cache()
    chain_mod.clear_cache()
    responses.clear_cache()


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    ready(db)
    import_texts(db, HANDS)
    _clear()
    yield _app()
    _clear()
    invalidate_hero_cache()


def _shoves(client, **params) -> dict:
    if "chain" in params:
        params["chain"] = json.dumps(params["chain"])
    r = client.get("/api/field/shoves", params={"workspace_id": 1, **params})
    assert r.status_code == 200, r.text
    return r.json()


def _spot(client, steps, **extra) -> int:
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": steps, **extra})
    assert r.status_code == 200, r.text
    return r.json()["hands"]


def _hits(freq: dict | None) -> tuple[int, int] | None:
    return None if freq is None else (freq["hits"], freq["opps"])


def _row(rows: list[dict], key: str) -> dict:
    return next(r for r in rows if r["key"] == key)


def _sides(row: dict) -> tuple:
    return _hits(row["you"]), _hits(row["field"]), _hits(row["vs_me"])


# ── facing an open all-in ───────────────────────────────────────────────────────────────────


def test_the_three_sides(client):
    out = _shoves(client)
    assert out["session_type"] == "cash" and out["hands"] == len(HANDS)
    assert out["unstored"] == 0
    # you: S1 call, S3 fold, S4 call; field: S1 D E, S3 U3 (calls), S4 E; vs_me: S2 P, Q (calls)
    assert _sides(out["total"]) == ((2, 3), (1, 4), (1, 2))
    assert out["total"]["key"] == "all" and out["total"]["steps"] is None
    you = out["total"]["you"]
    assert you["pct"] == pytest.approx(200 / 3, abs=1e-3)
    lo, hi = you["ci"]
    assert 0 <= lo < you["pct"] < hi <= 100


def test_a_shover_in_the_targets_position_name_is_not_the_target(client):
    # S3: U1 and Hero are both EP; U1's shove is the field's
    out = _shoves(client, chain=[{"k": "tsize", "v": [9]}])
    assert out["hands"] == 1
    assert _sides(out["total"]) == ((0, 1), (1, 1), None)


def test_by_cover(client):
    out = _shoves(client)
    assert [r["key"] for r in out["by_cover"]] == ["covers", "covered", "equal"]
    covers, covered, equal = out["by_cover"]
    assert _sides(covers) == ((1, 2), (1, 3), (1, 2))
    assert _sides(covered) == ((1, 1), None, None)
    assert _sides(equal) == (None, (0, 1), None)
    assert covers["steps"] == [{"k": "covering", "v": "covers"}, FACED]
    assert covered["steps"] == [{"k": "covering", "v": "covered"}, FACED]
    assert equal["steps"] is None                 # the covering step has no such value


def test_by_depth_is_the_answering_seats_own_stack(client):
    out = _shoves(client)
    assert [r["key"] for r in out["by_depth"]] == ["0-20", "20-40", "40-60", "60-100", "100+"]
    deep = _row(out["by_depth"], "100+")
    assert _sides(deep) == ((1, 2), (1, 4), (1, 2))
    assert _sides(_row(out["by_depth"], "20-40")) == ((1, 1), None, None)
    assert _sides(_row(out["by_depth"], "0-20")) == (None, None, None)
    assert deep["steps"] == [{"k": "stack", "lo": 100.0, "hi": None}, FACED]
    assert _row(out["by_depth"], "20-40")["steps"] == [
        {"k": "stack", "lo": 20.0, "hi": 40.0}, FACED]


def test_steps_open_the_targets_rows(client):
    out = _shoves(client)
    assert _spot(client, [FACED]) == out["total"]["you"]["opps"]
    for row in out["by_cover"] + out["by_depth"]:
        if row["steps"] is None:
            continue
        want = row["you"]["opps"] if row["you"] else 0
        assert _spot(client, row["steps"]) == want, row["key"]


def test_cash_has_no_bounty_rows(client):
    assert _shoves(client)["by_bounty"] == []


# ── facing a re-shove ───────────────────────────────────────────────────────────────────────


def test_reshoves(client):
    out = _shoves(client)
    assert _sides(out["reshove_total"]) == ((0, 1), (0, 1), (1, 1))
    assert out["reshove_total"]["steps"] is None
    assert [r["key"] for r in out["reshove_by_depth"]] == list(fs.DEPTH_KEYS)
    deep = _row(out["reshove_by_depth"], "100+")
    assert _sides(deep) == ((0, 1), (0, 1), (1, 1))
    assert all(r["steps"] is None for r in out["reshove_by_depth"])


def test_reshoves_wait_for_the_bet_facts(client, db):
    db.execute("DELETE FROM hp_bet_answers")
    db.execute("DELETE FROM hp_bets")
    db.execute("UPDATE hand_players SET h2n_bets = NULL WHERE hand_id IN "
               "('RC000000601', 'RC000000602')")
    data_generation.bump()
    out = _shoves(client)
    assert out["reshove_total"]["you"] is None and out["reshove_total"]["vs_me"] is None
    assert out["unstored"] == 2                    # Hero's rows of R1 and R2
    # the open shoves read stored columns of hand_players: unchanged
    assert _sides(out["total"]) == ((2, 3), (1, 4), (1, 2))


# ── targets, filters, errors ────────────────────────────────────────────────────────────────


def test_another_target(client, db):
    c = db.execute("SELECT id FROM players WHERE username = 'C'").fetchone()[0]
    out = _shoves(client, player_id=c)
    # C's hands: S1 (his shove), S4 (folded first, faces nothing), R1, R2, R3
    assert out["hands"] == 5
    # S1: D, E and Hero (a call) face C's shove (Hero is part of C's field); S4: E and Hero (a
    # call) face D's shove: the field facing someone else
    assert _sides(out["total"]) == (None, (1, 2), (1, 3))
    # R2: C calls Hero's re-shove, R3: C folds to B's; R1: Hero folds to B's (field)
    assert _sides(out["reshove_total"]) == ((1, 2), (0, 1), None)


def test_a_second_hero_account_is_never_the_field(client, db):
    add_hero_account(db, "Q")
    _clear()
    out = _shoves(client)
    # Q's call of Hero's shove in S2 is left out
    assert _hits(out["total"]["vs_me"]) == (0, 1)


def test_no_target_answers_empty_rows(client):
    out = _shoves(client, workspace_id=2)
    assert out["hands"] == 0 and out["unstored"] == 0
    assert out["total"]["you"] is None and out["by_bounty"] == []
    assert [r["key"] for r in out["by_cover"]] == ["covers", "covered", "equal"]
    assert [r["key"] for r in out["by_depth"]] == list(fs.DEPTH_KEYS)


def test_errors(client):
    get = client.get
    assert get("/api/field/shoves", params={"session_type": "spin"}).status_code == 422
    assert get("/api/field/shoves", params={"chain": "[1"}).status_code == 422
    assert get("/api/field/shoves", params={"player_id": 999999}).status_code == 404


def test_the_cache_follows_data_changes(client, db):
    first = _shoves(client)
    assert _shoves(client) == first
    import_texts(db, [hh(["Hero", "A", "B", "C", "D", "E"], "C R20, D F, E F, Hero C, A F, B F",
                         stacks={"C": 20.0}, hero="Hero", cards={"Hero": "KhKd", "C": "AhAd"},
                         shows=("C", "Hero"), collected={"Hero": 41.5}, hand_no=701)])
    assert _hits(_shoves(client)["total"]["you"]) == (3, 4)


def test_depth_sql_buckets(db):
    db.execute("CREATE TABLE hp (stack DOUBLE)")
    db.execute("CREATE TABLE h (bb_amount DOUBLE)")
    sql = fs.depth_sql()
    for stack, want in ((5, "0-20"), (19.99, "0-20"), (20, "20-40"), (59.5, "40-60"),
                        (99.9, "60-100"), (100, "100+"), (400, "100+"), (None, None)):
        got = db.execute(f"SELECT {sql} FROM (SELECT ?::DOUBLE AS stack) hp, "
                         f"(SELECT 1.0::DOUBLE AS bb_amount) h", [stack]).fetchone()[0]
        assert got == want, stack


# ── tournaments (the GG fixtures) ───────────────────────────────────────────────────────────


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


def test_tournaments_read_their_own_rows(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    invalidate_hero_cache()
    _clear()
    client = _app()
    hero = mixed_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    for session in ("cash", "tournament"):
        extra = {"session_type": session} if session == "tournament" else {}
        out = _shoves(client, **extra)
        assert out["session_type"] == session
        tour = "IS TRUE" if session == "tournament" else "IS NOT TRUE"
        hands = mixed_db.execute(
            f"SELECT COUNT(*) FROM hand_players WHERE workspace_id = 1 AND player_id = ? "
            f"AND is_tournament {tour} AND COALESCE(h2n_valid, TRUE)", [hero]).fetchone()[0]
        assert out["hands"] == hands > 0, session
        # the target's open-shove rows are the faced step's hands; depth splits all of them
        you = out["total"]["you"]["opps"] if out["total"]["you"] else 0
        assert _spot(client, [FACED], **extra) == you, session
        by_depth = sum(r["you"]["opps"] for r in out["by_depth"] if r["you"])
        assert by_depth == you, session
        if session == "cash":
            assert out["by_bounty"] == []
        elif out["by_bounty"]:
            assert [r["key"] for r in out["by_bounty"]] == ["bounty", "no_bounty"]
            for side in ("you", "field", "vs_me"):
                total = out["total"][side]["opps"] if out["total"][side] else 0
                assert sum(r[side]["opps"] for r in out["by_bounty"] if r[side]) == total
            for r in out["by_bounty"]:
                assert r["steps"] == [{"k": "bounty", "v": r["key"]}, FACED]
                want = r["you"]["opps"] if r["you"] else 0
                assert _spot(client, r["steps"], **extra) == want
    _clear()
