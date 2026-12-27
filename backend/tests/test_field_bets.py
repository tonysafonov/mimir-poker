"""The Field's bet-facts readers (app/field_bets.py, app/api/field_bets.py; docs/specs/FIELD.md §7,
§8, §9, §14.6, tests listed in §19): GET /api/field/responses, /aggression, /showdowns and
/name-sizes on small GG hands built per case (the import writes their hp_bets / hp_bet_answers
rows), and on the 20k fixture: a cell's steps open as many of the hero's hands as it counts.

Hand2Note shows no field: the expected values are the rules the spec chose (FIELD.md §16.2), on
hands where they can be counted by hand. Blinds are $0.5 / $1, so amounts are in big blinds.
"""

from __future__ import annotations

import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app import field_bets as fb
from app.api import field_bets as api
from app.hand_value import CATEGORY_ROWS as HV_ROWS
from app.heroes import invalidate_hero_cache
from app.reports import chain as chain_mod
from app.reports.chain import parse_chain, resolved_ids
from app.targets import Target
from tests.test_field_cohorts import add_hero_account, classify, import_texts, pid, ready
from tests.test_h2n_matcher import hh

BOARD = ["2c", "7d", "Jh", "3s", "9d"]

# Reg rule min_hands is 10 (the default): A, B regs; C, D fish with enough hands; E no row
TYPES = {"A": (True, 40), "B": (True, 40), "C": (False, 50), "D": (False, 50), "E": None}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    fb.clear_cache()
    chain_mod.clear_cache()


@pytest.fixture
def load(db, monkeypatch):
    """`load(*texts)` imports the hands into a fresh database, types the players (TYPES) and
    returns a client of the four routes."""
    monkeypatch.setattr(app_db, "_conn", db)
    ready(db)

    def _load(*texts: str) -> TestClient:
        import_texts(db, list(texts))
        classify(db, {n: v for n, v in TYPES.items() if _exists(db, n)})
        _clear()
        return _app()

    yield _load
    _clear()
    invalidate_hero_cache()


def _exists(db, name: str) -> bool:
    return db.execute("SELECT 1 FROM players WHERE username = ?", [name]).fetchone() is not None


def _get(client, path: str, **params) -> dict:
    if "chain" in params:
        params["chain"] = json.dumps(params["chain"])
    r = client.get(f"/api/field/{path}", params={"workspace_id": 1, **params})
    assert r.status_code == 200, r.text
    return r.json()


def _row(out: dict, key: str) -> dict:
    return next(r for r in out["rows"] if r["key"] == key)


def _cell(row: dict, bucket: str) -> dict:
    return next(c for c in row["cells"] if c["bucket"] == bucket)


def _f(freq: dict | None) -> tuple[int, int] | None:
    return None if freq is None else (freq["hits"], freq["opps"])


def _answers(side: dict | None) -> tuple | None:
    """(bets, folds, calls, raises) of a BetAnswers."""
    if side is None:
        return None
    return (side["bets"], side["fold"]["hits"], side["call"]["hits"], side["raise"]["hits"])


# ── Hands ───────────────────────────────────────────────────────────────────────────────────
# Orders run clockwise from the button: 6-max BTN, SB, BB, EP, MP, CO.

# Hero steals from the BTN (2.5 bb); A (SB) folds, B (BB) calls. Flop (pot 5.5): Hero c-bets 2,
# B folds: required 2 / 7.5.
R1 = hh(["Hero", "A", "B", "C", "D", "E"],
        "C F, D F, E F, Hero R2.5, A F, B C | B X, Hero B2, B F",
        hero="Hero", cards={"Hero": "AhKd"}, board=BOARD, collected={"Hero": 7.5}, hand_no=101)
# Hero folds first. A steals from the BTN: B (reg) folds, C (fish) calls. Flop: A c-bets 2,
# C folds. Field bets made after the target had folded.
R2 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero F, D F, E F, A R2.5, B F, C C | C X, A B2, C F",
        hero="Hero", cards={"Hero": "AhKd"}, board=BOARD, collected={"A": 7.5}, hand_no=102)
# A steals and Hero (BB) calls; A c-bets, Hero calls; A bets the turn, Hero folds: every bet
# answered by the target, so on neither side.
R3 = hh(["A", "B", "Hero", "C", "D", "E"],
        "C F, D F, E F, A R2.5, B F, Hero C | Hero X, A B2, Hero C | Hero X, A B5, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, board=BOARD, collected={"A": 14.5}, hand_no=103)
# Hero (EP) opens 2.5, D (MP) folds, E (CO) folds, A (BTN) 3-bets to 8, everyone folds.
G1 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero R2.5, D F, E F, A R8, B F, C F, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"A": 12}, hand_no=201)
# Hero steals from the BTN, A (SB) calls, B (BB) squeezes to 12, both fold.
G2 = hh(["Hero", "A", "B", "C", "D", "E"],
        "C F, D F, E F, Hero R2.5, A C, B R12, Hero F, A F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"B": 17}, hand_no=202)
# Hero folds, D (MP) limps, A (BTN) isolates to 4: B, C fold, D (a limper) folds.
G3 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero F, D C, E F, A R4, B F, C F, D F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"A": 6.5}, hand_no=203)
# D (EP) opens, Hero (MP) 3-bets to 8, everyone folds, D (the raiser) folds.
G4 = hh(["A", "B", "C", "D", "Hero", "E"],
        "D R2.5, Hero R8, E F, A F, B F, C F, D F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 12}, hand_no=204)
# Hero (EP) opens, D (MP) 3-bets to 8, the rest fold, Hero 4-bets to 20, D (the 3-bettor) folds.
G5 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero R2.5, D R8, E F, A F, B F, C F, Hero R20, D F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 29.5}, hand_no=205)
# Heads-up: Hero (button, SB) raises to 2.5, A (BB) 3-bets to 8, Hero folds.
G6 = hh(["Hero", "A"], "Hero R2.5, A R8, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"A": 10.5}, hand_no=206)
# Hero (CO) steals to 2.4 (the >2–2.5 bb bucket), C (BTN) folds, A (SB) 3-bets, B folds, Hero folds.
G7 = hh(["C", "A", "B", "D", "E", "Hero"],
        "D F, E F, Hero R2.4, C F, A R9, B F, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"A": 12.4}, hand_no=207)
# Hero is the BB. C (EP) opens, D (MP) 3-bets to 8 before Hero acts; everyone folds, Hero to the
# 3-bet, C last. Hero was still in the hand when C opened: the open is on neither side.
T1 = hh(["A", "B", "Hero", "C", "D", "E"],
        "C R2.5, D R8, E F, A F, B F, Hero F, C F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"D": 12}, hand_no=501)
# Hero (BB) calls A's steal with B (SB); flop: A c-bets 3 into three players, B calls, Hero
# folds; turn: A bets 5, B folds. The turn bet was made after Hero had folded: against everyone.
T2 = hh(["A", "B", "Hero", "C", "D", "E"],
        "C F, D F, E F, A R2.5, B C, Hero C | B X, Hero X, A B3, B C, Hero F | B X, A B5, B F",
        hero="Hero", cards={"Hero": "AhKd"}, board=BOARD, collected={"A": 18.5}, hand_no=502)
# Hero (EP, 10 bb) moves all-in first in: bucket no_room. Everyone folds.
N1 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero R10, D F, E F, A F, B F, C F",
        stacks={"Hero": 10}, hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 11.5},
        hand_no=301)

# A (BTN) steals, Hero (BB) calls; A c-bets 2, Hero calls; the turn goes check, check; A bets
# 4 on the river (pot 9.5: the 40-60% bucket), Hero calls. Both show: A has two pair (7, 2).
S1 = hh(["A", "B", "Hero", "C", "D", "E"],
        "C F, D F, E F, A R2.5, B F, Hero C | Hero X, A B2, Hero C | Hero X, A X | Hero X, A B4, Hero C",
        hero="Hero", cards={"Hero": "AhKd", "A": "7c2s"}, shows=("Hero", "A"), board=BOARD,
        collected={"A": 17.5}, hand_no=401)
# Hero folds first. A steals, C (BB) calls; A c-bets, C calls; turn checked; A bets 4 on the
# river, C calls. Both show: A two pair, C queens (an overpair to the J-high board).
S2 = hh(["A", "B", "C", "Hero", "D", "E"],
        "Hero F, D F, E F, A R2.5, B F, C C | C X, A B2, C C | C X, A X | C X, A B4, C C",
        hero="Hero", cards={"Hero": "AhKd", "A": "7c2s", "C": "QcQs"}, shows=("A", "C"),
        board=BOARD, collected={"A": 17.5}, hand_no=402)
# Hero (BTN) steals, B (BB) calls; Hero bets 2, 3 (turn barrel), 6 (river barrel), B calls
# every one; both show.
S3 = hh(["Hero", "A", "B", "C", "D", "E"],
        "C F, D F, E F, Hero R2.5, A F, B C | B X, Hero B2, B C | B X, Hero B3, B C | B X, Hero B6, B C",
        hero="Hero", cards={"Hero": "AhKd", "B": "9c9s"}, shows=("Hero", "B"), board=BOARD,
        collected={"Hero": 27.5}, hand_no=403)


# ── Response to your bets (§7) ──────────────────────────────────────────────────────────────


def test_rows_and_buckets_are_always_all_present(load):
    out = _get(load(R1), "responses")
    assert [r["key"] for r in out["rows"]] == list(fb.RESPONSE_ROW_KEYS)
    assert list(fb.RESPONSE_ROW_KEYS) == [
        "open", "steal_co", "steal_btn", "steal_sb", "iso", "three_bet_ip", "three_bet_oop",
        "squeeze", "four_bet", "flop_cbet_srp_ip", "flop_cbet_srp_oop", "flop_cbet_3bp_ip",
        "flop_cbet_3bp_oop", "flop_cbet_multiway", "flop_bet_vs_check", "turn_barrel",
        "turn_delayed", "turn_probe", "river_barrel", "river_after_check", "river_lead"]
    lists = {"pre": fb.PRE_SIZE_BUCKETS, "reraise": fb.RERAISE_SIZE_BUCKETS,
             "post": fb.POST_SIZE_BUCKETS}
    for key, street, kind, _steps, _cond in fb.RESPONSE_ROWS:
        row = _row(out, key)
        assert row["street"] == street
        assert [c["bucket"] for c in row["cells"]] == list(lists[kind])
    assert out["cohort"] == "all" and out["session_type"] == "cash"
    assert out["hands"] == 1 and out["unstored"] == 0


def test_the_targets_bets_are_against_me_the_fields_against_everyone(load):
    out = _get(load(R1, R2, R3), "responses")
    steal = _row(out, "steal_btn")
    # Hero's steal (A folds, B calls) and A's steal in R2 (B folds, C calls); A's steal in R3
    # was answered by Hero: on neither side
    assert _answers(steal["total"]["vs_me"]) == (1, 0, 1, 0)
    assert _answers(steal["total"]["field"]) == (1, 0, 1, 0)
    assert steal["total"]["bets"] == 2
    cbet = _row(out, "flop_cbet_srp_ip")
    # Hero's c-bet and A's c-bet in R2 each folded to; A's c-bet in R3 was called by Hero
    assert _answers(cbet["total"]["vs_me"]) == (1, 1, 0, 0)
    assert _answers(cbet["total"]["field"]) == (1, 1, 0, 0)
    # the turn bet Hero folded to is nobody's
    assert _row(out, "turn_barrel")["total"]["bets"] == 0
    assert _row(out, "turn_barrel")["total"]["field"] is None


def test_a_bet_the_target_was_still_in_the_hand_for_is_on_neither_side(load, db):
    client = load(T1)
    # the facts hold C's open, answered by D alone (his 3-bet), not by Hero
    assert db.execute("SELECT COUNT(*) FROM hp_bets WHERE spot = ?",
                      [fb.S["open"]]).fetchone()[0] == 1
    out = _get(client, "responses")
    # C's open was re-raised before Hero acted: Hero answered only the 3-bet, but he was in the
    # hand when C opened, so the open is not against everyone (FIELD.md §1.2)
    assert _row(out, "open")["total"]["field"] is None
    assert _row(out, "open")["total"]["bets"] == 0
    assert _row(out, "three_bet_ip")["total"]["field"] is None
    assert _row(out, "three_bet_oop")["total"]["field"] is None
    agg = _get(client, "aggression")
    # D's 3-bet answers C's open while Hero was in: no field answer to a first raise
    assert agg["vs_open"] == [] and agg["vs_3bet"] == []


def test_a_bet_after_the_target_folded_is_against_everyone(load):
    client = load(T2)
    out = _get(client, "responses")
    # Hero answered the steal and the flop c-bet (in the hand for both), then folded: A's turn
    # bet, folded to by B, is against everyone
    assert _row(out, "steal_btn")["total"]["field"] is None
    assert _row(out, "flop_cbet_multiway")["total"]["field"] is None
    assert _answers(_row(out, "turn_barrel")["total"]["field"]) == (1, 1, 0, 0)
    assert _row(out, "turn_barrel")["total"]["vs_me"] is None
    agg = _get(client, "aggression")
    tb = next(r for r in agg["raises"] if r["key"] == "vs_turn_barrel")
    assert _f(tb["total"]["field"]) == (0, 1) and tb["total"]["vs_me"] is None


def test_fold_call_raise_share_the_bets_and_add_up(load):
    out = _get(load(R1, R2, G1), "responses")
    for row in out["rows"]:
        for part in (*row["cells"], row["total"]):
            for side in ("field", "vs_me"):
                a = part[side]
                if a is None:
                    continue
                assert a["fold"]["opps"] == a["call"]["opps"] == a["raise"]["opps"] == a["bets"]
                assert a["fold"]["hits"] + a["call"]["hits"] + a["raise"]["hits"] == a["bets"]
                lo, hi = a["fold"]["ci"]
                assert lo <= a["fold"]["pct"] <= hi
    # Hero's open was 3-bet: outcome raised
    assert _answers(_row(out, "open")["total"]["vs_me"]) == (1, 0, 0, 1)


def test_cohort_counts_a_bet_only_when_every_responder_is_in_it(load):
    client = load(R1, R2)
    steal = lambda out: _row(out, "steal_btn")["total"]          # noqa: E731
    cbet = lambda out: _row(out, "flop_cbet_srp_ip")["total"]    # noqa: E731
    reg = _get(client, "responses", cohort="reg")
    assert reg["cohort"] == "reg"
    # Hero's steal: A and B, both regs. A's steal: B (reg) and C (fish): out under either cohort
    assert _answers(steal(reg)["vs_me"]) == (1, 0, 1, 0) and steal(reg)["field"] is None
    assert _answers(cbet(reg)["vs_me"]) == (1, 1, 0, 0) and cbet(reg)["field"] is None
    fish = _get(client, "responses", cohort="fish")
    assert steal(fish)["vs_me"] is None and steal(fish)["field"] is None
    # A's c-bet was answered by C alone, a fish
    assert cbet(fish)["vs_me"] is None and _answers(cbet(fish)["field"]) == (1, 1, 0, 0)
    assert cbet(fish)["bets"] == 1
    untyped = _get(client, "responses", cohort="untyped")
    assert all(r["total"]["bets"] == 0 for r in untyped["rows"])


# 3-handed (BTN, SB, BB). Hero steals, C (SB, fish) 3-bets, A (BB, reg) folds, Hero folds: the
# steal's responder is C alone (the responders stop at the raiser), but A was still to answer it.
K1 = hh(["Hero", "C", "A"], "Hero R2.5, C R8, A F, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"C": 11.5}, hand_no=601)
# The same with D (BB, fish) behind: every player still to answer the steal is a fish.
K2 = hh(["Hero", "C", "D"], "Hero R2.5, C R8, D F, Hero F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"C": 11.5}, hand_no=602)
# The same steal folded around by C and A: both are responders.
K3 = hh(["Hero", "C", "A"], "Hero R2.5, C F, A F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 4}, hand_no=603)


def test_cohort_reads_every_player_still_to_answer_however_the_bet_was_answered(load):
    """FIELD.md §6.4 / §7.1: a raised bet needs every player still to answer it in the cohort,
    as a folded one does, not only the players up to the raiser."""
    client = load(K1, K2, K3)
    steal = lambda out: _row(out, "steal_btn")["total"]["vs_me"]      # noqa: E731
    # under All: three steals, two 3-bet, one folded around
    assert _answers(steal(_get(client, "responses"))) == (3, 1, 0, 2)
    # Fish: K1's 3-bet is out (A, a reg, was still to answer), K2's is in (Hero's own fold to
    # the 3-bet is no answer to his steal); K3 has A too
    assert _answers(steal(_get(client, "responses", cohort="fish"))) == (1, 0, 0, 1)
    # Regs: K1 and K3 have C, a fish: nothing
    assert steal(_get(client, "responses", cohort="reg")) is None


# Hero and Hero2 (a second hero account, no class) at one table. Hero steals from the BTN, A
# (SB, reg) folds, Hero2 (BB) folds: the only field seat still to answer is A.
W1 = hh(["Hero", "A", "Hero2", "C", "D", "E"], "C F, D F, E F, Hero R2.5, A F, Hero2 F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 4}, hand_no=701)
# Heads-up between the two accounts: Hero's open is answered by Hero2 alone, no field seat.
W2 = hh(["Hero", "Hero2"], "Hero R2.5, Hero2 F",
        hero="Hero", cards={"Hero": "AhKd"}, collected={"Hero": 3.5}, hand_no=702)


def test_a_second_hero_account_is_not_a_player_to_answer_in_a_cohort(load, db):
    """FIELD.md §1.1 / §7.1: a hero target's other accounts are left out of the field, so the
    cohort of his bets reads the field seats still to answer them only (as the fish card does,
    app/field_audits.py). A bet only the left-out seats answer is in no cohort, All included.
    Not checked against Hand2Note's output."""
    client = load(W1, W2)
    add_hero_account(db, "Hero2")
    _clear()
    me = pid(db, "Hero")

    def bets(cohort: str) -> int:
        out = _get(client, "responses", cohort=cohort, player_id=me)
        return sum(r["total"]["vs_me"]["bets"] for r in out["rows"]
                   if r["total"]["vs_me"] is not None)

    # W1: A (a reg) is the one field seat to answer; Hero2 (no class) does not take it out
    steal = _row(_get(client, "responses", cohort="reg", player_id=me), "steal_btn")["total"]
    assert _answers(steal["vs_me"]) == (1, 1, 0, 0)
    assert bets("reg") == 1
    # W2: answered by Hero2 alone, so no field seat answers it: in no cohort, All included
    # (§1.1: Hero2's fold is not a field answer), and the class cohorts split All's bets
    assert bets("untyped") == 0 and bets("fish") == 0
    assert bets("all") == 1
    assert bets("all") == sum(bets(k) for k in ("fish", "reg", "untyped"))
    # "Your sizes" stays any cohort: W2's open is still one of the target's bets
    rows = _get(client, "responses", player_id=me)["rows"]
    assert sum(r["total"]["my_bets"] for r in rows) == 2


def test_required_band_is_every_bet_of_the_cell_any_cohort(load):
    client = load(R1, R2)
    for cohort in ("all", "fish"):
        cell = _cell(_row(_get(client, "responses", cohort=cohort), "flop_cbet_srp_ip"),
                     "bet_35_50")
        # both c-bets: 2 into 5.5, risk / (pot + risk) = 2 / 7.5
        assert cell["required"] == [pytest.approx(100 * 2 / 7.5, abs=1e-3)] * 2
        assert cell["required_mid"] == pytest.approx(100 * 2 / 7.5, abs=1e-3)
    out = _get(client, "responses")
    steal = _row(out, "steal_btn")
    # a steal to 2.5 into 1.5: 2.5 / 4
    assert steal["total"]["required"] == [pytest.approx(62.5, abs=1e-3)] * 2
    assert _cell(steal, "pre_open_2bb")["required"] is None        # no bets
    assert _row(out, "turn_barrel")["total"]["required"] is None


# Hero (BTN) steals, A (SB, 5.5 bb) and B (BB) call; Hero c-bets 3, A calls all-in, B calls;
# Hero bets the turn (a barrel), B folds. A is still in: the fold did not win the pot at once.
AB = hh(["Hero", "A", "B", "C", "D", "E"],
        "C F, D F, E F, Hero R2.5, A C, B C | A X, B X, Hero B3, A C, B C | B X, Hero B6, B F",
        stacks={"A": 5.5}, hero="Hero", cards={"Hero": "AhKd", "A": "4c5h"}, shows=("Hero", "A"),
        board=BOARD, collected={"Hero": 16.5}, hand_no=601)


def test_a_bet_with_an_all_in_player_behind_has_answers_but_no_needed_band(load):
    out = _get(load(AB), "responses")
    barrel = _row(out, "turn_barrel")["total"]
    # B's fold is an answer to the bet (§7.1), the bet's price is not in the band (§6.4)
    assert _answers(barrel["vs_me"]) == (1, 1, 0, 0)
    assert barrel["required"] is None and barrel["required_mid"] is None
    # the flop c-bet was made with nobody all-in: its band is there
    assert _row(out, "flop_cbet_multiway")["total"]["required"] is not None


def test_no_room_has_no_band_and_no_steps(load):
    out = _get(load(N1), "responses")
    row = _row(out, "open")
    cell = _cell(row, "no_room")
    assert _answers(cell["vs_me"]) == (1, 1, 0, 0)
    assert cell["required"] is None and cell["required_mid"] is None
    assert cell["steps"] is None and cell["open_bets"] == 0
    # the total holds every size, the all-in included
    assert row["total"]["required"] is not None


def test_steps_and_open_bets(load):
    out = _get(load(R1, R2, G1, G6, G7), "responses")
    p02 = {"k": "row", "key": "P02", "label": "Raise 1st In"}
    assert _row(out, "open")["steps"] == [{"k": "pos", "v": ["EP", "MP"]}, p02]
    assert _row(out, "steal_co")["steps"] == [{"k": "pos", "v": ["CO"]}, p02]
    assert _row(out, "steal_btn")["steps"] == [{"k": "pos", "v": ["BTN"]}, p02]
    # heads-up included: the SB step names SBHU too
    assert _row(out, "steal_sb")["steps"] == [{"k": "pos", "v": ["SB", "SBHU"]}, p02]
    assert _answers(_row(out, "steal_sb")["total"]["vs_me"]) == (1, 0, 0, 1)
    co = _cell(_row(out, "steal_co"), "pre_open_2_25bb")
    assert co["steps"] == [{"k": "pos", "v": ["CO"]}, p02,
                           {"k": "betsize", "bucket": "pre_open_2_25bb",
                            "label": "Raise >2–2.5bb"}]
    assert co["open_bets"] == 1
    # a cell without the target's bets opens nothing, but keeps its steps
    lt = _cell(_row(out, "steal_co"), "pre_open_2bb")
    assert lt["open_bets"] == 0 and lt["steps"] is not None
    cbet = _row(out, "flop_cbet_srp_ip")
    assert cbet["steps"] == [{"k": "pot", "v": ["single_raised"], "role": "raiser", "place": "ip",
                              "players": "heads_up"},
                             {"k": "row", "key": "RC01", "label": "Continuation Bet Flop"}]
    assert _cell(cbet, "bet_35_50")["steps"][-1] == {
        "k": "betsize", "bucket": "bet_35_50", "label": ">35–50% pot"}
    assert _cell(cbet, "bet_35_50")["open_bets"] == 1
    assert _row(out, "turn_barrel")["steps"] == [
        {"k": "row", "key": "RC02", "label": "2nd Barrel Turn"}]
    assert _row(out, "river_barrel")["steps"] == [
        {"k": "line", "dsl": "turn: H:B[last] | H:R[last]; river: H:B",
         "label": "River bet after a turn bet or raise"}]
    # re-raise rows and rows without an exact step have none
    for key in ("iso", "three_bet_ip", "three_bet_oop", "squeeze", "four_bet",
                "flop_bet_vs_check", "turn_delayed", "turn_probe", "river_after_check",
                "river_lead"):
        row = _row(out, key)
        assert row["steps"] is None
        assert all(c["steps"] is None and c["open_bets"] == 0 for c in row["cells"])
    # every step parses as a chain
    for row in out["rows"]:
        for c in row["cells"]:
            if c["steps"] is not None:
                parse_chain(json.dumps(c["steps"]))


def test_open_bets_is_any_cohort(load):
    out = _get(load(R1, R2), "responses", cohort="fish")
    cell = _cell(_row(out, "steal_btn"), "pre_open_2_25bb")
    assert cell["vs_me"] is None and cell["open_bets"] == 1


def test_my_bets_is_any_cohort(load):
    # "Your sizes" (§7.3) reads my_bets: the target's bets per cell whatever the cohort. R1's
    # steal and c-bet are answered by regs only: no vs_me under fish, the same my_bets
    client = load(R1, R2, G1, G6, G7)
    every = _get(client, "responses")
    for cohort in ("fish", "reg", "untyped"):
        out = _get(client, "responses", cohort=cohort)
        for row_all, row in zip(every["rows"], out["rows"]):
            assert row["total"]["my_bets"] == row_all["total"]["my_bets"], (cohort, row["key"])
            for c_all, c in zip(row_all["cells"], row["cells"]):
                assert c["my_bets"] == c_all["my_bets"], (cohort, row["key"], c["bucket"])
    fish = _get(client, "responses", cohort="fish")
    steal = _row(fish, "steal_btn")
    assert steal["total"]["vs_me"] is None and steal["total"]["my_bets"] == 1
    assert _cell(steal, "pre_open_2_25bb")["my_bets"] == 1
    assert _cell(_row(fish, "flop_cbet_srp_ip"), "bet_35_50")["my_bets"] == 1
    # under All it is the vs_me count, cell by cell and per row (no_room included)
    for row in every["rows"]:
        assert row["total"]["my_bets"] == (row["total"]["vs_me"] or {"bets": 0})["bets"]
        assert row["total"]["my_bets"] == sum(c["my_bets"] for c in row["cells"])
        for c in row["cells"]:
            assert c["my_bets"] == (c["vs_me"] or {"bets": 0})["bets"], (row["key"], c["bucket"])


def test_unstored_hands_are_counted_and_skipped(load, db):
    client = load(R1, R2)
    hero = pid(db, "Hero")
    hand = db.execute("SELECT hand_id FROM hand_players WHERE player_id = ? ORDER BY hand_id "
                      "LIMIT 1", [hero]).fetchone()[0]
    rows = [r[0] for r in db.execute("SELECT id FROM hand_players WHERE hand_id = ?",
                                     [hand]).fetchall()]
    # the state before the background fill reached the hand: no rows, h2n_bets NULL
    db.execute(f"DELETE FROM hp_bets WHERE hp_id IN ({', '.join(map(str, rows))})")
    db.execute(f"DELETE FROM hp_bet_answers WHERE hp_id IN ({', '.join(map(str, rows))})")
    db.execute("UPDATE hand_players SET h2n_bets = NULL WHERE hand_id = ?", [hand])
    data_generation.bump()
    for path in ("responses", "aggression", "showdowns"):
        out = _get(client, path)
        assert out["unstored"] == 1 and out["hands"] == 2
    before = sum(r["total"]["bets"] for r in _get(client, "responses")["rows"])
    assert before > 0


def test_a_new_import_is_counted(load, db):
    client = load(R1)
    assert _row(_get(client, "responses"), "steal_btn")["total"]["field"] is None
    import_texts(db, [R2])          # bumps the data generation: the cache is dropped
    assert _answers(_row(_get(client, "responses"), "steal_btn")["total"]["field"]) == (1, 0, 1, 0)


def test_a_filter_narrows_the_hands(load):
    client = load(R1, R2, G1)
    out = _get(client, "responses", chain=[{"k": "pos", "v": ["BTN"]}])
    assert out["hands"] == 1
    assert _row(out, "steal_btn")["total"]["field"] is None
    assert _answers(_row(out, "steal_btn")["total"]["vs_me"]) == (1, 0, 1, 0)
    assert _row(out, "open")["total"]["bets"] == 0


# ── How they fight back (§8) ────────────────────────────────────────────────────────────────


def _open_row(out: dict, pos: str, opener: str) -> dict | None:
    return next((r for r in out["vs_open"] if r["pos"] == pos and r["opener"] == opener), None)


def test_three_bet_and_squeeze_by_after_call(load):
    out = _get(load(G1, G2), "aggression")
    # G1: A (BTN) 3-bets Hero's EP open with nobody calling
    btn = _open_row(out, "BTN", "EP")
    assert _f(btn["three_bet"]["vs_me"]) == (1, 1) and _f(btn["squeeze"]["vs_me"]) == (0, 1)
    assert _f(_open_row(out, "BTN", "any")["three_bet"]["vs_me"]) == (1, 1)
    # MP and CO folded to it
    assert _f(_open_row(out, "MP", "EP")["fold"]["vs_me"]) == (1, 1)
    assert _f(_open_row(out, "CO", "any")["fold"]["vs_me"]) == (1, 1)
    # G2: A (SB) calls Hero's steal, B (BB) squeezes after the call
    assert _f(_open_row(out, "SB", "BTN")["call"]["vs_me"]) == (1, 1)
    bb = _open_row(out, "BB", "BTN")
    assert _f(bb["squeeze"]["vs_me"]) == (1, 1) and _f(bb["three_bet"]["vs_me"]) == (0, 1)
    # the four shares share their answers
    for r in out["vs_open"]:
        for side in ("field", "vs_me"):
            fs = [r[k][side] for k in ("three_bet", "squeeze", "call", "fold")]
            if fs[0] is None:
                assert all(f is None for f in fs)
                continue
            assert len({f["opps"] for f in fs}) == 1
            assert sum(f["hits"] for f in fs) == fs[0]["opps"]
    # the blinds answer the 3-bet in G1, not the open
    assert _open_row(out, "SB", "EP") is None and _open_row(out, "BB", "EP") is None


def test_positions_in_order_any_first(load):
    out = _get(load(G1, G2, G3), "aggression")
    order = list(fb.POSITIONS)
    keys = [(r["pos"], r["opener"]) for r in out["vs_open"]]
    assert keys == sorted(keys, key=lambda k: (order.index(k[0]),
                                               -1 if k[1] == "any" else order.index(k[1])))
    assert all(keys[i][1] == "any" for i in range(len(keys))
               if i == 0 or keys[i - 1][0] != keys[i][0])


def test_limpers_are_left_out_of_answers_to_a_first_raise(load):
    out = _get(load(G3), "aggression")
    # A isolates D's limp: the blinds' folds count (against everyone: Hero folded first), D's
    # fold (he limped) does not
    assert _f(_open_row(out, "SB", "BTN")["fold"]["field"]) == (1, 1)
    assert _f(_open_row(out, "BB", "any")["fold"]["field"]) == (1, 1)
    assert all(r["pos"] != "MP" for r in out["vs_open"])
    assert all(r[k]["vs_me"] is None for r in out["vs_open"]
               for k in ("three_bet", "squeeze", "call", "fold"))


def test_blinds_against_a_steal_by_size(load):
    out = _get(load(G2, G7), "aggression")
    pairs = [(r["defender"], r["stealer"]) for r in out["vs_steal"]]
    # B (BB) answers A's 3-bet in G7, not Hero's steal: no BB vs CO row
    assert pairs == [("SB", "CO"), ("SB", "BTN"), ("BB", "BTN")]
    for r in out["vs_steal"]:
        assert [c["bucket"] for c in r["cells"]] == list(fb.PRE_SIZE_BUCKETS)
        assert r["total"]["bucket"] == "all"
    sb_btn = next(r for r in out["vs_steal"] if r["stealer"] == "BTN" and r["defender"] == "SB")
    # G2: Hero's 2.5 bb steal, A (SB) calls
    assert _f(sb_btn["total"]["call"]["vs_me"]) == (1, 1)
    cell = next(c for c in sb_btn["cells"] if c["bucket"] == "pre_open_2_25bb")
    assert _f(cell["call"]["vs_me"]) == (1, 1)
    assert all(c["call"]["vs_me"] is None for c in sb_btn["cells"]
               if c["bucket"] != "pre_open_2_25bb")
    bb_btn = next(r for r in out["vs_steal"] if r["stealer"] == "BTN" and r["defender"] == "BB")
    assert _f(bb_btn["total"]["three_bet"]["vs_me"]) == (1, 1)
    # G7: Hero's 2.4 bb steal from the CO: A (SB) 3-bets, B (BB) answers the 3-bet, not the steal
    sb_co = next(r for r in out["vs_steal"] if r["stealer"] == "CO" and r["defender"] == "SB")
    assert _f(sb_co["total"]["three_bet"]["vs_me"]) == (1, 1)
    assert _f(next(c for c in sb_co["cells"]
                   if c["bucket"] == "pre_open_2_25bb")["three_bet"]["vs_me"]) == (1, 1)


def test_heads_up_blinds_are_sbhu_and_bbhu(load):
    out = _get(load(G6), "aggression")
    row = _open_row(out, "BBHU", "SBHU")
    assert _f(row["three_bet"]["vs_me"]) == (1, 1)
    assert _open_row(out, "BBHU", "any") is not None
    # heads-up blinds are not defenders against a steal here
    assert out["vs_steal"] == []


def test_answers_to_a_re_raise_by_was_raiser(load):
    out = _get(load(G4, G5), "aggression")
    # G4: Hero 3-bets D's EP open, D folds
    assert [r["pos"] for r in out["vs_3bet"]] == ["EP"]
    ep = out["vs_3bet"][0]
    assert _f(ep["fold"]["vs_me"]) == (1, 1) and _f(ep["raise"]["vs_me"]) == (0, 1)
    assert ep["fold"]["field"] is None
    # G5: Hero 4-bets D's 3-bet, D (the 3-bettor) folds; Hero's own answer to the 3-bet is no
    # field answer
    assert [r["pos"] for r in out["vs_4bet"]] == ["MP"]
    assert _f(out["vs_4bet"][0]["fold"]["vs_me"]) == (1, 1)
    # the non-raisers' folds to a re-raise are not in these tables
    assert all(r["pos"] in ("EP",) for r in out["vs_3bet"])


def test_raises_by_size(load):
    out = _get(load(R1, R2, S3), "aggression")
    assert [r["key"] for r in out["raises"]] == [
        "vs_flop_cbet_check_raise", "vs_flop_cbet_raise", "vs_turn_barrel", "vs_turn_delayed",
        "vs_turn_probe", "vs_river_barrel", "vs_river_after_check", "vs_river_lead"]
    for r in out["raises"]:
        assert [c["bucket"] for c in r["cells"]] == list(fb.POST_SIZE_BUCKETS)
    cr = next(r for r in out["raises"] if r["key"] == "vs_flop_cbet_check_raise")
    # B checked to Hero's c-bets (R1: fold; S3: call); C checked to A's (R2: fold)
    assert _f(cr["total"]["vs_me"]) == (0, 2) and _f(cr["total"]["field"]) == (0, 1)
    assert _f(next(r for r in out["raises"] if r["key"] == "vs_flop_cbet_raise")["total"]["vs_me"]) is None
    tb = next(r for r in out["raises"] if r["key"] == "vs_turn_barrel")
    assert _f(tb["total"]["vs_me"]) == (0, 1)


def test_the_cohort_is_the_answering_players(load):
    client = load(G2)
    reg = _get(client, "aggression", cohort="reg")
    # A and B are regs: both answers stay
    assert _f(_open_row(reg, "BB", "BTN")["squeeze"]["vs_me"]) == (1, 1)
    fish = _get(client, "aggression", cohort="fish")
    assert fish["vs_open"] == [] and fish["vs_steal"] == []


# ── What they show down (§9) ────────────────────────────────────────────────────────────────


def _sd(out: dict, street: str, part: str, side: str, bucket: str = "all") -> dict:
    st = next(s for s in out["streets"] if s["street"] == street)
    s = st[part][side]
    return s["total"] if bucket == "all" else next(c for c in s["cells"] if c["bucket"] == bucket)


def _group_of(db, name: str, hand_no: int, street: str) -> str:
    hv = db.execute(
        f"SELECT hp.hv_{street} FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        f"JOIN hands h ON h.id = hp.hand_id WHERE p.username = ? AND h.raw_text LIKE ?",
        [name, f"%#RC{hand_no:09d}%"]).fetchone()[0]
    return fb.STRENGTH_GROUP_OF[fb.hv_key(street, hv)]


def test_bettors_and_callers_sides(load, db):
    out = _get(load(S1, S2, S3), "showdowns")
    assert [s["street"] for s in out["streets"]] == ["turn", "river"]
    # S1: A bets the river, Hero calls: what A showed when Hero called
    me = _sd(out, "river", "bettors", "vs_me", "bet_35_50")
    assert (me["bets"], me["called"], me["shown"]) == (1, 1, 1)
    assert me["groups"]["two_pair_plus"] == 1
    assert _group_of(db, "A", 401, "river") == "two_pair_plus"
    # S2: A bets, C calls, nobody asked Hero: against everyone
    field = _sd(out, "river", "bettors", "field", "bet_35_50")
    assert (field["bets"], field["called"], field["shown"]) == (1, 1, 1)
    callers = _sd(out, "river", "callers", "field", "bet_35_50")
    assert (callers["bets"], callers["called"], callers["shown"]) == (1, 1, 1)
    assert callers["groups"][_group_of(db, "C", 402, "river")] == 1
    assert _group_of(db, "C", 402, "river") == "top_pair"
    # S3: Hero bets the turn and the river, B calls both: what B called Hero with
    for street in ("turn", "river"):
        call = _sd(out, street, "callers", "vs_me")
        assert (call["bets"], call["called"], call["shown"]) == (1, 1, 1)
        assert call["groups"][_group_of(db, "B", 403, street)] == 1
    # Hero's bets are never a field bettor, Hero's calls never a field caller
    assert _sd(out, "river", "bettors", "field")["bets"] == 1
    assert _sd(out, "river", "callers", "vs_me")["bets"] == 1
    assert _sd(out, "turn", "bettors", "vs_me")["bets"] == 0


def test_groups_and_categories_add_up_to_shown(load):
    out = _get(load(S1, S2, S3), "showdowns")
    for st in out["streets"]:
        for part in ("bettors", "callers"):
            for side in ("field", "vs_me"):
                s = st[part][side]
                for c in (*s["cells"], s["total"]):
                    assert list(c["groups"]) == list(fb.STRENGTH_GROUPS)
                    assert sum(c["groups"].values()) == c["shown"] == sum(c["cats"].values())
                    assert c["shown"] <= c["called"] <= c["bets"]
                    assert all(v > 0 for v in c["cats"].values())
                    keys = {k for k, _l, _w in HV_ROWS[st["street"]]} | {"other"}
                    assert set(c["cats"]) <= keys
                assert [c["bucket"] for c in s["cells"]] == list(fb.POST_SIZE_BUCKETS)
                assert s["total"]["bets"] == sum(c["bets"] for c in s["cells"])


def test_only_called_bets_show(load):
    out = _get(load(R1, R2, R3), "showdowns")
    # R3: A's turn bet folded to by Hero; no other turn / river bet
    for st in out["streets"]:
        for part in ("bettors", "callers"):
            for side in ("field", "vs_me"):
                assert _sd(out, st["street"], part, side)["shown"] == 0


def test_call_needed(load):
    client = load(S1, S2)
    out = _get(client, "showdowns")
    ratio = 4 / 9.5
    need = 100 * ratio / (1 + 2 * ratio)
    for side in ("field", "vs_me"):
        cell = _sd(out, "river", "bettors", side, "bet_35_50")
        assert cell["call_needed"] == [pytest.approx(need, abs=1e-2)] * 2
        assert _sd(out, "river", "bettors", side)["call_needed"] == [pytest.approx(need, abs=1e-2)] * 2
        assert _sd(out, "river", "callers", side, "bet_35_50")["call_needed"] is None
        assert _sd(out, "river", "bettors", side, "no_room")["call_needed"] is None
        assert _sd(out, "river", "bettors", side, "bet_le_35")["call_needed"] is None
    raises = _get(client, "showdowns", line="raise")
    assert all(_sd(raises, "river", "bettors", s)["call_needed"] is None
               for s in ("field", "vs_me"))


def test_steps_only_on_the_vs_me_totals_of_every_bet(load):
    client = load(S1, S3)
    out = _get(client, "showdowns")
    for street in ("turn", "river"):
        assert _sd(out, street, "bettors", "vs_me")["steps"] == [
            {"k": "line", "dsl": f"{street}: V:B > H:C[skipc]", "label": f"Called a {street} bet"},
            {"k": "result", "v": "went_to_showdown"}]
        assert _sd(out, street, "callers", "vs_me")["steps"] == [
            {"k": "line", "dsl": f"{street}: H:B > V:C",
             "label": f"{street.capitalize()} bet, called"},
            {"k": "result", "v": "went_to_showdown"}]
        for part in ("bettors", "callers"):
            assert _sd(out, street, part, "field")["steps"] is None
            st = next(s for s in out["streets"] if s["street"] == street)
            assert all(c["steps"] is None for c in st[part]["vs_me"]["cells"])
        for step in (_sd(out, street, "bettors", "vs_me")["steps"],
                     _sd(out, street, "callers", "vs_me")["steps"]):
            parse_chain(json.dumps(step))
    for line, pot in (("barrel", "all"), ("all", "srp")):
        o = _get(client, "showdowns", line=line, pot=pot)
        assert all(_sd(o, s, p, "vs_me")["steps"] is None
                   for s in ("turn", "river") for p in ("bettors", "callers"))


def test_line_and_pot_filters(load):
    client = load(S1, S2, S3)
    # A's river bets came after a checked turn; Hero's in S3 is a barrel
    after = _get(client, "showdowns", line="after_check")
    assert after["line"] == "after_check" and after["pot"] == "all"
    assert _sd(after, "river", "bettors", "field")["bets"] == 1
    assert _sd(after, "river", "callers", "vs_me")["bets"] == 0
    barrel = _get(client, "showdowns", line="barrel")
    assert _sd(barrel, "river", "bettors", "field")["bets"] == 0
    assert _sd(barrel, "river", "callers", "vs_me")["bets"] == 1
    assert _sd(barrel, "turn", "callers", "vs_me")["bets"] == 1
    assert _sd(_get(client, "showdowns", line="lead"), "river", "bettors", "field")["bets"] == 0
    assert _sd(_get(client, "showdowns", line="raise"), "river", "bettors", "field")["bets"] == 0
    # every pot here is single-raised heads-up
    srp = _get(client, "showdowns", pot="srp")
    assert _sd(srp, "river", "bettors", "field")["bets"] == 1
    for pot in ("3bp", "multiway"):
        o = _get(client, "showdowns", pot=pot)
        assert all(_sd(o, s, p, side)["bets"] == 0 for s in ("turn", "river")
                   for p in ("bettors", "callers") for side in ("field", "vs_me"))


def test_showdown_cohorts_are_the_bettors_and_the_callers(load):
    client = load(S2)
    reg = _get(client, "showdowns", cohort="reg")
    # A (the bettor) is a reg, C (the caller) a fish
    assert _sd(reg, "river", "bettors", "field")["bets"] == 1
    assert _sd(reg, "river", "callers", "field")["bets"] == 0
    fish = _get(client, "showdowns", cohort="fish")
    assert _sd(fish, "river", "bettors", "field")["bets"] == 0
    assert _sd(fish, "river", "callers", "field")["bets"] == 1


# ── Name sizes (§14.6) ──────────────────────────────────────────────────────────────────────


def test_name_sizes_his_bets_and_answers(load, db):
    client = load(S2, R2)
    a, c = pid(db, "A"), pid(db, "C")
    out = _get(client, "name-sizes", player_id=a)
    assert out["player_id"] == a and out["hands"] == 2 and out["unstored"] == 0
    assert [s["street"] for s in out["streets"]] == ["flop", "turn", "river"]
    flop, turn, river = out["streets"]
    # flop: S2's c-bet called by C (shown at the river), R2's c-bet folded to
    assert (flop["total"]["bets"], flop["total"]["called"], flop["total"]["shown"]) == (2, 1, 1)
    assert _f(flop["total"]["all_fold"]) == (1, 2)
    assert flop["total"]["bucket"] == "all"
    assert [c["bucket"] for c in flop["cells"]] == list(fb.POST_SIZE_BUCKETS)
    assert turn["total"]["bets"] == 0 and turn["total"]["all_fold"] is None
    assert (river["total"]["bets"], river["total"]["shown"]) == (1, 1)
    assert river["total"]["groups"]["two_pair_plus"] == 1
    assert sum(river["total"]["groups"].values()) == 1
    assert river["answers_total"]["faced"] == 0 and river["answers_total"]["fold"] is None
    # C answered A's bets: called the flop and the river in S2, folded the flop in R2
    out = _get(client, "name-sizes", player_id=c)
    flop, _turn, river = out["streets"]
    ans = flop["answers_total"]
    assert ans["faced"] == 2 and _f(ans["call"]) == (1, 2) and _f(ans["fold"]) == (1, 2)
    assert _f(ans["raise"]) == (0, 2)
    assert river["answers_total"]["faced"] == 1
    assert [x["bucket"] for x in flop["answers"]] == list(fb.POST_SIZE_BUCKETS)
    assert sum(x["faced"] for x in flop["answers"]) == 2


def test_name_sizes_reads_the_session_type(load, db):
    client = load(S2)
    out = _get(client, "name-sizes", player_id=pid(db, "A"), session_type="tournament")
    assert out["session_type"] == "tournament" and out["hands"] == 0
    assert all(s["total"]["bets"] == 0 for s in out["streets"])


# ── Errors and the empty target ─────────────────────────────────────────────────────────────


def test_bad_parameters_are_422_and_unknown_players_404(load):
    client = load(R1)
    p = {"workspace_id": 1}
    for path in ("responses", "aggression", "showdowns"):
        assert client.get(f"/api/field/{path}", params={**p, "cohort": "bad"}).status_code == 422
        assert client.get(f"/api/field/{path}", params={**p, "cohort": "marker:999"}).status_code == 422
        assert client.get(f"/api/field/{path}", params={**p, "session_type": "spin"}).status_code == 422
        assert client.get(f"/api/field/{path}", params={**p, "player_id": 999999}).status_code == 404
        assert client.get(f"/api/field/{path}", params={**p, "chain": "[{\"k\": \"nope\"}]"}).status_code == 422
    for line in ("bad", "Barrel"):
        assert client.get("/api/field/showdowns", params={**p, "line": line}).status_code == 422
    for pot in ("bad", "4bp"):
        assert client.get("/api/field/showdowns", params={**p, "pot": pot}).status_code == 422
    assert client.get("/api/field/name-sizes", params={**p, "player_id": 999999}).status_code == 404
    assert client.get("/api/field/name-sizes", params={**p}).status_code == 422
    assert client.get("/api/field/name-sizes", params={"player_id": 1}).status_code == 422
    assert client.get("/api/field/name-sizes",
                      params={**p, "player_id": 1, "session_type": "spin"}).status_code == 422


def test_no_target_has_every_row_with_zeros(db, monkeypatch):
    ready(db)
    db.execute("DELETE FROM hero_accounts")
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    client = _app()
    out = _get(client, "responses")
    assert [r["key"] for r in out["rows"]] == list(fb.RESPONSE_ROW_KEYS)
    assert out["hands"] == 0 and out["unstored"] == 0
    assert all(c["bets"] == 0 and c["field"] is None and c["vs_me"] is None
               and c["required"] is None and c["open_bets"] == 0
               for r in out["rows"] for c in r["cells"])
    agg = _get(client, "aggression")
    assert [r["key"] for r in agg["raises"]] == [k for k, *_ in fb.RAISE_ROWS]
    assert all(len(r["cells"]) == len(fb.POST_SIZE_BUCKETS) for r in agg["raises"])
    assert agg["vs_open"] == agg["vs_steal"] == agg["vs_3bet"] == agg["vs_4bet"] == []
    sd = _get(client, "showdowns", line="barrel", pot="srp")
    assert sd["line"] == "barrel" and sd["pot"] == "srp"
    assert [s["street"] for s in sd["streets"]] == ["turn", "river"]
    assert all(_sd(sd, s, p, side)["bets"] == 0 for s in ("turn", "river")
               for p in ("bettors", "callers") for side in ("field", "vs_me"))
    invalidate_hero_cache()


def test_an_opponent_target_has_the_hero_in_his_field(load, db):
    client = load(S1, S2)
    a = pid(db, "A")
    out = _get(client, "showdowns", player_id=a)
    # A as the target: Hero called A's river bet in S1 (Hero's call is a field call against A),
    # and C called it in S2
    calls = _sd(out, "river", "callers", "vs_me")
    assert (calls["bets"], calls["shown"]) == (2, 2)
    assert _sd(out, "river", "bettors", "vs_me")["bets"] == 0


# ── The 20k fixture: steps open what the cells count ───────────────────────────────────────


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.mark.slow
def test_cell_steps_open_the_targets_bets(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    _clear()
    hero = bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    out = fb.compute_responses(bench_db, Target.player(hero), 1, "", [])
    assert out.hands > 0 and out.unstored == 0
    checked = 0
    for row in out.rows:
        if row.steps is None:
            continue
        n_row = len(resolved_ids(bench_db, 1, hero, parse_chain(json.dumps(row.steps))))
        assert n_row == (row.total.vs_me.bets if row.total.vs_me else 0), row.key
        for cell in row.cells:
            if cell.bucket == "no_room":
                # The betsize step sizes none of its bets (FIELD.md §6.2): no steps
                assert cell.steps is None and cell.open_bets == 0, (row.key, cell.bucket)
            if cell.steps is None:
                continue
            n = len(resolved_ids(bench_db, 1, hero, parse_chain(json.dumps(cell.steps))))
            assert cell.open_bets == n, (row.key, cell.bucket)
            checked += 1
    assert checked >= 40
    _clear()


@pytest.mark.slow
def test_fields_and_sides_add_up_on_the_fixture(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    _clear()
    hero = bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    t = Target.player(hero)
    out = fb.compute_responses(bench_db, t, 1, "", [])
    for row in out.rows:
        assert row.total.bets == sum(c.bets for c in row.cells)
        for side in ("field", "vs_me"):
            tot = getattr(row.total, side)
            assert (tot.bets if tot else 0) == sum(
                getattr(c, side).bets for c in row.cells if getattr(c, side))
    # the type cohorts split the bets answered by one player; together never more than all
    per = {k: fb.compute_responses(bench_db, t, 1, "", [], k) for k in ("reg", "fish", "untyped")}
    for row in out.rows:
        assert sum(next(r for r in per[k].rows if r.key == row.key).total.bets
                   for k in per) <= row.total.bets
    sd = fb.compute_showdowns(bench_db, t, 1, "", [])
    river = sd.streets[1]
    assert river.bettors.vs_me.total.shown > 0 and river.callers.field.total.shown > 0
    agg = fb.compute_aggression(bench_db, t, 1, "", [])
    assert agg.vs_open and agg.vs_steal and agg.vs_3bet
    _clear()


def test_showdown_categories_serialize_independently_of_group_order():
    rows = [("b", 2, 0, 0, True, True, hv, 1, None) for hv in (0, 1, 2)]
    def render(items):
        return fb._showdowns(items, "cash", "all", "all", "all", 3, 0).model_dump_json()
    assert render(rows) == render(reversed(rows))
