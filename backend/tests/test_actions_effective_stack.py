"""Hands list: a bet / raise shows at most the biggest stack among the players left
(as Hand2Note does; same rule as the stat popup's Act.amt_bb)."""
from app.action_parser import parse_actions_from_raw


def _hand(flop_line: str, caller_stack: str = "5.00") -> str:
    return f"""Poker Hand #RC1: Hold'em No Limit ($0.05/$0.10) - 2026/01/01 10:00:00
Table 'T' 6-max Seat #1 is the button
Seat 1: Hero ($20.00 in chips)
Seat 2: Villain (${caller_stack} in chips)
Villain: posts small blind $0.05
Hero: posts big blind $0.10
*** HOLE CARDS ***
Villain: calls $0.05
Hero: checks
*** FLOP *** [2c 7d Kh]
Villain: checks
{flop_line}
Villain: calls $4.90
*** SUMMARY ***
"""


def test_all_in_bet_capped_at_effective_stack():
    # Villain has $5.00 total, $0.10 in: 4.90 behind; Hero bets 15 -> shows 4.90 = 49bb
    s = parse_actions_from_raw(_hand("Hero: bets $15.00 and is all-in"), "Hero", 0.10)
    bet = s["flop"]["actions"][1]
    assert bet.a == "B" and bet.v == 49.0 and bet.w == 49 and bet.ai


def test_normal_all_in_call_and_small_bet_unchanged():
    s = parse_actions_from_raw(_hand("Hero: bets $2.00"), "Hero", 0.10)
    assert s["flop"]["actions"][1].v == 20.0
    call = s["flop"]["actions"][2]
    assert call.a == "C" and call.v == 49.0


def test_raise_capped_at_stack_plus_street_bet():
    raw = _hand("Hero: bets $1.00").replace(
        "Villain: calls $4.90", "Villain: raises $30.00 to $31.00 and is all-in")
    s = parse_actions_from_raw(raw, "Hero", 0.10)
    r = s["flop"]["actions"][2]
    # Hero has 19.90 left after 0.10 + 1.00 on top: 18.90 behind + 1.00 bet = 19.90 cover
    assert r.a == "R" and r.v == 199.0


# ── street pots ──────────────────────────────────────────────────────────

_BLINDS = """Poker Hand #RC70001: Hold'em No Limit ($0.05/$0.10) - 2024/03/01 18:00:00
Table 'Orchard' 6-max Seat #2 is the button
Seat 2: Plum ($9.80 in chips)
Seat 4: Pear ($12.20 in chips)
Seat 5: Hero ($10.00 in chips)
Pear: posts small blind $0.05
Hero: posts big blind $0.10
"""

_SB_RAISE = _BLINDS + """*** HOLE CARDS ***
Dealt to Plum
Dealt to Pear
Dealt to Hero [8d 8s]
Plum: folds
Pear: raises $0.17 to $0.27
Hero: calls $0.17
*** FLOP *** [Ac 8c 3d]
Pear: bets $0.19
Hero: raises $0.33 to $0.52
Pear: calls $0.33
*** TURN *** [Ac 8c 3d] [Th]
Pear: checks
Hero: bets $0.84
Pear: calls $0.84
*** RIVER *** [Ac 8c 3d Th] [4h]
Pear: checks
Hero: bets $1.37
Pear: calls $1.37
*** SHOWDOWN ***
Hero: shows [8d 8s]
Pear: shows [Ad Qs]
Hero collected $5.60 from pot
*** SUMMARY ***
Total pot $6.00 | Rake $0.30 | Jackpot $0.10 | Bingo $0 | Fortune $0 | Tax $0
Board [Ac 8c 3d Th 4h]
Seat 2: Plum (button) folded before Flop (didn't bet)
Seat 4: Pear (small blind) showed [Ad Qs] and lost
Seat 5: Hero (big blind) showed [8d 8s] and won ($5.60)
"""


def test_street_pot_counts_a_blinds_raise_to_once():
    """The small blind is part of Pear's $0.27. Each player then adds $0.52 and $0.84."""
    s = parse_actions_from_raw(_SB_RAISE, "Hero", 0.10, net_runout_pot=True)
    assert (s["flop"]["pot"], s["turn"]["pot"], s["river"]["pot"]) == (5.4, 15.8, 32.6)


def test_straddle_post_is_in_the_pot_and_in_the_straddlers_raise_to():
    """A GG straddle post is money in the pot and part of the straddler's raise-to."""
    raw = _BLINDS + """Plum: posts straddle $0.20
*** HOLE CARDS ***
Pear: raises $0.40 to $0.60
Hero: folds
Plum: raises $1.20 to $1.80
Pear: calls $1.20
*** FLOP *** [Ac 8c 3d]
"""
    s = parse_actions_from_raw(raw, "Hero", 0.10)
    assert s["flop"]["pot"] == 37.0      # $0.10 big blind plus two lots of $1.80
