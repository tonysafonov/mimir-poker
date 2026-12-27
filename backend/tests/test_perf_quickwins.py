"""Read-path quick wins (PLAN 3.0a-3.0d).

- 3.0a: page-0 Next Actions decodes the first decision without the shared `start_group`
  (the rows no longer read it); its table is compared with the stored first decisions in
  tests/test_stored_facts.py;
- 3.0b: finished split / spot responses are cached outside the resolution and never served
  stale (append, rebuild/reset, settings change);
- 3.0c: the General response is cached per (player, filters) and cleared on every change;
- 3.0d: the Players split lists the top PLAYERS_MAX_ROWS opponents, the summary adds up all.
"""

from __future__ import annotations

from app import data_generation as dg
from app.api import general as general_mod
from app.reports import chain as chain_mod
from app.reports import responses as responses_mod
from app.reports import split as split_mod

from tests.test_perf_incremental import FIRST, _import, _post, hands, live  # noqa: F401
from tests.test_perf_reports_core import bench_db, hero_id  # noqa: F401  (fixtures)


# ── 3.0b ─────────────────────────────────────────────────────────────────

P01 = [{"k": "row", "key": "P01"}]


def _count_resolves(monkeypatch) -> list:
    calls: list = []
    real = responses_mod.resolve
    monkeypatch.setattr(responses_mod, "resolve",
                        lambda *a, **k: (calls.append(1), real(*a, **k))[1])
    return calls


def test_second_identical_request_is_served_from_the_response_cache(live, monkeypatch):  # noqa: F811
    _conn, client = live
    # a resolution cache that keeps nothing: every resolve recomputes
    monkeypatch.setattr(chain_mod._CACHE, "max_bytes", 0)
    calls = _count_resolves(monkeypatch)
    # the Players split as the Sessions screen asks for it: one session's opponents (every
    # opponent is listed, so a whole-database chain is too big to keep)
    session = [client.get("/api/sessions").json()["sessions"][0]["filter"]]
    for path, body in (("split", {"chain": P01, "type": "positions"}),
                       ("split", {"chain": P01, "type": "next_actions"}),
                       ("spot", {"chain": P01}),
                       ("spot", {"chain": P01, "recipe": "session"}),
                       ("split", {"chain": session, "type": "players"})):
        calls.clear()
        first = _post(client, path, body)
        assert len(calls) == 1
        assert _post(client, path, body) == first
        assert len(calls) == 1, (path, body)
    # another request type of the same chain is a different entry
    calls.clear()
    _post(client, "split", {"chain": P01, "type": "results"})
    assert len(calls) == 1


def test_invalid_chain_is_still_a_422(live):  # noqa: F811
    _conn, client = live
    r = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [{"k": "nope"}],
                                                "type": "results"})
    assert r.status_code == 422


def test_responses_are_never_stale_after_import_reset_and_settings(live, hands, monkeypatch):  # noqa: F811
    conn, client = live
    calls = _count_resolves(monkeypatch)
    body = {"chain": [], "type": "results"}
    before = _post(client, "split", body)
    assert _post(client, "split", body) == before and len(calls) == 1
    assert len(responses_mod._CACHE) > 0

    # import (bump_append): the response is dropped and counts the new hands
    _import(conn, hands[FIRST:FIRST + 300])
    assert len(responses_mod._CACHE) == 0
    after = _post(client, "split", body)
    assert len(calls) == 2
    assert after["total_hands"] > before["total_hands"]
    assert _post(client, "split", body) == after and len(calls) == 2

    # reset (rebuild, delete, restore ... call data_generation.bump)
    dg.bump()
    assert len(responses_mod._CACHE) == 0
    _post(client, "split", body)
    assert len(calls) == 3

    # derived change
    dg.bump_derived(1)
    assert len(responses_mod._CACHE) == 0

    # settings: the session break and the day start key every response (the Last Session
    # date step and the day presets read them); the session recipe's Duration is one span, so
    # its numbers don't move with the break
    tb = {"chain": [], "recipe": "session"}
    t1 = _post(client, "spot", tb)
    n = len(calls)
    assert _post(client, "spot", tb) == t1 and len(calls) == n
    r = client.patch("/api/app-settings", json={"session_max_break_minutes": 1})
    assert r.status_code == 200, r.text
    t2 = _post(client, "spot", tb)
    assert len(calls) == n + 1
    assert t2 == t1
    r = client.patch("/api/app-settings", json={"day_start_hour": 5})
    assert r.status_code == 200, r.text
    _post(client, "spot", tb)
    assert len(calls) == n + 2


def test_a_response_computed_while_the_data_changes_is_not_kept(live):  # noqa: F811
    _conn, _client = live
    from app.db import get_read_cursor
    db = get_read_cursor()
    q = responses_mod.ReportQuery(workspace_id=1, chain=[])

    def compute(res):
        dg.bump_append(1, [])     # a change lands between the generation read and the put
        return {"rows": []}

    responses_mod.cached_response(db, q, ("x",), compute)
    assert len(responses_mod._CACHE) == 0


def test_response_cache_is_byte_bounded():
    c = responses_mod._ResponseCache(max_bytes=100, capacity=10)
    g = dg.current()
    c.put("a", g, (), {"v": 1}, 60)
    c.put("b", g, (), {"v": 2}, 60)             # evicts a
    assert c.get("a", g, ()) is None and c.get("b", g, ()) == {"v": 2}
    c.put("big", g, (), {"v": 3}, 500)          # over the whole budget: not kept
    assert c.get("big", g, ()) is None
    assert c.get("b", g + 1, ()) is None        # another generation
    assert c.get("b", g, (1,)) is None          # another data version


# ── 3.0c ─────────────────────────────────────────────────────────────────


def test_general_response_cache(live, hands, monkeypatch):  # noqa: F811
    conn, client = live
    calls: list = []
    real = general_mod.compute_general
    monkeypatch.setattr(general_mod, "compute_general",
                        lambda *a, **k: (calls.append(1), real(*a, **k))[1])
    first = client.get("/api/general").json()
    assert client.get("/api/general").json() == first and len(calls) == 1
    other = client.get("/api/general", params={"stakes": "0.01/0.02"})
    assert other.status_code == 200, other.text
    assert len(calls) == 2     # another filter: another entry
    chain = '[{"k":"stakes","v":["$0.01/$0.02"]}]'
    c1 = client.get("/api/general", params={"chain": chain})
    assert c1.status_code == 200, c1.text
    client.get("/api/general", params={"chain": chain})
    assert len(calls) == 3, len(calls)

    _import(conn, hands[FIRST:FIRST + 300])                 # append: dropped
    after = client.get("/api/general").json()
    assert len(calls) == 4 and after["hands"] > first["hands"]
    dg.bump()
    client.get("/api/general")
    assert len(calls) == 5
    client.patch("/api/app-settings", json={"day_start_hour": 4})
    client.get("/api/general")
    assert len(calls) == 6
    dg.bump_derived(1)
    client.get("/api/general")
    assert len(calls) == 7


# ── 3.0d ─────────────────────────────────────────────────────────────────


def test_players_split_lists_every_opponent(bench_db, hero_id):  # noqa: F811
    """Hand2Note has no row cap on the Players split (a row per
    opponent): every opponent is a row, by name (ordinal), and the summary covers them."""
    db = bench_db.cursor()
    res = chain_mod._compute(db, 1, hero_id, [], 0)
    full = split_mod._split(db, res, "players")
    table = split_mod.players_table(db, res)
    assert "truncated" not in full and len(full["rows"]) == len(table) > 5
    names = [r["caption"] for r in full["rows"]]
    assert names == sorted(names, key=lambda n: n.encode("utf-16-be", "surrogatepass"))
    assert full["summary"]["hands"] == sum(a.hands for _p, _n, a in table)
    db.close()
