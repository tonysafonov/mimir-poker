"""The optional `variance` of plain split rows (split.row_variance; frontend types.ts
`SplitRow.variance`): a row's bb/100 with its 95% interval, by the results graph's rule
(api/reports.graph_series: sample SD of won bb per hand, n - 1; bb/100 +/- 1.96 x SD x 100 /
sqrt(n)). Mimir Poker's own field for Results' interval bars, so the checks are:

- the formula, on hand-made sums;
- every other value of a row is the same with the field as without it (no stat moved);
- a row's interval agrees with the graph's variance over the row's own filter (the graph reads
  the stored bb column, the row divides by the main blind per hand: equal hands, a near-equal
  spread);
- rows under 2 hands have none; non-plain splits (Next Actions) carry none.

Runs on this module's own copy of the 20k bench DB (GGPoker, hero "Hero").
"""

from __future__ import annotations

import json
import math
import statistics

import pytest

from app.reports import split as split_mod
from tests.test_reports_lite import _post, bench_db, client, hero_id  # noqa: F401


def _acc(won_bb: list[float]) -> split_mod.Acc:
    a = split_mod.Acc()
    a.hands = len(won_bb)
    a.won_bb = sum(won_bb)
    a.sq = sum(x * x for x in won_bb)
    return a


def test_formula_matches_the_graph_rule():
    xs = [1.5, -2.0, 0.0, 12.25, -0.5, -3.0, 4.0]
    v = split_mod.row_variance(_acc(xs))
    n = len(xs)
    sd = statistics.stdev(xs)          # n - 1, as the graph
    wr = round(sum(xs) / n * 100, 2)
    se = sd * 100 / math.sqrt(n)
    assert v == {
        "sd_bb": round(sd, 4), "sd_bb100": round(sd * 10, 2), "winrate_bb100": wr,
        "ci_lower_bb100": round(wr - 1.96 * se, 2), "ci_upper_bb100": round(wr + 1.96 * se, 2),
        "n": n,
    }


def test_no_spread_under_two_hands_and_zero_spread_is_zero():
    assert split_mod.row_variance(_acc([])) is None
    assert split_mod.row_variance(_acc([5.0])) is None
    v = split_mod.row_variance(_acc([2.0, 2.0, 2.0]))
    assert v["sd_bb"] == 0.0
    assert v["ci_lower_bb100"] == v["ci_upper_bb100"] == v["winrate_bb100"] == 200.0


@pytest.mark.parametrize("typ", ["results", "hour_of_day", "stack_sizes", "day_of_week",
                                 "month_of_year", "month", "year", "preflop_category"])
def test_rows_carry_a_spread_and_no_value_moves(client, typ):
    out = _post(client, "split", [], type=typ)
    assert out["rows"]
    for row in out["rows"]:
        hands = row["values"]["hands"]
        v = row.get("variance")
        if hands < 2:
            assert v is None, row["caption"]
            continue
        assert v["n"] == hands, row["caption"]
        assert v["ci_lower_bb100"] <= v["winrate_bb100"] <= v["ci_upper_bb100"]
        # centred on the row's own Win Rate (the value the screen shows)
        if row["values"].get("bb100") is not None:
            assert v["winrate_bb100"] == pytest.approx(row["values"]["bb100"], abs=0.006)
    assert "variance" not in (out["summary"] or {})


@pytest.mark.parametrize("typ", ["results", "hour_of_day", "month"])
def test_values_unchanged_by_the_field(bench_db, monkeypatch, typ):
    """Rows and summary with `row_variance` switched off are the rows with it on, minus the
    field (computed uncached, `_split`)."""
    from app.reports import chain as chain_mod
    res = chain_mod.resolve(bench_db, 1, None, [])
    on = split_mod._split(bench_db, res, typ)
    monkeypatch.setattr(split_mod, "row_variance", lambda acc: None)
    off = split_mod._split(bench_db, res, typ)
    assert any("variance" in r for r in on["rows"])
    assert all("variance" not in r for r in off["rows"])
    assert [{k: v for k, v in r.items() if k != "variance"} for r in on["rows"]] == off["rows"]
    assert on["summary"] == off["summary"]


def test_row_spread_agrees_with_the_graph_over_its_filter(client):
    out = _post(client, "split", [], type="results")
    big = sorted(out["rows"], key=lambda r: -r["values"]["hands"])[:3]
    for row in big:
        g = client.get("/api/reports/graph", params={"chain": json.dumps([row["filter"]])})
        assert g.status_code == 200, g.text
        gv = g.json()["variance"]
        v = row["variance"]
        assert v["n"] == gv["n"] == row["values"]["hands"]
        # stored bb (graph) vs the per-hand division (row): the same spread to ~0.1%
        assert v["sd_bb"] == pytest.approx(gv["sd_bb"], rel=1e-3)
        assert v["ci_lower_bb100"] == pytest.approx(gv["ci_lower_bb100"], abs=0.05)
        assert v["ci_upper_bb100"] == pytest.approx(gv["ci_upper_bb100"], abs=0.05)


def test_action_splits_carry_none(client):
    out = _post(client, "split", [], type="next_actions")
    assert out["rows"]
    assert all("variance" not in r for r in out["rows"])
