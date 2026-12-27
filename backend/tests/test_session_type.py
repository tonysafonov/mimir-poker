"""Tournaments 2: the session-type selector (Cash / Tournament) on the Hand2Note screens.

Behaviour from Hand2Note: every report reads one session type (never mixed); the tournament
stat recipes; Tournament Count counts each tournament once; ChipEV/T = chips won EV /
tournament count; sessions are built per session type. A request
without `session_type` is cash: the cash numbers do not move.

Fixtures: the constructed GG tournament hands of tests/test_tournaments.py (no real tournament
file is in the repo) and the GG cash samples.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import stat_sets
from app.reports.chain import CHAIN
from app.session_scope import check_session, hands_scope, hp_scope
from app.targets import Target

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")
CASH_FILES = ("sample", "h2n_parity_r1", "ante_table", "split_pot")


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    texts = [(GG / f"{n}.txt").read_text() for n in (*CASH_FILES, *TOURNAMENT_FILES)]
    _process_hands(db, texts, 1)
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _hero_counts(db) -> tuple[int, int, int]:
    """(cash rows, tournament rows, tournaments) of the GG hero `Hero`."""
    pid = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1"
                     ).fetchone()[0]
    cash, tour = db.execute(
        "SELECT COUNT(*) FILTER (WHERE NOT is_tournament), COUNT(*) FILTER (WHERE is_tournament) "
        "FROM hand_players WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)", [pid]).fetchone()
    n_t = db.execute(
        "SELECT COUNT(DISTINCT h.tournament_id) FROM hand_players hp JOIN hands h "
        "ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
        "WHERE hp.player_id = ? AND hp.is_tournament AND COALESCE(hp.h2n_valid, TRUE)",
        [pid]).fetchone()[0]
    return int(cash), int(tour), int(n_t)


# ── predicates and the target ────────────────────────────────────────────


def test_scope_predicates():
    assert hp_scope("cash") == "hp.is_tournament IS NOT TRUE"
    assert hp_scope("tournament", "x") == "x.is_tournament IS TRUE"
    assert hands_scope("tournament") == "h.session_type = 'tournament'"
    assert check_session(None) == "cash"
    with pytest.raises(ValueError):
        check_session("mtt")


def test_target_keys_by_session_type():
    # caches keyed by a Target are keyed by the session type too
    assert Target.player(5) == Target.player(5, "cash")
    assert Target.player(5) != Target.player(5, "tournament")
    assert hash(Target.player(5, "tournament")) == hash(Target.player(5).with_session("tournament"))


# ── endpoints ────────────────────────────────────────────────────────────


def test_session_type_counts(client, db):
    cash, tour, _ = _hero_counts(db)
    r = client.get("/api/session-types").json()
    assert r["tournament_hands"] >= tour > 0
    assert r["cash_hands"] >= cash > 0
    assert r["most_relevant"] == ("tournament" if r["tournament_hands"] > r["cash_hands"]
                                  else "cash")
    assert client.get("/api/session-types?player_id=999999").status_code == 404


def test_session_type_most_relevant_tournament_and_empty(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    c = TestClient(app)
    # no hands: cash (Hand2Note picks Tournament; we keep the cash empty state)
    assert c.get("/api/session-types").json() == {
        "cash_hands": 0, "tournament_hands": 0, "most_relevant": "cash"}
    _process_hands(db, [(GG / f"{n}.txt").read_text() for n in TOURNAMENT_FILES], 1)
    invalidate_hero_cache()
    r = c.get("/api/session-types").json()
    assert r["cash_hands"] == 0 and r["tournament_hands"] > 0
    assert r["most_relevant"] == "tournament"
    reset_import_cache()


@pytest.mark.parametrize("url", ["/api/general?session_type=mtt", "/api/sessions?session_type=x",
                                 "/api/hands?session_type=x", "/api/reports/graph?session_type=x",
                                 "/api/players?session_type=x",
                                 # the Field (docs/specs/FIELD.md)
                                 "/api/opponents/field?session_type=spin",
                                 "/api/opponents/composition?by=month&session_type=spin",
                                 "/api/field/responses?session_type=spin",
                                 "/api/field/aggression?session_type=spin",
                                 "/api/field/showdowns?session_type=spin",
                                 "/api/field/audits?session_type=spin",
                                 "/api/field/audits/checkback?session_type=spin",
                                 "/api/field/shoves?session_type=spin",
                                 "/api/field/name-sizes?workspace_id=1&player_id=1"
                                 "&session_type=spin",
                                 "/api/names/1/card?session_type=spin"])
def test_bad_session_type_is_422(client, url):
    assert client.get(url).status_code == 422


def test_bad_session_type_post_is_422(client):
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [],
                                               "session_type": "mtt"})
    assert r.status_code == 422


def test_general_reads_one_session_type(client, db):
    cash, tour, _ = _hero_counts(db)
    default = client.get("/api/general").json()
    assert default["hands"] == cash
    assert client.get("/api/general?session_type=cash").json() == default
    t = client.get("/api/general?session_type=tournament").json()
    assert t["hands"] == tour


@pytest.mark.parametrize("cell", ["preflop.open_raise.Total", "preflop.open_raise.CO",
                                  "postflop.cbet.Flop"])
def test_stat_popup_detail_reads_one_session_type(client, db, cell):
    """The stat popup of a tournament General cell opens (it answered 500: the tournament
    target is a `Target`, echoed as the player id) and counts the cell's tournament hands;
    the cash popup is unchanged by the session field."""
    hero = db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1"
                      ).fetchone()[0]
    for session in ("cash", "tournament"):
        r = client.get(f"/api/general/cell/{cell}/detail", params={"session_type": session})
        assert r.status_code == 200, r.text
        d = r.json()
        g = client.get("/api/general", params={"session_type": session}).json()["cells"][cell]
        assert (d["cases"], d["opps"]) == (g["cases"], g["opps"])
        assert d["player"] == "Hero" and d["player_id"] == hero and d["alias"] is None
        if session == "cash":
            assert client.get(f"/api/general/cell/{cell}/detail").json() == d
    t = client.get("/api/general/cell/preflop.open_raise.Total/detail",
                   params={"session_type": "tournament", "player_id": hero}).json()
    assert t["player_id"] == hero and t["opps"] > 0


def test_reports_spot_tournament_recipe(client, db):
    cash, tour, n_t = _hero_counts(db)
    base = {"workspace_id": 1, "chain": []}
    c = client.post("/api/reports/spot", json=base).json()
    assert c["total_hands"] == cash
    assert "tournaments" not in [s["id"] for s in c["stats"]]
    t = client.post("/api/reports/spot", json={**base, "session_type": "tournament"}).json()
    assert t["total_hands"] == tour and t["hands"] == tour
    stats = {s["id"]: s for s in t["stats"]}
    # page 0 of a tournament target: the tournament summary recipe (no rake, no money)
    assert [s["id"] for s in t["stats"] if s["group"] == "headline1"] == [
        "tournaments", "abi", "hands"]
    assert "rake" not in stats and "rake_bb100" not in stats
    assert stats["tournaments"]["value"] == n_t
    # ChipEV/T has no unit in Hand2Note (the Ag. rule), the money stats are in chips
    assert stats["chipev_t"]["format"] == "ratio"
    # ChipEV/T = chips won EV / tournaments
    won_ev = sum(r[0] for r in db.execute(
        "SELECT COALESCE(hp.all_in_ev_bb, hp.won_bb, 0)::DOUBLE * h.bb_amount::DOUBLE "
        "FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = "
        "hp.workspace_id JOIN players p ON p.id = hp.player_id WHERE p.username = 'Hero' "
        "AND hp.is_tournament AND COALESCE(hp.h2n_valid, TRUE)").fetchall())
    assert stats["chipev_t"]["value"] == pytest.approx(won_ev / n_t)


def test_reports_split_tournament_columns(client):
    body = {"workspace_id": 1, "chain": [], "type": "positions", "session_type": "tournament"}
    r = client.post("/api/reports/split", json=body).json()
    ids = [c["id"] for c in r["columns"]]
    assert "rake" not in ids and "rake_bb100" not in ids and "tournaments" not in ids
    won = next(c for c in r["columns"] if c["id"] == "won")
    assert won["format"] == "chips"
    assert sum(row["values"]["hands"] for row in r["rows"]) == r["total_hands"]


def test_sessions_per_session_type(client, db):
    cash, tour, n_t = _hero_counts(db)
    c = client.get("/api/sessions").json()
    assert c["session_type"] == "cash"
    assert sum(s["hands"] for s in c["sessions"]) == cash
    assert all(s["tournaments"] is None and s["chipev_t"] is None for s in c["sessions"])
    t = client.get("/api/sessions?session_type=tournament").json()
    assert t["session_type"] == "tournament"
    assert sum(s["hands"] for s in t["sessions"]) == tour
    assert all(s["tournaments"] >= 1 for s in t["sessions"])
    if t["summary"] is not None:
        assert t["summary"]["tournaments"] == n_t


def test_hand_list_and_graph_per_session_type(client, db):
    cash, tour, _ = _hero_counts(db)
    chain = json.dumps([])
    assert client.get(f"/api/hands?chain={chain}").json()["total"] == cash
    assert client.get(f"/api/hands?chain={chain}&session_type=tournament").json()["total"] == tour
    g = client.get(f"/api/reports/graph?chain={chain}&session_type=tournament").json()
    assert g["hands"] == tour


def test_player_dialog_lists_per_session_type(client):
    t = client.get("/api/players?min_hands=1&session_type=tournament").json()
    names = {p["username"] for p in t["players"]}
    assert {"p1aa", "Hero"} <= names
    c = client.get("/api/players?min_hands=1").json()
    assert "p1aa" not in {p["username"] for p in c["players"]}


# ── tournament stat recipes ───────────


def _cat(chain, session="tournament"):
    steps = CHAIN.validate_python(chain)
    from app.reports.split import chain_category
    return stat_sets.with_session(chain_category(steps), session, steps)


def test_cash_recipes_unchanged_by_the_session_field():
    for chain in ([], [{"k": "pos", "v": ["BTN"]}], [{"k": "row", "key": "V02"}]):
        steps = CHAIN.validate_python(chain)
        from app.reports.split import chain_category
        cat = chain_category(steps)
        assert stat_sets.recipe(cat) == stat_sets.recipe(stat_sets.with_session(cat, "cash",
                                                                                 steps))


def test_tournament_scope():
    # The tournaments scope: no main blind, position, action or hand value condition
    assert _cat([]).scope == "tournaments"
    assert _cat([{"k": "date", "from": "2024-01-01"}]).scope == "tournaments"
    for step in ({"k": "pos", "v": ["BTN"]}, {"k": "stakes", "v": ["125/250"]},
                 {"k": "row", "key": "V02"}, {"k": "next", "street": "preflop", "a": "raise"}):
        assert _cat([step]).scope == "hand_winnings"
    # A Results row keeps the category it follows: the
    # Tournaments recipe on a tournament page 0, hand winnings after an action step
    game = {"k": "game", "stakes": "125/250", "mode": "regular", "tsize": 6}
    assert _cat([game]).scope == "tournaments"
    assert stat_sets.recipe_ids(_cat([game]))[:3] == ["tournaments", "abi", "hands"]
    assert _cat([{"k": "pos", "v": ["BTN"]}, game]).scope == "hand_winnings"


def test_tournament_page0_recipe():
    ids = stat_sets.recipe_ids(_cat([]))
    assert ids[:3] == ["tournaments", "abi", "hands"]
    assert "chipev_t" in ids and "rake" not in ids and "won" not in ids


def test_tournament_hand_winnings_recipe_is_cash_without_rake():
    cash = stat_sets.recipe_ids(_cat([{"k": "pos", "v": ["BTN"]}], "cash"))
    tour = stat_sets.recipe_ids(_cat([{"k": "pos", "v": ["BTN"]}]))
    # Rakeback goes with them: a tournament's rakeback needs its fee (stat_sets docstring)
    assert tour == [i for i in cash if i not in ("rake", "rake_bb100", "rakeback")]


def test_tournament_session_recipe():
    cat = stat_sets.with_session(stat_sets.Category(kind="session"), "tournament", [])
    items = stat_sets.recipe(cat)
    assert [i for i, g in items if g == "headline1"] == ["tournaments", "duration", "hands"]
    ids = [i for i, _g in items]
    assert "chipev_t" in ids and "won" in ids and "rake" not in ids


def test_tournament_table_recipe_drops_rake():
    cash = stat_sets.recipe_ids(stat_sets.Category(kind="table"), "tables")
    tour = stat_sets.recipe_ids(stat_sets.with_session(stat_sets.Category(kind="table"),
                                                       "tournament", []), "tables")
    assert tour == [i for i in cash if i not in ("rake", "rake_bb100")]


def test_action_recipe_common_row_adds_chipev_t():
    chain = [{"k": "row", "key": "V02"}]
    cash = stat_sets.recipe_ids(_cat(chain, "cash"))
    tour = stat_sets.recipe_ids(_cat(chain))
    if "won_hand" in cash:
        assert tour[-1] == "chipev_t"


def test_chip_formats():
    d = stat_sets.stat_def("won")
    assert stat_sets.fmt_for(d, "cash") == "money"
    assert stat_sets.fmt_for(d, "tournament") == "chips"


def test_tournament_stakes_caption_has_no_cash_limit():
    # A tournament stakes label (chips, no currency symbol) is not a cash limit
    from app.reports.chain import is_chip_stakes, stakes_caption
    assert stakes_caption(250, "125/250") == "125/250"
    assert stakes_caption(0.10, "$0.05/$0.10") == "NL $10"
    assert stakes_caption(0.10, "€0.05/€0.10") == "NL $10"
    assert is_chip_stakes("12.5/25") and not is_chip_stakes("$1/$2") and not is_chip_stakes("")


# ── ABI and the Tournaments split ─────────────────────────────────────────


def _hero_buy_ins(db) -> tuple[list[int], list[float]]:
    """(the hero's tournament ids, their known header buy-ins) from the stored rows."""
    rows = db.execute(
        "SELECT DISTINCT h.tournament_id, t.buy_in FROM hand_players hp JOIN hands h "
        "ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id JOIN players p "
        "ON p.id = hp.player_id LEFT JOIN tournaments t ON t.workspace_id = h.workspace_id "
        "AND t.site_id = h.site_id AND t.tournament_id = h.tournament_id "
        "WHERE p.username = 'Hero' AND hp.is_tournament AND COALESCE(hp.h2n_valid, TRUE) "
        "ORDER BY 1").fetchall()
    return [int(t) for t, _b in rows], [float(b) for _t, b in rows if b is not None]


def test_abi_from_the_hand_headers(client, db):
    # Hand2Note's ABI: the buy-in with rake per tournament, from the hand headers
    # (not from summaries). A header without a buy-in (Weekly Tournament, Spin & Gold) is left out (we
    # differ: Hand2Note counts it as 0); a freeroll counts with 0.
    t = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [],
                                               "session_type": "tournament"}).json()
    stats = {s["id"]: s for s in t["stats"]}
    sample = [s["id"] for s in t["stats"] if s["group"] == "headline1"]
    assert sample == ["tournaments", "abi", "hands"]
    tids, known = _hero_buy_ins(db)
    assert len(known) < len(tids) and 0.0 in known
    assert stats["abi"]["value"] == pytest.approx(sum(known) / len(known))
    assert stats["abi"]["sample"] == len(known)
    assert stats["abi"]["format"] == "bb" and stats["abi"]["caption"] == "ABI"
    # no ABI on a cash target, nor on a tournament session page (Hand2Note's session list)
    c = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": []}).json()
    assert "abi" not in [s["id"] for s in c["stats"]]
    cat = stat_sets.with_session(stat_sets.Category(kind="session"), "tournament", [])
    assert "abi" not in stat_sets.recipe_ids(cat)


def _tournament_session(client) -> dict:
    t = client.get("/api/sessions?session_type=tournament").json()
    return max(t["sessions"], key=lambda s: s["tournaments"])


def test_tournaments_split_lists_every_tournament_of_the_session(client, db):
    # Hand2Note's tournament session page 0:
    # Hands, Tournaments, Players. Every tournament hand has a tournament result from import
    # so every imported tournament gets a row, sorted by id.
    s = _tournament_session(client)
    assert s["tournaments"] > 1
    body = {"workspace_id": 1, "chain": [s["filter"]], "type": "tournaments",
            "session_type": "tournament"}
    r = client.post("/api/reports/split", json=body).json()
    assert r["entry_header"] == "ID #"
    keys = [row["key"] for row in r["rows"]]
    assert len(keys) == s["tournaments"] and keys == sorted(keys, key=int)
    assert sum(row["values"]["hands"] for row in r["rows"]) == s["hands"]
    names = dict(db.execute("SELECT tournament_id, name FROM tournaments").fetchall())
    for row in r["rows"]:
        tid = int(row["key"])
        assert row["filter"]["k"] == "tourn" and row["filter"]["v"] == [tid]
        assert row["caption"].startswith(f"{tid} {names[tid]}")
    # Each tournament row compares performance next to the buy-in.
    ids = [c["id"] for c in r["columns"]]
    assert ids == ["hands", "abi", "chipev_t", "ev_bb100", "won_nsd_bb100", "threebet",
                   "ag", "wwsf", "wtsd", "wsd", "dispersion"]
    assert next(c for c in r["columns"] if c["id"] == "chipev_t")["format"] == "ratio"
    for row in r["rows"]:      # ("tournaments" stays as ChipEV/T's sample: 1 per row)
        assert "duration" not in row["values"] and row["values"]["tournaments"] == 1
    assert r["summary"]["hands"] == s["hands"]


def test_a_tournaments_row_opens_its_tournament(client):
    s = _tournament_session(client)
    base = {"workspace_id": 1, "session_type": "tournament"}
    r = client.post("/api/reports/split", json={**base, "chain": [s["filter"]],
                                                "type": "tournaments"}).json()
    row = max(r["rows"], key=lambda x: x["values"]["hands"])
    chain = [s["filter"], row["filter"]]
    # Opening a row adds tournament count and the full preflop group.
    page = client.post("/api/reports/spot", json={**base, "chain": chain,
                                                  "recipe": "tournament"}).json()
    items = [(x["id"], x["group"]) for x in page["stats"]]
    assert [i for i, g in items if g == "headline1"] == ["tournaments", "abi", "hands"]
    assert [i for i, g in items if g == "headline2"] == ["vpip", "pfr", "threebet"]
    assert [i for i, g in items if g == "headline3"] == ["chipev_t", "ev_bb100", "won_nsd_bb100"]
    assert [i for i, g in items if g == "grid"] == ["ag", "wwsf", "wtsd", "wsd", "dispersion"]
    assert "duration" not in dict(items) and "bonus" not in dict(items)
    stats = {x["id"]: x["value"] for x in page["stats"]}
    assert page["hands"] == row["values"]["hands"]
    assert stats["tournaments"] == 1
    assert stats["chipev_t"] == pytest.approx(row["values"]["chipev_t"])
    assert stats["abi"] == row["values"]["abi"]
    # the Reports page of the same chain (no named recipe) gets the same category
    spot = client.post("/api/reports/spot", json={**base, "chain": chain}).json()
    assert [x["id"] for x in spot["stats"] if x["group"] == "headline1"] == [
        "tournaments", "abi", "hands"]
    # the tournament page's Tables tab: the tournament's tables only
    t = client.post("/api/reports/split", json={**base, "chain": chain,
                                                "type": "tables"}).json()
    assert sum(x["values"]["hands"] for x in t["rows"]) == row["values"]["hands"]


def test_tourn_step_filters_by_tournament_id(client, db):
    tids, _ = _hero_buy_ins(db)
    chain = json.dumps([{"k": "tourn", "v": tids[:2]}])
    n = client.get(f"/api/hands?chain={chain}&session_type=tournament").json()["total"]
    want = db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND "
        "h.workspace_id = hp.workspace_id JOIN players p ON p.id = hp.player_id "
        "WHERE p.username = 'Hero' AND h.tournament_id IN (?, ?) "
        "AND COALESCE(hp.h2n_valid, TRUE)", tids[:2]).fetchone()[0]
    assert n == want
    with pytest.raises(Exception):
        CHAIN.validate_python([{"k": "tourn", "v": []}])


def test_tournaments_split_recipe_outside_a_session():
    assert stat_sets.recipe_ids(_cat([]), "tournaments") == [
        "hands", "abi", "chipev_t", "ev_bb100", "won_nsd_bb100", "threebet",
        "ag", "wwsf", "wtsd", "wsd", "dispersion"]
    # the tournament filter is a hand filter of its own (Default kind, no tournaments-scope
    # condition): after a session step the category is Default (two kinds combined)
    tourn = {"k": "tourn", "v": [1]}
    assert _cat([tourn]).scope == "tournaments"
    sess = {"k": "session", "start": "2024-01-01T00:00:00", "end": "2024-01-02T00:00:00"}
    cat = _cat([sess, tourn])
    assert cat.kind == "default" and cat.scope == "tournaments"
    assert stat_sets.recipe_ids(cat)[:5] == ["tournaments", "abi", "hands", "vpip", "pfr"]
    assert stat_sets.recipe_ids(_cat([sess]))[:3] == ["tournaments", "duration", "hands"]
    # report type Tournaments is a tournament summary report whatever the scope
    # a hand-winnings chain gets the same list
    pos = {"k": "pos", "v": ["BTN"]}
    assert stat_sets.recipe_ids(_cat([pos, tourn]), "tournaments") == stat_sets.recipe_ids(
        _cat([]), "tournaments")


def test_tournaments_split_of_a_spot_chain(client):
    # a spot chain (hands from the matcher, not SQL): rows keyed by the case hands' ids
    base = {"workspace_id": 1, "session_type": "tournament", "chain": [{"k": "row", "key": "V01"}]}
    page = client.post("/api/reports/spot", json=base).json()
    r = client.post("/api/reports/split", json={**base, "type": "tournaments"}).json()
    assert page["hands"] > 0
    assert sum(row["values"]["hands"] for row in r["rows"]) == page["hands"]
    assert all(row["filter"]["k"] == "tourn" for row in r["rows"])


def test_tournament_caption_states_the_buy_in_once():
    # The GG parser keeps a "Title $X ..." title's amount in the name (N0), so the caption
    # leaves the buy-in out when the name already says it (the test pins this; Hand2Note's caption
    # is the id alone, not checked against its output for this case)
    from app.reports.split import _tournament_caption as cap
    assert cap(7, "Bounty Hunters", 5.4, "USD") == "7 Bounty Hunters $5.40"
    assert cap(7, "Bounty Hunters $5 Special", 5.4, "USD") == "7 Bounty Hunters $5 Special"
    assert cap(7, "Big $1,050", 1050, "USD") == "7 Big $1,050"
    assert cap(7, "Daily $50 Hyper", 5, "USD") == "7 Daily $50 Hyper $5"
    assert cap(7, "Freeroll", 0, "USD") == "7 Freeroll"
    assert cap(7, None, None, None) == "7"


def test_tournaments_split_reads_the_tournament_of_the_hands_room(client, db):
    # `tournaments` is keyed by (workspace, site, id): another room's tournament with the same
    # id must not lend its name / buy-in to the row
    s = _tournament_session(client)
    body = {"workspace_id": 1, "chain": [s["filter"]], "type": "tournaments",
            "session_type": "tournament"}
    before = {r["key"]: r["caption"] for r in
              client.post("/api/reports/split", json=body).json()["rows"]}
    tid = int(next(iter(before)))
    cols = [r[0] for r in db.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'tournaments'"
        ).fetchall()]
    row = dict(zip(cols, db.execute(
        "SELECT * FROM tournaments WHERE workspace_id = 1 AND tournament_id = ?", [tid]
        ).fetchone()))
    row.update(site_id=row["site_id"] + 100, name="ZZZ Other Room", buy_in=999)
    if db.execute("SELECT COUNT(*) FROM sites WHERE id = ?", [row["site_id"]]).fetchone()[0] == 0:
        db.execute("INSERT INTO sites (id, name, code) VALUES (?, 'Other', 'other')",
                   [row["site_id"]])
    db.execute(f"INSERT INTO tournaments ({', '.join(row)}) VALUES "
               f"({', '.join('?' for _ in row)})", list(row.values()))
    chain_mod.clear_cache()
    after = {r["key"]: r["caption"] for r in
             client.post("/api/reports/split", json=body).json()["rows"]}
    assert after == before


def test_refused_hands_are_not_counted_as_the_reports_do_not_read_them(client, db):
    before = client.get("/api/session-types").json()["cash_hands"]
    db.execute("UPDATE hand_players SET h2n_valid = FALSE WHERE hand_id = (SELECT MIN(hp.hand_id) "
               "FROM hand_players hp JOIN players p ON p.id = hp.player_id "
               "WHERE p.username = 'Hero' AND hp.is_tournament IS NOT TRUE)")
    assert client.get("/api/session-types").json()["cash_hands"] == before - 1
