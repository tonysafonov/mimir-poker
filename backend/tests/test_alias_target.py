"""Alias as a report target (app/targets.py): Sessions, Reports, General / popups.

Hand2Note reports an alias over the rows of all its accounts (one row per account per hand)
and builds its sessions from all their hands as one time-ordered stream (the max-break rule
over hands of every room). Synthetic: an alias of a GG and a PokerStars account whose tables
interleave. Bench (20k hands): an alias of the hero and his most frequent opponent (two rows in
the hands they share): every count of the alias is the sum of its accounts' counts.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.general import compute_general
from app.api.sessions import list_sessions, live_session
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.targets import Target, alias_target

T0 = dt.datetime(2026, 10, 17, 20, 0, 0)
MIN = dt.timedelta(minutes=1)


# ── synthetic: two rooms ────────────────────────────────────────────────


def _seed(db):
    """Hero (GG, id 1) at table A and HeroPS (PokerStars, id 4) at table P. Alone, GG has a
    20-minute gap (two sessions) and PS one session in that gap; together one session. A
    second, far session on GG only. Alias "Me" (id 7) = {1, 4}; alias "Empty" (id 8) has no
    players in workspace 1."""
    db.execute("INSERT INTO players (id, site_id, username) VALUES (1, 1, 'Hero'), "
               "(2, 1, 'Villain'), (4, 2, 'HeroPS'), (5, 2, 'Fish')")
    hands = [("g1", T0, "A", 1, 2, 1.0), ("g2", T0 + 20 * MIN, "A", 1, 2, -0.5),
             ("p1", T0 + 10 * MIN, "P", 4, 5, 2.0), ("p2", T0 + 12 * MIN, "P", 4, 5, 0.25),
             ("g3", T0 + 5 * 60 * MIN, "A", 1, 2, 0.75)]
    hp = 1
    for hid, t, table, me, opp, won in hands:
        site = 1 if table == "A" else 2
        db.execute("INSERT INTO hands (id, site_id, played_at, game_type, game_mode, stakes, "
                   "sb_amount, bb_amount, table_name, table_size, workspace_id) VALUES "
                   "(?, ?, ?, 'NLHE', '', '$0.05/$0.10', 0.05, 0.1, ?, 6, 1)",
                   [hid, site, t, table])
        for pid, w in ((me, won), (opp, -won)):
            db.execute("INSERT INTO hand_players (id, hand_id, player_id, seat, position, won, "
                       "won_bb, all_in_ev_bb, workspace_id) VALUES (?, ?, ?, ?, 'BTN', ?, ?, ?, 1)",
                       [hp, hid, pid, pid, w, w * 10, w * 10])
            hp += 1
    db.execute("INSERT INTO player_identities (id, display_name) VALUES (7, 'Me'), (8, 'Empty')")
    db.execute("INSERT INTO player_aliases (id, identity_id, workspace_id, player_id) VALUES "
               "(1, 7, 1, 1), (2, 7, 1, 4)")
    invalidate_hero_cache()


@pytest.fixture
def synth(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    _seed(db)
    yield db, TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()


def test_target_model(synth):
    db, _c = synth
    t = alias_target(db, 1, 7)
    assert t.ids == (1, 4) and t.is_alias and t.alias_name == "Me" and t.single is None
    # keyed by the player set: an alias of one player shares that player's cache entries
    assert Target((1,), alias_id=9) == Target.player(1)
    assert hash(Target((1, 4), alias_id=7)) == hash(Target((1, 4)))
    assert t.pred("hp.player_id") == "hp.player_id = ANY(?::INTEGER[])" and t.param == [1, 4]
    assert Target.player(1).pred("x") == "x = ?" and Target.player(1).param == 1
    assert alias_target(db, 1, 8).ids == ()


def test_alias_sessions_merge_rooms(synth):
    db, c = synth
    gg = list_sessions(db, 1, 1)["sessions"]
    ps = list_sessions(db, 1, 4)["sessions"]
    assert len(gg) == 3 and len(ps) == 1          # GG: the 20-minute gap splits
    j = c.get("/api/sessions", params={"workspace_id": 1, "alias_id": 7}).json()
    assert j["player"] is None
    assert j["alias"] == {"id": 7, "name": "Me", "player_count": 2,
                          "sites": ["GG Network", "PokerStars"]}
    rows = j["sessions"]
    assert len(rows) == 2                         # one stream: the PS hands bridge the gap
    late, merged = rows                           # newest first
    assert merged["hands"] == 4 and late["hands"] == 1
    assert merged["start"] == T0.isoformat() and merged["last_hand_at"] == (T0 + 20 * MIN).isoformat()
    assert merged["duration_s"] == 23 * 60
    assert merged["won"] == pytest.approx(1.0 - 0.5 + 2.0 + 0.25)
    assert j["summary"]["hands"] == sum(r["hands"] for r in gg + ps)
    assert j["summary"]["won"] == pytest.approx(sum(r["won"] for r in gg + ps))
    # a player id alongside is ignored: the alias wins
    assert c.get("/api/sessions", params={"alias_id": 7, "player_id": 2}).json()["sessions"] == rows
    # the date range picks sessions as for a player
    d = c.get("/api/sessions", params={"alias_id": 7, "date_from": "2026-10-17",
                                       "date_to": "2026-10-17"}).json()
    assert [r["hands"] for r in d["sessions"]] == [4]     # the late one is on the 18th


def test_alias_session_pages(synth):
    db, c = synth
    merged = c.get("/api/sessions", params={"alias_id": 7}).json()["sessions"][1]
    chain = [merged["filter"]]

    def post(path, **kw):
        r = c.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **kw})
        assert r.status_code == 200, r.text
        return r.json()

    page = post("spot", recipe="session", alias_id=7)
    stats = {s["id"]: s["value"] for s in page["stats"]}
    # the page's counts are the sum of the accounts' counts over the same session window
    per = [post("spot", recipe="session", player_id=p)["hands"] for p in (1, 4)]
    assert page["hands"] == sum(per) == 4
    assert stats["won"] == pytest.approx(2.75)
    assert stats["duration"] == merged["duration_s"]
    tables = post("split", type="tables", alias_id=7)
    assert [(r["caption"], r["values"]["hands"]) for r in tables["rows"]] == [("A", 2), ("P", 2)]
    players = post("split", type="players", alias_id=7)
    assert [(r["player"]["username"], r["values"]["hands"]) for r in players["rows"]] == [
        ("Fish", 2), ("Villain", 2)]
    fish = players["rows"][0]
    assert fish["filter"] == {"k": "with", "player_id": 1, "player_ids": [1, 4], "label": "Fish"}
    vp = c.post("/api/reports/spot", json={"workspace_id": 1, "player_id": 5, "recipe": "villain",
                                           "chain": chain + [fish["filter"]]}).json()
    assert vp["hands"] == 2
    # hand list and graph of the page
    h = c.get("/api/hands", params={"alias_id": 7, "chain": json.dumps(chain)}).json()
    assert h["total"] == 4 and {r["player_id"] for r in h["hands"]} == {1, 4}
    g = c.get("/api/reports/graph", params={"alias_id": 7, "chain": json.dumps(chain)}).json()
    assert g["hands"] == 4
    # General over the alias: the accounts' rows
    gen = c.get("/api/general", params={"alias_id": 7}).json()
    assert gen["hands"] == 5 and gen["player"] == "Me" and gen["player_id"] is None
    assert gen["alias"]["player_count"] == 2 and gen["is_hero"] is True


def test_alias_live_and_deleted(synth):
    db, c = synth
    now = T0 + 5 * 60 * MIN + 5 * MIN
    live = live_session(db, 1, now=now, alias_id=7)
    assert live["live"] and live["start"] == (T0 + 5 * 60 * MIN).isoformat()
    # the newest session of the alias is the GG one: the PS account alone is not live
    assert not live_session(db, 1, now=now, player_id=4)["live"]
    assert c.get("/api/sessions/live", params={"alias_id": 7}).json()["live"] is False
    # an alias without players in the workspace: empty, not an error
    assert c.get("/api/sessions", params={"alias_id": 8}).json()["sessions"] == []
    assert c.get("/api/hands", params={"alias_id": 8}).json()["total"] == 0
    assert c.get("/api/general", params={"alias_id": 8}).json()["hands"] == 0
    r = c.post("/api/reports/spot", json={"alias_id": 8, "chain": [], "recipe": "session"})
    assert r.status_code == 200 and r.json()["hands"] == 0
    # deleted: 404 "Alias not found" (the screens fall back to the hero); live answers not live
    assert c.delete("/api/identities/7").status_code in (200, 204)
    for r in (c.get("/api/sessions", params={"alias_id": 7}),
              c.post("/api/reports/spot", json={"alias_id": 7, "chain": []}),
              c.get("/api/hands", params={"alias_id": 7}),
              c.get("/api/reports/graph", params={"alias_id": 7}),
              c.get("/api/general", params={"alias_id": 7})):
        assert r.status_code == 404 and r.json()["detail"] == "Alias not found"
    assert c.get("/api/sessions/live", params={"alias_id": 7}).json()["live"] is False
    # the hero stays reachable
    assert c.get("/api/sessions").json()["player"]["username"] == "Hero"


def test_alias_targets_endpoint(synth):
    _db, c = synth
    rows = c.get("/api/identities/targets", params={"workspace_id": 1}).json()
    assert [r["id"] for r in rows] == [7]        # "Empty" has no players in workspace 1
    me = rows[0]
    assert (me["name"], me["player_count"], me["sites"], me["hands"]) == (
        "Me", 2, ["GG Network", "PokerStars"], 5)
    assert sorted(p["username"] for p in me["players"]) == ["Hero", "HeroPS"]
    assert c.get("/api/identities/targets", params={"workspace_id": 2}).json() == []


# ── bench: alias = hero + his most frequent opponent ─────────────────────


@pytest.fixture(scope="module")
def bench(bench_db_copy):
    conn = bench_db_copy("flushed_20k")
    hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    opp = conn.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN hand_players x ON x.hand_id = hp.hand_id "
        "AND x.workspace_id = hp.workspace_id AND x.player_id = ? WHERE hp.player_id <> ? "
        "GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1", [hero, hero]).fetchone()[0]
    # The hero's stored facts of the hands he shares with the opponent go: there both rows of
    # the alias decode (no stored record), so every decode path meets two accounts in one hand.
    # Each comparison below runs on this same database, so the sums still hold.
    conn.execute("DELETE FROM hp_row_facts WHERE hp_id IN (SELECT a.id FROM hand_players a "
                 "JOIN hand_players b ON a.hand_id = b.hand_id AND a.workspace_id = "
                 "b.workspace_id WHERE a.player_id = ? AND b.player_id = ?)", [hero, opp])
    # and their stored first decision too: the plain chains' Next table decodes them
    conn.execute("UPDATE hand_players SET h2n_first = NULL WHERE player_id = ? AND hand_id IN "
                 "(SELECT hand_id FROM hand_players WHERE player_id = ?)", [hero, opp])
    conn.execute("INSERT INTO player_identities (id, display_name) VALUES (1, 'Both')")
    conn.execute("INSERT INTO player_aliases (id, identity_id, workspace_id, player_id) VALUES "
                 "(1, 1, 1, ?), (2, 1, 1, ?)", [hero, opp])
    yield conn, hero, opp
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def bclient(bench, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench[0])
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app), bench[1], bench[2]
    chain_mod.clear_cache()


CHAINS = [
    [],
    [{"k": "row", "key": "P01"}],                                          # fact-backed
    [{"k": "row", "key": "C01"}, {"k": "next", "street": "flop", "a": "fold"}],   # decodes
    [{"k": "line", "dsl": "pre: H:R[3b]"}],                                # custom line
    [{"k": "pos", "v": ["BTN"]}, {"k": "row", "key": "P02"}],
]


@pytest.mark.parametrize("chain", CHAINS, ids=["plain", "row", "depth2", "line", "pos-row"])
def test_bench_alias_counts_are_sums(bclient, chain):
    c, hero, opp = bclient

    def spot(**who):
        r = c.post("/api/reports/spot", json={"workspace_id": 1, "chain": chain, **who})
        assert r.status_code == 200, r.text
        return r.json()["hands"]

    assert spot(alias_id=1) == spot(player_id=hero) + spot(player_id=opp)
    hands = c.get("/api/hands", params={"alias_id": 1, "chain": json.dumps(chain),
                                        "per_page": 1}).json()["total"]
    assert hands == spot(alias_id=1)


def test_bench_alias_sessions_and_pages(bclient):
    c, hero, opp = bclient
    j = c.get("/api/sessions", params={"alias_id": 1}).json()
    sh_ = c.get("/api/sessions", params={"player_id": hero}).json()
    so = c.get("/api/sessions", params={"player_id": opp}).json()
    assert j["summary"]["hands"] == sh_["summary"]["hands"] + so["summary"]["hands"]
    # The simulated Hero plays every deal. Adding the guest's subset cannot
    # change the timeline. One Hero session can bridge several guest sessions.
    def windows(report):
        return [(r["start"], r["last_hand_at"]) for r in report["sessions"]]

    assert windows(j) == windows(sh_)
    assert all(any(start <= a <= b <= end for start, end in windows(j)) for a, b in windows(so))
    for row in j["sessions"][:3]:
        chain = [row["filter"]]

        def post(path, **kw):
            r = c.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **kw})
            assert r.status_code == 200, r.text
            return r.json()

        page = post("spot", recipe="session", alias_id=1)
        assert page["hands"] == row["hands"] == sum(
            post("spot", recipe="session", player_id=p)["hands"] for p in (hero, opp))
        tables = post("split", type="tables", alias_id=1)
        assert sum(r["values"]["hands"] for r in tables["rows"]) == page["hands"]
        players = post("split", type="players", alias_id=1)
        assert not {r["player"]["id"] for r in players["rows"]} & {hero, opp}


def test_bench_alias_general_and_popup(bclient, bench):
    c, hero, opp = bclient
    db = bench[0]
    a = compute_general(db, alias_target(db, 1, 1), 1, hero_id=hero)
    h = compute_general(db, hero, 1, hero_id=hero)
    o = compute_general(db, opp, 1, hero_id=hero)
    assert a.hands == h.hands + o.hands and a.is_hero and a.alias.player_count == 2
    for cid, cell in a.cells.items():
        if cell.kind == "action":
            assert (cell.cases, cell.opps) == (h.cells[cid].cases + o.cells[cid].cases,
                                               h.cells[cid].opps + o.cells[cid].opps), cid
            assert cell.vs_user is None          # the alias holds the hero's account
    for cell in ("preflop.open_raise.EP", "postflop.cbet.Flop"):
        d = [c.get(f"/api/general/cell/{cell}/detail", params=p).json()
             for p in ({"alias_id": 1}, {"player_id": hero}, {"player_id": opp})]
        assert d[0]["opps"] == d[1]["opps"] + d[2]["opps"], cell
        assert d[0]["cases"] == d[1]["cases"] + d[2]["cases"], cell
        assert d[0]["player"] == "Both" and d[0]["alias"]["id"] == 1
        hl = [c.get(f"/api/general/cell/{cell}/hands", params={**p, "limit": 5}).json()
              for p in ({"alias_id": 1}, {"player_id": hero}, {"player_id": opp})]
        assert hl[0]["total"] == hl[1]["total"] + hl[2]["total"], cell
        assert all(r.get("error") is None for r in hl[0]["rows"])


# ── bench: two accounts of the alias in one hand keep their own seats ────


def _int_leaves(obj, path=()):
    """Every int leaf of a response (lists of rows aligned by their key / id), except replay
    diagnostics."""
    out = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in ("replayed", "replay_failed", "id", "index"):
                continue
            out.update(_int_leaves(v, path + (k,)))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            k = v.get("key", v.get("id", i)) if isinstance(v, dict) else i
            out.update(_int_leaves(v, path + (k,)))
    elif isinstance(obj, int) and not isinstance(obj, bool):
        out[path] = obj
    return out


def _sums(a, b, c):
    """Paths where the alias is not the sum. Only paths all three responses show: a Bet Sizes
    row is hidden without a case, so a part may leave out a row whose counts it still holds."""
    keys = set(a) & set(b) & set(c)
    return {k: (a[k], b[k] + c[k]) for k in keys if a[k] != b[k] + c[k]}


def test_bench_shared_hands_exist(bench):
    db, hero, opp = bench
    assert db.execute("SELECT COUNT(*) FROM hand_players a JOIN hand_players b ON "
                      "a.hand_id = b.hand_id AND a.workspace_id = b.workspace_id "
                      "WHERE a.player_id = ? AND b.player_id = ?", [hero, opp]).fetchone()[0] > 20


@pytest.mark.parametrize("cell", ["postflop.cbet.Flop", "preflop.open_raise.BTN",
                                  "postflop.fold_to_cbet.Flop", "summary.vpip.Total",
                                  "preflop.three_bet.Total"])
def test_bench_alias_popup_records_are_sums(bclient, cell):
    c, hero, opp = bclient
    d = [c.get(f"/api/general/cell/{cell}/detail", params=p) for p in
         ({"alias_id": 1}, {"player_id": hero}, {"player_id": opp})]
    if d[1].status_code == 404:
        pytest.skip(f"no cell {cell}")
    d = [r.json() for r in d]
    keep = ("summary", "boards", "bet_sizes", "strength")
    leaves = [_int_leaves({k: x.get(k) for k in keep}) for x in d]
    assert len(set(leaves[0]) & set(leaves[1]) & set(leaves[2])) > 10
    assert not _sums(*leaves), cell


@pytest.mark.parametrize("typ", ["next_actions", "faced_next", "bet_sizing"])
@pytest.mark.parametrize("chain", [CHAINS[2], CHAINS[3]], ids=["depth2", "line"])
def test_bench_alias_action_groups_are_sums(bclient, chain, typ):
    c, hero, opp = bclient

    def split(**who):
        r = c.post("/api/reports/split", json={"workspace_id": 1, "chain": chain, "type": typ,
                                               **who})
        assert r.status_code == 200, r.text
        return {r_["caption"]: r_["values"].get("hands", 0) for r_ in r.json()["rows"]}

    a, h, o = split(alias_id=1), split(player_id=hero), split(player_id=opp)
    for k in set(a) | set(h) | set(o):
        assert a.get(k, 0) == h.get(k, 0) + o.get(k, 0), (typ, k)


def test_bench_alias_won_from_user_is_the_sum(bclient):
    c, hero, opp = bclient
    chain = []      # every hand, the shared ones included

    def players(**who):
        r = c.post("/api/reports/split", json={"workspace_id": 1, "chain": chain,
                                               "type": "players", **who})
        assert r.status_code == 200, r.text
        return {r_["player"]["id"]: r_["values"] for r_ in r.json()["rows"]}

    a, h, o = players(alias_id=1), players(player_id=hero), players(player_id=opp)
    assert a
    for pid, v in a.items():
        hv, ov = h.get(pid, {}), o.get(pid, {})
        # an opponent once per alias row in the hand: his hands with each account add up
        assert v["hands"] == hv.get("hands", 0) + ov.get("hands", 0), pid
        if "won_from_user" in v:
            assert v["won_from_user"] == pytest.approx(
                hv.get("won_from_user", 0) + ov.get("won_from_user", 0), abs=1e-9), pid

    def own(**who):
        r = c.post("/api/reports/spot", json={"workspace_id": 1, "chain": chain,
                                              "recipe": "villain", **who})
        assert r.status_code == 200, r.text
        return {s["id"]: s["value"] for s in r.json()["stats"]}.get("won_from_user") or 0

    assert own(alias_id=1) == pytest.approx(own(player_id=hero) + own(player_id=opp), abs=1e-9)


def _acc_counts(tables) -> dict:
    """{(group, which, key): (hands, opps)} of grouped Next / Faced tables."""
    out = {}
    for g, ent in tables.items():
        for which, t in ent.items():
            for k, acc in t.items():
                out[(g, which, k)] = (acc.hands, acc.opps)
    return out


@pytest.mark.parametrize("chain", [
    [{"k": "line", "dsl": "pre: H:R"}],
    [{"k": "line", "dsl": "flop: H:B"}],
], ids=["line-open", "line-flop-bet"])
def test_bench_alias_grouped_tables_use_each_rows_seat(bench, chain):
    """The per-group Next / Faced tables decode each record from its own account's seat (two
    accounts of the alias in one hand): the alias's tables are the sum of the two players'."""
    from app.reports import split as split_mod
    db, hero, opp = bench
    invalidate_hero_cache()
    chain_mod.clear_cache()
    steps = chain_mod.CHAIN.validate_python(chain)
    res = [chain_mod.resolve(db, 1, who, steps) for who in (alias_target(db, 1, 1), hero, opp)]
    for spec in (("plain", "positions"), ("plain", "stack_sizes")):
        a, h, o = (_acc_counts(split_mod.grouped_tables(db, r, spec)) for r in res)
        assert a
        for k in set(a) | set(h) | set(o):
            ah, ao = a.get(k, (0, 0))
            hh, ho = h.get(k, (0, 0))
            oh, oo = o.get(k, (0, 0))
            assert (ah, ao) == (hh + oh, ho + oo), (spec, k)


def test_bench_alias_plain_next_table_uses_each_rows_seat(bench):
    """Plain chains decode the Next / Faced tables from the case rows' sequences: each row
    from its own account's seat."""
    from app.reports import split as split_mod
    db, hero, opp = bench
    invalidate_hero_cache()
    chain_mod.clear_cache()
    steps = chain_mod.CHAIN.validate_python([{"k": "pos", "v": ["BTN", "CO"]}])
    res = [chain_mod.resolve(db, 1, who, steps) for who in (alias_target(db, 1, 1), hero, opp)]
    for which in ("next", "faced"):
        a, h, o = ({k: (acc.hands, acc.opps) for k, acc in split_mod.action_table(db, r, which)
                    .items()} for r in res)
        assert a or which == "faced"     # a plain chain has no faced candidates at hand start
        for k in set(a) | set(h) | set(o):
            assert a.get(k, (0, 0)) == tuple(x + y for x, y in zip(h.get(k, (0, 0)),
                                                                   o.get(k, (0, 0)))), (which, k)
