"""The players list as the Reports player dialog uses it (app/api/players.py): Hand2Note's
dialog columns (Won EV, bb/100 EV, Won from Hero), the player base
filter of the Multiple Players tab (inclusive ranges,
site, colour marker, fish / reg, alias, the user left out), the hand total of the summary line
and the ids of every filtered player. Tournament lists (Tournaments, ChipEV/T: their values,
sorts and ranges) are checked on the constructed GG tournament hands test_session_type.py uses."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import hero_account_ids, invalidate_hero_cache
from app.main import app
from app.room_names import room_name

N_HANDS = 2500


@pytest.fixture(scope="module")
def sdb(bench_db_copy):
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


def _list(client, **params):
    # at least 5 hands: every listed player fits on one page of 200
    r = client.get("/api/players", params={"min_hands": 5, "per_page": 200, **params})
    assert r.status_code == 200, r.text
    return r.json()


def test_money_columns_match_sql(client, sdb):
    d = _list(client, sort_by="hands", per_page=5)
    p = d["players"][0]
    hands, ev_bb, won_ev = sdb.execute(
        "SELECT COUNT(*), SUM(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0)), "
        "SUM(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) * h.bb_amount) FROM hand_players hp "
        "JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
        "WHERE hp.player_id = ? AND hp.workspace_id = 1 AND hp.is_tournament IS NOT TRUE "
        "AND COALESCE(hp.h2n_valid, TRUE)",
        [p["id"]]).fetchone()
    assert p["hands"] == hands
    assert p["bb100_ev"] == pytest.approx(float(ev_bb) * 100 / hands, abs=0.01)
    assert p["won_ev"] == pytest.approx(float(won_ev), abs=0.01)
    assert p["tournaments"] is None and p["chip_ev_t"] is None


def _reports_page0(client, player_id: int) -> dict:
    r = client.post("/api/reports/spot", json={"chain": [], "player_id": player_id})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"hands": d["hands"], **{s["id"]: s["value"] for s in d["stats"]}}


def _row_as_reports(row: dict, rep: dict) -> None:
    """The dialog row shows the Reports page-0 numbers of the same player (rounded as the
    list sends them)."""
    assert row["hands"] == rep["hands"]
    assert row["vpip"] == round(rep["vpip"], 1)
    assert row["pfr"] == round(rep["pfr"], 1)
    assert row["won_ev"] == pytest.approx(rep["won_ev"], abs=0.005 + 1e-9)
    assert row["bb100_ev"] == pytest.approx(rep["ev_bb100"], abs=0.005 + 1e-9)


def test_rows_are_the_reports_numbers_without_refused_hands(client, sdb):
    """Side-by-side comparison of 2026-11-02: Hand2Note's player dialog shows each player's Reports
    numbers (Hands, VPIP, PFR, Won EV, Win Rate EV) over the hands of its stats, so hands it
    refuses (h2n_valid FALSE) are in none of them, and VPIP / PFR are the General screen's
    (V01 / V02 over their opportunities), not the share of all hands."""
    users = hero_account_ids(sdb, 1)
    top = _list(client, sort_by="hands", per_page=4)["players"]
    hero = next(p for p in top if p["id"] in users)
    villain = next(p for p in top if p["id"] not in users)
    before = {p["id"]: p for p in (hero, villain)}
    # refuse the hero's three biggest preflop-raised pots that the villain also played
    hands = [r[0] for r in sdb.execute(
        "SELECT hp.hand_id FROM hand_players hp JOIN hand_players v ON v.hand_id = hp.hand_id "
        "AND v.workspace_id = hp.workspace_id AND v.player_id = ? "
        "WHERE hp.player_id = ? AND hp.workspace_id = 1 AND hp.pfr "
        "ORDER BY abs(hp.won) DESC, hp.hand_id LIMIT 3", [villain["id"], hero["id"]]).fetchall()]
    assert len(hands) == 3
    sdb.execute("UPDATE hand_players SET h2n_valid = FALSE WHERE workspace_id = 1 "
                "AND hand_id = ANY(?::VARCHAR[])", [hands])
    data_generation.bump()
    try:
        rows = {p["id"]: p for p in _list(client, sort_by="hands")["players"]}
        for pid in before:
            assert rows[pid]["hands"] == before[pid]["hands"] - 3
            _row_as_reports(rows[pid], _reports_page0(client, pid))
        assert rows[hero["id"]]["won_ev"] != before[hero["id"]]["won_ev"]
        # an alias row (Single Player or Alias tab): its players' numbers merged (Hand2Note
        # adds their hits and samples), as Reports on the alias
        ident = client.post("/api/identities", json={"display_name": "D-1 alias"}).json()
        try:
            for pid in before:
                assert client.post(f"/api/identities/{ident['id']}/aliases",
                                   json={"workspace_id": 1, "player_id": pid}).status_code < 300
            alias = next(a for a in client.get("/api/identities/targets",
                                               params={"workspace_id": 1}).json()
                         if a["id"] == ident["id"])
            r = client.post("/api/reports/spot", json={"chain": [], "alias_id": ident["id"]})
            rep = {s["id"]: s["value"] for s in r.json()["stats"]}
            assert alias["hands"] == r.json()["hands"] == sum(rows[p]["hands"] for p in before)
            assert (alias["vpip"], alias["pfr"]) == (round(rep["vpip"], 1), round(rep["pfr"], 1))
        finally:
            client.delete(f"/api/identities/{ident['id']}")
    finally:
        sdb.execute("UPDATE hand_players SET h2n_valid = TRUE WHERE workspace_id = 1 "
                    "AND hand_id = ANY(?::VARCHAR[])", [hands])
        data_generation.bump()
    again = {p["id"]: p for p in _list(client, sort_by="hands")["players"]}
    for pid in before:
        _row_as_reports(again[pid], _reports_page0(client, pid))


def test_won_from_hero_is_what_the_hero_lost_to_them(client, sdb):
    users = hero_account_ids(sdb, 1)
    d = _list(client, sort_by="won_from_hero", sort_dir="desc", min_hands=1)
    top = d["players"][0]
    assert top["id"] not in users and top["won_from_hero"] > 0
    # the hero's own row never wins from himself
    for p in d["players"]:
        if p["id"] in users:
            assert p["won_from_hero"] == 0
    # sorted on the server over every player
    vals = [p["won_from_hero"] for p in d["players"]]
    assert vals == sorted(vals, reverse=True)


def test_total_hands_and_ranges(client):
    all_ = _list(client)
    assert all_["total"] == len(all_["players"])
    assert all_["total_hands"] == sum(p["hands"] for p in all_["players"])
    d = _list(client, vpip_min=20, vpip_max=30, max_hands=100)
    assert d["players"] and all(20 - 1e-6 <= p["vpip"] <= 30 + 1e-6 and p["hands"] <= 100
                                for p in d["players"])
    assert d["total"] == len(d["players"]) < all_["total"]
    gap = _list(client, gap_min=10)
    assert gap["players"] and all(p["vpip"] - p["pfr"] >= 10 - 0.1 for p in gap["players"])
    ev = _list(client, bb100_ev_min=0)
    assert ev["players"] and all(p["bb100_ev"] >= -0.01 for p in ev["players"])
    won = _list(client, won_ev_max=0)
    assert won["players"] and all(p["won_ev"] <= 0.01 for p in won["players"])


def test_other_group_and_heroes_left_out(client, sdb):
    users = set(hero_account_ids(sdb, 1))
    all_ = _list(client)
    site = all_["players"][0]["site"]
    assert all(p["site"] == site for p in _list(client, site=site)["players"])
    assert _list(client, site="No Such Room")["total"] == 0
    regs = _list(client, reg="true")["players"]
    assert regs and all(p["reg"] is True for p in regs)
    assert all(p["reg"] is False for p in _list(client, reg="false")["players"])
    no_heroes = _list(client, exclude_heroes="true")
    assert not users & {p["id"] for p in no_heroes["players"]}
    marker = next(p["marker"] for p in all_["players"] if p["marker"])
    marked = _list(client, marker=marker["id"])["players"]
    assert marked and all(p["marker"]["id"] == marker["id"] for p in marked)


def test_alias_membership(client, sdb):
    pid = _list(client, per_page=3)["players"][2]["id"]
    ident = client.post("/api/identities", json={"display_name": "Filter test"}).json()
    try:
        assert client.post(f"/api/identities/{ident['id']}/aliases",
                           json={"workspace_id": 1, "player_id": pid}).status_code < 300
        inside = _list(client, alias_id=ident["id"])
        assert [p["id"] for p in inside["players"]] == [pid]
        outside = _list(client, exclude_alias_id=ident["id"])
        assert pid not in {p["id"] for p in outside["players"]}
        assert outside["total"] == _list(client)["total"] - 1
    finally:
        client.delete(f"/api/identities/{ident['id']}")


def test_ids_of_every_filtered_player(client):
    d = _list(client, vpip_min=25)
    ids = client.get("/api/players/ids", params={"min_hands": 5, "vpip_min": 25}).json()
    assert ids["total"] == d["total"] and sorted(ids["ids"]) == sorted(p["id"] for p in d["players"])
    assert ids["sites"] == sorted({p["site"] for p in d["players"]})


def test_room_and_nickname_sorts_cover_every_player(client):
    by_room = _list(client, sort_by="site", sort_dir="asc")["players"]
    rooms = [p["site"] for p in by_room]
    assert rooms == sorted(rooms)
    by_name = _list(client, sort_by="username", sort_dir="asc")["players"]
    names = [p["username"].lower() for p in by_name]
    assert names == sorted(names)


def _h2n_search(name: str, text: str) -> bool:
    # Hand2Note's player search (case-insensitive substring; several
    # words match when the name holds all of them; words of one character don't count alone)
    name, text = name.lower(), text.strip().lower()
    words = [w for w in text.split() if len(w) > 1]
    return text in name or (len(words) > 1 and all(w in name for w in words))


def test_search_is_hand2notes_rule_on_the_server(client):
    everyone = _list(client)["players"]
    name = next(p["username"] for p in everyone if len(p["username"]) >= 6)
    # two fragments in reverse order: no substring of the name, but every word is in it
    words_query = f" {name[-3:].upper()}  {name[:3]} "
    for text in (words_query, name[1:4], f"{name[:3]} x", "%", "_"):
        want = sorted(p["id"] for p in everyone if _h2n_search(p["username"], text))
        got = _list(client, search=text)
        assert sorted(p["id"] for p in got["players"]) == want, text
        assert got["total"] == len(want)
        ids = client.get("/api/players/ids", params={"min_hands": 5, "search": text}).json()
        assert sorted(ids["ids"]) == want and ids["total"] == len(want)
    assert any(p["username"] == name
               for p in _list(client, search=words_query)["players"])


def test_ids_carry_the_nicknames(client):
    d = _list(client, sort_by="hands", sort_dir="desc")
    ids = client.get("/api/players/ids", params={"min_hands": 5}).json()
    by_id = {p["id"]: p["username"] for p in d["players"]}
    assert len(ids["usernames"]) == len(ids["ids"])
    assert all(by_id[i] == n for i, n in zip(ids["ids"], ids["usernames"]))


def test_list_cache_follows_hero_edits(client, sdb):
    # Won from Hero and "leave the user out" depend on the hero accounts, which change without a
    # data bump: the cached list must not outlive them
    heroes = client.get("/api/workspaces/1/heroes").json()
    params = {"exclude_heroes": "true", "sort_by": "won_from_hero", "sort_dir": "desc"}
    before = _list(client, **params)["players"]
    villain = before[0]
    # /api/sites names rooms as Hand2Note shows them ("GG Network"); the
    # players list still names the stored site
    site = next(s["code"] for s in client.get("/api/sites").json()
                if s["name"] == room_name(villain["site"]))
    manual = [a["username"] for a in heroes["accounts"]
              if a.get("source") == "manual" and a.get("site_name") == villain["site"]]
    try:
        r = client.put("/api/workspaces/1/heroes/manual",
                       json={"site": site, "usernames": [*manual, villain["username"]]})
        assert r.status_code == 200, r.text
        assert villain["id"] in hero_account_ids(sdb, 1)
        after = _list(client, **params)["players"]
        assert villain["id"] not in {p["id"] for p in after}
    finally:
        client.put("/api/workspaces/1/heroes/manual", json={"site": site, "usernames": manual})
        invalidate_hero_cache()
    assert _list(client, **params)["players"][0]["id"] == villain["id"]


def test_ids_leave_the_ignored_players_out_before_the_limit(client):
    # Apply with nothing ticked: the filtered players minus the ignored ones, counted against the
    # 1,000 limit after they are left out (Hand2Note: the filtered players minus the ignored ones)
    # a filter a little over the limit (1,000 < total <= 2,000)
    def ids_at(**flt):
        return client.get("/api/players/ids", params={"min_hands": 1, **flt}).json()

    # The first 2,500 deals have single-use Guest names through Guest12499.
    full_filter = {"search": "Guest1"}
    full = ids_at(**full_filter)
    assert 1000 < full["total"] <= 2000
    assert len(full["ids"]) == 1000
    over = full["total"] - 1000
    ignored = full["ids"][:over]
    r = client.get("/api/players/ids", params={"min_hands": 1, **full_filter,
                                               "exclude_ids": ",".join(map(str, ignored))})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["total"] == 1000 and len(d["ids"]) == 1000
    assert not set(ignored) & set(d["ids"])
    assert client.get("/api/players/ids",
                      params={"min_hands": 1, "exclude_ids": "1,x"}).status_code == 422


# ── tournament lists: Tournaments, ChipEV/T ──────────────────────────────

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")


@pytest.fixture
def tclient(db, monkeypatch):
    """Cash and tournament GG hands (the fixtures of test_session_type.py)."""
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    texts = [(GG / f"{n}.txt").read_text() for n in ("sample", *TOURNAMENT_FILES)]
    _process_hands(db, texts, 1)
    yield TestClient(app)
    invalidate_hero_cache()
    reset_import_cache()


def _tref(db) -> dict[str, tuple[int, float]]:
    """Per player of the tournament hands: (tournaments, ChipEV/T) = distinct tournament ids,
    chips won EV (else chips won) / that count (as Hand2Note does)."""
    return {r[0]: (int(r[1]), None if r[2] is None else float(r[2])) for r in db.execute(
        "SELECT p.username, COUNT(DISTINCT h.tournament_id), "
        "SUM(COALESCE(hp.won_ev_chips, hp.won_chips, 0)) "
        "/ NULLIF(COUNT(DISTINCT h.tournament_id), 0) "
        "FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
        "JOIN players p ON p.id = hp.player_id "
        "WHERE hp.workspace_id = 1 AND hp.is_tournament GROUP BY p.username").fetchall()}


def _tlist(client, **params):
    r = client.get("/api/players", params={"min_hands": 1, "per_page": 200,
                                           "session_type": "tournament", **params})
    assert r.status_code == 200, r.text
    return r.json()["players"]


def test_tournament_columns_sorts_and_ranges(tclient, db):
    ref = _tref(db)
    assert len(ref) > 5 and len({t for t, _ in ref.values()}) > 2   # several counts, not all 1
    rows = _tlist(tclient)
    assert {p["username"] for p in rows} == set(ref)
    for p in rows:
        t, chip = ref[p["username"]]
        assert p["tournaments"] == t, p["username"]
        assert p["chip_ev_t"] == pytest.approx(chip, abs=0.005), p["username"]   # 2 decimals
        assert p["won_ev"] is None and p["won_from_hero"] is None and p["bb100_ev"] is None

    for key, i in (("tournaments", 0), ("chip_ev_t", 1)):
        for d in ("asc", "desc"):
            got = [ref[p["username"]][i] for p in _tlist(tclient, sort_by=key, sort_dir=d)]
            assert got == sorted(got, reverse=d == "desc"), (key, d)

    def names(**flt):
        return {p["username"] for p in _tlist(tclient, **flt)}

    # inclusive int range on Tournaments
    assert names(tournaments_min=2) == {n for n, (t, _) in ref.items() if t >= 2}
    assert names(tournaments_max=1) == {n for n, (t, _) in ref.items() if t <= 1}
    # Chip EV ranges that do not cover [0, +inf): only players in the range
    assert names(chip_ev_t_min=1) == {n for n, (_, c) in ref.items() if c >= 1}
    assert names(chip_ev_t_max=-100) == {n for n, (_, c) in ref.items() if c <= -100}
    assert names(chip_ev_t_min=-200, chip_ev_t_max=0) == {
        n for n, (_, c) in ref.items() if -200 <= c <= 0}
    # a range covering [0, +inf) (From <= 0, To open) filters nothing in Hand2Note:
    # the negative ChipEV/T players stay
    assert any(c < -100 for _, c in ref.values())
    assert names(chip_ev_t_min=-100) == set(ref)
    assert names(chip_ev_t_min=0) == set(ref)


def test_chip_ev_range_drops_players_without_tournaments(tclient, db):
    # A Chip EV range (not covering [0, +inf)) needs Tournaments > 0 in Hand2Note.
    # Every tournament row carries its tournament id, so a count of 0 is built by hand here: one
    # tournament hand's id removed, in a hand with a player who plays no other tournament hand
    # (that player then has 0 tournaments, ChipEV/T empty)
    hand_id, = db.execute(
        "SELECT hp.hand_id FROM hand_players hp WHERE hp.workspace_id = 1 AND hp.is_tournament "
        "AND hp.player_id IN (SELECT player_id FROM hand_players WHERE is_tournament "
        "GROUP BY player_id HAVING COUNT(*) = 1) ORDER BY hp.hand_id LIMIT 1").fetchone()
    db.execute("UPDATE hands SET tournament_id = NULL WHERE id = ?", [hand_id])
    data_generation.bump()
    lonely = {n for n, (t, _) in _tref(db).items() if t == 0}
    assert lonely
    rows = {p["username"]: p for p in _tlist(tclient)}
    assert all(rows[n]["tournaments"] == 0 and rows[n]["chip_ev_t"] is None for n in lonely)
    # Tournaments To 0 keeps them; any Chip EV range that filters drops them
    assert lonely <= {p["username"] for p in _tlist(tclient, tournaments_max=0)}
    for flt in ({"chip_ev_t_max": 10**9}, {"chip_ev_t_min": -10**9, "chip_ev_t_max": 10**9},
                {"chip_ev_t_min": 1e-3}):
        assert not lonely & {p["username"] for p in _tlist(tclient, **flt)}, flt
    # one covering [0, +inf) filters nothing
    assert lonely <= {p["username"] for p in _tlist(tclient, chip_ev_t_min=-10**9)}
