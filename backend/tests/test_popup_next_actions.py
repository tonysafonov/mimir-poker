"""Stat popup Next Actions and hand-row formats.

See docs/specs/ACTION-CONTINUATIONS.md for first responses and the choices
at each turn. Hand rows cover effective stacks, run-out pots net of rake
and the last street seen in a preflop stat.
"""

from __future__ import annotations

import pytest

from app.api import general_popup as gp
from app.h2n.replay import replay_parsed
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE
from app.parsers.ggpoker import parse_hand_history
from app.popup_next_actions import increments, pack, row_id, row_label, row_parts, unpack
from tests.test_general_popup import OPEN, SIX, _cbet_hands, _hands, _insert, client  # noqa: F401
from tests.test_h2n_matcher import hh


def _next(client, cell: str, **params) -> list[dict]:
    r = client.get(f"/api/general/cell/{cell}/next-actions", params=params)
    assert r.status_code == 200, r.text
    return r.json()["rows"]


def _r(x: dict) -> tuple:
    return x["cases"], x["opps"]


def test_row_ids_and_labels():
    # row id = 1 + 20 * villain + 5 * street + type, types fold 0 / check 1 / call 2 / bet 3 / raise 4
    assert row_id(0, FOLD, True) == 21 and row_label(21) == "Preflop: All Villains Fold"
    assert row_id(0, FOLD, False) == 1 and row_id(3, RAISE, True) == 40
    assert row_label(row_id(1, CHECK, True)) == "Flop: All Villains Check"
    assert row_label(row_id(3, BET, False)) == "River: Hero Bet"
    assert row_parts(row_id(2, RAISE, True)) == (2, RAISE, True)
    rows = ((28, True), (26, False), (30, False))     # flop: villain call, all fold, raise
    assert [row_label(r) for r, _ in rows] == [
        "Flop: Villain Call", "Flop: All Villains Fold", "Flop: Villain Raise"]
    assert unpack(pack(rows, (2, 0b111))) == (rows, (2, 0b111))
    assert unpack(pack((), None)) == ((), None) and pack((), (1, 1)) == 0


def test_cbet_next_actions(client, db):
    """C-Bet Flop over the four c-bets: one all-fold, two calls, one raise (B06 / B08 shape)."""
    _insert(db, *_cbet_hands())
    rows = _next(client, "postflop.cbet.Flop")
    assert [r["label"] for r in rows] == [
        "Flop: All Villains Fold", "Flop: Villain Call", "Flop: Villain Raise"]
    # rows come in the listing order; ids name (street, type, side)
    assert [r["id"] for r in rows] == [row_id(1, t, True) for t in (FOLD, CALL, RAISE)] == [26, 28, 30]
    fold, call, raise_ = rows
    # every case's next villain could fold, call or raise: 4 opportunities each
    assert _r(fold["value"]) == (1, 4) and _r(call["value"]) == (2, 4) and _r(raise_["value"]) == (1, 4)
    # Action Profit per case = the stat case's (all-in EV won + chips before the c-bet, 2.5)
    assert fold["ap"] == {"value": pytest.approx(5.5), "sample": 1}       # won 3 + 2.5
    assert call["ap"]["value"] == pytest.approx((9.5 - 10.0) / 2)         # (7 + 2.5), (-12.5 + 2.5)
    assert raise_["ap"]["value"] == pytest.approx(-4.0)                   # -6.5 + 2.5
    # nothing follows an all-fold; after a call: turn check (hand 2) and a call vs a bet (hand 3)
    assert not fold["next"]["show_fold_call_raise"] and not fold["next"]["show_bet_check"]
    assert _r(call["next"]["call"]) == (1, 1) and _r(call["next"]["fold"]) == (0, 1)
    assert _r(call["next"]["check"]) == (1, 1) and _r(call["next"]["bet"]) == (0, 1)
    assert _r(raise_["next"]["fold"]) == (1, 1)
    # a row opens its cases in the hands list
    assert [h["hand_id"] for h in _hands(client, "postflop.cbet.Flop", next=call["id"])["rows"]] == [
        "RC000000003", "RC000000002"]
    assert _hands(client, "postflop.cbet.Flop", next=fold["id"])["total"] == 1
    r = client.get("/api/general/cell/postflop.cbet.Flop/hands", params={"next": call["id"], "size": "bet_60_80"})
    assert r.status_code == 400


def test_fold_stat_has_no_next_actions(client, db):
    """A case whose measured action is a fold adds nothing: an empty grid (B07, B09)."""
    _insert(db, *_cbet_hands())
    assert _next(client, "postflop.fold_to_cbet.Turn") == []


def test_cross_street_call_rule():
    """Cross-street call rule: the measured action is a call and the next relevant
    action is on a later street. Hero (BB) calls the open, checks the flop, the raiser bets: the
    check alternative of the villain's bet adds a single opportunity to "Flop: Hero Bet"."""
    order = ["U", "S", "Hero", "M", "C", "X"]          # button U, SB S, BB Hero
    text = hh(order, "M F, C F, X F, U R2.5, S F, Hero C | Hero X, U B3, Hero F", collected={"U": 8.5})
    seq = replay_parsed(parse_hand_history(text))
    p = seq.index["Hero"]
    hit = (0, next(a.idx for a in seq.streets[0] if a.actor == p and a.raw != FOLD))
    rows, nxt = increments(seq, p, hit)
    assert dict(rows) == {
        row_id(1, BET, False): False,        # the synthetic opportunity
        row_id(1, CHECK, True): False,
        row_id(1, BET, True): True,          # the villain's bet is the case
    }
    assert nxt is not None and nxt[0] == FOLD


# ── hand rows ─────────────────────────────────────────────────────────────


def test_preflop_stat_rows_show_the_last_seen_street_value(client, db):
    """An Open Raise row shows the hand value of the last street the hero saw."""
    _insert(db, *_cbet_hands())
    rows = {r["hand_id"]: r for r in _hands(client, "preflop.open_raise.BTN")["rows"]}
    assert [v["label"] for v in rows["RC000000004"]["hand_value"]] == ["Middle pair"]
    assert [v["label"] for v in rows["RC000000001"]["hand_value"]] == ["High card"]


def test_bet_amount_capped_at_what_the_others_can_call(db):
    """A bet bigger than every other live stack shows that stack (as Hand2Note's hand
    view shows it)."""
    text = hh(SIX, f"{OPEN} | B X, Hero B60, B C", stacks={"B": 30}, cards={"Hero": "AhAd", "B": "KcKd"},
              shows=("Hero", "B"), collected={"Hero": 60.5})
    parsed = parse_hand_history(text)
    seq = replay_parsed(parsed)
    row = gp.build_row(parsed, seq, "Hero", 1)
    hero_bet = next(a for a in row.streets[1].actions if a.hero and a.t == "B")
    assert hero_bet.amt_bb == pytest.approx(27.5)      # B had 30 - 2.5 behind


def test_runout_pots_net_of_rake(db):
    """Streets dealt after an all-in with no action are net of the rake + jackpot."""
    text = hh(SIX, "U F, M F, C F, Hero R100, S F, B C", cards={"Hero": "AhAd", "B": "KcKd"},
              shows=("Hero", "B"), collected={"Hero": 199})
    text = text.replace("Rake $0 | Jackpot $0", "Rake $1 | Jackpot $0.5")
    parsed = parse_hand_history(text)
    row = gp.build_row(parsed, replay_parsed(parsed), "Hero", 0)
    assert [row.streets[s].pot_bb for s in (1, 2, 3)] == [pytest.approx(199.0)] * 3
