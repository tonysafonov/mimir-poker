"""Action Profit in the Reports range tabs and its base (Hand2Note behaviour).

The rules (as Hand2Note 4.1 shows them):
- Action Profit of a measured action = the player's all-in-EV result + his investment in the hand
  before the action; that investment starts at everything he posted before the deal: antes
  and every blind, dead ones included. A fold scores 0.
- Preflop Range "Show Action Profit, bb/hand": per cell the summed profit / hands; a villain's
  measured action is scored by the hero's next own action after it, on any later street.
- Hand Strength: per category the summed profit (shown / hands), Known Hands, Weak % =
  100 x weak hands / Known Hands; the column only when some category's profit is non-zero;
  every postflop street at once; the page opens on its hit street (preflop -> flop).

Hands are GGPoker histories from `hh()` (blinds $0.5/$1, so money = big blinds).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.h2n.first import committed_bb
from app.h2n.sequence import build_sequence
from app.hand_value import STREET_CATEGORIES
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.reports.spots import next_own_ap
from tests.test_general_popup import OPEN, SIX, _cbet_hands, _detail
from tests.test_h2n_matcher import hh


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    yield TestClient(app)


def _post(client, path: str, chain: list) -> dict:
    r = client.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain})
    assert r.status_code == 200, r.text
    return r.json()


def _with_antes(text: str, names: list[str], ante: float = 0.1, extra: str = "") -> str:
    """The history with an ante line per player (and `extra` lines) after the blind posts."""
    lines = "".join(f"{n}: posts the ante ${ante}\n" for n in names) + extra
    return text.replace("*** HOLE CARDS ***", lines + "*** HOLE CARDS ***", 1)


# ── the Action Profit base: antes and dead blinds included ──


def test_investment_before_the_action_includes_antes_and_dead_blinds():
    order = ["U", "S", "Hero"]          # U button, S small blind, Hero big blind
    text = hh(order, "U R3, S F, Hero C", collected={"U": 6.8})
    # U also posts a dead small blind (a second small-blind post: dead money)
    text = _with_antes(text, order, extra="U: posts small blind $0.5\n")
    seq = build_sequence(parse_hand_history(text))
    hero, u = seq.index["Hero"], seq.index["U"]
    assert seq.dead[hero] == pytest.approx(0.1) and seq.dead[u] == pytest.approx(0.6)
    raise_u = next(a for a in seq.streets[0] if a.actor == u)
    call_hero = next(a for a in seq.streets[0] if a.actor == hero)
    # Hero: big blind 1 + ante 0.1 before his call; U: ante + dead small blind before the raise
    assert committed_bb(seq, hero, (0, call_hero.idx)) == pytest.approx(1.1)
    assert committed_bb(seq, u, (0, raise_u.idx)) == pytest.approx(0.6)


def test_investment_without_antes_is_the_posted_blind():
    seq = build_sequence(parse_hand_history(hh(["U", "S", "Hero"], "U R3, S F, Hero C")))
    hero = seq.index["Hero"]
    call = next(a for a in seq.streets[0] if a.actor == hero)
    assert seq.dead == [0.0, 0.0, 0.0]
    assert committed_bb(seq, hero, (0, call.idx)) == pytest.approx(1.0)


def test_next_own_action_profit_crosses_streets_and_scores_a_fold_as_zero():
    # Hero c-bets, B calls; turn: B leads, Hero calls; river checked; Hero loses 12.5
    text = hh(["Hero", "S", "B", "U", "M", "C"],
              "U F, M F, C F, Hero R2.5, S F, B C | B X, Hero B4, B C | B B6, Hero C | B X, Hero X",
              cards={"Hero": "AhKd", "B": "9c9h"}, shows=("Hero", "B"), collected={"B": 25.5})
    seq = build_sequence(parse_hand_history(text))
    hero, b = seq.index["Hero"], seq.index["B"]
    call_flop = [a for a in seq.streets[1] if a.actor == b][-1]     # B X, Hero B4, B C
    # after B's flop call the hero's next action is his turn call: -12.5 + 6.5 put in before it
    assert next_own_ap(seq, hero, (1, call_flop.idx), -12.5, 1.0) == pytest.approx(-6.0)
    # after the hero's last action there is none: 0
    last = seq.streets[3][-1]
    assert next_own_ap(seq, hero, (3, last.idx), -12.5, 1.0) == 0.0


# ── Reports Preflop Range / Hand Strength ──


def _insert_cbets(db):
    for t in _cbet_hands():
        insert_parsed_hand(db, parse_hand_history(t))


C01 = [{"k": "row", "key": "C01"}]
P01 = [{"k": "row", "key": "P01"}]


def test_preflop_range_action_profit_per_cell(client, db):
    _insert_cbets(db)
    cells = {c["cls"]: c for c in _post(client, "preflop-range", P01)["cells"]}
    # Hero raises first in on the button (nothing put in before): profit = result
    assert cells["KQo"]["ap_bb"] == pytest.approx(-6.5)
    assert cells["99"]["ap_bb"] == pytest.approx(7.0)
    assert cells["AKo"]["ap_bb"] == pytest.approx(-12.5)
    assert cells["76s"]["ap_bb"] == pytest.approx(3.0)
    assert cells["JTs"]["ap_bb"] == pytest.approx(-2.5)
    assert cells["AA"]["hands"] == 0 and cells["AA"]["ap_bb"] == 0.0


def test_preflop_range_villain_hit_scores_the_heros_next_action(client, db):
    _insert_cbets(db)
    chain = [*C01, {"k": "faced", "street": "flop", "a": "one_call"}]
    cells = {c["cls"]: c for c in _post(client, "preflop-range", chain)["cells"] if c["hands"]}
    # hand 2: turn check (put in 6.5, won 7) -> 13.5; hand 3: turn call (6.5, lost 12.5) -> -6
    assert cells["99"]["ap_bb"] == pytest.approx(13.5)
    assert cells["AKo"]["ap_bb"] == pytest.approx(-6.0)
    assert set(cells) == {"99", "AKo"}


def test_hand_start_page_has_no_action_profit(client, db):
    _insert_cbets(db)
    d = _post(client, "preflop-range", [])
    assert d["total"] == 5 and all(c["ap_bb"] == 0.0 for c in d["cells"])
    hs = _post(client, "hand-strength", [])
    assert hs["street"] == "flop"
    assert not any(s["show_ap"] for s in hs["streets"])


def _cat(street: str, key: str) -> int:
    return next(i for i, c in enumerate(STREET_CATEGORIES[street]) if c.key == key)


def test_hand_strength_rows_known_weak_and_action_profit(client, db):
    _insert_cbets(db)
    d = _post(client, "hand-strength", C01)
    assert d["street"] == "flop"
    flop = d["streets"][0]
    rows = {r["key"]: r for r in flop["rows"]}
    assert flop["known"] == 4 == sum(r["hands"] for r in flop["rows"])
    # the c-bet's profit: result + 2.5 put in preflop
    by_hands = {r["key"]: r["ap_bb"] for r in flop["rows"] if r["hands"]}
    assert sorted(by_hands.values()) == pytest.approx([-10.0, -4.0, 5.5, 9.5])
    assert sum(by_hands.values()) == pytest.approx(1.0)
    assert flop["show_ap"] is True
    # Weak = weak-flagged hands / Known Hands
    weak = sum(r["hands"] for r in flop["rows"] if r["weak"])
    assert flop["weak"] == weak and flop["weak_pct"] == pytest.approx(100.0 * weak / 4)
    # every category of the street is listed (0-hand ones too), "Other" only with hands
    assert [r["key"] for r in flop["rows"]] == [c.key for c in STREET_CATEGORIES["flop"]]
    assert all(r["description"] for r in flop["rows"])
    assert rows[STREET_CATEGORIES["flop"][0].key]["pct"] == pytest.approx(
        rows[STREET_CATEGORIES["flop"][0].key]["hands"] * 100.0 / 4)
    # turn: hands 2 and 3 reach it; river too
    assert d["streets"][1]["known"] == 2 and d["streets"][2]["known"] == 2


def test_reports_and_popup_share_the_weak_sample(client, db):
    """§6.4. Low pairs count with a draw, as pockets or plain, regardless of outcome."""
    for n, cards in enumerate(("Ah2h", "7c7d", "As2d", "8d7s"), start=1):
        reply, pot = ("B F", {"Hero": 9.5}) if n <= 2 else ("B R12, Hero F", {"B": 19})
        text = hh(SIX, f"{OPEN} | B X, Hero B4, {reply}", hand_no=n,
                  board=["Kh", "8h", "2s"], cards={"Hero": cards}, collected=pot)
        insert_parsed_hand(db, parse_hand_history(text))

    flop = _post(client, "hand-strength", C01)["streets"][0]
    popup = _detail(client, "postflop.cbet.Flop")
    strength = popup["strength"]
    assert flop["known"] == strength["total"] == 4
    assert flop["weak"] == strength["weak"] == 3
    assert flop["weak_pct"] == strength["weak_pct"] == 75
    weak_rows = [r for r in flop["rows"] if r["hands"] and r["weak"]]
    expected = {"lower_pair"}
    assert {r["key"] for r in weak_rows} == expected
    assert {b["key"] for b in strength["buckets"] if b["count"] and b["weak"]} == expected
    profit = popup["summary"]["ap_weak"]
    assert profit["sample"] == 3
    # Two bets took the 5.5 bb pot. The third lost its 4 bb bet.
    assert profit["value"] == pytest.approx(7 / 3)
    assert sum(r["ap_bb"] for r in weak_rows) == pytest.approx(7)


def test_hand_strength_hides_action_profit_when_every_case_folds(client, db):
    # Fold to c-bet: a fold scores 0, so no category has a profit
    order = ["U", "S", "Hero"]
    for n in range(1, 4):
        db_text = hh(order, "U R3, S F, Hero C | Hero X, U B2, Hero F", hand_no=n,
                     cards={"Hero": "8c3d"}, collected={"U": 6.5})
        insert_parsed_hand(db, parse_hand_history(db_text))
    d = _post(client, "hand-strength", [{"k": "row", "key": "C04"}])
    flop = d["streets"][0]
    assert flop["known"] == 3 and flop["show_ap"] is False
    assert all(r["ap_bb"] == 0.0 for r in flop["rows"])


def test_empty_page_lists_categories_without_hands(client, db):
    d = _post(client, "hand-strength", C01)
    for s in d["streets"]:
        assert s["known"] == 0 and s["weak"] == 0 and s["weak_pct"] is None
        assert s["show_ap"] is False
        assert [r["key"] for r in s["rows"]] == [c.key for c in STREET_CATEGORIES[s["street"]]]
        assert all(r["hands"] == 0 and r["pct"] == 0.0 for r in s["rows"])
