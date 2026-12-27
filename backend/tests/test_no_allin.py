"""The "without all-ins" second number of a preflop stat (app/no_allin.py): rule by hand, cells
left alone, and the stored all-in street as a prefilter of the decode.

Mimir Poker's own number: not checked against Hand2Note, nothing here reads Hand2Note's output.
"""

from __future__ import annotations

import itertools
import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.h2n.rows import sql_case, sql_opp
from app.h2n.seqcodec import decode_sequence
from app.heroes import invalidate_hero_cache
from app.main import app
from app.no_allin import NAME, NO_ALLIN_ROWS, decision_allins
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain as chain_mod
from tests.test_h2n_matcher import hh

SIX = ["Hero", "S", "B", "U", "M", "C"]    # hero on the button
BB = ["X", "S", "Hero", "U", "M", "C"]     # hero in the big blind
OPEN = "U F, M F, C F, Hero R2.5, S F"
CARDS = {"Hero": "AhKd"}
FOLD_TO_3BET = "preflop.fold_to_3bet.Total"
THREE_BET = "preflop.three_bet.BTN"

FOLD_NORMAL = f"{OPEN}, B R9, Hero F"
FOLD_SHOVE = f"{OPEN}, B R100, Hero F"
CALL_NORMAL = f"{OPEN}, B R9, Hero C"
CALL_SHOVE = f"{OPEN}, B R100, Hero C"
OWN_SHOVE_ANSWER = f"{OPEN}, B R9, Hero R100, B F"
RAISE_THEN_CALL_OFF = f"{OPEN}, B R9, Hero R20, B R100, Hero C"
THREE_BET_NORMAL = "U F, M R2.5, C F, Hero R8, S F, B F, M F"
THREE_BET_SHOVE = "U F, M R2.5, C F, Hero R100, S F, B F, M F"
THREE_BET_FOLD = "U F, M R2.5, C F, Hero F, S F, B F"
VS_OPEN_SHOVE = "U F, M R50, C F, Hero R100, S F, B F"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


_hand_no = itertools.count(500)


def _insert(db, *scripts: str, order=SIX, stacks=None) -> None:
    for script in scripts:
        insert_parsed_hand(db, parse_hand_history(
            hh(order, script, hand_no=next(_hand_no), cards=CARDS, stacks=stacks)))


def _no_allin(client, cell: str, **params):
    r = client.get(f"/api/general/cell/{cell}/no-allin", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _counts(n: dict) -> tuple:
    return n["cases"], n["opps"], n["faced_allin"], n["own_allin"]


def test_rows():
    assert {"P01", "P03", "P07", "P08", "P19", "P24", "P26F"} <= NO_ALLIN_ROWS
    assert not {"V01", "V02", "V03", "P22", "C01", "C04"} & NO_ALLIN_ROWS


def test_a_faced_allin_leaves_the_stat(client, db):
    _insert(db, FOLD_NORMAL, FOLD_SHOVE, CALL_NORMAL, CALL_SHOVE)
    n = _no_allin(client, FOLD_TO_3BET)
    assert _counts(n) == (1, 2, 2, 0) and n["value"] == 50.0 and n["name"] == NAME
    d = client.get(f"/api/general/cell/{FOLD_TO_3BET}/detail").json()
    assert (d["cases"], d["opps"]) == (2, 4)


def test_his_own_allin_answer_stays_a_sample(client, db):
    """The cut reads the raise he faced, not his answer: a shove over a normal 3-bet stays an
    opportunity of Fold to 3-Bet, so the number doesn't rise on non-folds leaving."""
    _insert(db, FOLD_NORMAL, OWN_SHOVE_ANSWER)
    assert _counts(_no_allin(client, FOLD_TO_3BET)) == (1, 2, 0, 0)


def test_an_allin_later_in_the_hand_changes_nothing(client, db):
    """What matters is the stat's decision. The `noallin` step would drop this hand: he got his
    chips in later on."""
    _insert(db, FOLD_NORMAL, RAISE_THEN_CALL_OFF)
    assert _counts(_no_allin(client, FOLD_TO_3BET)) == (1, 2, 0, 0)
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [
        {"k": "noallin"}, {"k": "row", "key": "P03"}]})
    assert r.status_code == 200, r.text
    assert r.json()["hands"] == 1


def test_his_own_allin_raise_stops_being_a_case(client, db):
    _insert(db, THREE_BET_NORMAL, THREE_BET_SHOVE, THREE_BET_FOLD)
    n = _no_allin(client, THREE_BET)
    assert _counts(n) == (1, 3, 0, 1)
    assert n["value"] == pytest.approx(100 / 3)


def test_a_raise_over_a_shove_leaves_the_stat(client, db):
    _insert(db, THREE_BET_NORMAL, THREE_BET_FOLD)
    _insert(db, VS_OPEN_SHOVE, stacks={"M": 50, "Hero": 300})
    assert _counts(_no_allin(client, THREE_BET)) == (1, 2, 1, 0)


def test_equals_the_cell_without_allins(client, db):
    _insert(db, FOLD_NORMAL, CALL_NORMAL)
    d = client.get(f"/api/general/cell/{FOLD_TO_3BET}/detail").json()
    n = _no_allin(client, FOLD_TO_3BET)
    assert (n["cases"], n["opps"], n["value"]) == (d["cases"], d["opps"], d["value"])


def test_no_sample_left(client, db):
    _insert(db, FOLD_SHOVE)
    n = _no_allin(client, FOLD_TO_3BET)
    assert _counts(n) == (0, 0, 1, 0) and n["value"] is None


def test_no_cell_changes(client, db):
    _insert(db, FOLD_NORMAL, FOLD_SHOVE, THREE_BET_SHOVE)
    before = client.get("/api/general").json()
    _no_allin(client, FOLD_TO_3BET)
    _no_allin(client, THREE_BET)
    assert client.get("/api/general").json() == before
    assert not any("allin" in key for key in before["cells"])


@pytest.mark.parametrize("cell", ["summary.vpip.Total", "summary.pfr.Total", "preflop.limp.Total",
                                  "postflop.cbet.Flop"])
def test_stats_without_the_number(client, db, cell):
    _insert(db, FOLD_NORMAL)
    assert _no_allin(client, cell) is None


def test_no_player(client):
    assert _no_allin(client, FOLD_TO_3BET) is None


def test_bad_requests(client, db):
    _insert(db, FOLD_NORMAL)
    url = "/api/general/cell/{}/no-allin"
    assert client.get(url.format("nope")).status_code == 404
    assert client.get(url.format("preflop.four_bet_range.Total")).status_code == 400
    assert client.get(url.format(FOLD_TO_3BET),
                      params={"chain": '[{"k":"noallin"}]'}).status_code == 422


def test_follows_the_filter(client, db):
    _insert(db, FOLD_NORMAL, FOLD_SHOVE)
    _insert(db, "U F, M F, C F, X R2.5, S F, Hero R9, X R100, Hero F", order=BB)
    chain = json.dumps([{"k": "pos", "v": ["BTN"]}])
    assert _counts(_no_allin(client, FOLD_TO_3BET, chain=chain)) == (1, 1, 1, 0)
    other = json.dumps([{"k": "pos", "v": ["EP"]}])
    assert _counts(_no_allin(client, FOLD_TO_3BET, chain=other)) == (0, 0, 0, 0)


def test_several_accounts(client, db):
    """Each row is read from its own account's seat."""
    _insert(db, FOLD_NORMAL, FOLD_SHOVE)
    for script in (FOLD_SHOVE, FOLD_NORMAL):
        text = hh(["Two", "S", "B", "U", "M", "C"], script.replace("Hero", "Two"),
                  hand_no=next(_hand_no), cards={"Two": "AhKd"})
        insert_parsed_hand(db, parse_hand_history(text))
    ids = [r[0] for r in db.execute(
        "SELECT id FROM players WHERE username IN ('Hero', 'Two') ORDER BY id").fetchall()]
    n = _no_allin(client, FOLD_TO_3BET, player_ids=",".join(map(str, ids)))
    assert _counts(n) == (2, 2, 2, 0)


def test_rows_without_a_stored_sequence_are_replayed(client, db):
    _insert(db, FOLD_NORMAL, FOLD_SHOVE)
    db.execute("UPDATE hand_players SET h2n_seq = NULL")
    assert _counts(_no_allin(client, FOLD_TO_3BET)) == (1, 1, 1, 0)


def test_stored_sequence_keeps_the_flag(db):
    _insert(db, FOLD_SHOVE)
    blob = db.execute("SELECT h2n_seq FROM hand_players WHERE h2n_seq IS NOT NULL").fetchone()[0]
    assert decision_allins(decode_sequence(blob), "P03", "Hero") == (True, False)


# ── the 20k fixture ──────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def bench(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()


@pytest.fixture
def bench_client(bench, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench)
    invalidate_hero_cache()
    yield TestClient(app)


def test_fold_to_3bet_on_the_fixture(bench_client):
    n = _no_allin(bench_client, FOLD_TO_3BET)
    assert (n["cases"], n["opps"], n["faced_allin"], n["own_allin"]) == (226, 591, 21, 0)
    assert n["replay_failed"] == 0
    cell = bench_client.get("/api/general").json()["cells"][FOLD_TO_3BET]
    assert (cell["cases"], cell["opps"]) == (232, 612)


@pytest.mark.parametrize("cell, row", [(FOLD_TO_3BET, "P03"), ("preflop.three_bet.Total", "P07"),
                                       ("preflop.fold_to_4bet.Total", "P19"),
                                       ("preflop.open_raise.Total", "P01")])
def test_the_prefilter_skips_only_hands_that_change_nothing(bench, bench_client, cell, row):
    """Every opportunity decoded, without the stored all-in street: the same counts."""
    hero = bench_client.get("/api/general").json()
    rows = bench.execute(
        f"SELECT s.h2n_seq, {sql_case(row)} FROM hand_players hp JOIN hand_players s "
        "ON s.hand_id = hp.hand_id AND s.workspace_id = hp.workspace_id "
        "AND s.h2n_seq IS NOT NULL "
        f"WHERE hp.player_id = ? AND {sql_opp(row)} = 1 AND COALESCE(hp.h2n_valid, TRUE)",
        [hero["player_id"]]).fetchall()
    cases = opps = 0
    for blob, case in rows:
        faced, own = decision_allins(decode_sequence(blob), row, hero["player"])
        if not faced:
            opps += 1
            cases += case and not own
    n = _no_allin(bench_client, cell)
    assert (n["cases"], n["opps"]) == (cases, opps)
