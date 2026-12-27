"""Reports: the all-in step (Hand2Note's All-in Preflop / Flop / Turn / River filters) with its
all-in comparison recipe, and the Flop / Turn / River Hand split reports, on the 20k bench
hands (tests/bench_dbs.py) plus synthetic checks of hand_players.h2n_allin_street.

Rules tested here
- a hand passes an all-in filter when the player's first action that left at most 1.5 bb of
  the effective stack behind was on that street;
- an all-in page compares outcomes in big blinds and table units (REPORT-COLUMNS.md).
  Next Actions builds no rows under it.
- Flop / Turn / River Hand: a row per hand-value category of the street (rows with no hand
  dropped), each row's Opp-s to hit = the page's hands with a value on that street, the
  hand-value stat set.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.h2n import compute_h2n
from app.hand_value import STREET_CATEGORIES
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers import pokerstars
from app.reports import chain as chain_mod
from app.reports import stat_sets

RESULTS = ["won_bb", "won_ev_bb", "won", "won_ev", "ev_diff"]
ALLIN_RECIPE = ["hands", "won_hand", *RESULTS, "dispersion", "wtsd", "wsd", "hits1000"]
HV_RECIPE = ["hands", "opps", "stat_value", *RESULTS, "dispersion", "wwsf", "wtsd", "wsd", "hits1000"]


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("flushed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


@pytest.fixture(scope="module")
def hero_id(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def _post(client, path: str, chain: list, **extra) -> dict:
    r = client.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def _hero_count(bench_db, hero_id, where: str) -> int:
    return bench_db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        f"AND h.workspace_id = hp.workspace_id WHERE hp.player_id = ? AND hp.h2n_valid "
        f"AND {where}", [hero_id]).fetchone()[0]


# ── h2n_allin_street ─────────────────────────────────────────────────────

_PS_HEAD = ("PokerStars Hand #200000000901:  Hold'em No Limit ($0.05/$0.10 USD) - "
            "2020/01/01 12:00:00 ET\nTable 'T' 6-max Seat #1 is the button\n")


def _ps(seats: str, body: str):
    return pokerstars.parse_hand_history(_PS_HEAD + seats + body)


def _streets(parsed) -> dict[str, int | None]:
    cols = compute_h2n(parsed, use_cache=False)
    return {u: c["h2n_allin_street"] for u, c in cols.items()}


def test_allin_street_is_the_first_almost_allin_action():
    seats = ("Seat 1: Btn ($10 in chips)\nSeat 2: Sb ($10 in chips)\n"
             "Seat 3: Bb ($2.20 in chips)\n")
    # Bb's flop bet leaves 0.15 behind (<= 1.5 bb): almost all-in on the flop although the
    # site does not mark it all-in. Btn keeps 7.85 of his own, but the effective stack is the
    # one he plays against (Bb's): his call of the flop bet leaves 0.15 effective behind, so he
    # is almost all-in on the flop too.
    body = """Sb: posts small blind $0.05
Bb: posts big blind $0.10
*** HOLE CARDS ***
Btn: calls $0.10
Sb: folds
Bb: checks
*** FLOP *** [2c 7d 9h]
Bb: bets $1.95
Btn: calls $1.95
*** TURN *** [2c 7d 9h] [Ts]
Bb: checks
Btn: checks
*** RIVER *** [2c 7d 9h Ts] [Kd]
Bb: checks
Btn: checks
*** SHOW DOWN ***
Bb: shows [As Ad] (a pair of Aces)
Btn: mucks hand
Bb collected $4.15 from pot
*** SUMMARY ***
Total pot $4.15 | Rake $0
Board [2c 7d 9h Ts Kd]
Seat 1: Btn (button) mucked
Seat 2: Sb (small blind) folded before Flop
Seat 3: Bb (big blind) showed [As Ad] and won ($4.15)
"""
    st = _streets(_ps(seats, body))
    assert st["Bb"] == 1 and st["Btn"] == 1
    assert st["Sb"] is None          # folded preflop with 9.95 effective behind


def test_allin_street_counts_a_short_fold_and_stops_at_the_first():
    # Bb has 0.14 behind after posting: his preflop fold already leaves <= 1.5 bb (any action
    # type counts, as in Hand2Note, where every action can mark the all-in street)
    seats = ("Seat 1: Btn ($10 in chips)\nSeat 2: Sb ($10 in chips)\n"
             "Seat 3: Bb ($0.24 in chips)\n")
    body = """Sb: posts small blind $0.05
Bb: posts big blind $0.10
*** HOLE CARDS ***
Btn: raises $0.20 to $0.30
Sb: folds
Bb: folds
Uncalled bet ($0.20) returned to Btn
Btn collected $0.25 from pot
*** SUMMARY ***
Total pot $0.25 | Rake $0
Seat 1: Btn (button) collected ($0.25)
Seat 2: Sb (small blind) folded before Flop
Seat 3: Bb (big blind) folded before Flop
"""
    st = _streets(_ps(seats, body))
    assert st["Bb"] == 0
    assert st["Btn"] is None and st["Sb"] is None


def test_allin_street_all_in_on_the_blind_post():
    # Bb is all-in on his post and never acts: Hand2Note already counts
    # him almost all-in preflop (effective stack left after the posted blinds <= 1.5 bb)
    seats = ("Seat 1: Btn ($10 in chips)\nSeat 2: Sb ($10 in chips)\n"
             "Seat 3: Bb ($0.08 in chips)\n")
    body = """Sb: posts small blind $0.05
Bb: posts big blind $0.08 and is all-in
*** HOLE CARDS ***
Btn: folds
Sb: calls $0.03
*** FLOP *** [2c 7d 9h]
*** TURN *** [2c 7d 9h] [Ts]
*** RIVER *** [2c 7d 9h Ts] [Kd]
*** SHOW DOWN ***
Sb: shows [As Ad] (a pair of Aces)
Bb: shows [3c 4d] (high card King)
Sb collected $0.16 from pot
*** SUMMARY ***
Total pot $0.16 | Rake $0
Board [2c 7d 9h Ts Kd]
Seat 1: Btn (button) folded before Flop (didn't bet)
Seat 2: Sb (small blind) showed [As Ad] and won ($0.16)
Seat 3: Bb (big blind) showed [3c 4d] and lost
"""
    st = _streets(_ps(seats, body))
    assert st["Bb"] == 0
    # Sb's call leaves 0 effective behind (Bb has nothing more): all-in preflop on the action
    assert st["Sb"] == 0
    assert st["Btn"] is None


def test_allin_street_short_big_blind_in_a_walk():
    # Bb keeps 0.12 (1.2 bb) after posting; everyone folds to him, so he has no action at all,
    # but his effective stack after the posts is <= 1.5 bb: all-in preflop for Hand2Note
    seats = ("Seat 1: Btn ($10 in chips)\nSeat 2: Sb ($10 in chips)\n"
             "Seat 3: Bb ($0.22 in chips)\n")
    body = """Sb: posts small blind $0.05
Bb: posts big blind $0.10
*** HOLE CARDS ***
Btn: folds
Sb: folds
Uncalled bet ($0.05) returned to Bb
Bb collected $0.10 from pot
*** SUMMARY ***
Total pot $0.10 | Rake $0
Seat 1: Btn (button) folded before Flop (didn't bet)
Seat 2: Sb (small blind) folded before Flop
Seat 3: Bb (big blind) collected ($0.10)
"""
    st = _streets(_ps(seats, body))
    assert st["Bb"] == 0
    assert st["Btn"] is None and st["Sb"] is None


def test_allin_street_start_uses_the_effective_stack():
    # Every other stack is short, so a deep big blind is effectively almost all-in from the
    # start too: the effective stack is the smaller of his and the biggest other one
    seats = "Seat 1: Sb ($0.20 in chips)\nSeat 2: Bb ($10 in chips)\n"
    body = """Sb: posts small blind $0.05
Bb: posts big blind $0.10
*** HOLE CARDS ***
Sb: folds
Uncalled bet ($0.05) returned to Bb
Bb collected $0.10 from pot
*** SUMMARY ***
Total pot $0.10 | Rake $0
Seat 1: Sb (button) (small blind) folded before Flop
Seat 2: Bb (big blind) collected ($0.10)
"""
    st = _streets(_ps(seats, body))
    # min(10, 0.20) - 0.10 posted = 0.10 behind (1 bb)
    assert st["Bb"] == 0
    assert st["Sb"] == 0     # 0.20 - 0.05 = 0.15 behind (1.5 bb, the limit included)


# ── the all-in step ──────────────────────────────────────────────────────


@pytest.mark.parametrize("street, idx", [("preflop", 0), ("flop", 1), ("turn", 2),
                                         ("river", 3)])
def test_allin_step_narrows_to_the_almost_allin_street(client, bench_db, hero_id, street, idx):
    want = _hero_count(bench_db, hero_id, f"hp.h2n_allin_street = {idx}")
    d = _post(client, "spot", [{"k": "allin", "street": street}])
    assert d["hands"] == want
    assert d["kind"] == "allin"
    assert [s["id"] for s in d["stats"]] == ALLIN_RECIPE
    groups = [s["group"] for s in d["stats"]]
    assert groups == ["headline1"] * 2 + ["headline2"] * 2 + ["headline3"] * 3 + ["grid"] * 4


def test_bench_has_allin_hands_on_every_street(bench_db, hero_id):
    for idx in range(4):
        assert _hero_count(bench_db, hero_id, f"hp.h2n_allin_street = {idx}") > 0


def test_allin_values_are_the_hand_sets(client, bench_db, hero_id):
    d = _post(client, "spot", [{"k": "allin", "street": "preflop"}])
    v = {s["id"]: s["value"] for s in d["stats"]}
    (won,) = bench_db.execute(
        "SELECT SUM(COALESCE(hp.won_chips, hp.won, 0)) FROM hand_players hp "
        "WHERE hp.player_id = ? AND hp.h2n_valid AND hp.h2n_allin_street = 0",
        [hero_id]).fetchone()
    assert v["won"] == pytest.approx(float(won), abs=0.01)
    assert v["ev_diff"] == pytest.approx(v["won"] - v["won_ev"])
    # every hand on the page passed its all-in filter: the Hits per 1000
    # base is the page's hands
    assert v["hits1000"] == pytest.approx(1000.0)


def test_allin_kind_with_hand_start_filters_only(client):
    pos = [{"k": "pos", "v": ["BTN"]}, {"k": "allin", "street": "flop"}]
    assert _post(client, "spot", pos)["kind"] == "allin"
    # a later page with an action step: the all-in step only filters (no page boundaries
    # in our chain, see stat_sets.category)
    row = [{"k": "allin", "street": "preflop"}, {"k": "row", "key": "P01"}]
    d = _post(client, "spot", row)
    assert d["kind"] != "allin"


def test_next_actions_split_is_empty_under_an_allin_filter(client):
    d = _post(client, "split", [{"k": "allin", "street": "flop"}], type="next_actions")
    assert d["rows"] == [] and d["summary"] is None
    # Faced Next still builds (Hand2Note only skips Next Actions)
    assert _post(client, "split", [{"k": "allin", "street": "preflop"}],
                 type="faced_next")["type"] == "faced_next"


def test_allin_step_validation(client):
    r = client.post("/api/reports/spot", json={"workspace_id": 1,
                                               "chain": [{"k": "allin", "street": "showdown"}]})
    assert r.status_code == 422


def test_allin_recipe_and_tournament_chipev():
    cat = stat_sets.category([chain_mod.CHAIN.validate_python(
        [{"k": "allin", "street": "turn"}])[0]], lambda _p: None)
    assert cat.kind == "allin" and cat.street == 2 and not cat.at_start
    assert stat_sets.recipe_ids(cat) == ALLIN_RECIPE
    t = stat_sets.with_session(cat, "tournament", [])
    expected = ALLIN_RECIPE.copy()
    expected.insert(expected.index("ev_diff") + 1, "chipev_t")
    assert stat_sets.recipe_ids(t) == expected
    # an all-in flag is an action filter: hand winnings scope
    steps = chain_mod.CHAIN.validate_python([{"k": "allin", "street": "turn"}])
    assert stat_sets.tournament_scope(steps) == "hand_winnings"
    assert not stat_sets.uses_default_stats(cat)


# ── Flop / Turn / River Hand ─────────────────────────────────────────────


@pytest.mark.parametrize("typ, street", [("flop_hand", "flop"), ("turn_hand", "turn"),
                                         ("river_hand", "river")])
def test_hand_value_split(client, bench_db, hero_id, typ, street):
    d = _post(client, "split", [], type=typ)
    assert d["entry_header"] == {"flop": "Flop Hand", "turn": "Turn Hand",
                                 "river": "River Hand"}[street]
    assert [c["id"] for c in d["columns"]] == HV_RECIPE
    known = _hero_count(bench_db, hero_id, f"hp.hv_{street} IS NOT NULL")
    assert known > 0
    rows = d["rows"]
    # a hand is in the row of each category one of its boards has; no Other row
    entries = bench_db.execute(
        f"SELECT SUM(bit_count(hp.hvm_{street} & 32767)) FROM hand_players hp "
        "WHERE hp.player_id = ? AND hp.h2n_valid", [hero_id]).fetchone()[0]
    assert sum(r["values"]["hands"] for r in rows) == entries
    assert all(r["values"]["hands"] > 0 for r in rows)
    # every row's Opp-s to hit: the page's hands that saw the street with known cards
    # (a hand value there, or went to showdown)
    sample = _hero_count(bench_db, hero_id, f"(hp.hv_{street} IS NOT NULL OR "
                         "(hp.went_to_showdown AND hp.card1 IS NOT NULL))")
    assert {r["values"]["opps"] for r in rows} == {sample}
    # rows follow the category list
    keys = [r["key"] for r in rows]
    assert "other" not in keys
    assert keys == [c.key for c in STREET_CATEGORIES[street] if c.key in keys]
    # a row opens the page with its numbers
    top = max(rows, key=lambda r: r["values"]["hands"])
    assert top["filter"]["k"] == "hv" and top["filter"]["street"] == street
    page = _post(client, "spot", [top["filter"]])
    assert page["kind"] == "hand_value"
    pv = {s["id"]: s["value"] for s in page["stats"]}
    assert pv["hands"] == top["values"]["hands"]
    assert pv["opps"] == top["values"]["opps"]
    assert pv["stat_value"] == pytest.approx(100 * pv["hands"] / sample)
    for key in ("stat_value", *RESULTS):
        assert top["values"][key] == pytest.approx(pv[key])


def test_hand_split_after_a_later_action_hit_has_no_hand_value_recipe(client):
    # a river page (3rd barrel): a flop hand value is earlier than the measured action, so the
    # rows keep the action's recipe (not checked against Hand2Note's output: the hand-value kind only when its street
    # start is the later or the same moment; H2N-COMPATIBLE-STATS.md 10.1)
    d = _post(client, "split", [{"k": "row", "key": "C03"}], type="flop_hand")
    ids = [c["id"] for c in d["columns"]]
    assert ids != HV_RECIPE and "stat_value" in ids
