"""Synthetic GG scenarios covering rules from the first Hand2Note comparison.

Each stat expects an opportunity and case ("oc"), an opportunity only ("o"),
or neither ("-").

Root causes covered:
1. hands H2N refuses to import (corrupted amounts) are left out of the
   General screen (`h2n_valid`); the refusals follow Hand2Note 4.1.261
   (test_h2n_import_rules.py has the rules one by one);
2. the regular big blind is the first "posts big blind" line: an
   out-of-turn BB poster keeps the ordinary position of his seat;
3. a bound villain (V1) is checked after the next fitting action is taken
   (flop "H:X > V1:X" fails when another villain checks in between);
4. Bet / Raise / Call X rows carry real opportunity bits;
5. Open Raise / BB and Fold to 3Bet / BB are served by the API.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.general_cells import GENERAL_CELLS, Counts, StatRef, evaluate_expr
from app.h2n import compute_h2n, hand_rejection
from app.h2n.rows import ROWS
from app.h2n.sequence import build_sequence, h2n_positions
from app.main import app
from app.parsers.ggpoker import parse_hand_history

FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r1.txt"


def _hands() -> dict[str, str]:
    out = {}
    for chunk in re.split(r"\n(?=Poker Hand #)", FIXTURE.read_text(encoding="utf-8")):
        chunk = chunk.strip()
        m = re.match(r"Poker Hand #(\w+)", chunk)
        if m:
            out[m.group(1)] = chunk
    return out


HANDS = _hands()


def _parsed(hand_id: str, text: str | None = None):
    return parse_hand_history(text or HANDS[hand_id])


def _state(cols: dict, key: str) -> str:
    slot = ROWS[key]
    opp = (cols[f"h2n_{slot.mask}_opp"] >> slot.bit) & 1
    case = (cols[f"h2n_{slot.mask}_case"] >> slot.bit) & 1
    return "oc" if case else ("o" if opp else "-")


def _hero(hand_id: str, text: str | None = None) -> dict:
    return compute_h2n(_parsed(hand_id, text), use_cache=False)["Hero"]


def _check(cols: dict, **expected: str) -> None:
    got = {k: _state(cols, k) for k in expected}
    assert got == expected


# ── 1. hands H2N refuses ─────────────────────────────────────────────────


@pytest.mark.parametrize("hand_id, why", [
    # The inflated blind turns both raises into calls. Cove then has nothing to call.
    ("RC9600000101", "calls"),
    ("RC9600000102", "calls"),        # calls $1.50 facing $2.50
    ("RC9600000104", "calls"),        # calls $0.90 facing $0.20
    ("RC9600000103", "pot"),          # collected $0.85 from a $0.10 pot
    ("HD9600000114", "Bet & Muck"),
    # SB posts $0.15, so the main blind is $0.30. Rose's $0.25 raise reads as a call.
    ("RC9600000113", "read as a call; Hero acts after it"),
])
def test_rejected_hands(hand_id, why):
    reason = hand_rejection(_parsed(hand_id))
    assert reason is not None and why in reason
    assert _hero(hand_id)["h2n_valid"] is False


@pytest.mark.parametrize("hand_id", [
    "HD9600000106",   # SB posts, then "straddle $0.1" (the player's total, not added on top)
    "RC9600000105",   # a 800 bb shove at $0.02/$0.05
    "HD9600000109",   # out-of-turn BB + missed blind
    "RC9600000112",
])
def test_valid_hands_are_not_rejected(hand_id):
    assert hand_rejection(_parsed(hand_id)) is None
    assert _hero(hand_id)["h2n_valid"] is True


def test_unparsed_straddle_is_live_money():
    seq = build_sequence(_parsed("HD9600000106"))
    call = next(a for a in seq.streets[0] if a.name == "Finch")
    assert call.to_call == pytest.approx(0.1)   # he faces the straddle, not the big blind
    assert seq.reject is None


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def test_general_leaves_rejected_hands_out(client, db):
    for hid in ("RC9600000112", "RC9600000101"):
        insert_parsed_hand(db, _parsed(hid))
    db.execute("UPDATE workspaces SET hero_username = 'Hero', hero_site = 'GG' WHERE id = 1")
    flags = dict(db.execute(
        "SELECT h.id, hp.h2n_valid FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "JOIN players p ON p.id = hp.player_id WHERE p.username = 'Hero'").fetchall())
    assert sorted(flags.values()) == [False, True]
    data = client.get("/api/general").json()
    assert data["hands"] == 1
    assert data["cells"]["summary.vpip.Total"]["opps"] == 1  # RC9600000112 only


# ── 2. second big-blind poster ───────────────────────────────────────────


@pytest.mark.parametrize("hand_id, pos", [
    ("HD9600000107", "BB"),   # Hero is the regular BB; seat 5 posts an out-of-turn BB
    ("HD9600000108", "MP"),   # out-of-turn BB in seat 5 is not "the BB"
    ("HD9600000109", "EP"),   # posts big blind + missed blind
    ("HD9600000110", "BB"),
])
def test_out_of_turn_big_blind_keeps_seat_position(hand_id, pos):
    parsed = _parsed(hand_id)
    assert h2n_positions(parsed)["Hero"] == pos
    assert _hero(hand_id)["h2n_pos"] == pos


def test_out_of_turn_big_blind_vs_steal():
    # BTN opens after the out-of-turn poster checked: Hero (BB) faces a steal.
    _check(_hero("HD9600000110"), P26F="oc", P26C="o", P26R="o", P06="o", P08="o", P12="o")
    _check(_hero("HD9600000107"), P01="o")   # Open Raise / BB opportunity


# ── 3. V1 binding vs an intervening check ────────────────────────────────


def test_vs_missed_cbet_oop_allows_an_intervening_check():
    # Flop: Hero X, BB X, raiser X. The BB's check fits "V1:X" except for the
    # binding, so Hand2Note shows no opportunity.
    # Mimir Poker tracks the raiser even when a third player checks first.
    _check(_hero("RC9600000111"), N03="oc", N06="oc")


def test_vs_missed_cbet_oop_when_other_villain_folds():
    # Same hand with the BB folding instead: a fold is skipped -> case.
    text = HANDS["RC9600000111"].replace(
        "Hero: checks\nCove: checks\nRiver: checks",
        "Hero: checks\nCove: folds\nRiver: checks",
    ).replace("Hero: bets $0.3\nCove: folds\n", "Hero: bets $0.3\n")
    assert text != HANDS["RC9600000111"]
    _check(_hero("RC9600000111", text), N03="oc", N06="oc")


# ── 4. opportunities of Bet / Raise / Call X ─────────────────────────────


def test_bet_raise_call_rows_have_opportunities():
    # Hero BB calls, flop: Hero X, villain B, Hero F (Hand2Note: Bet/Raise/Call Flop all O)
    _check(_hero("RC9600000112"), E_FLOP_B="o", E_FLOP_R="o", E_FLOP_C="o",
           E_FLOP_BR="o", E_FLOP_ANY="oc")
    # River: Hero X, then folds to a bet: bet, raise and call were all possible
    _check(_hero("HD9600000107"), E_FLOP_B="o", E_FLOP_R="-", E_FLOP_C="-",
           E_RIVER_B="o", E_RIVER_R="o", E_RIVER_C="o")
    # Turn bet after a checked-through flop
    _check(_hero("RC9600000111"), E_FLOP_B="o", E_TURN_B="oc", E_TURN_BR="oc")


def test_aggression_on_round_one_counts():
    # Round 1 flop numbers: Bet 2470/7249, Raise 536/3149, Call 1073/3188, Any 8200
    cell = GENERAL_CELLS["postflop.af.Flop"]
    counts = {StatRef("E_FLOP_B"): Counts(2470, 7249), StatRef("E_FLOP_R"): Counts(536, 3149),
              StatRef("E_FLOP_C"): Counts(1073, 3188), StatRef("E_FLOP_ANY"): Counts(8200, 8200)}
    value, sample, _ = evaluate_expr(cell, counts)
    assert round(value, 1) == 2.8
    # The historical comparison showed 7249. Mimir Poker shows cases on both sides.
    assert sample == 2470 + 536 + 1073


# ── 5. BB cells (shown by Hand2Note 4.1, blank on the screenshot) ──────


def test_open_raise_and_fold_to_3bet_bb_cells(client, db):
    insert_parsed_hand(db, _parsed("HD9600000107"))
    db.execute("UPDATE workspaces SET hero_username = 'Hero', hero_site = 'GG' WHERE id = 1")
    cells = client.get("/api/general").json()["cells"]
    assert (cells["preflop.open_raise.BB"]["cases"], cells["preflop.open_raise.BB"]["opps"]) == (0, 1)
    assert cells["preflop.fold_to_3bet.BB"]["opps"] == 0
