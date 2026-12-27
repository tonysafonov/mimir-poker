"""POST /api/money/months (app/money_ledger.py, contract frontend/src/lib/money/types.ts) and
the payout fields of Configuration › Bonuses (app/config_sections.BonusEntry).

Mimir Poker's own screen (Results › Rake and rakeback, Results › Months): the numbers must
agree with the Results answer (the graph over the same chain), keep to the target's session
type, and the payout fields must leave the Bonus stat as it was for the same day and amount.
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
from app.reports import responses

FIX = Path(__file__).parent / "fixtures"
CASH = [FIX / "ggpoker" / f"{n}.txt" for n in ("sample", "h2n_parity_r1", "split_pot")]


def _client(db, monkeypatch, files):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    responses.clear_cache()
    _process_hands(db, [f.read_text(encoding="utf-8-sig") for f in files], 1)
    chain_mod.clear_cache()
    responses.clear_cache()
    return TestClient(app)


@pytest.fixture
def client(db, monkeypatch):
    yield _client(db, monkeypatch, CASH)
    chain_mod.clear_cache()
    responses.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _months(client, **body) -> dict:
    r = client.post("/api/money/months", json={"workspace_id": 1, "chain": [], **body})
    assert r.status_code == 200, r.text
    return r.json()


def _sum(rows, key):
    return sum(r[key] for r in rows)


def _hero(db) -> int:
    return db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1").fetchone()[0]


def test_months_add_up_to_the_results_answer(client):
    d = _months(client)
    g = client.get("/api/reports/graph", params={"workspace_id": 1, "chain": "[]"}).json()
    last = g["points"][-1]
    assert _sum(d["rows"], "hands") == g["hands"]
    assert _sum(d["rows"], "won") == pytest.approx(last["cumulative_usd"], abs=1e-6)
    assert _sum(d["rows"], "rake") == pytest.approx(last["cumulative_rake_usd"], abs=1e-6)
    assert _sum(d["rows"], "jackpot") == pytest.approx(last["cumulative_jackpot_usd"], abs=1e-6)
    assert d["hero"] is True
    assert [(a["room"], a["username"], a["hero"]) for a in d["accounts"]] == [("GG", "Hero", True)]
    assert all(r["currency"] == "USD" and len(r["month"]) == 7 for r in d["rows"])


def test_a_chain_narrows_the_rows(client):
    every = _months(client)
    month = every["rows"][0]["month"]
    y, m = (int(x) for x in month.split("-"))
    one = _months(client, chain=[{"k": "month", "v": [m], "year": y}])
    assert {r["month"] for r in one["rows"]} == {month}
    none = _months(client, chain=[{"k": "date", "from": "1999-01-01", "to": "1999-01-02"}])
    assert none["rows"] == [] and none["accounts"] == [] and none["hero"] is False


def test_another_player_is_not_the_hero(client, db):
    other = db.execute(
        "SELECT p.id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY p.id ORDER BY COUNT(*) DESC, p.id LIMIT 1"
    ).fetchone()[0]
    d = _months(client, player_id=other)
    assert d["rows"] and d["hero"] is False
    assert all(not a["hero"] for a in d["accounts"])


def test_cash_drop_facts(client, db):
    hero = _hero(db)
    rows = db.execute(
        "SELECT h.id, hp.won, h.table_size FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "WHERE hp.player_id = ? ORDER BY h.id", [hero]).fetchall()
    won = [r for r in rows if r[1] > 0][:2]
    lost = [r for r in rows if r[1] <= 0][:1]
    assert len(won) == 2 and len(lost) == 1
    for (hid, _w, _ts), drop in zip(won + lost, (1.0, 2.0, 4.0)):
        db.execute("UPDATE hands SET cash_drop_received = ? WHERE id = ?", [drop, hid])
    chain_mod.clear_cache()
    responses.clear_cache()
    d = _months(client)
    assert _sum(d["rows"], "drop_pots") == 3
    assert _sum(d["rows"], "drop_won_pots") == 2
    assert _sum(d["rows"], "drop_won") == pytest.approx(3.0)
    share = sum(drop / ts for (_h, _w, ts), drop in zip(won + lost, (1.0, 2.0, 4.0)))
    assert _sum(d["rows"], "drop_share") == pytest.approx(share)


def test_euro_stakes_are_euros(db, monkeypatch):
    c = _client(db, monkeypatch, [FIX / "winamax" / "limit_nl25_eur.txt"])
    pid = db.execute("SELECT hp.player_id FROM hand_players hp LIMIT 1").fetchone()[0]
    d = _months(c, player_id=pid)
    assert d["rows"] and {r["currency"] for r in d["rows"]} == {"EUR"}
    assert {r["room"] for r in d["rows"]} == {"WMX"}
    reset_import_cache()


def test_tournament_hands_stay_apart(db, monkeypatch):
    c = _client(db, monkeypatch, CASH)
    cash = _months(c)
    _process_hands(db, [(FIX / "ggpoker" / "tournament_basic.txt").read_text()], 1)
    chain_mod.clear_cache()
    responses.clear_cache()
    assert _months(c) == cash
    reset_import_cache()


def test_tournament_query_is_refused(db, monkeypatch):
    """The money rows are cash only: a tournament query is a 422, not rows of 0 in dollars."""
    c = _client(db, monkeypatch, CASH)
    _process_hands(db, [(FIX / "ggpoker" / "tournament_basic.txt").read_text()], 1)
    chain_mod.clear_cache()
    responses.clear_cache()
    r = c.post("/api/money/months",
               json={"workspace_id": 1, "chain": [], "session_type": "tournament"})
    assert r.status_code == 422, r.text
    assert "cash" in r.json()["detail"].lower()
    assert _months(c, session_type="cash")["rows"]
    reset_import_cache()


# ── payout fields of the bonuses section ────────────────────────────────────────────────


OLD = {"id": 1, "room": "GG", "username": "Hero", "date": "2024-01-15", "amount": 10.0,
       "currency": "USD", "description": "Bonus"}


def test_an_old_bonus_is_stored_as_before(client):
    saved = client.put("/api/config/bonuses", json={"bonuses": [OLD]})
    assert saved.status_code == 200, saved.text
    assert saved.json()["value"]["bonuses"] == [OLD]


def test_payout_fields_are_checked(client):
    def put(**extra):
        return client.put("/api/config/bonuses", json={"bonuses": [{**OLD, **extra}]})
    ok = put(kind="rakeback", for_month="2024-01", game="both")
    assert ok.status_code == 200, ok.text
    assert ok.json()["value"]["bonuses"][0] == {**OLD, "kind": "rakeback",
                                                "for_month": "2024-01", "game": "both"}
    for bad in ({"kind": "jackpot"}, {"for_month": "2024-13"}, {"for_month": "2024-1"},
                {"game": "sng"}):
        assert put(**bad).status_code == 422, bad
    # the description stays required: the form stores a generated one
    assert put(description="", kind="rakeback").status_code == 422


def test_a_payout_counts_in_the_bonus_stat_as_an_old_bonus(client, db):
    hero = _hero(db)
    first = db.execute(
        "SELECT MIN(h.played_at) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)", [hero]).fetchone()[0].date().isoformat()

    def bonus_stat(entry):
        assert client.put("/api/config/bonuses", json={"bonuses": [entry]}).status_code == 200
        r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": []}).json()
        return {s["id"]: s["value"] for s in r["stats"]}["bonus"]

    old = bonus_stat({**OLD, "date": first, "amount": 12.5})
    new = bonus_stat({**OLD, "date": first, "amount": 12.5, "kind": "rakeback",
                      "for_month": first[:7], "game": "cash", "description": "Rakeback, Jan 2024"})
    assert old == new == pytest.approx(12.5)


# ── Results' Format breakdown (split type `format`) ─────────────────────────────────────


def test_format_split_rows_open_their_hands(client, db):
    d = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [], "type": "format"})
    assert d.status_code == 200, d.text
    rows = d.json()["rows"]
    total = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": []}).json()["hands"]
    assert rows and sum(r["values"]["hands"] for r in rows) == total
    assert {r["key"] for r in rows} <= {"fast", "regular"}
    for r in rows:
        assert r["filter"]["k"] == "mode" and r["filter"]["v"] == r["key"]
        page = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [r["filter"]]}).json()
        assert page["hands"] == r["values"]["hands"]


# ── Rake and jackpot fee on the split rows (SplitRow.money, Results' Rake columns) ──────


@pytest.mark.parametrize("typ", ["results", "format", "rooms", "month", "year", "hour_of_day"])
def test_split_rows_carry_rake_and_jackpot_fee(client, typ):
    g = client.get("/api/reports/graph", params={"workspace_id": 1, "chain": "[]"}).json()["points"][-1]
    rows = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [], "type": typ}).json()["rows"]
    assert rows and all("money" in r for r in rows)
    assert sum(r["money"]["rake"] for r in rows) == pytest.approx(g["cumulative_rake_usd"], abs=1e-6)
    assert sum(r["money"]["jackpot"] for r in rows) == pytest.approx(g["cumulative_jackpot_usd"], abs=1e-6)
    assert sum(r["money"]["rake_bb"] for r in rows) == pytest.approx(g["cumulative_rake_bb"], abs=1e-3)


def test_split_money_on_a_spot_chain(client, db):
    chain = [{"k": "row", "key": "P07"}]
    rows = client.post("/api/reports/split", json={"workspace_id": 1, "chain": chain, "type": "rooms"}).json()["rows"]
    g = client.get("/api/reports/graph", params={"workspace_id": 1, "chain": json.dumps(chain)}).json()
    assert sum(r["values"]["hands"] for r in rows) == g["hands"]
    if g["hands"]:
        last = g["points"][-1]
        assert sum(r["money"]["rake"] for r in rows) == pytest.approx(last["cumulative_rake_usd"], abs=1e-6)


# ── GET /api/money/hero: the Money tab (every hero account, cash, no filter) ────────────


def test_hero_money_reads_every_hero_account(client, db):
    hero = _months(client)
    d = client.get("/api/money/hero", params={"workspace_id": 1}).json()
    assert d["hero"] is True
    assert _sum(d["rows"], "won") == pytest.approx(_sum(hero["rows"], "won"))
    other = db.execute(
        "SELECT p.id, p.username FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY p.id, p.username ORDER BY COUNT(*) DESC, p.id LIMIT 1"
    ).fetchone()
    db.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) VALUES (1, 1, ?, 'manual')", [other[1]])
    from app.heroes import invalidate_hero_cache
    invalidate_hero_cache()
    both = client.get("/api/money/hero", params={"workspace_id": 1}).json()
    assert {a["username"] for a in both["accounts"]} == {"Hero", other[1]}
    assert all(a["hero"] for a in both["accounts"])


def test_hero_money_without_hero_accounts(client, db):
    db.execute("DELETE FROM hero_accounts")
    from app.heroes import invalidate_hero_cache
    invalidate_hero_cache()
    d = client.get("/api/money/hero", params={"workspace_id": 2}).json()
    assert d == {"rows": [], "accounts": [], "hero": False}
