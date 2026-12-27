"""Reports hand-start situations, Next Actions and Faced Next on synthetic hands.

Examples use either a six-seat script or a fixture path with a zero-based hand index.
None excludes the hand, (1, hit) records an opportunity and (3, hit) a case.
"""

from __future__ import annotations

import importlib
from functools import lru_cache
from pathlib import Path

import pytest

from app.h2n.sequence import build_sequence
from app.reports import spots
from tests.spot_scenarios import FOUR_CALLS, TWO_RAISES_AFTER_LIMP, scripted

FIXTURES = Path(__file__).parent / "fixtures"


@lru_cache(maxsize=None)
def _file_hands(rel: str) -> tuple[str, ...]:
    site = rel.split("/")[0]
    parser = importlib.import_module(f"app.parsers.{site}")
    text = (FIXTURES / rel).read_bytes().decode("utf-8", errors="replace")
    return tuple(h.strip() for h in parser.split_hands(text) if h.strip())


@lru_cache(maxsize=None)
def _seq(tag: str):
    if "#" not in tag:
        return scripted(tag)
    rel, idx = tag.split("#")
    site = rel.split("/")[0]
    parser = importlib.import_module(f"app.parsers.{site}")
    return build_sequence(parser.parse_hand_history(_file_hands(rel)[int(idx)]))


def _row(tag: str, player: str, hit: str, which: str, row: str):
    seq = _seq(tag)
    s0, i0 = map(int, hit.split(":"))
    st, key = row.split(":")
    fn = spots.eval_next if which == "next" else spots.eval_faced
    code, h = fn(seq, seq.index[player], (s0, i0), int(st), key)
    return None if code == 0 else (code, tuple(h))


# ── hand-start Faced situation ───────────────────────────────────────────────────────────


def test_hand_start_situations_end_with_their_last_action_at_their_level():
    """Each situation's (caption, type of the action it ends with, bet level) as the Faced
    Next rows and the report recipes read them (`stat_sets.next_level` takes the level): the
    level is the blind's 1 plus one per raise in front; Unopened / Posted Blind end with no
    villain action."""
    from app.h2n.sequence import CALL, RAISE
    from app.reports import stat_sets
    assert spots.FACED_START == {
        "unopened": ("Unopened", None, 1),
        "one_limp": ("One Limp", CALL, 1),
        "two_plus_limps": ("2+ Limps", CALL, 1),
        "posted_blind": ("Posted Blind", None, 1),
        "open_raise": ("Open Raise", RAISE, 2),
        "open_raise_3bet": ("Open Raise and 3-Bet", RAISE, 3),
        "raise_and_call": ("1 Raise and 1 Call", CALL, 2),
        "raise_and_calls": ("1 Raise and 2 or 3 Calls", CALL, 2),
        "open_raise_allin": ("Open Raise All-in", RAISE, 2),
        "limp_and_raise": ("1 Limp and Raise", RAISE, 2),
        "open_complete": ("Open Complete On Blinds", CALL, 1),
    }
    assert spots.FACED_NO_ACTION == {k for k, v in spots.FACED_START.items() if v[1] is None}
    start = stat_sets.category([], None)
    for key, (_caption, end, level) in spots.FACED_START.items():
        assert spots.MEASURED_TYPE[key] == end
        assert stat_sets.next_level(start, 0, 0, key) == level


START_EXAMPLES = [
    ("ggpoker/ante_table.txt#0", "Player4", ("unopened", 0)),
    ("ggpoker/h2n_parity_r1.txt#6", "Brook", ("posted_blind", 2)),
    ("ggpoker/ante_table.txt#0", "Hero", ("open_raise", 2)),
    ("ggpoker/h2n_parity_r4.txt#5", "Short", ("open_raise_allin", 0)),
    ("ggpoker/h2n_parity_r1.txt#5", "Hero", ("one_limp", 1)),
    ("ggpoker/h2n_parity_r1.txt#6", "Hero", ("open_complete", 4)),
    ("partypoker/general_hand.txt#0", "Player4", ("two_plus_limps", 2)),       # two limps
    ("partypoker/general_hand.txt#0", "Player5", ("two_plus_limps", 2)),        # three
    ("ggpoker/h2n_parity_r4.txt#5", "Button", ("raise_and_call", 1)),
    ("ggpoker/h2n_parity_r4.txt#5", "Dune", ("raise_and_calls", 2)),            # two calls
    (FOUR_CALLS, "SB", ("raise_and_calls", 2)),  # three calls, marked at the second
    ("ggpoker/h2n_parity_r2.txt#1", "Hero", ("open_raise_3bet", 2)),
    ("pokerstars/general_hand.txt#0", "Player3", ("limp_and_raise", 1)),
    # in no situation
    ("ggpoker/h2n_parity_r1.txt#9", "Hero", None),                       # a raise behind a check
    ("ggpoker/h2n_parity_r3.txt#0", "Elm", None),                   # behind a squeeze
    ("UTG R3, MP C, CO R12, BTN C, SB F, BB F, UTG F, MP F", "SB", None),  # called squeeze
    ("ggpoker/h2n_parity_r3.txt#1", "Leaf", None),                   # raise, 3-bet, call
    ("UTG C, MP F, CO F, BTN F, SB C, BB X", "BB", None),  # limp and blind complete
    ("UTG C, MP C, CO R6, BTN F, SB F, BB F, UTG F, MP F", "BTN", None),
    ("ggpoker/h2n_parity_r1.txt#2", "Elm", None),                   # no preflop action
]


@pytest.mark.parametrize("tag,player,want", START_EXAMPLES)
def test_hand_start_situation(tag, player, want):
    seq = _seq(tag)
    assert spots.start_faced(seq, seq.index[player]) == want


@pytest.mark.parametrize("tag,player,want", START_EXAMPLES)
def test_hand_start_faced_row_is_the_situation_as_a_case(tag, player, want):
    seq = _seq(tag)
    p = seq.index[player]
    for key in spots.FACED_START:
        code, hit = spots.eval_faced(seq, p, None, 0, key)
        if want is not None and key == want[0]:
            assert (code, hit) == (3, (0, want[1]))
        else:
            assert (code, hit) == (0, None)
        # only the hand start has these rows, and only preflop
        assert spots.eval_faced(seq, p, None, 1, key) == (0, None)


# ── Next Actions after a hit ─────────────────────────────────────────────────────────────

NEXT_EXAMPLES = [
    # a call answering his call opens no vs. Call row
    ("ggpoker/h2n_parity_r1.txt#10", "Hero", "0:2", "1:check_vs_call", None),
    ("ggpoker/h2n_parity_r1.txt#10", "Hero", "0:2", "1:bet_vs_call", None),
]


def test_two_effective_bets_after_a_villain_call():
    # The room records the BB's all-in as another bet. BTN raises over both bets.
    seq = scripted("UTG F, MP F, CO F, BTN R3, SB C, BB C | SB X, BB B3, BTN C, SB C | "
                   "SB B3, BB B9, BTN R24, SB F", BB=15)
    for key, code in (("fold_vs_bet", 1), ("call_vs_bet", 1), ("raise_vs_bet", 3)):
        assert spots.eval_next(seq, seq.index["BTN"], (1, 3), 2, key) == (code, (2, 2))


@pytest.mark.parametrize("tag,player,hit,row,want", NEXT_EXAMPLES)
def test_next_actions_rows(tag, player, hit, row, want):
    assert _row(tag, player, hit, "next", row) == want


# ── Faced Next after a hit ───────────────────────────────────────────────────────────────

FACED_EXAMPLES = [
    # his own check right after the hit: the answers begin there
    ("ggpoker/h2n_parity_r1.txt#3", "Hero", "0:5", "1:villain_bet", (3, (1, 1))),
    # An opponent can squeeze after an open and a call, including over a limper.
    ("ggpoker/h2n_parity_r3.txt#0", "Maple", "0:0", "0:villain_squeeze", (3, (0, 3))),
    ("ggpoker/h2n_parity_r3.txt#0", "Hero", "0:1", "0:villain_squeeze", (3, (0, 3))),
    (TWO_RAISES_AFTER_LIMP, "UTG", "0:0", "0:villain_squeeze", (3, (0, 3))),
    ("partypoker/allin_showdown.txt#0", "Seat One", "0:0", "0:villain_squeeze", (1, (0, 2))),
    (FOUR_CALLS, "UTG", "0:0", "0:villain_squeeze", (1, (0, 2))),
    # Four more calls after a cold call still allow the caller a squeeze row.
    ("UTG R3, MP C, CO C, BTN C, SB C, BB C", "MP", "0:1", "0:villain_squeeze", (1, (0, 2))),
    ("UTG C, MP R3, CO C, BTN C, SB C, BB C, UTG F", "UTG", "0:0", "0:villain_squeeze", (1, (0, 3))),
    ("UTG C, MP R4, CO F, BTN C, SB C, BB F, UTG F", "UTG", "0:0", "0:villain_squeeze", (1, (0, 4))),
    ("UTG R3, MP C, CO F, BTN F, SB R14, BB F, UTG F, MP F", "MP", "0:1", "0:villain_squeeze", (3, (0, 4))),
    # villain_raise: the first money answer is a call that could not raise
    ("pokerstars/tournament_basic.txt#0", "Alpha", "0:1", "0:villain_raise", None),
    # villain_open_call: a raise before any open call is the opportunity point
    ("ggpoker/ante_table.txt#0", "Player6", "0:2", "0:villain_open_call", (1, (0, 5))),
    # call counts: the first answer must be able to call, and k answers are needed
    ("ggpoker/h2n_parity_r1.txt#0", "Birch", "0:4", "0:one_call", None),
    ("ggpoker/ante_table.txt#0", "Player6", "0:2", "0:four_plus_calls", None),
    ("ggpoker/ante_table.txt#0", "Player6", "0:2", "0:three_calls", (1, (0, 5))),
    # Four callers give One Villain Call an opportunity only.
    (FOUR_CALLS, "UTG", "0:0", "0:one_call", (1, (0, 4))),
    (FOUR_CALLS, "UTG", "0:0", "0:four_plus_calls", (3, (0, 4))),
]


@pytest.mark.parametrize("tag,player,hit,row,want", FACED_EXAMPLES)
def test_faced_next_rows(tag, player, hit, row, want):
    assert _row(tag, player, hit, "faced", row) == want


# Existence boundary of the rows that look only at the answers up to the first aggressive
# answer (that answer included): the row exists when the only qualifying answer on the
# street is that first aggressive answer, and does not when every qualifying answer comes
# after it. villains_check and villain_squeeze have no such limit.
BOUNDARY = [
    ("villain_raise", ("ggpoker/ante_table.txt#0", "Player2", "0:4", "0:villain_raise", (3, (0, 5))),
     ("ggpoker/ante_table.txt#0", "Player1", "0:3", "1:villain_raise", None)),
    ("calls", ("ggpoker/ante_table.txt#0", "Player2", "0:4", "0:one_call", (1, (0, 5))),
     ("ggpoker/ante_table.txt#0", "Player1", "0:3", "1:one_call", None)),
    ("limp", ("UTG C, MP F, CO F, BTN F, SB R5, BB F, UTG R20, SB F", "SB", "0:4",
              "0:villain_limp_raise", (3, (0, 6))),
     ("ggpoker/h2n_parity_r4.txt#2", "Cedar", "0:1", "0:villain_limp_call", None)),
    ("open_call", ("ggpoker/h2n_parity_r1.txt#4", "Bluff", "0:1", "0:villain_open_call",
                   (1, (0, 2))),
     ("ggpoker/tournament_basic.txt#1", "shorty", "0:2", "1:villain_open_call", None)),
    ("villains_check (no limit)",
     ("ggpoker/ante_table.txt#0", "Player1", "0:3", "1:villains_check", (1, (1, 0))), None),
    ("villain_squeeze (no limit)",
     ("UTG C, MP F, CO R4, BTN C, SB F, BB F, UTG F", "UTG", "0:0", "0:villain_squeeze", (1, (0, 4))),
     None),
]


@pytest.mark.parametrize("name,inside,outside", BOUNDARY, ids=[b[0] for b in BOUNDARY])
def test_existence_boundary(name, inside, outside):
    for ex in (inside, outside):
        if ex is not None:
            tag, player, hit, row, want = ex
            assert _row(tag, player, hit, "faced", row) == want


def test_unknown_keys_and_hand_start_keys_after_a_hit_count_nowhere():
    seq = _seq("ggpoker/ante_table.txt#0")
    p = seq.index["Player6"]
    assert spots.eval_next(seq, p, (0, 2), 0, "no_such_key") == (0, None)
    assert spots.eval_faced(seq, p, (0, 2), 0, "no_such_key") == (0, None)
    for key in spots.FACED_START:
        assert spots.eval_faced(seq, p, (0, 2), 0, key) == (0, None)
