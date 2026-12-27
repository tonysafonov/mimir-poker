"""Reports Faced Next at the hand start: the preflop situation the player faced at his first
preflop action.

Written from Hand2Note 4.1.261's screen (side-by-side comparison of 2026-11-01):
- rows: what the player faced at his first preflop action, from the VPIP actions in front;
- names and order: as the screen lists them;
  Hand2Note shows Unopened, One Limp, 2+ Limps, Posted Blind, Open Raise, Open Raise and
  3-Bet, 1 Raise and 1 Call, 1 Raise and 2 or 3 Calls, Open Raise All-in, 1 Limp and Raise,
  Open Complete On Blinds, no street in the caption;
- columns: each row's category (a faced filter ends with the villain action that the row
  names, Call or Raise; Unopened / Posted Blind have none, a default category) and the split
  intersection. Hand2Note shows Average Pot Size, Won, Won EV, Win Rate EV, Dispersion, WTSD,
  W%SD, WWSF%, no Hands column;
- Average Pot Size (not checked against Hand2Note's output): the pot at the measured action, the final pot of the player's
  report hand without one.

Hands are built with `tests.test_h2n_matcher.hh` (blinds $0.5/$1, BTN SB BB UTG MP CO).
"""

from __future__ import annotations

import pytest

from app.h2n.sequence import CALL, RAISE, build_sequence
from app.parsers.ggpoker import parse_hand_history
from app.popup_records import final_pot_bb
from app.reports import chain as chain_mod
from app.reports import spots
from app.reports import split as split_mod
from app.reports import stat_sets as ss
from tests.test_h2n_matcher import SIX, hh

FACED_ORDER = ["Unopened", "One Limp", "2+ Limps", "Posted Blind", "Open Raise",
             "Open Raise and 3-Bet", "1 Raise and 1 Call", "1 Raise and 2 or 3 Calls",
             "Open Raise All-in", "1 Limp and Raise", "Open Complete On Blinds"]
FACED_COLUMNS = ["avg_pot", "ev_bb100", "wwsf", "wtsd", "wsd", "dispersion", "won", "won_ev"]


def _seq(script: str, **kw):
    return build_sequence(parse_hand_history(hh(SIX, script, **kw)))


def _rows(seq, name: str) -> dict[str, tuple[int, tuple]]:
    """{key: (code, hit)} of the hand-start Faced Next rows the player is in."""
    p = seq.index[name]
    out = {}
    for street, key in spots.faced_candidates(spots.START):
        code, hit = spots.eval_faced(seq, p, None, street, key)
        if code:
            out[key] = (code, hit)
    return out


def _villain_hit(seq, name: str, n: int = 0) -> tuple[int, int]:
    return 0, seq.own[seq.index[name]][0][n]


# ── which row ───────────────────────────────────────────────────────────


@pytest.mark.parametrize("script, hero, key, villain", [
    # nothing in front: Unopened (hit = the player's own action, no villain action)
    ("UTG R2.5, MP F, CO F, BTN F, SB F, BB F", "UTG", "unopened", None),
    # the first VPIP a limp: One Limp; a later limp: 2+ Limps
    ("UTG C, MP C, CO F, BTN F, SB F, BB X | BB X, UTG X, MP X", "MP", "one_limp", "UTG"),
    ("UTG C, MP C, CO F, BTN F, SB F, BB X | BB X, UTG X, MP X", "BB", "two_plus_limps", "MP"),
    # a first raise in front: Open Raise
    ("UTG R2.5, MP F, CO F, BTN F, SB F, BB F", "MP", "open_raise", "UTG"),
    # a 3-bet behind an open raise: Open Raise and 3-Bet (hit = the 3-bet)
    ("UTG R2.5, MP R8, CO F, BTN F, SB F, BB F, UTG F", "CO", "open_raise_3bet", "MP"),
    # open + call / open + 2 calls / open + 3 calls; the 2-or-3-calls filter's first branch
    # (open, call, call) ends at the second call
    ("UTG R2.5, MP C, CO F, BTN F, SB F, BB F", "CO", "raise_and_call", "MP"),
    ("UTG R2.5, MP C, CO C, BTN F, SB F, BB F", "BTN", "raise_and_calls", "CO"),
    ("UTG R2.5, MP C, CO C, BTN C, SB F, BB F", "SB", "raise_and_calls", "CO"),
    # three limps in front: the 2+ limps filter ends at the second limp
    ("UTG C, MP C, CO C, BTN F, SB F, BB X | BB X, UTG X, MP X, CO X", "BB", "two_plus_limps",
     "MP"),
    # a raise behind a limp: 1 Limp and Raise
    ("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F", "CO", "limp_and_raise", "MP"),
    # the SB complete (a first-in call that is no limp): Open Complete On Blinds
    ("UTG F, MP F, CO F, BTN F, SB C, BB X | SB X, BB X", "BB", "open_complete", "SB"),
])
def test_situation_at_the_first_preflop_action(script, hero, key, villain):
    seq = _seq(script)
    rows = _rows(seq, hero)
    assert set(rows) == {key}                     # one row per hand
    code, hit = rows[key]
    assert code == spots.BOTH                     # a case of its own row
    assert hit == (_villain_hit(seq, villain) if villain else _villain_hit(seq, hero))


def test_open_raise_all_in():
    # Open Raise All-in: the open raise puts the opener all-in
    seq = _seq("UTG R20, MP F, CO F, BTN F, SB F, BB F", stacks={"UTG": 20.0})
    assert set(_rows(seq, "MP")) == {"open_raise_allin"}


def test_posted_blind():
    # A blind posted out of turn: no VPIP in front, a check in front (a player who posted a big blind
    # out of turn checks his option)
    text = hh(SIX, "UTG F, MP X, CO R3, BTN F, SB F, BB F, MP F").replace(
        "BB: posts big blind $1\n", "BB: posts big blind $1\nMP: posts big blind $1\n")
    seq = build_sequence(parse_hand_history(text))
    assert set(_rows(seq, "CO")) == {"posted_blind"}
    assert set(_rows(seq, "MP")) == {"unopened"}


def test_raise_after_a_check_is_no_open_raise():
    """A first preflop raise needs no non-fold action before it on the street (any non-fold
    action opens the street):
    a raise behind an out-of-queue poster's check is no open raise and no 3-bet, so the players
    behind it face no Faced Preflop Actions value (Any) and are in no
    row. In the side-by-side, 13 such GGPoker hands made Open Raise 33908 / $-598.5 vs 33895 /
    $-597.5, two more 1 Raise and 1 Call 3714 / $-112.9 vs 3712 / $-112.8."""
    text = hh(SIX, "UTG F, MP X, CO R3, BTN C, SB F, BB F, MP F").replace(
        "BB: posts big blind $1\n", "BB: posts big blind $1\nMP: posts big blind $1\n")
    seq = build_sequence(parse_hand_history(text))
    assert _rows(seq, "BTN") == {}      # faced the raise: Any
    assert _rows(seq, "SB") == {}       # raise + call: Any
    assert set(_rows(seq, "CO")) == {"posted_blind"}


@pytest.mark.parametrize("script, hero", [
    # open + call + squeeze in front: Squeeze, whose row needs an earlier hero action
    ("UTG R2.5, MP C, CO R10, BTN F, SB F, BB F, UTG F, MP F", "BB"),
    # open + 4 calls: no Faced Preflop Actions value (Any)
    ("UTG R2.5, MP C, CO C, BTN C, SB C, BB F", "BB"),
    # no preflop action of his own (a walk)
    ("UTG F, MP F, CO F, BTN F, SB F", "BB"),
])
def test_situations_without_a_row(script, hero):
    assert _rows(_seq(script), hero) == {}


def test_only_the_hand_start_has_these_rows():
    # after a hit action the hand-start keys never count (their rows are not generated there)
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")
    p = seq.index["MP"]
    for key in spots.FACED_START:
        assert spots.eval_faced(seq, p, _villain_hit(seq, "UTG"), 0, key) == (0, None)
        assert spots.eval_faced(seq, p, None, 1, key) == (0, None)


# ── Average Pot Size ────────────────────────────────────────


def _final(script: str, name: str, **kw) -> float:
    seq = _seq(script, **kw)
    return final_pot_bb(seq, seq.index[name])


def test_final_pot_of_the_players_report_hand():
    """The report hand's effective final pot: the last report-hand street's pot at
    its first action plus its actions' effective amounts. The report hand is the hand as the
    player saw it: actions end with his fold, streets after one
    he did not act on are not in it. Hand2Note shows Unopened 5.5, Posted Blind 13.24."""
    # everyone folds to an open: the uncalled part is in (effective amount = the raise-to)
    assert _final("UTG R2.5, MP F, CO F, BTN F, SB F, BB F", "UTG") == pytest.approx(4.0)
    # a player who folded first: the pot up to his fold (the blinds), not the later open
    assert _final("UTG F, MP R2.5, CO F, BTN F, SB F, BB F", "UTG") == pytest.approx(1.5)
    assert _final("UTG F, MP R2.5, CO F, BTN F, SB F, BB F", "MP") == pytest.approx(4.0)
    # a flop fold: the flop up to his fold, the raise behind it is not his
    script = ("UTG R2.5, MP C, CO C, BTN F, SB F, BB F | UTG B3, MP F, CO R9, UTG F")
    assert _final(script, "MP") == pytest.approx(9.0 + 3)
    assert _final(script, "CO") == pytest.approx(9.0 + 3 + 9)
    # all-in preflop, no action later: his last street is the preflop, the flop bets are not in
    script = "UTG R10, MP C, CO C, BTN F, SB F, BB F | MP B5, CO C"
    assert _final(script, "UTG", stacks={"UTG": 10.0}) == pytest.approx(1.5 + 30)
    assert _final(script, "MP", stacks={"UTG": 10.0}) == pytest.approx(31.5 + 10)


def test_table_pots_hit_action_or_final_pot():
    """Open Raise: the pot at the open (1.5 + 2.5); Unopened: no hit action, the final pot of the
    player's report hand (the open nobody called: 1.5 + 2.5)."""
    seq = _seq("UTG R2.5, MP F, CO F, BTN F, SB F, BB F")

    class _H:
        won = won_bb = ev = ev_bb = rake = rake_bb = bb_amount = 0.0
        chips = False
        sd = win = saw_flop = False
        hit = None
        pre_opp = pre_case = post_opp = post_case = 0
        ag_br = ag_c = 0
        hv_flop = hv_turn = hv_river = None

    cands = spots.faced_candidates(spots.START)
    for name, key, pot in (("MP", "open_raise", 4.0), ("UTG", "unopened", 4.0)):
        table: dict = {}
        split_mod._table_add(table, cands, spots.eval_faced, seq, seq.index[name], _H())
        assert list(table) == [(0, key)]
        acc = table[(0, key)]
        assert (acc.hands, acc.opps) == (1, 1)
        assert acc.pot / acc.pot_n == pytest.approx(pot)


# ── names, order, categories, columns ────────────────────────────────────


def test_captions_and_order_as_a08():
    keys = [k for _s, k in spots.faced_candidates(spots.START)]
    assert [spots.faced_spot(spots.START, 0, k).name for k in keys] == FACED_ORDER
    assert sorted(keys, key=lambda k: split_mod._sort_key((0, k))) == keys
    assert all(k in spots.FACED_SUPPORTED for k in keys)
    assert all(ss.stat_def(f"faced:preflop:{k}") for k in keys)


def _cat(key: str) -> ss.Category:
    return split_mod.chain_category(
        chain_mod.CHAIN.validate_python([{"k": "faced", "street": "preflop", "a": key}]))


def test_row_categories():
    # [Call] situations: villain-call spots, [Raise]: villain-raise spots, with their
    # bet level; Unopened / Posted Blind: no ending action, the plain page, not at the
    # hand start (a hit point at the end of an action: Average Pot Size, no plain-page start
    # stats), at the blinds' level
    assert (_cat("one_limp").types, ss.spot_kind(_cat("one_limp"))) == (frozenset({CALL}),
                                                                      "villain")
    assert _cat("open_raise").types == frozenset({RAISE}) and _cat("open_raise").level == 2
    assert _cat("open_raise_3bet").level == 3 and _cat("open_complete").level == 1
    for key in ("unopened", "posted_blind"):
        c = _cat(key)
        assert ss.spot_kind(c) == "plain" and not c.at_start and c.level == 1
        assert "avg_pot" in ss.recipe_ids(c, "faced_next")
        assert not ss.uses_default_stats(c)


def test_mixed_faced_columns_no_hands():
    """The same eight columns whether a villain or plain row comes first. Hands (default rows)
    and `spot_hands` (action rows) are different stats, so neither survives."""
    keys = ["open_raise", "unopened", "one_limp", "posted_blind", "open_complete",
            "raise_and_calls", "open_raise_allin", "limp_and_raise"]
    rows = [(ss.split_ids(_cat(k), "faced_next"), ss.is_fold(_cat(k))) for k in keys]
    cols, built = ss.split_columns(rows)
    assert cols == FACED_COLUMNS
    assert ss.split_columns(rows[1:] + rows[:1]) == (cols, built[1:] + built[:1])
    assert all(set(cols) <= b for b in built)              # every row fills every column
    assert ss.summary_columns(cols, built) == FACED_COLUMNS   # the Summary: all eight


def test_columns_edge_states():
    # only default rows (a player who only ever opened): their plain set, Hands included
    rows = [(ss.split_ids(_cat("unopened"), "faced_next"), False)]
    cols, built = ss.split_columns(rows)
    assert cols[0] == "hands" and "hands" in built[0] and "avg_pot" in cols
    # only action rows: SpotHands is the Hands column again
    rows = [(ss.split_ids(_cat(k), "faced_next"), False) for k in ("open_raise", "one_limp")]
    cols, built = ss.split_columns(rows)
    assert cols[:3] == ["hands", "opps", "stat_value"] and all("hands" in b for b in built)
    assert ss.split_columns([]) == ([], [])


def test_page_opened_from_a_row_has_no_faced_next():
    # No Faced Next entries on a page opened from a Faced row
    for key in spots.FACED_START:
        assert spots.faced_candidates(spots.faced_spot(spots.START, 0, key)) == []
