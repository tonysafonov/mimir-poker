"""Page context of real filter chains (`stat_sets.category` over `chain.chain_ctx`): the page kind,
the spot kind and the bet level.

Rules pinned here (module docstring of app/reports/stat_sets.py):

- the bet level is read off the spot line: a quick-filter row sets the level it stands at, a Next /
  Faced step on the street the line is on adds the bets it describes, one on a later street starts
  that street's level afresh, a hand-start situation sets its own preflop level, and a step on an
  earlier street keeps the level (the levels the module gave before its rewrite; only preflop levels
  change a recipe, so the postflop ones below are not visible on the screen);
- a hand value later in the hand than the action hit makes the hand-value page, unless a Next /
  Faced step after it drills into an action;
- an equal street keeps the action hit.

Not checked against Hand2Note's output chain by chain.
"""

from __future__ import annotations

import pytest

from app.reports import chain as chain_mod
from app.reports import stat_sets

HV_FLOP = {"k": "hv", "street": "flop", "cats": ["high_card"]}


def _next(street: str, a: str) -> dict:
    return {"k": "next", "street": street, "a": a}


def _faced(street: str, a: str) -> dict:
    return {"k": "faced", "street": street, "a": a}


def _row(key: str) -> dict:
    return {"k": "row", "key": key}


# (chain, page kind, spot kind, level)
CHAINS = [
    # a Next / Faced step: the page of its action, whatever came before it
    ([HV_FLOP, _next("preflop", "fold_vs_bet")], "default", "hero_fold", 0),
    # a step on an earlier street than the line keeps the level
    ([_next("turn", "raise"), _next("preflop", "fold_vs_bet")], "default", "hero_fold", 2),
    # a hand-start situation sets its own level
    ([HV_FLOP, _faced("preflop", "one_limp")], "default", "villain", 1),
    ([HV_FLOP, _faced("preflop", "limp_and_raise")], "default", "villain", 2),
    # a hand value sets no street of its own: the Next step opens the flop's betting
    ([HV_FLOP, _next("flop", "raise")], "default", "hero_raise", 2),
    ([HV_FLOP, _next("turn", "raise")], "default", "hero_raise", 2),
    # a postflop level carried to a preflop page
    ([_next("flop", "call"), _next("flop", "raise_vs_raise"), _faced("preflop", "all_fold")],
     "default", "villain", 3),
    # on the same street: the previous level plus the key's bets
    ([_next("preflop", "raise")], "default", "hero_raise", 1),
    ([_next("preflop", "raise_vs_raise")], "default", "hero_raise", 2),
    ([_next("preflop", "call_vs_raise")], "default", "hero_call", 0),
    ([_next("flop", "raise"), _next("flop", "raise")], "default", "hero_raise", 3),
    # on a later street: a fresh level
    ([_next("flop", "raise_vs_raise")], "default", "hero_raise", 2),
    ([_next("flop", "fold_vs_raise")], "default", "hero_fold", 1),
    # a hand value later than the action hit: the hand-value page (no level)
    ([HV_FLOP, _row("P03")], "hand_value", "hand_value", None),
    ([_row("P03"), HV_FLOP], "hand_value", "hand_value", None),
    # the same street as the action hit: the action page
    ([HV_FLOP, _row("C03")], "default", "hero_bet", 1),
    ([_row("C04"), HV_FLOP], "default", "hero_fold", 1),
    # hand values and hand-start filters only
    ([HV_FLOP, {"k": "pos", "v": ["BTN"]}], "hand_value", "hand_value", None),
    ([HV_FLOP, HV_FLOP], "hand_value", "hand_value", None),
    # quick-filter rows: the level the row stands at; rows the level table doesn't list (V02,
    # M01) take what the spot context knows at the hit, unknown for these two
    ([_row("V01"), _next("preflop", "limp_raise")], "default", "hero_raise", 2),
    ([_row("V02")], "default", "hero_raise", None),
    ([_row("P22"), _next("preflop", "bet_vs_call"), {"k": "noallin"}], "default", "hero_bet", 2),
    ([_row("M01")], "default", "hero_check", None),
    ([_row("RM01")], "default", "hero_check", 0),
]


@pytest.mark.parametrize("chain,kind,spot,level", CHAINS)
def test_chain_page_context(chain, kind, spot, level):
    steps = chain_mod.CHAIN.validate_python(chain)
    cat = stat_sets.category(steps, chain_mod.chain_ctx)
    assert (cat.kind, stat_sets.spot_kind(cat), cat.level) == (kind, spot, level)
