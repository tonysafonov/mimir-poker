"""Hand2Note's money rules outside the GG oracle corpus (app/money.py, app/rake_rules.py).

Written from Hand2Note 4.1's behaviour (docs/specs/H2N-COMPATIBLE-STATS.md section 7, the
stat popup's pot cells in 6.7): PokerStars blind posts and per-pot collected lines, the
per-street rake of PokerStars pots, the order of the returned-bet checks (A, B/C/D, E) and
their room list (PartyPoker, Winamax), rule C (inferred dead small blind), the WPN fix,
the Winamax dead small blind, sitting-out seats, the main blind of every room. Hands are
synthetic unless a fixture is named; the expected values follow the rules, worked by hand.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pytest

from app.api.general_popup import _street_pots
from app.api.import_hands import insert_parsed_hand
from app.equity import equities
from app.h2n.sequence import build_sequence, regular_blinds
from app.money import compute_hand_money, big_blind_unit
from app.parsers import ggpoker, poker888, pokerstars, winamax, wpn
from app.rake_rules import street_rake, street_rake_rule

FIXTURES = Path(__file__).parent / "fixtures"
D = Decimal


def _ps(body: str, stakes: str = "$0.02/$0.05 USD", date: str = "2020/01/01 12:00:00 ET",
        seats: str = "") -> pokerstars.ParsedHand:
    head = (f"PokerStars Hand #200000000001:  Hold'em No Limit ({stakes}) - {date}\n"
            "Table 'Test' 6-max Seat #1 is the button\n")
    return pokerstars.parse_hand_history(head + seats + body)


SIX = "".join(f"Seat {i}: {n} ($5 in chips)\n"
              for i, n in enumerate(("P1", "P2", "P3", "Hero", "P5", "P6"), 1))

# Stat popup row 1 of the PokerStars screenshot ($0.02/$0.05, 6-max): "R3 C2.6 | 7 X B4 C4 |
# 14 X X | 14 B4 F" -- the SB completes a 3bb open, the BB folds
ROW1 = """P2: posts small blind $0.02
P3: posts big blind $0.05
*** HOLE CARDS ***
Dealt to Hero [Jh 9s]
Hero: raises $0.10 to $0.15
P5: folds
P6: folds
P1: folds
P2: calls $0.13
P3: folds
*** FLOP *** [8h Kh Kd]
P2: checks
Hero: bets $0.20
P2: calls $0.20
*** TURN *** [8h Kh Kd] [3d]
P2: checks
Hero: checks
*** RIVER *** [8h Kh Kd 3d] [5h]
P2: bets $0.20
Hero: folds
Uncalled bet ($0.20) returned to P2
P2 collected $0.72 from pot
P2: doesn't show hand
*** SUMMARY ***
Total pot $0.75 | Rake $0.03
Board [8h Kh Kd 3d 5h]
Seat 1: P1 (button) folded before Flop (didn't bet)
Seat 2: P2 (small blind) collected ($0.72)
Seat 3: P3 (big blind) folded before Flop
Seat 4: Hero folded on the River
Seat 5: P5 folded before Flop (didn't bet)
Seat 6: P6 folded before Flop (didn't bet)
"""


# ── PokerStars street pots net of the per-street rake ────────────────────


def test_pokerstars_street_pots_are_net_of_rake():
    # flop 7bb gross = $0.35, rake min(0.35 x 4.15%, $1) = 0.0145 -> $0.01: $0.34 (6.8 -> "7");
    # turn and river 15bb = $0.75, rake 0.0311 -> $0.03: $0.72 (14.4 -> "14")
    parsed = _ps(ROW1, seats=SIX)
    pots = _street_pots(parsed, build_sequence(parsed))
    assert pots[1] == pytest.approx(0.34)
    assert pots[2] == pytest.approx(0.72)
    assert pots[3] == pytest.approx(0.72)


def test_pokerstars_sb_vs_bb_turn_pot():
    # Row 9: SB opens 3bb, BB calls, SB bets 4bb, BB calls: flop 6bb $0.30 -> $0.29 (5.8),
    # turn 14bb $0.70, rake 0.02905 -> 0.0290 -> $0.03: $0.67 (13.4 -> "13")
    body = """P2: posts small blind $0.02
P3: posts big blind $0.05
*** HOLE CARDS ***
Hero: folds
P5: folds
P6: folds
P1: folds
P2: raises $0.10 to $0.15
P3: calls $0.10
*** FLOP *** [2c 7d Ks]
P2: bets $0.20
P3: calls $0.20
*** TURN *** [2c 7d Ks] [4h]
P2: checks
P3: bets $0.40
P2: folds
Uncalled bet ($0.40) returned to P3
P3 collected $0.67 from pot
*** SUMMARY ***
Total pot $0.70 | Rake $0.03
Board [2c 7d Ks 4h]
Seat 1: P1 (button) folded before Flop (didn't bet)
Seat 2: P2 (small blind) folded on the Turn
Seat 3: P3 (big blind) collected ($0.67)
Seat 4: Hero folded before Flop (didn't bet)
Seat 5: P5 folded before Flop (didn't bet)
Seat 6: P6 folded before Flop (didn't bet)
"""
    parsed = _ps(body, seats=SIX)
    pots = _street_pots(parsed, build_sequence(parsed))
    assert pots[1] == pytest.approx(0.29)
    assert pots[2] == pytest.approx(0.67)


def _seats(*names: str) -> str:
    return "".join(f"Seat {i}: {n} ($5 in chips)\n" for i, n in enumerate(names, 1))


def _cell(pot: float, bb: float = 0.05) -> str:
    """A pot cell as the stat popup shows it (H2N-COMPATIBLE-STATS.md 6.7): below 5bb one decimal
    with ".0" dropped, else a whole number, half to even."""
    p = pot / bb
    return f"{round(p, 1):g}" if p < 5 else str(round(p))


def test_pokerstars_row2_btn_vs_bb_pots():
    # Row 2 "R3 C2 | 4h Kd 3h 6 X B4 C4 | 4c 14 X X | Tc 14 B6 C6" (H2N-COMPATIBLE-STATS.md 6.7):
    # hero BTN opens 3bb, SB folds, BB calls. Flop 3 + 3 + 0.4 = 6.4bb = $0.32, rake
    # 0.01328 -> 0.0132 -> $0.01: $0.31 = 6.2 -> "6"; turn 14.4bb = $0.72, rake 0.02988 ->
    # 0.0298 -> $0.03: $0.69 = 13.8 -> "14"; river unchanged (check, check) -> "14"
    body = """P2: posts small blind $0.02
P3: posts big blind $0.05
*** HOLE CARDS ***
Dealt to Hero [Ts 8d]
P4: folds
P5: folds
P6: folds
Hero: raises $0.10 to $0.15
P2: folds
P3: calls $0.10
*** FLOP *** [4h Kd 3h]
P3: checks
Hero: bets $0.20
P3: calls $0.20
*** TURN *** [4h Kd 3h] [4c]
P3: checks
Hero: checks
*** RIVER *** [4h Kd 3h 4c] [Tc]
P3: bets $0.30
Hero: calls $0.30
*** SHOW DOWN ***
P3: shows [9c 9s] (two pair, Nines and Fours)
Hero: shows [Ts 8d] (two pair, Tens and Fours)
Hero collected $1.27 from pot
*** SUMMARY ***
Total pot $1.32 | Rake $0.05
Board [4h Kd 3h 4c Tc]
Seat 1: Hero (button) showed [Ts 8d] and won ($1.27) with two pair, Tens and Fours
Seat 2: P2 (small blind) folded before Flop
Seat 3: P3 (big blind) showed [9c 9s] and lost with two pair, Nines and Fours
Seat 4: P4 folded before Flop (didn't bet)
Seat 5: P5 folded before Flop (didn't bet)
Seat 6: P6 folded before Flop (didn't bet)
"""
    parsed = _ps(body, seats=_seats("Hero", "P2", "P3", "P4", "P5", "P6"))
    pots = _street_pots(parsed, build_sequence(parsed))
    assert pots[1] == pytest.approx(0.31)
    assert pots[2] == pytest.approx(0.69)
    assert pots[3] == pytest.approx(0.69)
    assert [_cell(p) for p in pots[1:4]] == ["6", "14", "14"]


def test_pokerstars_row6_bb_iso_raise_pots():
    # Row 6 "C1 R5 C4 | 4d 8h 8s 10 B6 C6 | 5c 21 X B2 F" (H2N-COMPATIBLE-STATS.md 6.7): MP limps,
    # hero BB raises to 5bb, MP calls 4, the SB's 0.4bb is dead. Flop 10.4bb = $0.52, rake
    # 0.02158 -> 0.0215 -> $0.02: $0.50 = 10 -> "10"; turn 22.4bb = $1.12, rake 0.04648 ->
    # 0.0464 -> $0.05: $1.07 = 21.4 -> "21"
    body = """P2: posts small blind $0.02
Hero: posts big blind $0.05
*** HOLE CARDS ***
Dealt to Hero [Jd 9d]
P4: folds
P5: calls $0.05
P6: folds
P1: folds
P2: folds
Hero: raises $0.20 to $0.25
P5: calls $0.20
*** FLOP *** [4d 8h 8s]
Hero: bets $0.30
P5: calls $0.30
*** TURN *** [4d 8h 8s] [5c]
Hero: checks
P5: bets $0.10
Hero: folds
Uncalled bet ($0.10) returned to P5
P5 collected $1.07 from pot
P5: doesn't show hand
*** SUMMARY ***
Total pot $1.12 | Rake $0.05
Board [4d 8h 8s 5c]
Seat 1: P1 (button) folded before Flop (didn't bet)
Seat 2: P2 (small blind) folded before Flop
Seat 3: Hero (big blind) folded on the Turn
Seat 4: P4 folded before Flop (didn't bet)
Seat 5: P5 collected ($1.07)
Seat 6: P6 folded before Flop (didn't bet)
"""
    parsed = _ps(body, seats=_seats("P1", "P2", "Hero", "P4", "P5", "P6"))
    pots = _street_pots(parsed, build_sequence(parsed))
    assert pots[1] == pytest.approx(0.50)
    assert pots[2] == pytest.approx(1.07)
    assert [_cell(p) for p in pots[1:3]] == ["10", "21"]


def test_pokerstars_j8_btn_iso_raise_flop_pot():
    # The Trash row "J8 C1 R5 C4 | Q46 11 X B6 F" (H2N-COMPATIBLE-STATS.md 6.4, 6.7): CO
    # limps, hero BTN raises to 5bb, the blinds fold, CO calls 4. Flop 5 + 5 + 0.4 + 1 = 11.4bb
    # = $0.57, rake 0.023655 -> 0.0236 -> $0.02: $0.55 = 11 -> "11"
    body = """P2: posts small blind $0.02
P3: posts big blind $0.05
*** HOLE CARDS ***
Dealt to Hero [Jc 8h]
P4: folds
P5: folds
P6: calls $0.05
Hero: raises $0.20 to $0.25
P2: folds
P3: folds
P6: calls $0.20
*** FLOP *** [Qs 4c 6d]
P6: checks
Hero: bets $0.30
P6: folds
Uncalled bet ($0.30) returned to Hero
Hero collected $0.55 from pot
Hero: doesn't show hand
*** SUMMARY ***
Total pot $0.57 | Rake $0.02
Board [Qs 4c 6d]
Seat 1: Hero (button) collected ($0.55)
Seat 2: P2 (small blind) folded before Flop
Seat 3: P3 (big blind) folded before Flop
Seat 4: P4 folded before Flop (didn't bet)
Seat 5: P5 folded before Flop (didn't bet)
Seat 6: P6 folded on the Flop
"""
    parsed = _ps(body, seats=_seats("Hero", "P2", "P3", "P4", "P5", "P6"))
    pots = _street_pots(parsed, build_sequence(parsed))
    assert pots[1] == pytest.approx(0.55)
    assert _cell(pots[1]) == "11"


def _ps_stakes(sb: str, bb: str, date: str = "2020/01/01 12:00:00 ET", seats: str = SIX):
    body = ROW1.replace("small blind $0.02", f"small blind ${sb}").replace(
        "big blind $0.05", f"big blind ${bb}")
    return _ps(body, stakes=f"${sb}/${bb} USD", date=date, seats=seats)


def test_rake_rule_table_lookup():
    parsed = _ps(ROW1, seats=SIX)
    assert street_rake_rule(parsed) == (pytest.approx(0.0415), 1.0)      # 5+ players
    parsed = _ps_stakes("0.25", "0.50")
    parsed.seats = parsed.seats[:2]
    assert street_rake_rule(parsed) == (pytest.approx(0.05), 0.75)       # heads-up cap
    parsed = _ps_stakes("1", "2", date="2015/06/01 12:00:00 ET")
    parsed.seats = parsed.seats[:2]
    assert street_rake_rule(parsed) == (pytest.approx(0.045), 0.5)       # 2015 table
    parsed = _ps_stakes("1.50", "3")                                     # in no table
    assert street_rake_rule(parsed) is None
    assert street_rake((0.05, 0.75), 100.0) == 0.75                      # capped
    assert street_rake(None, 100.0) == 0.0


def test_rake_rule_row_follows_the_main_blind():
    # The rake table row is the main blind after the posters' override (2.2;
    # H2N-COMPATIBLE-STATS.md 6.7):
    # a $0.02/$0.05 header whose regular BB posted $0.10 takes the $0.10 row
    # (4.50%, 5+ cap $1.50), not the $0.05 row (4.15%, $1)
    parsed = _ps(ROW1.replace("big blind $0.05", "big blind $0.10"), seats=SIX)
    assert parsed.bb_amount == D("0.05")
    assert big_blind_unit(parsed) == D("0.10")
    assert street_rake_rule(parsed) == (pytest.approx(0.045), 1.5)


def test_euro_table_and_rooms_without_rule():
    parsed = _ps(ROW1.replace("$", "€"), stakes="€0.02/€0.05 EUR", seats=SIX.replace("$", "€"))
    assert street_rake_rule(parsed) == (pytest.approx(0.0415), 0.75)     # EUR cap 5+ = 0.75
    # Pound tables of their own (PokerStars' GBP rake, H2N-COMPATIBLE-STATS.md 6.7): 2016+
    # £0.02/£0.05 5+ cap £0.60; before 2016-03-28 £0.25/£0.50 4.50% with a 3-4 player cap of
    # £1.00; stakes the GBP table lacks have no rule (the dollar table is not used; not
    # checked against Hand2Note's output). Pound hands are parsed as printed: "£" in the
    # header and the body, "GBP" after the stakes.
    def _gbp(parsed_text_args):
        body, kw = parsed_text_args
        kw = dict(kw)
        kw["stakes"] = kw.get("stakes", "$0.02/$0.05 USD").replace("$", "£").replace("USD", "GBP")
        kw["seats"] = kw.get("seats", SIX).replace("$", "£")
        return _ps(body.replace("$", "£"), **kw)
    gbp = _gbp((ROW1, {"seats": SIX}))
    assert gbp.raw_text.startswith(
        "PokerStars Hand #200000000001:  Hold'em No Limit (£0.02/£0.05 GBP)")
    assert gbp.bb_amount == Decimal("0.05")
    assert {s["stack"] for s in gbp.seats} == {Decimal("5")}
    assert street_rake_rule(gbp) == (pytest.approx(0.0415), 0.6)
    gbp = _gbp((ROW1.replace("small blind $0.02", "small blind $0.25")
                .replace("big blind $0.05", "big blind $0.50"),
                {"stakes": "$0.25/$0.50 USD", "date": "2015/06/01 12:00:00 ET"}))
    gbp.seats = gbp.seats[:4]
    assert street_rake_rule(gbp) == (pytest.approx(0.045), 1.0)
    gbp = _gbp((ROW1.replace("small blind $0.02", "small blind $2")
                .replace("big blind $0.05", "big blind $4"), {"stakes": "$2/$4 USD"}))
    assert street_rake_rule(gbp) is None             # above the GBP table: no USD $2/$4 row
    gg = ggpoker.parse_hand_history(next(
        h for h in ggpoker.split_hands((FIXTURES / "bench_sample_20k.txt").read_text())
        if "*** FLOP ***" in h))
    assert street_rake_rule(gg) is None    # GG rakes at the end of the hand: gross pots


# ── Summary totals (the GG summary rake is always read) ──────────────────


# Heads-up: Hero raises to $1, Vil calls $0.40 all-in; $0.50 of Hero's raise is unmatched and
# no "Uncalled bet" line is printed. Invested by all: 1.50; the pot: 1.00. Whether Hero's
# printed collected amount holds the returned $0.50 is decided from the summary's Total pot and
# rake (rule (A) "everything invested == collected + summary rake", rule (B) "Total pot ==
# invested - unmatched"; the GG summary rake is Rake + Jackpot, or CC, and 0 without a "|" part).
GG_HU_EXCESS = """Poker Hand #RC70004: Hold'em No Limit ($0.05/$0.1) - 2024/03/04 12:00:00
Table 'T' 6-max Seat #1 is the button
Seat 1: Hero ($10 in chips)
Seat 2: Vil ($0.5 in chips)
Hero: posts small blind $0.05
Vil: posts big blind $0.1
*** HOLE CARDS ***
Dealt to Hero [Ah Ad]
Dealt to Vil [7c 2d]
Hero: raises $0.9 to $1
Vil: calls $0.4 and is all-in
*** FLOP *** [Kd 8s 3c]
*** TURN *** [Kd 8s 3c] [4h]
*** RIVER *** [Kd 8s 3c 4h] [Js]
*** SHOWDOWN ***
Hero: shows [Ah Ad]
Vil: shows [7c 2d]
Hero collected $<col> from pot
*** SUMMARY ***
<summary>
Board [Kd 8s 3c 4h Js]
Seat 1: Hero (button) showed [Ah Ad] and won ($<col>)
Seat 2: Vil (big blind) showed [7c 2d] and lost
"""


@pytest.mark.parametrize("col, summary, collected, won, total_rake", [
    # Rake + Jackpot = 0.05: 1.50 == 1.45 + 0.05, the returned 0.50 comes out (A)
    ("1.45", "Total pot $1 | Rake $0.04 | Jackpot $0.01 | Bingo $0 | Fortune $0 | Tax $0",
     "0.95", "0.45", "0.05"),
    # Rake alone (0.04) does not add up: the Total pot accounts for the excess (B), kept
    ("1.45", "Total pot $1 | Rake $0.04 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
     "1.45", "0.95", "0"),
    ("1.45", "Total pot $1 | CC $0.05", "0.95", "0.45", "0.05"),
    # No "|" part: the summary rake is 0, known (1.50 == 1.50 + 0)
    ("1.5", "Total pot $1", "1.00", "0.50", "0"),
    ("1.5", "Total pot $1 | Rake $0", "1.00", "0.50", "0"),
    ("0.95", "Total pot $1 | Rake $0.05 | Jackpot $0", "0.95", "0.45", "0.05"),
    # A cent above the Total pot comes off; a Total pot of 0 counts as not read, so the cent
    # stays and the hand falls in (A) through "Total pot unknown and collected > pot"
    ("1.01", "Total pot $1 | Rake $0", "1.00", "0.50", "0"),
    ("1.01", "Total pot $0 | Rake $0", "0.51", "0.01", "0.49"),
])
def test_gg_summary_totals(col, summary, collected, won, total_rake):
    m = compute_hand_money(ggpoker.parse_hand_history(
        GG_HU_EXCESS.replace("<col>", col).replace("<summary>", summary)), with_ev=False)
    hero = m.players["Hero"]
    assert (hero.invested, hero.returned) == (D("1"), D("0.5"))
    assert hero.collected == D(collected)
    assert hero.won == D(won)
    assert m.total_rake == D(total_rake)


# ── Rule E: every action a fold, blind posts not counted ─────────────────

# Deliberately malformed walk. The room prints the refund twice and omits the pot award.
GG_WALK = """Poker Hand #RC70002: Hold'em No Limit ($0.25/$0.50) - 2024/03/02 09:00:00
Table 'Dunes' 6-max Seat #3 is the button
Seat 1: Sand ($45 in chips)
Seat 3: Clay ($52 in chips)
Seat 4: Rock ($28 in chips)
Seat 6: Hero ($50 in chips)
Rock: posts small blind $0.25
Hero: posts big blind $0.50
*** HOLE CARDS ***
Dealt to Sand
Dealt to Clay
Dealt to Rock
Dealt to Hero [9c Kh]
Sand: folds
Clay: folds
Rock: folds
Uncalled bet ($0.25) returned to Hero
*** SHOWDOWN ***
Hero collected $0.25 from pot
*** SUMMARY ***
Total pot $0.50 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Seat 1: Sand folded before Flop (didn't bet)
Seat 3: Clay (button) folded before Flop (didn't bet)
Seat 4: Rock (small blind) folded before Flop
Seat 6: Hero (big blind) collected ($0.25)
"""


def test_rule_e_ignores_blind_posts():
    # Only folds follow the posts. Count the $0.25 once as a return.
    pm = compute_hand_money(ggpoker.parse_hand_history(GG_WALK)).players["Hero"]
    assert pm.returned == D("0.25")
    assert pm.collected == D(0)
    assert pm.won == D("-0.25")


# See test_money_h2n.py for the $1 Cash Drop walk (RC9200000010).


# ── PokerStars blind posts ───────────────────────────────────────────────

PS_LATE = """Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
Seat 4: Late ($10 in chips)
SBp: posts small blind $0.05
BBp: posts big blind $0.10
{post}
*** HOLE CARDS ***
Late: raises $0.20 to $0.30
BTNp: folds
SBp: folds
BBp: folds
Uncalled bet ($0.20) returned to Late
Late collected ${coll} from pot
Late: doesn't show hand
*** SUMMARY ***
Total pot ${coll} | Rake $0
Seat 1: BTNp (button) folded before Flop (didn't bet)
Seat 2: SBp (small blind) folded before Flop
Seat 3: BBp (big blind) folded before Flop
Seat 4: Late collected (${coll})
"""


def test_pokerstars_small_and_big_blinds_post():
    # "posts small & big blinds $0.15" = a live out-of-turn BB of 0.10 + a dead SB of 0.05
    parsed = _ps(PS_LATE.format(post="Late: posts small & big blinds $0.15", coll="0.30"),
                 stakes="$0.05/$0.10 USD")
    m = compute_hand_money(parsed)
    late = m.players["Late"]
    assert (late.invested, late.returned, late.won) == (D("0.35"), D("0.20"), D("0.15"))
    assert m.players["BBp"].won == D("-0.10") and m.players["SBp"].won == D("-0.05")
    assert m.total_rake == 0
    seq = build_sequence(parsed)
    assert regular_blinds(parsed) == ("SBp", "BBp")       # Late keeps his seat's position
    assert seq.dead[seq.index["Late"]] == pytest.approx(0.05)


def test_pokerstars_second_small_blind_is_dead():
    body = PS_LATE.format(post="Late: posts small blind $0.05", coll="0.30").replace(
        "Late: raises $0.20 to $0.30", "Late: raises $0.30 to $0.30")
    m = compute_hand_money(_ps(body, stakes="$0.05/$0.10 USD"))
    # dead money, not part of his street bet: the raise to 0.30 adds the full 0.30
    assert m.players["Late"].invested == D("0.35")
    assert m.players["Late"].returned == D("0.20")


def test_pokerstars_straddle_counts():
    body = """Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
Seat 4: Late ($10 in chips)
SBp: posts small blind $0.05
BBp: posts big blind $0.10
Late: straddle $0.20
*** HOLE CARDS ***
BTNp: folds
SBp: folds
BBp: folds
Uncalled bet ($0.10) returned to Late
Late collected $0.25 from pot
*** SUMMARY ***
Total pot $0.25 | Rake $0
Seat 4: Late collected ($0.25)
"""
    parsed = _ps(body, stakes="$0.05/$0.10 USD")
    late = compute_hand_money(parsed).players["Late"]
    assert (late.invested, late.returned, late.won) == (D("0.20"), D("0.10"), D("0.15"))
    assert any(a["action"] == "straddle" for a in parsed.actions_by_street["preflop"])


def test_rule_c_in_pokerstars():
    # A second "posts big blind" (out of turn), raise to 0.30, everyone folds, collected
    # 0.30: v = 0.30 + 0.20 - 0.45 = SB, so the poster also put in an unprinted dead SB
    parsed = _ps(PS_LATE.format(post="Late: posts big blind $0.10", coll="0.30"),
                 stakes="$0.05/$0.10 USD")
    late = compute_hand_money(parsed).players["Late"]
    assert (late.invested, late.won) == (D("0.35"), D("0.15"))


def test_rule_c_replaces_an_existing_dead_small_blind():
    # GG "posts small & big blinds" already has its dead SB: rule C sets it, adds nothing
    text = """Poker Hand #RC70005: Hold'em No Limit ($0.05/$0.1) - 2024/03/05 12:00:00
Table 'T' 6-max Seat #1 is the button
Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
Seat 4: Late ($10 in chips)
SBp: posts small blind $0.05
BBp: posts big blind $0.1
Late: posts small & big blinds $0.15
*** HOLE CARDS ***
Late: raises $0.2 to $0.3
BTNp: folds
SBp: folds
BBp: folds
Uncalled bet ($0.2) returned to Late
*** SHOWDOWN ***
Late collected $0.35 from pot
*** SUMMARY ***
Total pot $0.3 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Seat 1: BTNp (button) folded before Flop (didn't bet)
Seat 2: SBp (small blind) folded before Flop
Seat 3: BBp (big blind) folded before Flop
Seat 4: Late collected ($0.35)
"""
    late = compute_hand_money(ggpoker.parse_hand_history(text)).players["Late"]
    assert (late.invested, late.won) == (D("0.35"), D("0.20"))


# ── PokerStars per-pot collected lines ───────────────────────────────────


def test_pokerstars_per_pot_collected_used_as_printed():
    text = (FIXTURES / "pokerstars" / "side_pot.txt").read_text(encoding="utf-8-sig")
    parsed = pokerstars.parse_hand_history(pokerstars.split_hands(text)[0].strip())
    assert parsed.collected_pots == {"Player3": {1: D("6.11")},
                                     "Player1": {2: D("7.16"), 3: D("5.73")}}
    m = compute_hand_money(parsed)
    by_num = {p.num: p for p in m.pots}
    for user, amounts in parsed.collected_pots.items():
        for num, amount in amounts.items():
            assert by_num[num].collected[user] == amount
    # Four players reach 1.50. Two folds leave 0.30 and 0.10 in the main pot.
    # Three reach 4.00, then two reach 7.00. The final 5.00 comes back.
    assert [(p.num, p.size, p.after, p.rake) for p in m.pots] == [
        (1, D("6.40"), D("6.11"), D("0.29")),
        (2, D("7.50"), D("7.16"), D("0.34")),
        (3, D("6.00"), D("5.73"), D("0.27")),
    ]
    assert m.total_rake == D("0.90")
    deep, short = m.players["Player1"], m.players["Player3"]
    assert (deep.rake, short.rake) == (D("0.61"), D("0.29"))
    assert (deep.won, short.won) == (D("5.89"), D("4.61"))


# ── WPN returned-bet fix ─────────────────────────────────────────────────


def _wpn_uncalled(line: str) -> wpn.ParsedHand:
    text = (FIXTURES / "wpn" / "uncalled_bet.txt").read_text(encoding="utf-8-sig")
    return wpn.parse_hand_history(text.replace("Uncalled bet (0.50) returned to Player2", line))


def test_wpn_fix_only_for_the_top_bettor():
    # Player2 raised to 0.75 over the 0.25 BB: computed returned bet 0.50
    parsed = _wpn_uncalled("Uncalled bet (0.60) returned to Player2")
    m = compute_hand_money(parsed)
    # The 0.60 summary payment accounts for the entire matched pot. A
    # conflicting return cannot increase it to 0.70.
    assert m.players["Player2"].collected == D("0.60")
    assert m.players["Player2"].won == D("0.35")
    assert sum(pm.won for pm in m.players.values()) == 0
    # If only 0.50 was paid separately, 0.10 of the receipt fills the pot.
    parsed.collected["Player2"] = D("0.50")
    m = compute_hand_money(parsed)
    assert m.players["Player2"].collected == D("0.60")
    m = compute_hand_money(_wpn_uncalled("Uncalled bet (0.50) returned to Player4"))
    assert m.players["Player4"].collected == 0         # not the computed top bettor


@pytest.mark.parametrize("parser, header", [
    (pokerstars, "PokerStars Hand #200000000001:  Hold'em No Limit ($0.01/$0.03 USD) - 2020/01/01 12:00:00 ET"),
    (ggpoker, "Poker Hand #RC70006: Hold'em No Limit ($0.01/$0.03) - 2024/03/06 12:00:00"),
])
def test_equal_walk_award_and_return_when_both_are_funded(parser, header):
    text = header + """
Table 'Test' 6-max Seat #1 is the button
Seat 1: D ($5 in chips)
Seat 2: S ($5 in chips)
Seat 3: B ($5 in chips)
S: posts small blind $0.01
B: posts big blind $0.03
*** HOLE CARDS ***
D: folds
S: folds
Uncalled bet ($0.02) returned to B
B collected $0.02 from pot
*** SUMMARY ***
Total pot $0.02 | Rake $0
Seat 1: D (button) folded before Flop
Seat 2: S (small blind) folded before Flop
Seat 3: B (big blind) collected ($0.02)
"""
    money = compute_hand_money(parser.parse_hand_history(text), with_ev=False)
    bb = money.players["B"]
    assert (bb.collected, bb.returned, bb.won) == (D("0.02"), D("0.02"), D("0.01"))
    assert sum(pm.won for pm in money.players.values()) == 0


@pytest.mark.parametrize("shown", [True, False])
def test_888_refund_only_receipt_hidden_by_rake(shown):
    # Construct a $101 vs $100 showdown with $1.50 in folded money and $4
    # rake. A $1 receipt alone cannot prove the covering player lost.
    text = (FIXTURES / "poker888" / "allin_showdown.txt").read_text(encoding="utf-8-sig")
    text = text.replace("$106", "$101").replace("$86", "$81")
    text = text.replace("Player3 shows [ 6s, 6c ]", "Player3 shows [ 8h, 7s ]" if shown else "")
    text = text.replace("Player3 collected [ $197.50 ]",
                        "Player1 collected [ $197.50 ]\nPlayer3 collected [ $1 ]")
    money = compute_hand_money(poker888.parse_hand_history(text), with_ev=False)
    cover = money.players["Player3"]
    assert cover.returned == D(1)
    assert cover.collected == (0 if shown else 1)
    assert cover.won == (-100 if shown else -99)
    assert money.total_rake == (4 if shown else 3)
    assert sum(pm.won for pm in money.players.values()) == -money.total_rake


def test_888_ordinary_award_excludes_the_refund():
    text = (FIXTURES / "poker888" / "refund.txt").read_text()
    first, second, *_ = map(poker888.parse_hand_history, poker888.split_hands(text))
    pm = compute_hand_money(first, with_ev=False).players["Player4"]
    stacks = [next(s["stack"] for s in h.seats if s["username"] == "Player4")
              for h in (first, second)]
    assert pm.won == stacks[1] - stacks[0] == D("8.25")
    assert pm.returned == D("7.50")


def test_stars_summary_seat_recovers_mucked_cards_for_ev():
    text = (FIXTURES / "pokerstars" / "mucked_cards.txt").read_text()
    parsed = pokerstars.parse_hand_history(text)
    assert parsed.hero_cards["Seat Two"] == ("Ac", "8h")
    short = compute_hand_money(parsed).players["Seat Two"]
    assert short.ev_results == 1
    assert short.won == D("-0.75")


def test_stars_seat_alias_and_mixed_pound_markers():
    text = (FIXTURES / "pokerstars" / "folded_preflop.txt").read_text(encoding="utf-8-sig")
    text = text.replace("Player2", "I won").replace("$", "GBP").replace(" USD", " GBP")
    text = text.replace("big blind GBP", "big blind £")
    parsed = pokerstars.parse_hand_history(text)
    assert parsed.collected == {"I won": D(2)}
    money = compute_hand_money(parsed, with_ev=False)
    assert money.players["I won"].won == 1
    assert money.players["Player1"].won == -1


def test_winamax_aliased_winner_and_short_blind():
    text = (FIXTURES / "winamax" / "heads_up.txt").read_text(encoding="utf-8-sig")
    text = text.replace("Player2", "River (button)").replace("(800€)", "(10€)")
    text = text.replace("small blind 10€", "small blind 10€ and is all-in")
    text = text.replace("Player1 folds", "")
    parsed = winamax.parse_hand_history(text)
    assert parsed.actions_by_street["preflop"][0]["is_all_in"]
    money = compute_hand_money(parsed, with_ev=False)
    bb = money.players["River (button)"]
    assert (bb.collected, bb.returned, bb.won) == (20, 10, 10)
    assert money.players["Player1"].won == -10


@pytest.mark.parametrize("room, name, before, after", [
    (poker888, "poker888", "Alpha posts ante [10]", "Alpha posts ante [10] [all in]"),
    (winamax, "winamax", "Alpha posts ante 25", "Alpha posts ante 25 and is all-in"),
])
def test_all_in_marker_on_tournament_ante(room, name, before, after):
    text = (FIXTURES / name / "tournament_basic.txt").read_text()
    first = room.split_hands(text)[0].replace(before, after)
    parsed = room.parse_hand_history(first)
    post = next(a for a in parsed.actions_by_street["preflop"]
                if a["username"] == "Alpha" and a["action"] == "ante")
    assert post["is_all_in"] and post["amount"] == parsed.ante


# ── Winamax ──────────────────────────────────────────────────────────────

WMX = """Winamax Poker - CashGame - HandId: #1-1-1 - Holdem no limit (0.05€/0.10€) - 2020/01/01 10:00:00 UTC
Table: 'T' 5-max (real money) Seat #1 is the button
Seat 1: BTNp (10€)
Seat 2: Dsb (10€)
Seat 3: Gap (10€)
Seat 4: BBp (10€)
*** ANTE/BLINDS ***
Dsb posts small blind 0.05€
BBp posts big blind 0.10€
*** PRE-FLOP ***
Gap folds
BTNp folds
Dsb folds
BBp collected 0.15€ from pot
*** SUMMARY ***
Total pot 0.15€ | No rake
Seat 4: BBp (big blind) won 0.15€
"""


def test_winamax_small_blind_without_a_big_blind_next_is_dead():
    # 3+ players and Gap (next seat after Dsb) didn't post the BB: Dsb's SB is a dead SB of
    # the table SB, in pot 1 and no street bet, so BBp gets his whole BB back
    parsed = winamax.parse_hand_history(WMX)
    m = compute_hand_money(parsed)
    assert m.players["BBp"].returned == D("0.10")
    assert m.pots[0].paid_in == {"Dsb": D("0.05")}
    assert m.players["BBp"].won == D("0.05") and m.players["Dsb"].won == D("-0.05")
    assert regular_blinds(parsed) == (None, "BBp")
    # with the BB next to the SB it stays a regular small blind
    regular = winamax.parse_hand_history(WMX.replace("Seat 3: Gap", "Seat 5: Gap"))
    assert regular_blinds(regular) == ("Dsb", "BBp")


def test_winamax_total_pot_sanity_fix():
    # Collected a cent above the summary's Total pot: taken from the first collector (it
    # used to run only where the parser read the total pot)
    text = (FIXTURES / "winamax" / "heads_up.txt").read_text(encoding="utf-8-sig")
    text = text.replace("collected 30€ from pot", "collected 30.01€ from pot").replace(
        "won 30€", "won 30.01€")
    m = compute_hand_money(winamax.parse_hand_history(text))
    assert m.players["Player2"].won == D("10")


# ── Cash-out hand: a lone contender wins its pot ─────────────────────────

GG_CASHOUT_LONE = """Poker Hand #RC70007: Hold'em No Limit ($0.05/$0.1) - 2024/03/07 12:00:00
Table 'T' 6-max Seat #1 is the button
Seat 1: Short ($1 in chips)
Seat 2: Mid ($10 in chips)
Seat 3: Big ($10 in chips)
Mid: posts small blind $0.05
Big: posts big blind $0.1
*** HOLE CARDS ***
Dealt to Short [Kc Kd]
Dealt to Mid [Ac Ad]
Dealt to Big [7s 2h]
Short: raises $0.9 to $1 and is all-in
Short: Chooses to EV Cashout
Short: Receives Cashout ($0.5)
Mid: calls $0.95
Big: calls $0.9
*** FLOP *** [2c 8d 9h]
Mid: bets $2
Big: calls $2
*** TURN *** [2c 8d 9h] [Js]
Mid: bets $3
Big: folds
Uncalled bet ($3) returned to Mid
*** RIVER *** [2c 8d 9h Js] [3s]
*** SHOWDOWN ***
Short: shows [Kc Kd]
Mid: shows [Ac Ad]
Mid collected $6.7 from pot
*** SUMMARY ***
Total pot $7 | Rake $0.3 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Board [2c 8d 9h Js 3s]
Seat 1: Short (button) showed [Kc Kd] and lost
Seat 2: Mid (small blind) showed [Ac Ad] and won ($6.7)
Seat 3: Big (big blind) folded on the Turn
"""


def test_cashout_cut_board_lone_contender_pot_gets_ev():
    # Pot 1 (Short, Mid) is valued at the preflop all-in; pot 2 has only Mid (Big folded):
    # share 1.0 (Hand2Note 4.1.261's EV: one eligible player -> winner shares)
    m = compute_hand_money(ggpoker.parse_hand_history(GG_CASHOUT_LONE))
    assert m.ev_state == "done"
    mid = m.players["Mid"]
    assert mid.ev_results == 2
    p1, p2 = m.pots
    eq = equities([("Ac", "Ad"), ("Kc", "Kd")], [])[0]
    assert mid.ev_sum == pytest.approx(eq * float(p1.after) - 1 + float(p2.after) - 2, abs=1e-6)
    assert m.players["Short"].cashout == D("0.5")


def test_cashout_player_flag_in_the_hand_view(db, monkeypatch):
    # GET /api/hands/{id}: the hand and the player who cashed out (cash-out amount not 0)
    # carry is_cashout, so "(EV cashout)" goes next to that player's result only
    from fastapi.testclient import TestClient

    from app import db as app_db
    from app.main import app
    from app.money import cashout_amounts
    parsed = ggpoker.parse_hand_history(GG_CASHOUT_LONE)
    assert cashout_amounts(parsed) == {"Short": D("0.5")}
    hid = insert_parsed_hand(db, parsed)
    monkeypatch.setattr(app_db, "_conn", db)
    r = TestClient(app).get(f"/api/hands/{hid}")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["is_cashout"] is True
    flags = {p["username"]: p["is_cashout"] for p in d["players"]}
    assert flags["Short"] is True
    assert not any(v for u, v in flags.items() if u != "Short")


# ── Sitting-out seats, main blind of every room ──────────────────────────


def test_pokerstars_sitting_out_seat_is_not_in_the_hand(db):
    seats = SIX + "Seat 7: Idle ($5 in chips) is sitting out\n"
    parsed = _ps(ROW1, seats=seats)
    assert "Idle" not in {s["username"] for s in parsed.seats}
    insert_parsed_hand(db, parsed)
    assert db.execute("SELECT COUNT(*) FROM hand_players").fetchone()[0] == 6


def test_pokerstars_flagged_seat_with_only_a_fold_is_dropped():
    # Hand2Note drops a seat the site marks as sitting out that posted nothing and made
    # no preflop action but a fold; the same fold from an unmarked seat keeps it
    body = ROW1.replace("P6: folds\n", "P6: folds\nIdle: folds\n")
    parsed = _ps(body, seats=SIX + "Seat 7: Idle ($5 in chips) is sitting out\n")
    assert "Idle" not in {s["username"] for s in parsed.seats}
    assert all(a["username"] != "Idle" for a in parsed.actions_by_street["preflop"])
    parsed = _ps(body, seats=SIX + "Seat 7: Idle ($5 in chips)\n")
    assert "Idle" in {s["username"] for s in parsed.seats}


def test_main_blind_from_posts_in_every_room(db):
    # The regular BB poster posted $0.10 at a $0.02/$0.05 header: Hand2Note's main blind is
    # the post; bb columns and the stored big blind follow it, the stakes label and limit_bb
    # stay the table's (H2N-COMPATIBLE-STATS.md 2.2, tests/test_table_limit.py)
    parsed = _ps(ROW1.replace("P3: posts big blind $0.05", "P3: posts big blind $0.10"),
                 seats=SIX)
    assert big_blind_unit(parsed) == D("0.10")
    hid = insert_parsed_hand(db, parsed)
    bb, stakes, limit_bb = db.execute(
        "SELECT CAST(bb_amount AS DOUBLE), stakes, CAST(limit_bb AS DOUBLE) FROM hands "
        "WHERE id = ?", [hid]).fetchone()
    assert (bb, stakes, limit_bb) == (0.10, "$0.02/$0.05", 0.05)
    won, won_bb = db.execute(
        "SELECT CAST(hp.won AS DOUBLE), CAST(hp.won_bb AS DOUBLE) FROM hand_players hp "
        "JOIN players p ON p.id = hp.player_id WHERE p.username = 'P3'").fetchone()
    assert won_bb == pytest.approx(won / 0.10)


def test_partypoker_unmatched_excess_below_the_rake_counts_once():
    # A lone bettor's excess never becomes a pot. The 0.50 printed as a
    # side-pot award is smaller than the rake, so rule A does not deduct it.
    # Rule D still returns it, and only the main pot pays out (section 7.3).
    from app.parsers import partypoker
    text = (FIXTURES / "partypoker" / "small_excess.txt").read_text()
    parsed = partypoker.parse_hand_history(text)
    assert parsed.collected_pots == {"Player2": {1: D("38"), 2: D("0.50")}}
    m = compute_hand_money(parsed, with_ev=False)
    pm = m.players["Player2"]
    assert (pm.collected, pm.returned, pm.won, pm.rake) == (
        D("38"), D("0.50"), D("18"), D("2"))
    assert [(p.num, p.size, p.after) for p in m.pots] == [(1, D("40"), D("38"))]
    assert sum((x.won for x in m.players.values()), D(0)) == -m.total_rake == -D("2")
