"""One page's quick filters as one group (app/reports/chain.py `row_group_code`).

Written from Hand2Note's rule:
every selected quick filter needs its opportunity; the hand is a case when every one was taken;
otherwise it is an opportunity only when the actions on streets before the deepest selected
street were taken. See tests/test_reports_lite.py for counts on the generated sample.
"""

from __future__ import annotations

import pytest

from app.h2n.matcher import CASE, OPP
from app.reports import chain as chain_mod
from app.reports import spots


def _group(*keys, grp=1):
    return chain_mod.CHAIN.validate_python([{"k": "row", "key": k, "grp": grp} for k in keys])


@pytest.fixture
def fake_rows(monkeypatch):
    """eval_row answers from a {key: code} table; the hit is (street, index of the key)."""
    table: dict[str, int] = {}

    def eval_row(seq, p, key):
        code = table.get(key, 0)
        return code, ((chain_mod._row_street(key), 0) if code else None)

    monkeypatch.setattr(spots, "eval_row", eval_row)
    return table


def test_group_is_ordered_by_street_and_renumbered():
    chain = chain_mod.CHAIN.validate_python([
        {"k": "row", "key": "C01", "grp": 7}, {"k": "row", "key": "P01", "grp": 7},
        {"k": "pos", "v": ["BTN"]},
        {"k": "row", "key": "V01", "grp": 9},            # a lone row is no group
        {"k": "row", "key": "C02", "grp": 4}, {"k": "row", "key": "V01", "grp": 4},
    ])
    assert [(s.key, s.grp) for s in chain if s.k == "row"] == [
        ("P01", 1), ("C01", 1), ("V01", None), ("V01", 2), ("C02", 2)]
    assert chain_mod.group_runs(chain) == [(0, 2), (4, 6)]
    # rows without grp stay one step each, as before
    plain = chain_mod.CHAIN.validate_python([{"k": "row", "key": "C01"}, {"k": "row", "key": "P01"}])
    assert [s.key for s in plain] == ["C01", "P01"] and chain_mod.group_runs(plain) == []


def test_every_row_taken_is_a_case(fake_rows):
    fake_rows.update(P01=OPP | CASE, C01=OPP | CASE)
    code, hit = chain_mod.evaluate_spot(None, 0, _group("P01", "C01"))
    assert code == OPP | CASE and hit == (1, 0)          # the deepest row's hit


def test_a_missing_opportunity_drops_the_hand(fake_rows):
    fake_rows.update(P01=OPP | CASE, C01=0)
    assert chain_mod.evaluate_spot(None, 0, _group("P01", "C01")) == (0, None)


def test_earlier_street_not_taken_drops_the_hand(fake_rows):
    fake_rows.update(P01=OPP, C01=OPP | CASE)
    assert chain_mod.evaluate_spot(None, 0, _group("P01", "C01")) == (0, None)


def test_deepest_street_needs_only_its_opportunity(fake_rows):
    fake_rows.update(P01=OPP | CASE, C01=OPP)
    assert chain_mod.evaluate_spot(None, 0, _group("P01", "C01"))[0] == OPP


def test_same_street_rows_are_opportunities_together(fake_rows):
    # Two flags on one street: both need their opportunity, one not taken = an opportunity.
    # Sequential row steps would drop the hand (the first must be a case).
    fake_rows.update(V01=OPP, P01=OPP | CASE)
    assert chain_mod.evaluate_spot(None, 0, _group("V01", "P01"))[0] == OPP
    seq = chain_mod.CHAIN.validate_python([{"k": "row", "key": "V01"}, {"k": "row", "key": "P01"}])
    assert chain_mod.evaluate_spot(None, 0, seq) == (0, None)


def test_a_group_before_a_later_step_must_be_a_case(fake_rows):
    fake_rows.update(P01=OPP | CASE, C01=OPP, C02=OPP | CASE)
    chain = chain_mod.CHAIN.validate_python([
        {"k": "row", "key": "P01", "grp": 1}, {"k": "row", "key": "C01", "grp": 1},
        {"k": "row", "key": "C02"}])
    assert chain_mod.evaluate_spot(None, 0, chain) == (0, None)
    fake_rows["C01"] = OPP | CASE
    assert chain_mod.evaluate_spot(None, 0, chain)[0] == OPP | CASE


def test_prefilter_bits_follow_the_rule():
    last = chain_mod._row_bits_sql(_group("P01", "C01"))
    assert "h2n_pre_case >> 3" in last and "h2n_post_opp >> 0" in last
    same = chain_mod._row_bits_sql(_group("V01", "P01"))
    assert "h2n_pre_opp >> 0" in same and "h2n_pre_opp >> 3" in same and "case" not in same
    before = chain_mod._row_bits_sql(_group("P01", "C01") + chain_mod.CHAIN.validate_python(
        [{"k": "row", "key": "C02"}]))
    assert "h2n_post_case >> 0" in before and "h2n_post_opp >> 1" in before
