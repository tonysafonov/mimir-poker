"""Fact-backed Reports resolutions (PLAN 3.3), the depth-2 prefilter (3.5) and the heavy slot
only around decoding (3.7).

On the 20k bench sample imported through the real import (stored facts included):

- every chain whose single spot step is a quick-filter `row` or a hand-start `next preflop`
  resolves from the stored facts (`Resolution.facts`), and every view of it equals the decode
  path's (facts disabled) exactly: the Stats tab, every split type (Next Actions, Faced Next,
  Bet Sizing, Results, Positions, ..., Tables, Players), the Sessions recipes, Preflop Range,
  Hand Strength, the case hand ids in hand order, the raw Next / Faced / Sizing accumulators
  (every slot, its type, the table's key order), and the hand list / graph endpoints;
  floats bit for bit (they are summed in hand order on both paths);
- a player without stored facts (an opponent, or hands whose facts are gone) decodes;
- a chain [fact-backed step, next / faced step, ...] decodes only the hands the first step's
  stored codes allow, with the same results as without the prefilter;
- fact-backed requests run while every heavy slot is taken; decoding ones wait for one.
"""

from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import concurrency
from app.hand_facts import ROW_ID
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import fact_plan
from app.reports import responses
from app.reports import split as split_mod
from app.reports import views

BENCH = Path(__file__).parent / "fixtures" / "bench_sample_20k.txt"

SPLITS = ("results", "positions", "stack_sizes", "hour_of_day", "table_size", "next_actions",
          "faced_next", "bet_sizing", "tables", "players")


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")   # this module's own copy (conftest.py, bench_dbs.py)
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture(scope="module")
def hero_id(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    responses.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    responses.clear_cache()


@contextmanager
def decode_only():
    """Every chain decodes (as if no fact plan existed); the depth-2 prefilter stays."""
    with patch.object(fact_plan, "plan", lambda chain: None):
        yield


def _steps(chain: list[dict]):
    return chain_mod.CHAIN.validate_python(chain)


def _row(key):
    return {"k": "row", "key": key}


def _next(a, street="preflop"):
    return {"k": "next", "street": street, "a": a}


def _faced(a, street="preflop"):
    return {"k": "faced", "street": street, "a": a}


def _exact(a, b, path=""):
    """Same structure, same values, same types (floats bit for bit)."""
    assert type(a) is type(b), (path, a, b)
    if isinstance(a, dict):
        assert list(a) == list(b), path
        for k in a:
            _exact(a[k], b[k], f"{path}.{k}")
    elif isinstance(a, (list, tuple)):
        assert len(a) == len(b), path
        for i, (x, y) in enumerate(zip(a, b)):
            _exact(x, y, f"{path}[{i}]")
    else:
        assert a == b, (path, a, b)


def _acc(acc) -> dict:
    return {s: getattr(acc, s) for s in split_mod.Acc.__slots__}


def _views(db, res) -> dict:
    out = {"spot": views._spot(db, res), "case_ids": chain_mod.case_ids(db, res),
           "n_cases": res.n_cases, "opps": len(res.hands), "total": res.total_hands,
           "range": views._preflop_range(db, res)}
    for typ in SPLITS:
        out["split " + typ] = split_mod._split(db, res, typ)
    for name in ("session", "table", "villain"):
        out["recipe " + name] = views._recipe(db, res, name)
    out["strength"] = views._hand_strength(db, res)
    for which in ("next", "faced"):
        t = split_mod._compute_action_table(db, res, which)
        out["table " + which] = [(k, _acc(v)) for k, v in t.items()]
    buckets, accs = split_mod._compute_sizing(db, res)
    out["sizing"] = ([b.id for b in buckets], [(k, _acc(v)) for k, v in accs.items()])
    case = views._case_acc(db, res)
    out["case acc"] = _acc(case)
    return out


def _chains(db) -> list[list[dict]]:
    stakes = db.execute(
        "SELECT stakes FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()[0]
    rows = [[_row(k)] for k in ("P01", "V01", "V02", "P02", "P03", "P06", "P07", "P13", "P22",
                                "P24", "C01", "C02", "C04", "C07", "C08", "C12", "M01", "N01",
                                "RC01", "RC02", "RC03", "RM01", "RC07", "RC08")]
    starts = [[_next(a)] for a in ("raise", "call", "fold", "check", "fold_vs_raise",
                                   "call_vs_raise", "raise_vs_raise")]
    mixed = [
        [{"k": "pos", "v": ["BTN"]}, _row("P01")],
        [_row("P01"), {"k": "stakes", "v": [stakes]}],
        [{"k": "pos", "v": ["BB"]}, _next("raise_vs_raise")],
        [{"k": "pos", "v": ["BTN"]}, _next("raise")],
        [{"k": "mode", "v": "fast"}, _row("C01")],
        [{"k": "cells", "v": ["AA", "KK", "AKs"]}, _row("V01")],
        [{"k": "stakes", "v": ["no such stakes"]}, _row("P01")],      # empty
    ]
    return rows + starts + mixed


def test_fact_backed_chains_equal_the_decode_path(bench_db, hero_id):
    db = bench_db.cursor()
    seen = 0
    for chain in _chains(bench_db):
        steps = _steps(chain)
        res = chain_mod._compute(db, 1, hero_id, steps, 0)
        assert res.facts is not None and res.sql and not res.plain, chain
        with decode_only():
            ref = chain_mod._compute(db, 1, hero_id, steps, 0)
        assert ref.facts is None and not ref.sql
        got, want = _views(db, res), _views(db, ref)
        _exact(got, want, json.dumps(chain))
        seen += res.n_cases > 0
    assert seen >= 30


def test_mixed_hit_types_kind_and_sizing(bench_db, hero_id):
    """V01 (VPIP: call or raise hits) is a hero mixed-actions page (the report Hand2Note shows for a
    hit whose possible actions are not of one kind), and its Bet
    Sizing buckets come from every case type."""
    db = bench_db.cursor()
    res = chain_mod._compute(db, 1, hero_id, _steps([_row("V01")]), 0)
    types = split_mod.facts_hit_types(db, res)
    assert len(types) >= 2
    assert views._spot(db, res)["kind"] == "hero_mixed"
    buckets, _accs = split_mod._compute_sizing(db, res)
    assert {b.typ for b in buckets} == set(types) & {b.typ for b in buckets} and buckets


def test_endpoints_equal_the_decode_path(client, bench_db):
    chains = [[_row("P01")], [_row("C01")], [_next("raise")], [_row("V01")],
              [{"k": "pos", "v": ["SB"]}, _row("P07")]]

    def get_all():
        out = {}
        for chain in chains:
            body = {"workspace_id": 1, "chain": chain}
            c = json.dumps(chain)
            out[c] = {
                "spot": client.post("/api/reports/spot", json=body).json(),
                "next": client.post("/api/reports/split", json={**body, "type": "next_actions"}).json(),
                "sizing": client.post("/api/reports/split", json={**body, "type": "bet_sizing"}).json(),
                "graph": client.get("/api/reports/graph", params={"chain": c, "workspace_id": 1}).json(),
                "hands": client.get("/api/hands", params={"chain": c, "per_page": 50, "workspace_id": 1}).json(),
                "hands p3": client.get("/api/hands", params={"chain": c, "per_page": 20, "page": 3,
                                                             "sort": "won_bb", "workspace_id": 1}).json(),
                "session": client.post("/api/reports/spot", json={**body, "recipe": "session"}).json(),
            }
        return out

    got = get_all()
    chain_mod.clear_cache()
    responses.clear_cache()
    with decode_only():
        want = get_all()
    _exact(got, want)
    assert all(v["spot"]["hands"] > 0 for v in got.values())


def test_players_without_facts_decode(bench_db, hero_id):
    db = bench_db.cursor()
    opp = db.execute(
        "SELECT hp.player_id FROM hand_players hp LEFT JOIN hp_row_facts r ON r.hp_id = hp.id "
        "WHERE hp.player_id <> ? AND (hp.h2n_pre_opp >> 3) & 1 = 1 GROUP BY 1 "
        "HAVING COUNT(*) FILTER (WHERE r.hp_id IS NULL) > 0 ORDER BY COUNT(*) DESC LIMIT 1",
        [hero_id]).fetchone()[0]
    res = chain_mod._compute(db, 1, opp, _steps([_row("P01")]), 0)
    assert res.facts is None and res.n_cases + len(res.hands) > 0


def test_missing_facts_fall_back_to_decoding(bench_db, hero_id):
    db = bench_db.cursor()
    for chain in ([_row("P01")], [_next("raise")]):
        steps = _steps(chain)
        want = _views(db, chain_mod._compute(db, 1, hero_id, steps, 0))
        rid = ROW_ID["P01"] if chain[0]["k"] == "row" else 255
        cur = bench_db.cursor()
        cur.execute("BEGIN")
        try:
            cur.execute("DELETE FROM hp_row_facts WHERE row_id = ? AND hp_id IN (SELECT id FROM "
                        "hand_players WHERE player_id = ? ORDER BY id LIMIT 40)", [rid, hero_id])
            res = chain_mod._compute(cur, 1, hero_id, steps, 0)
            assert res.facts is None
            got = _views(cur, res)
        finally:
            cur.execute("ROLLBACK")
        _exact(got, want, json.dumps(chain))
    # a NULL first decision decodes the hand-start chains too
    cur = bench_db.cursor()
    cur.execute("BEGIN")
    try:
        cur.execute("UPDATE hand_players SET h2n_first = NULL WHERE id IN (SELECT id FROM "
                    "hand_players WHERE player_id = ? ORDER BY id LIMIT 5)", [hero_id])
        assert chain_mod._compute(cur, 1, hero_id, _steps([_next("raise")]), 0).facts is None
        assert chain_mod._compute(cur, 1, hero_id, _steps([_row("P01")]), 0).facts is not None
    finally:
        cur.execute("ROLLBACK")


def test_other_chains_have_no_plan():
    for chain in ([], [_row("P05")], [_row("E_FLOP_B")], [_next("raise", "flop")],
                  [_next("bet")], [{"k": "line", "dsl": "pre: H:R"}],
                  [_row("P01"), _faced("villain_3bet")],
                  [_row("P01"), {"k": "betsize", "bucket": "pre_raise_22_27bb"}]):
        assert fact_plan.plan(_steps(chain)) is None, chain


DEPTH2 = [
    [_row("P01"), _faced("villain_3bet")],
    [_row("P01"), _next("fold_vs_raise")],
    [_row("P01"), _next("bet_vs_call", "flop")],
    [_row("C01"), _faced("one_call", "flop")],
    [_row("C01"), _faced("all_fold", "flop")],
    [_row("P07"), _next("call_vs_raise")],
    [_next("raise"), _faced("villain_3bet")],
    [_next("call_vs_raise"), _next("bet_vs_call", "flop")],
    [{"k": "pos", "v": ["BTN"]}, _row("P01"), _faced("villain_3bet")],
    [_row("P01"), _faced("villain_3bet"), _next("call_vs_raise")],             # depth 3
    [_row("P01"), _faced("villain_3bet"), {"k": "betsize", "bucket": "pre_raise_25_3x"}],
    [_row("P01"), _next("fold_vs_raise", "flop")],                             # never a candidate
]


def test_depth2_prefilter_keeps_every_match(bench_db, hero_id):
    db = bench_db.cursor()
    narrowed = 0
    for chain in DEPTH2:
        steps = _steps(chain)
        res = chain_mod._compute(db, 1, hero_id, steps, 0)
        with patch.object(fact_plan, "decode_prefilter", lambda c: ""):
            ref = chain_mod._compute(db, 1, hero_id, steps, 0)
        assert res.facts is None and ref.facts is None
        got, want = _views(db, res), _views(db, ref)
        _exact(got, want, json.dumps(chain))
        pre = fact_plan.decode_prefilter(steps)
        if pre:
            n = lambda w: db.execute(f"SELECT COUNT(*) {chain_mod._FROM} WHERE {w}",  # noqa: E731
                                     res.params).fetchone()[0]
            kept, full = n(res.where), n(ref.where)
            assert kept <= full
            narrowed += kept < full
    assert narrowed >= 8


def test_depth2_prefilter_keeps_hands_without_facts(bench_db, hero_id):
    db = bench_db.cursor()
    steps = _steps([_row("P01"), _faced("villain_3bet")])
    want = _views(db, chain_mod._compute(db, 1, hero_id, steps, 0))
    cur = bench_db.cursor()
    cur.execute("BEGIN")
    try:
        cur.execute("DELETE FROM hp_row_facts WHERE row_id = ? AND hp_id IN (SELECT id FROM "
                    "hand_players WHERE player_id = ? AND (h2n_pre_case >> 3) & 1 = 1 "
                    "ORDER BY id LIMIT 300)", [ROW_ID["P01"], hero_id])
        cur.execute("UPDATE hp_row_facts SET nf = NULL WHERE row_id = ? AND hp_id IN (SELECT id "
                    "FROM hand_players WHERE player_id = ? ORDER BY id DESC LIMIT 300)",
                    [ROW_ID["P01"], hero_id])
        got = _views(cur, chain_mod._compute(cur, 1, hero_id, steps, 0))
    finally:
        cur.execute("ROLLBACK")
    _exact(got, want)


def test_extension_recounts_a_fact_backed_resolution(bench_db, hero_id):
    """An append extends (recounts) a cached fact-backed resolution: same numbers as a cold
    compute over all hands."""
    db = bench_db.cursor()
    steps = _steps([_row("P01")])
    base = chain_mod._compute(db, 1, hero_id, steps, 0)
    split_mod._split(db, base, "next_actions")
    ext = chain_mod._extend(db, base, ["no such hand"], 0)
    assert ext is not base and ext.facts is not None and not ext.tables
    _exact(_views(db, ext), _views(db, chain_mod._compute(db, 1, hero_id, steps, 0)))


@contextmanager
def _all_slots_taken():
    for _ in range(concurrency.MAX_HEAVY):
        concurrency._sem.acquire()
    try:
        yield
    finally:
        for _ in range(concurrency.MAX_HEAVY):
            concurrency._sem.release()


def _run(fn):
    out = {}
    t = threading.Thread(target=lambda: out.setdefault("r", fn()), daemon=True)
    t.start()
    return t, out


def test_sql_requests_skip_the_heavy_slot(client):
    """With every heavy slot taken, fact-backed and plain chains still answer; a chain that
    decodes waits for a slot."""
    with _all_slots_taken():
        for chain in ([_row("P01")], [_next("raise")], [{"k": "pos", "v": ["BTN"]}]):
            body = {"workspace_id": 1, "chain": chain}
            for path, extra in (("/api/reports/spot", {}), ("/api/reports/split",
                                                            {"type": "next_actions"}),
                                ("/api/reports/split", {"type": "faced_next"}),
                                ("/api/reports/split", {"type": "bet_sizing"}),
                                ("/api/reports/split", {"type": "positions"}),
                                ("/api/reports/preflop-range", {})):
                if chain[0]["k"] == "pos" and extra.get("type") == "faced_next":
                    # the hand-start Faced Next (faced preflop situations) has no stored fact:
                    # it decodes, so it waits for a slot
                    continue
                t, out = _run(lambda: client.post(path, json={**body, **extra}).status_code)
                t.join(60)
                assert out.get("r") == 200, (chain, path, extra)
        body = {"workspace_id": 1, "chain": [_row("P01"), _faced("villain_3bet")]}
        t, out = _run(lambda: client.post("/api/reports/spot", json=body).status_code)
        t.join(1.0)
        assert t.is_alive()        # decoding: waits for a slot
    t.join(60)
    assert out.get("r") == 200
