"""Independent accounting checks on the production settlement."""
from dataclasses import replace
from decimal import Decimal as D
from pathlib import Path

import pytest

from app.money import compute_hand_money
from app.moneycore.audit import audit_hand
from app.parsers import ggpoker, pokerstars, wpn
from tests.forced_ante import ANTE_ONLY
from tools.audit_money import main

FIXTURES = Path(__file__).parent / "fixtures"


def _ante_money():
    parsed = ggpoker.parse_hand_history(ANTE_ONLY)
    return parsed, compute_hand_money(parsed, with_ev=False)


def test_independent_limit_even_if_the_pot_builder_admits_the_short_stack():
    parsed, money = _ante_money()
    money.pots[1].eligible.add("Hero")
    # Give the short stack one chip of the side pot, keeping table EV zero.
    for name, ev in (("Hero", 21), ("Middle", -1), ("Deep", -20)):
        pm = money.players[name]
        pm.ev_results = 1
        pm.won_ev = ev
    report = audit_hand(parsed, money)
    assert report.ev_players == 3
    issue, = report.issues
    assert (issue.code, issue.seat, issue.actual, issue.expected) == ("ev_limit", 1, 21, 20)


def test_missing_return_and_award_lost_from_pot():
    parsed, money = _ante_money()
    assert not audit_hand(parsed, money).issues
    money.players["Deep"].returned = D(0)
    money.players["Deep"].won = D(-40)
    money.pots[1].collected.clear()
    problems = {i.code: i for i in audit_hand(parsed, money).issues}
    assert problems["return"].expected == 20
    assert problems["balance"].actual == -20
    assert problems["payout"].expected == 20


def test_swap_keeps_pots_and_player_totals_but_short_stack_cannot_win_side_pot():
    parsed, money = _ante_money()
    main, side = money.pots
    main.collected = {"Hero": D(29), "Middle": D(1)}
    side.collected = {"Middle": D(19), "Hero": D(1)}
    issue, = audit_hand(parsed, money).issues
    assert (issue.code, issue.seat, issue.pot, issue.actual) == ("ineligible_payee", 1, 2, 1)


def test_eligible_player_receives_one_side_chip_from_overfull_main_pot():
    parsed, money = _ante_money()
    main, side = money.pots
    main.collected["Middle"] = D(1)
    side.collected["Middle"] -= 1
    assert [(i.code, i.pot, i.actual, i.expected) for i in audit_hand(parsed, money).issues] == [
        ("pot_payout", 1, 31, 30), ("pot_payout", 2, 19, 20),
    ]


def test_wpn_printed_rake_is_a_lower_bound_on_derived_fees():
    raw = (FIXTURES / "wpn/uncalled_bet.txt").read_text(encoding="utf-8-sig")
    text = raw.replace("Collects: 0.60", "Collects: 0.50").replace("Wins: 0.35", "Wins: 0.25")
    for rake in ("0.05", "0.20"):
        parsed = wpn.parse_hand_history(text.replace("Rake 0", f"Rake {rake}"))
        assert parsed.fees == D("0.10")
        issues = audit_hand(parsed, compute_hand_money(parsed)).issues
        if rake == "0.05":
            assert not issues
        else:
            issue, = issues
            assert (issue.code, issue.actual, issue.expected) == ("rake_minimum", D(".10"), D(".20"))


def test_returned_chips_cannot_be_lost_even_in_ev():
    parsed, money = _ante_money()
    pm = money.players["Deep"]
    pm.ev_results = 2
    pm.won_ev = -21
    problems = {i.code: i for i in audit_hand(parsed, money).issues}
    assert problems["ev_loss"].expected == -20
    assert problems["ev_balance"].actual == -1


def test_other_room_side_pots_folded_blind_and_river_refund():
    text = (FIXTURES / "pokerstars/side_pot.txt").read_text(encoding="utf-8-sig")
    parsed = pokerstars.parse_hand_history(text)
    money = compute_hand_money(parsed)
    assert len(money.pots) == 3
    report = audit_hand(parsed, money)
    assert not report.skipped and not report.issues and report.ev_players == 4
    short = next(pm for pm in money.players.values() if pm.invested == D("1.50"))
    short.won_ev = 4.62  # main pot 6.40, only 6.11 paid after rake
    assert "ev_limit" in {i.code for i in audit_hand(parsed, money).issues}


@pytest.mark.parametrize("hand_id, external", [
    ("RC9300000001", D("-0.5")), ("RC9300000002", D("6.5")),
])
def test_cash_drop_fees_and_external_payments_are_distinct(hand_id, external):
    hands = ggpoker.split_hands((FIXTURES / "money/gg_vectors.txt").read_text())
    text = next(h for h in hands if f"#{hand_id}:" in h)
    text = (text.replace("Short: posts", "Cash Drop to Pot : total $1\nShort: posts")
            .replace("$10.75", "$11.75").replace("$2.9 from", "$3.9 from")
            .replace("Total pot $11 ", "Total pot $12 ")
            .replace("Rake $0.25 | Jackpot $0 ", "Rake $0.24 | Jackpot $0.01 "))
    parsed = ggpoker.parse_hand_history(text)
    money = compute_hand_money(parsed)
    assert money.is_cashout and parsed.cash_drop_received == 1 and parsed.total_jackpot == D(".01")
    assert sum(pm.won for pm in money.players.values()) == D(".75") + external
    report = audit_hand(parsed, money)
    assert report.ev_players == 3 and not report.issues
    money.players["Mid"].won += D(".01")
    assert "balance" in {i.code for i in audit_hand(parsed, money).issues}


def test_unverifiable_hands_are_not_clean_results():
    parsed, money = _ante_money()
    assert audit_hand(replace(parsed, site_id=99), money).skipped == "unsupported_room"
    assert audit_hand(replace(parsed, collected={}), money).skipped == "missing_awards"
    assert audit_hand(replace(parsed, is_cashout=True), money).skipped == "unknown_cashout"


def test_cli_skips_wpn_omaha_before_money_even_without_an_all_in(tmp_path, capsys, monkeypatch):
    wpn_dir = FIXTURES / "wpn"
    path = tmp_path / "mixed.txt"
    path.write_text("\n".join((wpn_dir / name).read_text(encoding="utf-8-sig") for name in (
        "allin_showdown.txt", "3bet_hand.txt", "uncalled_bet.txt",
    )))
    calls = []

    def compute(parsed):
        calls.append(parsed.hand_id)
        return compute_hand_money(parsed)

    monkeypatch.setattr("tools.audit_money.compute_hand_money", compute)
    assert main([str(path)]) == 2
    assert len(calls) == 1
    assert capsys.readouterr().out.strip() == "checked=1 failed=0 ev_players=0 unsupported_game=2"


def test_cli_continues_after_malformed_settlement(tmp_path, capsys, monkeypatch):
    valid = (FIXTURES / "ggpoker/ante_table.txt").read_text()
    path = tmp_path / "hands.txt"
    path.write_text(ANTE_ONLY + "\n" + valid)

    def compute(parsed):
        if parsed.is_tournament:
            raise ArithmeticError("sensitive hand text")
        return compute_hand_money(parsed)

    monkeypatch.setattr("tools.audit_money.compute_hand_money", compute)
    assert main([str(path)]) == 2
    output = capsys.readouterr().out
    assert "file=1 hand=1 money_error" in output and "checked=1" in output
    assert "money_error=1" in output and "sensitive" not in output


def test_cli_reports_partial_coverage_and_violations_by_position(tmp_path, capsys):
    valid = (FIXTURES / "ggpoker/ante_table.txt").read_text()
    path = tmp_path / "hands.txt"
    path.write_text(valid)
    assert main([str(path)]) == 0
    path.write_text(valid + "\n" + ANTE_ONLY.split("*** SUMMARY ***")[0])
    assert main([str(path)]) == 2
    assert "incomplete_hand=1" in capsys.readouterr().out
    path.write_text(valid.replace("Rake $0.04", "Rake $0.05"))
    assert main([str(path)]) == 1
    output = capsys.readouterr().out
    assert "file=1 hand=1" in output and "failed=1" in output and "Hero" not in output
