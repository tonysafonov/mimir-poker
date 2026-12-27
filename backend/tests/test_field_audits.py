"""Worth a look (app/field_audits.py, GET /api/field/audits and /api/field/audits/checkback;
docs/specs/FIELD.md §11, §19).

Hand2Note has no such cards: the expected values are the rules §11.1 / §11.3 chose, on small
hands built per case (tests/test_h2n_matcher.py `hh`: blinds $0.5/$1, so dollars are big
blinds; the order is BTN, SB, BB, EP, MP, CO) and checked against what the Reports chain opens
(POST /api/reports/spot), the same code the cards' steps go through.
"""

from __future__ import annotations

import json
from dataclasses import replace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import field_audits as fa
from app.api import field_more, reports_lite
from app.heroes import invalidate_hero_cache
from app.popup_records import _BUCKET_BY_ID
from app.reports import chain as chain_mod
from app.reports import responses
from tests.test_field_cohorts import classify, import_texts, pid, ready
from tests.test_h2n_matcher import hh

SIX = ["Hero", "x1", "F", "x2", "x3", "x4"]          # Hero BTN, F in the big blind
_PRE = "x2 F, x3 F, x4 F, Hero R3, x1 F, F C"         # Hero opens, the big blind calls
NOTHING = "QhJd"                                     # no pair on 2c 7d 9h Ks 4s
TOP_PAIR = "KhQd"


def _seats(bb: str) -> list[str]:
    return ["Hero", "x1", bb, "x2", "x3", "x4"]


def _pre(bb: str) -> str:
    return _PRE.replace("F C", f"{bb} C")


# ── river nothing bets (§11.1 river_nothing_bets_vs_fish) ───────────────────────────────────
# Each: Hero opens the button, the big blind calls, Hero c-bets 3, the turn is checked through,
# Hero bets the river with no pair (unless said). Pot before the river: 12.5 bb.

def _river_bet(bb: str, river: str, *, n: int, cards: str = NOTHING, stacks=None,
               shows: tuple[str, ...] = (), bb_cards: str | None = None,
               winner: str = "Hero") -> str:
    cs = {"Hero": cards} | ({bb: bb_cards} if bb_cards else {})
    return hh(_seats(bb), f"{_pre(bb)} | {bb} X, Hero B3, {bb} C | {bb} X, Hero X | {river}",
              hero="Hero", cards=cs, shows=shows, stacks=stacks,
              collected={winner: 12.5}, hand_no=n)


# fish folds to 6 into 12.5 (0.48 pot: bet_35_50), required 6 / 18.5
N1 = _river_bet("F", "F X, Hero B6, F F", n=101)
# fish calls the same size and wins at showdown with top pair
N2 = _river_bet("F", "F X, Hero B6, F C", n=102, shows=("F", "Hero"), bb_cards="Kd8c",
                winner="F")
# a reg answers alone: not counted
N3 = _river_bet("R", "R X, Hero B6, R F", n=103)
# a fish under the reg rule's min_hands answers alone: not counted (No type)
N4 = _river_bet("S", "S X, Hero B6, S F", n=104)
# Hero bets with top pair: not "nothing"
N5 = _river_bet("F", "F X, Hero B6, F F", n=105, cards=TOP_PAIR)
# Hero's river bet is all-in with 14 left into 12.5, an overbet
N6 = _river_bet("F", "F X, Hero B14, F F", n=106, stacks={"Hero": 20.0})
# three-way: a reg and a fish answer; the fish makes it count. Pot 21, bet 6 (0.29: bet_le_35)
N7 = hh(["Hero", "R", "F", "x2", "x3", "x4"],
        "x2 F, x3 F, x4 F, Hero R3, R C, F C | R X, F X, Hero B4, R C, F C | R X, F X, Hero X "
        "| R X, F X, Hero B6, R F, F F",
        hero="Hero", cards={"Hero": NOTHING}, collected={"Hero": 21.0}, hand_no=107)
NOTHING_HANDS = [N1, N2, N3, N4, N5, N6, N7]

# ── river calls (§11.1 river_calls_by_size) ─────────────────────────────────────────────────
# The flop and the turn are checked through (pot 6.5 bb), the big blind bets the river; Hero
# calls.


def _river_call(bet: float, n: int, *, hero_wins: bool) -> str:
    hero_cards, bb_cards = ("KhQd", "8c8d") if hero_wins else ("8c8d", "KhQd")
    return hh(SIX, f"{_PRE} | F X, Hero X | F X, Hero X | F B{bet:g}, Hero C",
              hero="Hero", cards={"Hero": hero_cards, "F": bb_cards}, shows=("F", "Hero"),
              collected={"Hero" if hero_wins else "F": 6.5 + 2 * bet}, hand_no=n)


C1 = _river_call(3, 201, hero_wins=True)        # 0.4615 pot: call_vs_35_50, won
C2 = _river_call(6, 202, hero_wins=False)       # 0.9231 pot: call_vs_70_100, lost
C3 = _river_call(4, 203, hero_wins=True)        # 0.6154 pot: call_vs_50_70, won
CALL_HANDS = [C1, C2, C3]

# ── river check-back with top pair or better (§11.3) ───────────────────────────────────────


def _checkback(n: int, hero_cards: str, bb_cards: str, *, hero_wins: bool) -> str:
    return hh(SIX, f"{_PRE} | F X, Hero X | F X, Hero X | F X, Hero X",
              hero="Hero", cards={"Hero": hero_cards, "F": bb_cards}, shows=("F", "Hero"),
              collected={"Hero" if hero_wins else "F": 6.5}, hand_no=n)


K1 = _checkback(301, "KhQd", "8c8d", hero_wins=True)    # top pair, wins
K2 = _checkback(302, "KhQd", "Kc9c", hero_wins=False)   # top pair, loses to two pair
K3 = _checkback(303, "QhQd", "8c8d", hero_wins=True)    # a pair below the king: not counted
# Hero out of position checks first: not the line `V:X > H:X[ipl]`
K4 = hh(["V", "x1", "Hero", "x2", "x3", "x4"],
        "x2 F, x3 F, x4 F, V R3, x1 F, Hero C | Hero X, V X | Hero X, V X | Hero X, V X",
        hero="Hero", cards={"Hero": "KhQd", "V": "8c8d"}, shows=("Hero", "V"),
        collected={"Hero": 6.5}, hand_no=304)
CHECKBACK_HANDS = [K1, K2, K3, K4]

# ── folds to a delayed c-bet (§11.1 folds_to_delayed: N02 in position, N04 out of it) ─────
_DELAYED_IP = ["Hero", "x1", "x2", "V", "x3", "x4"]          # V opens EP, Hero calls on the BTN
_DELAYED_PRE = "V R3, x3 F, x4 F, Hero C, x1 F, x2 F | V X, Hero X"
D1 = hh(_DELAYED_IP, f"{_DELAYED_PRE} | V B4, Hero F", hero="Hero", cards={"Hero": "8c8d"},
        collected={"V": 11.5}, hand_no=401)
D2 = hh(_DELAYED_IP, f"{_DELAYED_PRE} | V B4, Hero C | V X, Hero X", hero="Hero",
        cards={"Hero": "8c8d", "V": "AhQd"}, shows=("V", "Hero"), collected={"Hero": 15.5},
        hand_no=402)
D3 = hh(["V", "x1", "Hero", "x2", "x3", "x4"],
        "x2 F, x3 F, x4 F, V R3, x1 F, Hero C | Hero X, V X | Hero X, V B4, Hero F",
        hero="Hero", cards={"Hero": "8c8d"}, collected={"V": 10.5}, hand_no=403)
DELAYED_HANDS = [D1, D2, D3]

# Types (reg rule min_hands = 10, the default): F a fish with enough hands, R a reg, S a fish
# under min_hands (No type); everyone else has no row (No type)
TYPES = {"F": (False, 50), "R": (True, 50), "S": (False, 3)}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(field_more.router, prefix="/api")
    app.include_router(reports_lite.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    fa.clear_cache()
    chain_mod.clear_cache()
    responses.clear_cache()


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    ready(db)
    import_texts(db, NOTHING_HANDS + CALL_HANDS + CHECKBACK_HANDS + DELAYED_HANDS)
    classify(db, TYPES)
    _clear()
    yield _app()
    _clear()
    invalidate_hero_cache()


def _get(client, path: str, **params) -> dict:
    if "chain" in params:
        params["chain"] = json.dumps(params["chain"])
    r = client.get(path, params={"workspace_id": 1, **params})
    assert r.status_code == 200, r.text
    return r.json()


def _card(out: dict, key: str) -> dict:
    return next(c for c in out["cards"] if c["key"] == key)


def _row(card: dict, key: str) -> dict:
    return next(r for r in card["rows"] if r["key"] == key)


def _spot(client, steps, **extra) -> int:
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": steps, **extra})
    assert r.status_code == 200, r.text
    return r.json()["hands"]


def _won_bb(db, numbers) -> float:
    """Hero's summed won bb over the hands with these hand numbers."""
    ids = ", ".join(f"'RC{n:09d}'" for n in numbers)
    return float(db.execute(
        f"SELECT SUM(CAST(hp.won_bb AS DOUBLE)) FROM hand_players hp "
        f"JOIN players p ON p.id = hp.player_id WHERE p.username = 'Hero' "
        f"AND hp.hand_id IN ({ids})").fetchone()[0])


# ── the response ────────────────────────────────────────────────────────────────────────────


def test_three_cards_in_audit_keys_order_without_the_checkback(client):
    out = _get(client, "/api/field/audits")
    assert [c["key"] for c in out["cards"]] == [
        "river_nothing_bets_vs_fish", "river_calls_by_size", "folds_to_delayed"]
    assert list(fa.SQL_CARDS) == [k for k in fa.AUDIT_KEYS if k != "river_checkback_top_pair"]
    assert out["session_type"] == "cash"
    assert out["hands"] == len(NOTHING_HANDS + CALL_HANDS + CHECKBACK_HANDS + DELAYED_HANDS)
    assert out["unstored"] == 0


# ── river_nothing_bets_vs_fish ──────────────────────────────────────────────────────────────


def test_the_fish_card_counts_only_bets_a_fish_with_min_hands_answered(client, db):
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    assert card["available"] is True and card["reason"] is None
    # every postflop bucket, in POST_SIZE_BUCKETS order
    assert [r["key"] for r in card["rows"]] == [
        "bet_le_35", "bet_35_50", "bet_50_70", "bet_70_100", "bet_100_150", "bet_gt_150",
        "no_room"]
    # N1 (folded) + N2 (called); N3 (a reg), N4 (a short fish), N5 (top pair) are out
    mid = _row(card, "bet_35_50")
    assert mid["hands"] == 2
    assert (mid["share"]["hits"], mid["share"]["opps"]) == (1, 2)
    assert mid["share"]["pct"] == 50.0 and mid["share"]["ci"] is not None
    # both bets need 6 / (12.5 + 6)
    need = round(6 / 18.5 * 100, 2)
    assert mid["required"] == pytest.approx([need, need], abs=0.01)
    assert mid["won_bb"] == pytest.approx(_won_bb(db, [102, 101]), abs=1e-3)
    assert mid["bb_per_hand"] == pytest.approx(mid["won_bb"] / 2, abs=1e-3)
    assert mid["bb_per_hand_ci"] is not None
    lo, hi = mid["bb_per_hand_ci"]
    assert lo < mid["bb_per_hand"] < hi
    # the three-way pot: a reg and a fish answered, the fish makes it count
    three = _row(card, "bet_le_35")
    assert three["hands"] == 1 and three["share"]["hits"] == 1
    assert three["bb_per_hand_ci"] is None                  # one hand: no interval
    # An all-in for 14 into 12.5 opens in the >100–150% band.
    allin = _row(card, "bet_100_150")
    assert allin["hands"] == 1 and allin["required"] is not None
    assert allin["steps"][-1] == {"k": "betsize", "bucket": "bet_100_150",
                                    "label": ">100–150% pot"}
    assert mid["steps"][-1] == {"k": "betsize", "bucket": "bet_35_50", "label": ">35–50% pot"}
    # empty buckets: zeros and nulls
    empty = _row(card, "bet_gt_150")
    assert empty["hands"] == 0 and empty["share"] is None and empty["won_bb"] is None
    assert empty["bb_per_hand"] is None and empty["required"] is None
    assert card["hands"] == 4


# A goes all-in on the flop; Hero's river bet (16 into 24.5: 0.65 pot, bet_50_70) is folded to
# by the fish, but A is still in: the bet did not win the pot at once (§6.4 `allin_behind`)
N8 = hh(["Hero", "x1", "F", "A", "x3", "x4"],
        "A C, x3 F, x4 F, Hero R3, x1 F, F C, A C | F X, A B5, Hero C, F C | F X, Hero X "
        "| F X, Hero B16, F F",
        hero="Hero", cards={"Hero": NOTHING, "A": "3c5d"}, shows=("A", "Hero"),
        stacks={"A": 8.0}, collected={"Hero": 24.5}, hand_no=108)


def test_a_bet_with_an_all_in_player_behind_never_won_at_once(client, db):
    import_texts(db, [N8])
    _clear()
    assert db.execute(
        "SELECT b.outcome, b.allin_behind FROM hp_bets b JOIN hand_players hp ON hp.id = b.hp_id "
        "WHERE hp.hand_id = 'RC000000108' AND b.street = 3").fetchall() == [(0, True)]
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    row = _row(card, "bet_50_70")
    # counted (the fish answered it), but neither a hit nor an opportunity of the share (the
    # needed band leaves it out too), and no needed band without it
    assert row["hands"] == 1
    assert row["share"] is None
    assert row["required"] is None
    assert row["won_bb"] == pytest.approx(_won_bb(db, [108]), abs=1e-3)
    # the card's hands: N1, N2, N6, N7 and N8; its share is over the four without an all-in
    # player behind (N2 called)
    assert card["hands"] == 5
    assert (card["share"]["hits"], card["share"]["opps"]) == (3, 4)
    assert card["won_bb"] == pytest.approx(_won_bb(db, [101, 102, 106, 107, 108]), abs=1e-3)


def test_the_fish_card_reads_min_hands_from_the_reg_rule(client, db):
    # the short fish S gets enough hands: N4 now counts
    classify(db, {"S": (False, 10)})
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    assert _row(card, "bet_35_50")["hands"] == 3
    # with nobody a fish nothing counts
    classify(db, {"F": (True, 50), "S": (True, 50)})
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    assert card["hands"] == 0


def test_the_fish_cards_steps_open_every_such_bet(client):
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    assert card["steps"] == fa.NOTHING_STEPS
    mid = _row(card, "bet_35_50")
    assert mid["steps"] == [*fa.NOTHING_STEPS,
                            {"k": "betsize", "bucket": "bet_35_50", "label": ">35–50% pot"}]
    # every nothing river bet of the size, not only those a fish answered: N1-N4
    assert _spot(client, mid["steps"]) == 4
    # the card: N1-N4, N6 (all-in) and N7
    assert _spot(client, card["steps"]) == 6
    # open_hands says so: the hands the steps open, beside the counted ones (§11.1)
    assert mid["open_hands"] == 4 and mid["hands"] == 2
    assert card["open_hands"] == 6 and card["hands"] == 4
    assert _row(card, "no_room")["open_hands"] is None      # no steps: opens nothing
    assert _row(card, "bet_gt_150")["open_hands"] == 0
    for row in card["rows"]:
        if row["steps"] is not None:
            assert row["open_hands"] == _spot(client, row["steps"]), row["key"]


def test_every_card_and_row_with_steps_says_what_it_opens(client):
    # §11.1 "Open counts": open_hands is the hands the steps open (POST /api/reports/spot on the
    # same chain), on every card and row with steps; null without steps
    out = _get(client, "/api/field/audits")
    cards = [*out["cards"], _get(client, "/api/field/audits/checkback")]
    for card in cards:
        for item in [card, *card["rows"]]:
            if item["steps"] is None:
                assert item["open_hands"] is None, (card["key"], item.get("key"))
            else:
                assert item["open_hands"] == _spot(client, item["steps"]), (
                    card["key"], item.get("key"))
    # All three calls, including the one just below 75%, are counted and opened.
    calls = _card(out, "river_calls_by_size")
    assert (calls["hands"], calls["open_hands"]) == (3, 3)
    # a filter narrows the opened hands as it narrows the counts
    narrowed = _get(client, "/api/field/audits", chain=[{"k": "pos", "v": ["BB"]}])
    assert _card(narrowed, "river_calls_by_size")["open_hands"] == 0
    assert _card(narrowed, "river_nothing_bets_vs_fish")["open_hands"] == 0


def test_the_fish_card_is_unavailable_in_tournaments(client):
    out = _get(client, "/api/field/audits", session_type="tournament")
    assert out["session_type"] == "tournament"
    card = _card(out, "river_nothing_bets_vs_fish")
    assert (card["available"], card["reason"], card["hands"], card["rows"]) == (
        False, "tournament", 0, [])
    # the other cards still answer (no tournament hands here)
    assert _card(out, "river_calls_by_size")["available"] is True
    assert _card(out, "folds_to_delayed")["hands"] == 0


# ── river_calls_by_size ─────────────────────────────────────────────────────────────────────


def test_river_calls_by_the_faced_class(client, db):
    card = _card(_get(client, "/api/field/audits"), "river_calls_by_size")
    assert [r["key"] for r in card["rows"]] == list(fa.CALL_CLASSES)
    small = _row(card, "call_vs_35_50")
    assert small["hands"] == 1 and small["share"]["hits"] == 1     # won at showdown
    r = 3 / 6.5
    need = round(r / (1 + 2 * r) * 100, 2)                          # 3 into 6.5
    assert small["required"] == pytest.approx([need, need], abs=0.01)
    assert small["won_bb"] == pytest.approx(_won_bb(db, [201]), abs=1e-3)
    big = _row(card, "call_vs_70_100")
    assert big["hands"] == 1 and big["share"]["hits"] == 0
    r = 6 / 6.5
    need = round(r / (1 + 2 * r) * 100, 2)
    assert big["required"] == pytest.approx([need, need], abs=0.01)
    assert card["hands"] == 3
    mid = _row(card, "call_vs_50_70")
    assert mid["hands"] == mid["share"]["hits"] == 1
    assert _row(card, "call_vs_gt_150")["share"] is None
    assert _row(card, "call_vs_gt_150")["required"] is None


def test_river_call_rows_open_their_calls(client):
    card = _card(_get(client, "/api/field/audits"), "river_calls_by_size")
    line = {"k": "line", "dsl": "river: V:B > H:C[skipc]", "label": "Called a river bet"}
    assert card["steps"] == [line]
    for row in card["rows"]:
        assert row["steps"] == [line, {"k": "betsize", "bucket": row["key"],
                                       "label": _BUCKET_BY_ID[row["key"]].label}]
        # heads-up, deep stacks: the betsize step's class is the stored one
        assert _spot(client, row["steps"]) == row["hands"] == row["open_hands"], row["key"]
    # the line alone: every river call
    assert _spot(client, card["steps"]) == 3 == card["open_hands"]


def test_river_calls_include_an_earlier_caller_but_stop_at_a_raise(client, db):
    # Three players put in 3 each. A 4.5 river bet stays half pot after F calls.
    # When F raises instead, Hero is answering a raise, outside this card.
    script = ("x2 F, x3 F, x4 F, Hero R3, R C, F C | R X, F X, Hero X | R X, F X, Hero X "
              "| R B4.5, F ")
    import_texts(db, [
        hh(["Hero", "R", "F", "x2", "x3", "x4"], script + tail, hero="Hero",
           cards={"Hero": "KhQd", "R": "8c8d", "F": "AhJd"}, shows=("Hero", "R", "F"),
           collected={"Hero": pot}, hand_no=n)
        for tail, pot, n in [("C, Hero C", 22.5, 204), ("R9, Hero C, R C", 36, 205)]
    ])
    card = _card(_get(client, "/api/field/audits"), "river_calls_by_size")
    assert card["hands"] == card["open_hands"] == _spot(client, card["steps"]) == 4
    half = _row(card, "call_vs_35_50")
    assert half["hands"] == half["open_hands"] == _spot(client, half["steps"]) == 2


@pytest.mark.parametrize("lower_owns_edge", [True, False])
def test_stored_ranges_and_audit_sql_agree_at_shared_edge(db, lower_owns_edge):
    left = replace(_BUCKET_BY_ID["call_vs_50_70"], hi=0.75, include_hi=lower_owns_edge)
    right = replace(_BUCKET_BY_ID["call_vs_70_100"], lo=0.75, include_lo=not lower_owns_edge)
    ranges = [left.stored_range, right.stored_range]
    predicates = ", ".join(r.sql("x") for r in ranges)
    for x, owner in [(0.749998, 0), (0.7499999999999998, 0 if lower_owns_edge else 1),
                     (0.75, 0 if lower_owns_edge else 1), (0.750002, 1)]:
        flags = tuple(r.holds(x) for r in ranges)
        assert flags == (owner == 0, owner == 1)
        assert db.execute(f"SELECT {predicates} FROM (SELECT ?::DOUBLE AS x)", [x]).fetchone() == flags


def test_faced_class_edges_are_the_bet_sizing_buckets(db):
    cases = {
        0.35: "call_vs_le_35", 0.350001: "call_vs_35_50", 0.5: "call_vs_35_50",
        0.500001: "call_vs_50_70", 0.7: "call_vs_50_70", 0.700001: "call_vs_70_100",
        1.0: "call_vs_70_100", 1.000001: "call_vs_100_150", 1.5: "call_vs_100_150",
        1.500001: "call_vs_gt_150",
    }
    for ratio, want in cases.items():
        # hp_bet_answers stores REAL, the audit casts it to DOUBLE before grouping.
        got = db.execute(f"SELECT {fa.faced_class_sql('x')} FROM (SELECT ?::REAL::DOUBLE AS x)",
                         [ratio]).fetchone()[0]
        assert got == want, ratio
    assert db.execute(f"SELECT {fa.faced_class_sql('x')} FROM (SELECT NULL::DOUBLE AS x)"
                      ).fetchone()[0] is None


# ── folds_to_delayed ────────────────────────────────────────────────────────────────────────


def test_folds_to_delayed_counts_the_opportunities(client, db):
    card = _card(_get(client, "/api/field/audits"), "folds_to_delayed")
    assert [r["key"] for r in card["rows"]] == ["ip", "oop"]
    ip, oop = _row(card, "ip"), _row(card, "oop")
    # D1 folds, D2 calls (in position); D3 folds out of position. K4 (out of position, the turn
    # checked through) faces no bet: no opportunity
    assert (ip["hands"], ip["share"]["hits"], ip["share"]["opps"]) == (2, 1, 2)
    assert (oop["hands"], oop["share"]["hits"], oop["share"]["opps"]) == (1, 1, 1)
    assert oop["won_bb"] == pytest.approx(_won_bb(db, [403]), abs=1e-3)
    assert ip["won_bb"] == pytest.approx(_won_bb(db, [401, 402]), abs=1e-3)
    assert ip["required"] is None and oop["required"] is None
    assert card["hands"] == 3 and card["steps"] is None


def test_folds_to_delayed_is_the_stored_general_rows(client, db):
    from app.h2n.rows import sql_case, sql_opp
    card = _card(_get(client, "/api/field/audits"), "folds_to_delayed")
    hero = pid(db, "Hero")
    want = {"ip": ("N02", "TRUE"), "oop": ("N04", "TRUE")}
    for key, (row, where) in want.items():
        opps, cases = db.execute(
            f"SELECT SUM({sql_opp(row)}), SUM({sql_case(row)}) FROM hand_players hp "
            f"WHERE hp.workspace_id = 1 AND hp.player_id = ? AND {where}", [hero]).fetchone()
        got = _row(card, key)
        assert (got["share"]["opps"], got["share"]["hits"]) == (opps, cases)
        assert got["steps"][-1]["k"] == "line"
        assert got["steps"][-1]["dsl"] == fa.faced_line(row)
        # the steps open the opportunities: the hands the row counts
        assert _spot(client, got["steps"]) == opps == got["hands"] == got["open_hands"]
    assert len(_row(card, "oop")["steps"]) == 1


def test_n04_excludes_the_two_in_position_calls(client, db):
    # Of the three delayed bets only D3 has the caller act before the raiser.
    from app.h2n.rows import sql_opp
    hero = pid(db, "Hero")
    n04 = db.execute(f"SELECT SUM({sql_opp('N04')}) FROM hand_players hp "
                     f"WHERE hp.workspace_id = 1 AND hp.player_id = ?", [hero]).fetchone()[0]
    assert n04 == 1


# ── the check-back card (§11.3) ─────────────────────────────────────────────────────────────


def test_the_checkback_card(client, db):
    card = _get(client, "/api/field/audits/checkback")
    assert card["key"] == "river_checkback_top_pair"
    assert card["available"] is True and card["reason"] is None
    assert card["steps"] == fa.CHECKBACK_STEPS
    assert card["steps"][1] == {"k": "line", "dsl": "river: V:X > H:X[ipl]",
                                "label": "River checked behind"}
    (row,) = card["rows"]
    assert row["key"] == "all" and row["steps"] == fa.CHECKBACK_STEPS
    # K1 wins, K2 loses; K3 (a pair below top) and K4 (out of position) are out; C-hands are
    # bet into, not checked
    assert row["hands"] == card["hands"] == 2
    assert (row["share"]["hits"], row["share"]["opps"]) == (1, 2)
    assert row["won_bb"] == pytest.approx(_won_bb(db, [301, 302]), abs=1e-3)
    assert row["required"] is None
    # the same hands as the Reports chain
    assert _spot(client, card["steps"]) == 2 == card["open_hands"] == row["open_hands"]
    # one row: the card's totals are the row's
    for k in ("share", "won_bb", "bb_per_hand", "bb_per_hand_ci"):
        assert card[k] == row[k], k


def test_the_checkback_card_keeps_the_filters_steps(client):
    # a matrix step that drops every checked-back hand (Hero is never in the big blind there)
    card = _get(client, "/api/field/audits/checkback", chain=[{"k": "pos", "v": ["BB"]}])
    assert card["hands"] == 0
    assert card["rows"][0]["share"] is None and card["rows"][0]["won_bb"] is None
    card = _get(client, "/api/field/audits/checkback", chain=[{"k": "pos", "v": ["BTN"]}])
    assert card["hands"] == 2


def test_checkback_chain_puts_the_filter_first():
    chain = fa.checkback_chain([{"k": "pos", "v": ["BTN"]}])
    assert [st.k for st in chain] == ["pos", "hv", "line"]
    assert chain[1].cats == list(fa.TOP_PAIR_PLUS_RIVER)


# ── card totals (§11.1 "Card totals") ───────────────────────────────────────────────────────


def _won_list(db, numbers) -> list[float]:
    return [_won_bb(db, [n]) for n in numbers]


def _check_totals(card: dict, won: list[float], hits: int) -> None:
    import math
    import statistics
    n = len(won)
    assert card["hands"] == n == sum(r["hands"] for r in card["rows"])
    assert (card["share"]["hits"], card["share"]["opps"]) == (hits, n)
    assert card["share"]["ci"] is not None
    assert card["won_bb"] == pytest.approx(sum(won), abs=1e-3)
    assert card["bb_per_hand"] == pytest.approx(sum(won) / n, abs=1e-3)
    # pooled per hand over every row, not averaged from the rows' intervals
    half = 1.96 * statistics.stdev(won) / math.sqrt(n)
    assert card["bb_per_hand_ci"] == pytest.approx(
        [sum(won) / n - half, sum(won) / n + half], abs=1e-3)


def test_multi_row_cards_carry_their_totals(client, db):
    out = _get(client, "/api/field/audits")
    # the fish card: N1 (folded), N2 (called), N6 (all-in, folded), N7 (folded)
    _check_totals(_card(out, "river_nothing_bets_vs_fish"), _won_list(db, [101, 102, 106, 107]),
                  hits=3)
    # the calls card: C1 and C3 won, C2 lost
    _check_totals(_card(out, "river_calls_by_size"), _won_list(db, [201, 202, 203]), hits=2)
    # the delayed card, built from the stored rows' counts: D1 and D3 folded, D2 called
    _check_totals(_card(out, "folds_to_delayed"), _won_list(db, [401, 402, 403]), hits=2)


def test_card_totals_without_hands(client):
    out = _get(client, "/api/field/audits", chain=[{"k": "pos", "v": ["BB"]}])
    for key in ("river_nothing_bets_vs_fish", "river_calls_by_size"):
        card = _card(out, key)
        assert card["hands"] == 0
        assert (card["share"], card["won_bb"], card["bb_per_hand"], card["bb_per_hand_ci"]) == (
            None, None, None, None)
    # one hand (D3): a figure, no interval
    delayed = _card(out, "folds_to_delayed")
    assert delayed["hands"] == 1 and delayed["bb_per_hand"] is not None
    assert delayed["bb_per_hand_ci"] is None


# ── step labels (§2.6 "Pill labels") ────────────────────────────────────────────────────────

_CODE = __import__("re").compile(r"^[A-Z]{1,3}\d{2}[A-Z]?$|_|:|>(?!\d)")


def test_every_step_the_cards_return_has_plain_words(client):
    out = _get(client, "/api/field/audits")
    cards = [*out["cards"], _get(client, "/api/field/audits/checkback")]
    seen = set()
    for card in cards:
        for item in [card, *card["rows"]]:
            for st in item["steps"] or []:
                if st["k"] in ("pos", "pot"):       # captioned by the frontend (stepLabel)
                    continue
                assert st.get("label"), st
                assert not _CODE.search(st["label"]), st
                seen.add(st["k"])
    assert seen == {"hv", "line", "betsize"}
    assert fa.NOTHING_STEPS[0]["label"] == "Nut flush blocker, Missed draw, Ace high, High card"


# ── unstored, filters, targets, errors ──────────────────────────────────────────────────────


def test_unstored_counts_the_targets_rows_without_bet_facts(client, db):
    hero = pid(db, "Hero")
    db.execute("UPDATE hand_players SET h2n_bets = NULL WHERE player_id = ? AND hand_id IN "
               "('RC000000101', 'RC000000201')",
               [hero])
    from app import data_generation
    data_generation.bump()
    out = _get(client, "/api/field/audits")
    assert out["unstored"] == 2


def test_a_filter_narrows_every_card(client):
    out = _get(client, "/api/field/audits", chain=[{"k": "pos", "v": ["BB"]}])
    # Hero is in the big blind only in K4 and D3
    assert out["hands"] == 2
    assert _card(out, "river_nothing_bets_vs_fish")["hands"] == 0
    assert _card(out, "river_calls_by_size")["hands"] == 0
    delayed = _card(out, "folds_to_delayed")
    assert (_row(delayed, "ip")["hands"], _row(delayed, "oop")["hands"]) == (0, 1)


def test_another_target_reads_his_own_hands(client, db):
    out = _get(client, "/api/field/audits", player_id=pid(db, "V"))
    assert out["hands"] == 4                     # K4, D1, D2, D3
    assert _card(out, "river_nothing_bets_vs_fish")["hands"] == 0


def test_no_target_answers_empty_cards(client):
    out = _get(client, "/api/field/audits", workspace_id=2)
    assert out["hands"] == 0 and out["unstored"] == 0
    assert [c["key"] for c in out["cards"]] == list(fa.SQL_CARDS)
    assert all(c["hands"] == 0 for c in out["cards"])
    out = _get(client, "/api/field/audits", workspace_id=2, session_type="tournament")
    assert _card(out, "river_nothing_bets_vs_fish")["reason"] == "tournament"
    card = _get(client, "/api/field/audits/checkback", workspace_id=2)
    assert card["hands"] == 0 and card["rows"][0]["key"] == "all"


@pytest.mark.parametrize("path", ["/api/field/audits", "/api/field/audits/checkback"])
def test_errors(client, path):
    assert client.get(path, params={"session_type": "spin"}).status_code == 422
    assert client.get(path, params={"chain": "not json"}).status_code == 422
    assert client.get(path, params={"chain": json.dumps([{"k": "line", "dsl": "river: H:B"}])}
                      ).status_code == 422          # not a matrix step
    assert client.get(path, params={"player_id": 999999}).status_code == 404
    assert client.get(path, params={"alias_id": 999999}).status_code == 404


def test_the_cache_follows_data_changes(client, db):
    first = _get(client, "/api/field/audits")
    assert _get(client, "/api/field/audits") == first
    classify(db, {"F": (True, 50)})                 # bumps the data generation
    card = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
    assert card["hands"] == 0


def test_a_class_edit_recomputes_only_the_fish_card(client, db, monkeypatch):
    """§17.2: a Fish / Reg edit bumps no data generation; only the fish card reads classes, so
    only it is keyed by them. The calls card (its open counts resolve chains) and the check-back
    card stay cached."""
    from app import config_sections as cs
    from app import player_markers as pm
    first = _get(client, "/api/field/audits")
    checkback = _get(client, "/api/field/audits/checkback")
    calls = []
    real = fa.resolve
    monkeypatch.setattr(fa, "resolve", lambda *a, **k: calls.append(1) or real(*a, **k))
    # R (a reg) set to fish by hand: N3 now counts
    db.execute("UPDATE players SET color_tag = ? WHERE username = 'R'", [str(pm.FISH_ID)])
    pm.bump_marker_counter()
    out = _get(client, "/api/field/audits")
    assert _row(_card(out, "river_nothing_bets_vs_fish"), "bet_35_50")["hands"] == 3
    assert _card(out, "river_calls_by_size") == _card(first, "river_calls_by_size")
    assert _card(out, "folds_to_delayed") == _card(first, "folds_to_delayed")
    assert _get(client, "/api/field/audits/checkback") == checkback
    # a rule edit (the reg rule's min_hands) as well: S (3 hands) becomes a fish by the rule
    game_types = cs.get_value(db, "game_types")
    game_types["reg_rule"]["min_hands"] = 3
    cs.put_value(db, "game_types", game_types)
    out = _get(client, "/api/field/audits")
    assert _row(_card(out, "river_nothing_bets_vs_fish"), "bet_35_50")["hands"] == 4
    assert _get(client, "/api/field/audits/checkback") == checkback
    assert calls == []


# ── helpers ─────────────────────────────────────────────────────────────────────────────────


def test_money_interval():
    assert fa.money(0, None, None) == (None, None, None)
    assert fa.money(1, 3.0, None) == (3.0, 3.0, None)
    won, mean, ci = fa.money(4, 8.0, 2.0)
    assert (won, mean) == (8.0, 2.0)
    assert ci == pytest.approx((2.0 - 1.96, 2.0 + 1.96))


def test_hv_bits_are_the_hv_steps_mask():
    from app.hand_value import category_bit
    from app.reports.chain import hv_index
    want = 0
    for key in fa.NOTHING_RIVER:
        want |= category_bit(hv_index("river", key))
    assert fa.NOTHING_MASK == want == fa.hv_bits("river", fa.NOTHING_RIVER)


# ── the 20k fixture ─────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
def test_cards_match_the_reports_chain_on_the_20k_fixture(bench_db_copy, monkeypatch):
    db = bench_db_copy("processed_20k")
    try:
        monkeypatch.setattr(app_db, "_conn", db)
        ready(db)
        invalidate_hero_cache()
        _clear()
        client = _app()
        out = _get(client, "/api/field/audits")
        for row in _card(out, "folds_to_delayed")["rows"]:
            assert _spot(client, row["steps"]) == row["hands"] == row["share"]["opps"]
        calls = _card(out, "river_calls_by_size")
        # This sample has both immediate calls and overcalls, with no rounding across edges.
        assert calls["hands"] == _spot(client, calls["steps"])
        for row in calls["rows"]:
            assert row["hands"] == row["open_hands"], row["key"]
        card = _get(client, "/api/field/audits/checkback")
        assert card["hands"] == _spot(client, card["steps"])
        # every open count is what its steps open (§11.1 "Open counts")
        for c in [*out["cards"], card]:
            for item in [c, *c["rows"]]:
                if item["steps"] is not None:
                    assert item["open_hands"] == _spot(client, item["steps"]), (
                        c["key"], item.get("key"))
        # every opponent a fish: the fish card is every nothing river bet the card's steps open
        hero = db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
        db.execute("DELETE FROM player_classifications WHERE workspace_id = 1")
        db.execute("INSERT INTO player_classifications (player_id, workspace_id, is_reg, hands) "
                   "SELECT id, 1, FALSE, 1000 FROM players WHERE id <> ?", [hero])
        from app import data_generation
        data_generation.bump()
        nothing = _card(_get(client, "/api/field/audits"), "river_nothing_bets_vs_fish")
        assert nothing["hands"] > 0
        assert nothing["hands"] == _spot(client, nothing["steps"]) == nothing["open_hands"]
    finally:
        _clear()
        db.close()
        invalidate_hero_cache()
