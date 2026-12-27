"""Extras performance track: the faster queries return what the old ones returned, and the
in-process result cache never serves data that changed.

The reference queries below are the shipped SQL before the rewrite (perf/fixes 7d5289e)."""

from __future__ import annotations

import threading

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import concurrency, data_generation
from app import sessions_h2n as sh
from app.api import compare as compare_api
from app.api import players as players_api
from app.api import population as population_api
from app.api.identities import _build_identity, list_identities
from app.db import get_hero_player_id, init_schema
from app.heroes import invalidate_hero_cache
from app.main import app
from app.h2n.rows import sql_case, sql_opp
from app.player_classification import batch_update_player_types
from app.stats_engine import (
    _AGG_SQL, ResultCache, _stats_from_sql, agg_sql, compute_population_stats,
)

N_HANDS = 2500


@pytest.fixture(scope="module")
def sdb(bench_db_copy):
    """In-memory DB with the first N_HANDS bench hands, finalized (classifications): this
    module's own copy (bench_dbs.py)."""
    conn = bench_db_copy(f"flushed_finalized:{N_HANDS}")
    old = app_db._conn
    app_db._conn = conn
    yield conn
    app_db._conn = old
    conn.close()
    invalidate_hero_cache()


@pytest.fixture(scope="module")
def client(sdb):
    return TestClient(app)


@pytest.fixture(scope="module")
def hero(sdb):
    return get_hero_player_id(sdb, 1)


# ── conditional hands join ───────────────────────────────────────────────


def test_agg_sql_joins_hands_only_for_hands_columns():
    assert "JOIN hands" not in agg_sql("hp.player_id = ? AND h.workspace_id = ?")
    assert "hp.workspace_id = ?" in agg_sql("hp.player_id = ? AND h.workspace_id = ?")
    assert "JOIN hands" in agg_sql("h.workspace_id = ? AND h.stakes = ?")
    assert "JOIN hands" in agg_sql("h.id IN (SELECT id FROM recent_hands)")
    assert "JOIN hands" not in agg_sql("hp.player_id = ? AND COALESCE(hp.h2n_pos, hp.position) = ?")


@pytest.mark.parametrize("where,args", [
    ("hp.player_id = ? AND h.workspace_id = ?", ["HERO", 1]),
    ("hp.player_id = ? AND h.workspace_id = ? AND COALESCE(hp.h2n_pos, hp.position) = ?",
     ["HERO", 1, "BTN"]),
    ("h.workspace_id = ? AND hp.player_id != ?", [1, "HERO"]),
    ("1=1 AND h.workspace_id = ?", [1]),
])
def test_stats_without_hands_join_are_identical(sdb, hero, where, args):
    params = [hero if a == "HERO" else a for a in args]
    assert "JOIN hands" not in agg_sql(where)
    old = _stats_from_sql(sdb, _AGG_SQL.format(where=where), params)
    new = _stats_from_sql(sdb, agg_sql(where), params)
    assert old.hands > 0
    assert new.model_dump() == old.model_dump()


# ── Population ───────────────────────────────────────────────────────────


def _ref_full_stats(db, **kw):
    """population_full_stats as shipped: always the eligible CTE, always the hands join."""
    a = dict(stakes=None, date_from=None, date_to=None, min_hands=20, exclude_hero=True,
             player_type=None, workspace_id=1, exclude_identity_ids=None, exclude_tags=None)
    a.update(kw)
    b = population_api._build_where
    where_sql, params, having_sql = b(a["stakes"], a["date_from"], a["date_to"], a["min_hands"],
                                      a["exclude_hero"], a["player_type"], db, a["workspace_id"],
                                      a["exclude_identity_ids"], a["exclude_tags"])
    cte = f"""WITH eligible AS (
        SELECT hp.player_id FROM hand_players hp
        JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        JOIN players p ON p.id = hp.player_id
        LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = h.workspace_id
        WHERE 1=1 {where_sql} GROUP BY hp.player_id {having_sql})
    """
    mf, mp, _ = b(a["stakes"], a["date_from"], a["date_to"], a["min_hands"], a["exclude_hero"],
                  None, db, a["workspace_id"], a["exclude_identity_ids"], a["exclude_tags"])
    mw = f"1=1 {mf} AND hp.player_id IN (SELECT player_id FROM eligible)"
    return _stats_from_sql(db, cte + _AGG_SQL.format(where=mw), params + mp)


def _ref_overview(db, **kw):
    a = dict(stakes=None, date_from=None, date_to=None, min_hands=20, exclude_hero=True,
             player_type=None, workspace_id=1, exclude_identity_ids=None, exclude_tags=None)
    a.update(kw)
    where_sql, params, having_sql = population_api._build_where(
        a["stakes"], a["date_from"], a["date_to"], a["min_hands"], a["exclude_hero"],
        a["player_type"], db, a["workspace_id"], a["exclude_identity_ids"], a["exclude_tags"])
    row = db.execute(f"""
        SELECT COUNT(*), SUM(hands), MIN(min_t), MAX(max_t) FROM (
            SELECT hp.player_id, COUNT(*) as hands, MIN(h.played_at) as min_t, MAX(h.played_at) as max_t
            FROM hand_players hp
            JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            JOIN players p ON p.id = hp.player_id
            LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = h.workspace_id
            WHERE 1=1 {where_sql} GROUP BY hp.player_id {having_sql}) sub
    """, params).fetchone()
    return {"player_count": row[0], "observation_count": row[1] or 0,
            "date_min": row[2].isoformat() if row[2] else None,
            "date_max": row[3].isoformat() if row[3] else None}


POP_CASES = [
    dict(min_hands=0), dict(min_hands=1), dict(min_hands=0, exclude_hero=False),
    dict(min_hands=5), dict(min_hands=20), dict(min_hands=0, player_type="UNK"),
    dict(min_hands=0, date_from="2020-01-01"), dict(min_hands=0, stakes="$0.02/$0.05"),
]


@pytest.mark.parametrize("kw", POP_CASES)
def test_population_full_stats_match_shipped_sql(sdb, client, kw):
    data_generation.bump()
    r = client.get("/api/population/full-stats", params=kw)
    assert r.status_code == 200, r.text
    assert r.json() == _ref_full_stats(sdb, **kw).model_dump(mode="json")


@pytest.mark.parametrize("kw", POP_CASES)
def test_population_overview_matches_shipped_sql(sdb, client, kw):
    data_generation.bump()
    r = client.get("/api/population/overview", params=kw)
    assert r.status_code == 200, r.text
    assert r.json() == _ref_overview(sdb, **kw)


def _ref_population_summary(db, hero, ws, min_hands, stakes, game_mode):
    q = """SELECT COUNT(DISTINCT hp.player_id), COUNT(*) FROM hand_players hp
        JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        WHERE h.workspace_id = ? AND hp.player_id != ?"""
    p = [ws, hero]
    if stakes:
        q += " AND h.stakes = ?"; p.append(stakes)
    if game_mode is not None:
        q += " AND h.game_mode = ?"; p.append(game_mode)
    if min_hands > 1:
        q += """ AND hp.player_id IN (SELECT hp2.player_id FROM hand_players hp2
            JOIN hands h2 ON hp2.hand_id = h2.id AND hp2.workspace_id = h2.workspace_id
            WHERE h2.workspace_id = ? AND hp2.player_id != ? GROUP BY hp2.player_id HAVING COUNT(*) >= ?)"""
        p += [ws, hero, min_hands]
    return tuple(int(x) for x in db.execute(q, p).fetchone())


def _ref_population_stats(db, hero, ws, min_hands, stakes, game_mode):
    cw, cp = "h2.workspace_id = ? AND hp2.player_id != ?", [ws, hero]
    w, mp = "h.workspace_id = ? AND hp.player_id != ?", [ws, hero]
    if stakes:
        cw += " AND h2.stakes = ?"; cp.append(stakes); w += " AND h.stakes = ?"; mp.append(stakes)
    if game_mode is not None:
        cw += " AND h2.game_mode = ?"; cp.append(game_mode)
        w += " AND h.game_mode = ?"; mp.append(game_mode)
    cte = f"""WITH eligible AS (SELECT hp2.player_id FROM hand_players hp2
        JOIN hands h2 ON hp2.hand_id = h2.id AND hp2.workspace_id = h2.workspace_id
        WHERE {cw} GROUP BY hp2.player_id HAVING COUNT(*) >= ?)
    """
    w += " AND hp.player_id IN (SELECT player_id FROM eligible)"
    return _stats_from_sql(db, cte + _AGG_SQL.format(where=w), cp + [min_hands] + mp)


@pytest.mark.parametrize("min_hands,stakes,game_mode", [
    (0, None, None), (1, None, None), (5, None, None), (0, "$0.02/$0.05", None),
    (3, None, "Fast Fold"),
])
def test_compare_population_parts_match_shipped_sql(sdb, hero, min_hands, stakes, game_mode):
    data_generation.bump()
    new = compute_population_stats(sdb, 1, exclude_player_id=hero, min_hands=min_hands,
                                   stakes=stakes, game_mode=game_mode)
    ref = _ref_population_stats(sdb, hero, 1, min_hands, stakes, game_mode)
    assert new.model_dump() == ref.model_dump()
    assert (compare_api._get_population_summary(sdb, hero, 1, min_hands, stakes, game_mode)
            == _ref_population_summary(sdb, hero, 1, min_hands, stakes, game_mode))


# ── Players list ─────────────────────────────────────────────────────────


def _ref_search(username: str, search: str) -> bool:
    """Player search as Hand2Note matches it: the whole text, or every word
    longer than one character when there are two or more such words."""
    name, text = username.lower(), search.strip().lower()
    words = [w for w in text.split() if len(w) > 1]
    return text in name or (len(words) > 1 and all(w in name for w in words))


def _ref_won_from_hero(db, ws) -> dict[int, float]:
    """Per player: the stored won-from-reference amount of every row whose reference seat is the
    hand's user seat (the lowest seat a hero account sits in), not the user's own row."""
    from app.heroes import hero_account_ids
    users = set(hero_account_ids(db, ws))
    rows = db.execute("SELECT hand_id, player_id, seat, h2n_vs_seat, h2n_won_from_ref "
                      "FROM hand_players WHERE workspace_id = ? AND COALESCE(h2n_valid, TRUE)",
                      [ws]).fetchall()
    user_seat: dict[int, tuple[int, int]] = {}
    for hand, pid, seat, _vs, _won in rows:
        if pid in users and (hand not in user_seat or seat < user_seat[hand][0]):
            user_seat[hand] = (seat, pid)
    out: dict[int, float] = {}
    for hand, pid, _seat, vs, won in rows:
        u = user_seat.get(hand)
        add = float(won or 0) if u is not None and pid != u[1] and vs == u[0] else 0.0
        out[pid] = out.get(pid, 0.0) + add
    return out


# Reference sort expressions over the reference query's columns
_REF_SORTS = {"hands": "hands", "vpip": "vpip_pct", "pfr": "pfr_pct", "three_bet": "three_bet_pct",
              "af": "af", "last_seen": "last_seen", "username": "lower(p.username)",
              "site": "site", "bb100_ev": "bb100_ev", "won_ev": "won_ev"}


def _ref_players(db, ws, search, types, min_hands, sort_key, direction):
    """Rows of 10 columns (as `_player_list_rows`) + site, bb100_ev, won_ev, won_from_hero,
    tournaments, chip_ev_t, ordered by `sort_key` (ties unordered). Over the H2N-valid rows,
    VPIP / PFR = the General screen's rows V01 / V02, Won EV / bb/100 EV as Reports (the per-hand
    EV in bb divided by the main blind as a 32-bit float)."""
    wc, params = [], []
    if types:
        wc.append(f"pc.player_type IN ({','.join('?' for _ in types)})"); params += types
    where_sql = (" AND " + " AND ".join(wc)) if wc else ""
    order = "" if sort_key not in _REF_SORTS else f"ORDER BY {_REF_SORTS[sort_key]} {direction} NULLS LAST"
    rows = db.execute(f"""
        SELECT p.id, p.username, COALESCE(pc.player_type, 'UNK'), COUNT(*) as hands,
            SUM({sql_case("V01")}) * 100.0 / NULLIF(SUM({sql_opp("V01")}), 0) as vpip_pct,
            SUM({sql_case("V02")}) * 100.0 / NULLIF(SUM({sql_opp("V02")}), 0) as pfr_pct,
            CASE WHEN SUM(CASE WHEN hp.three_bet_opp THEN 1 ELSE 0 END) > 0
                THEN SUM(CASE WHEN hp.three_bet THEN 1 ELSE 0 END) * 100.0
                     / SUM(CASE WHEN hp.three_bet_opp THEN 1 ELSE 0 END) ELSE NULL END as three_bet_pct,
            CASE WHEN SUM(COALESCE(hp.flop_calls, 0) + COALESCE(hp.turn_calls, 0) + COALESCE(hp.river_calls, 0)) > 0
                THEN CAST(SUM(COALESCE(hp.flop_bets, 0) + COALESCE(hp.flop_raises, 0)
                  + COALESCE(hp.turn_bets, 0) + COALESCE(hp.turn_raises, 0)
                  + COALESCE(hp.river_bets, 0) + COALESCE(hp.river_raises, 0)) AS DOUBLE)
                 / SUM(COALESCE(hp.flop_calls, 0) + COALESCE(hp.turn_calls, 0) + COALESCE(hp.river_calls, 0))
                ELSE NULL END as af,
            MAX(p.last_seen) as last_seen, pc.is_reg,
            MAX(s.name) AS site,
            SUM(CASE WHEN h.bb_amount > 0
                THEN CAST(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) * h.bb_amount AS DOUBLE)
                     / CAST(CAST(h.bb_amount AS FLOAT) AS DOUBLE) ELSE 0 END)
                * 100.0 / COUNT(*) AS bb100_ev,
            SUM(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) * h.bb_amount) AS won_ev
        FROM players p JOIN hand_players hp ON hp.player_id = p.id
        JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        LEFT JOIN sites s ON s.id = p.site_id
        LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = h.workspace_id
        WHERE h.workspace_id = ? AND COALESCE(hp.h2n_valid, TRUE) {where_sql}
        GROUP BY p.id, p.username, COALESCE(pc.player_type, 'UNK'), pc.is_reg, p.color_tag
        HAVING COUNT(*) >= ?
        {order}""", [ws] + params + [min_hands]).fetchall()
    if search:
        rows = [r for r in rows if _ref_search(r[1], search)]
    wfh = _ref_won_from_hero(db, ws)
    # Tournaments, ChipEV/T: NULL in a cash list (the 20k fixture is cash only), so these sorts
    # compare NULLs here; their values, sorts and ranges on tournament hands are checked in
    # test_players_filter.py (test_tournament_columns_sorts_and_ranges)
    rows = [(*r, wfh.get(r[0], 0.0), None, None) for r in rows]
    if sort_key == "won_from_hero":
        # Python's sort is stable: ties keep the query's order (unordered anyway)
        rows.sort(key=lambda r: r[13], reverse=direction == "DESC")
    return rows


_SORT_IDX = {"hands": 3, "vpip": 4, "pfr": 5, "three_bet": 6, "af": 7, "last_seen": 8,
             "username": 1}
# Sorts on a value outside the 10 row columns: index in the reference row
_EXTRA_IDX = {"site": 10, "bb100_ev": 11, "won_ev": 12, "won_from_hero": 13, "tournaments": 14,
              "chip_ev_t": 15}


def _val(v):
    return round(float(v), 6) if isinstance(v, (int, float)) or hasattr(v, "as_tuple") else v


@pytest.mark.parametrize("search,types,min_hands", [
    (None, [], 20), (None, [], 0), ("a", [], 1), (None, ["UNK"], 2), ("zz9", [], 0),
    # several words: Hand2Note matches the whole text or every word longer than one character
    ("a e", [], 1), ("an er", [], 1), ("  a  ", [], 1), ("%", [], 1),
])
def test_players_list_matches_shipped_sql(sdb, search, types, min_hands):
    for sort_key in players_api._LIST_SORTS:
        for d in ("ASC", "DESC"):
            ref = _ref_players(sdb, 1, search, types, min_hands, sort_key, d)
            rows, total, _ = players_api._player_list_rows(
                sdb, 1, search, types, min_hands, sort_key, d, 1, 10**7)
            assert total == len(ref)
            assert sorted(rows) == sorted(r[:10] for r in ref)
            if sort_key in _SORT_IDX:
                i = _SORT_IDX[sort_key]
                assert [r[i] for r in rows] == [r[i] for r in ref]
            else:
                # the sort value of each returned row, in the returned order, follows the reference
                k = _EXTRA_IDX[sort_key]
                val = {r[0]: _val(r[k]) for r in ref}
                assert [val[r[0]] for r in rows] == [_val(r[k]) for r in ref], sort_key


def test_players_pages_concatenate_and_total_past_the_end(sdb):
    full, total, _ = players_api._player_list_rows(sdb, 1, None, [], 2, "hands", "DESC", 1, 10**7)
    assert total == len(full) > 60
    pages = []
    for page in range(1, 100):
        rows, t, _ = players_api._player_list_rows(sdb, 1, None, [], 2, "hands", "DESC", page, 25)
        assert t == total
        if not rows:
            break
        pages += rows
    assert pages == full
    assert players_api._player_list_rows(sdb, 1, None, [], 2, "hands", "DESC", 999, 25)[:2] == ([], total)


def test_players_list_color_tag_is_fresh_through_the_cache(client):
    params = {"min_hands": 5, "sort_by": "hands", "per_page": 5}
    first = client.get("/api/players", params=params).json()["players"][1]
    # the class the player does not have yet (Reg when he is a Fish or has none, else Fish)
    marker_id = 1 if (first["marker"] or {}).get("id") == 2 else 2
    assert client.patch(f"/api/players/{first['id']}/notes",
                        json={"color_tag": str(marker_id)}).status_code == 200
    again = client.get("/api/players", params=params).json()["players"][1]
    assert again["id"] == first["id"] and again["marker"]["id"] == marker_id
    client.patch(f"/api/players/{first['id']}/notes", json={"color_tag": ""})
    assert client.get("/api/players", params=params).json()["players"][1]["marker"] == first["marker"]


def test_reclassification_bumps_the_generation(sdb):
    g = data_generation.current()
    batch_update_player_types(sdb, workspace_id=1)
    assert data_generation.current() > g


# ── Identities ───────────────────────────────────────────────────────────


def test_identities_list_matches_per_identity_build(sdb, client):
    top = client.get("/api/players", params={"min_hands": 3, "per_page": 12}).json()["players"]
    made = []
    for k in range(4):
        r = client.post("/api/identities", json={"display_name": f"perf{k}", "tags": ["reg"]})
        assert r.status_code == 201, r.text
        made.append(r.json()["id"])
        for p in top[2 * k: 2 * k + 3]:  # overlapping members between identities
            client.post(f"/api/identities/{made[-1]}/aliases",
                        json={"workspace_id": 1, "player_id": p["id"]})
    try:
        lst = list_identities()
        ref = [_build_identity(sdb, i.id) for i in lst]
        assert [i.model_dump() for i in lst] == [i.model_dump() for i in ref]
        assert any(i.total_hands > 0 for i in lst) and len(lst) >= 4
    finally:
        for i in made:
            client.delete(f"/api/identities/{i}")


# ── Stat detail hands ────────────────────────────────────────────────────


def test_stat_detail_hands_page_has_parsed_actions(client):
    r = client.get("/api/stats/detail/vpip/hands", params={"per_page": 7, "page": 2}).json()
    assert len(r["hands"]) == 7
    assert all(h["preflop_actions"] for h in r["hands"])
    times = [h["played_at"] for h in r["hands"]]
    assert times == sorted(times, reverse=True)


# ── Sessions: build_sessions == split_sessions over the same hands ──────


def test_build_sessions_matches_split_sessions(sdb, hero):
    """The database build gives the sessions the plain rule gives over the hero's counted
    cash hands (start + 180 s each): same bounds and hand counts at every break."""
    rows = sdb.execute(
        "SELECT h.id, h.played_at FROM hand_players hp"
        " JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id"
        " WHERE hp.player_id = ? AND h.workspace_id = 1"
        " AND NOT COALESCE(hp.is_tournament, FALSE) AND COALESCE(hp.h2n_valid, TRUE)"
        " AND h.played_at IS NOT NULL", [hero]).fetchall()
    assert rows
    for brk in (0, 60, 300, 600, 3600):
        built = sh.build_sessions(sdb, 1, hero, brk)
        ref = sh.split_sessions(rows, brk)
        assert [(r.number, r.start, r.last_start, r.end, r.total_hands, r.hands)
                for r in built] == [(i, s.start, s.last_start, s.end, len(s.members),
                                     len(s.members)) for i, s in enumerate(ref, 1)]
        assert len(built) >= 1


# ── ResultCache ──────────────────────────────────────────────────────────


def test_cache_hits_until_bump(sdb):
    c = ResultCache("t")
    calls = []
    f = lambda: calls.append(1) or len(calls)  # noqa: E731
    assert c.get_or_compute(sdb, "k", f) == 1
    assert c.get_or_compute(sdb, "k", f) == 1
    data_generation.bump()
    assert len(c) == 0
    assert c.get_or_compute(sdb, "k", f) == 2


def test_cache_does_not_store_while_a_writer_holds_the_lock(sdb):
    c = ResultCache("t")
    held, release = threading.Event(), threading.Event()

    def writer():
        with app_db.db_lock():
            held.set()
            release.wait(5)

    t = threading.Thread(target=writer)
    t.start()
    held.wait(5)
    try:
        c.get_or_compute(sdb, "k", lambda: 1)
        assert len(c) == 0
    finally:
        release.set()
        t.join()
    c.get_or_compute(sdb, "k", lambda: 1)
    assert len(c) == 1


def test_cache_does_not_store_when_the_generation_moves_during_compute(sdb):
    c = ResultCache("t")

    def compute():
        data_generation.bump()
        return 1

    c.get_or_compute(sdb, "k", compute)
    assert len(c) == 0


def test_cache_misses_when_hand_rows_change_without_a_bump(sdb):
    c = ResultCache("t")
    assert c.get_or_compute(sdb, "k", lambda: "a") == "a"
    hid = sdb.execute("SELECT MAX(id) FROM hand_players").fetchone()[0]
    row = sdb.execute("SELECT * FROM hand_players WHERE id = ?", [hid]).fetchone()
    sdb.execute("DELETE FROM hand_players WHERE id = ?", [hid])
    try:
        assert c.get_or_compute(sdb, "k", lambda: "b") == "b"
    finally:
        sdb.execute(f"INSERT INTO hand_players VALUES ({','.join('?' for _ in row)})", list(row))
    data_generation.bump()


def test_cache_bounded():
    c = ResultCache("t", capacity=3)
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    for k in range(10):
        c.get_or_compute(conn, k, lambda: k)
    assert len(c) == 3
    conn.close()


def test_heavy_miss_runs_in_a_heavy_slot(sdb):
    c = ResultCache("t")
    seen = []
    c.get_or_compute(sdb, "k", lambda: seen.append(getattr(concurrency._local, "depth", 0)), heavy=True)
    c.get_or_compute(sdb, "j", lambda: seen.append(getattr(concurrency._local, "depth", 0)))
    assert seen == [1, 0]


def test_stat_detail_counts_only_mode(client):
    for key in ("vpip", "cbet_flop", "three_bet"):
        full = client.get(f"/api/stats/detail/{key}/hands", params={"per_page": 1}).json()
        counts = client.get(f"/api/stats/detail/{key}/hands", params={"per_page": 0}).json()
        assert counts["hands"] == [] and counts["per_page"] == 0
        for f in ("action_count", "opportunity_count", "total", "key_street", "stat_name"):
            assert counts[f] == full[f]
