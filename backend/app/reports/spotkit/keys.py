"""Row keys of the Next / Faced splits: captions, display order and Next key families.

Captions are screen labels (data). Each key group (hero Next keys, villain Faced answers, hand-start
situations) keeps its own display order: the order its rows appear in the split on screen, which is
the order the captions are listed in below. Rows are sorted inside their group only.

The listing order below is also what other modules store (through `spots.ACTION_RANK`): they list
the candidate rows of a split in this order and keep per-hand facts as positions in those lists.
Do not reorder, insert into or remove from a caption group without rebuilding those facts.
"""
from __future__ import annotations

from app.h2n.first import LIMP_CAPTIONS
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE

# ── captions, per key group, in screen order ───────────────────────────────────────────────────

NEXT_CAPTIONS: dict[str, str] = {
    "fold_vs_raise": "Fold vs. Raise",
    "call_vs_raise": "Call vs. Raise",
    "raise_vs_raise": "Raise vs. Raise",
    "fold_vs_bet": "Fold vs. Bet",
    "call_vs_bet": "Call vs. Bet",
    "raise_vs_bet": "Raise vs. Bet",
    "fold_vs_call": "Fold vs. Call",
    "call_vs_call": "Call vs. Call",
    "raise_vs_call": "Raise vs. Call",
    "check_vs_call": "Check vs. Call",
    "bet_vs_call": "Bet vs. Call",
    "check": "Check",
    "bet": "Bet",
    "fold": "Fold",
    "call": "Call",
    "raise": "Raise",
    "limp_fold": "Limp Fold",
    "limp_call": "Limp Call",
    "limp_raise": "Limp Raise",
}

ANSWER_CAPTIONS: dict[str, str] = {
    "all_fold": "All Villains Fold",
    "villain_bet": "Villain Bet",
    "villain_raise": "Villain Raise",
    "villain_squeeze": "Villain Squeeze",
    "one_call": "One Villain Call",
    "two_calls": "Two Villains Call",
    "three_calls": "Three Villains Call",
    "four_plus_calls": "At Least Four Villains Call",
    "villains_check": "Villains Check",
    "villain_3bet": "Villain 3-Bet",
    "villain_open_4bet": "Villain Open 4-Bet",
    "villain_limp_call": "Villain Limp-Call",
    "villain_limp_raise": "Villain Limp-Raise",
    "villain_open_call": "Villain Open Call",
}

START_CAPTIONS: dict[str, str] = {
    "unopened": "Unopened",
    "one_limp": "One Limp",
    "two_plus_limps": "2+ Limps",
    "posted_blind": "Posted Blind",
    "open_raise": "Open Raise",
    "open_raise_3bet": "Open Raise and 3-Bet",
    "raise_and_call": "1 Raise and 1 Call",
    "raise_and_calls": "1 Raise and 2 or 3 Calls",
    "open_raise_allin": "Open Raise All-in",
    "limp_and_raise": "1 Limp and Raise",
    "open_complete": "Open Complete On Blinds",
}

FACED_CAPTIONS: dict[str, str] = {**ANSWER_CAPTIONS, **START_CAPTIONS}

# Display order of each key group (screen order of its rows). Careful: this order is stored, not
# only shown. `spots.ACTION_RANK` counts through these tuples, other modules list a split's candidate
# rows in that order and store per-hand facts as positions in those lists, so moving a key inside a
# group changes the meaning of facts already stored. The rank values are pinned by the catalog
# golden (fold_vs_raise 0 ... open_complete 43) and must not change.
NEXT_DISPLAY: tuple[str, ...] = tuple(NEXT_CAPTIONS)
ANSWER_DISPLAY: tuple[str, ...] = tuple(ANSWER_CAPTIONS)
START_DISPLAY: tuple[str, ...] = tuple(START_CAPTIONS)

# Every key group, in an order between groups of our choosing (groups never share a split, so this
# order never shows on screen; not checked against Hand2Note's output). The public row rank
# `spots.ACTION_RANK` counts through the groups in this same order, so swapping groups would change
# the rank values the catalog golden pins: keep this order as well.
KEY_GROUPS: tuple[tuple[str, ...], ...] = (NEXT_DISPLAY, ANSWER_DISPLAY, START_DISPLAY, tuple(LIMP_CAPTIONS))

NEXT_CAPTIONS.update(LIMP_CAPTIONS)

_RANK_IN_GROUP: dict[str, int] = {k: i for group in KEY_GROUPS for i, k in enumerate(group)}


def display_rank(key: str) -> int:
    """Where `key`'s row sits among the rows of its own group on screen: the sort key for the rows of
    one split. Ranks of different groups are not comparable (they never meet in a split)."""
    return _RANK_IN_GROUP[key]


# ── Next keys: the hero action each key stands for, and the families keys come in ──────────────

ACTION_WORD: dict[str, int] = {"fold": FOLD, "check": CHECK, "call": CALL, "bet": BET, "raise": RAISE}


def next_key_action(key: str) -> int:
    """The hero action type a Next key names: the word before `_vs_`, after a `limp_` prefix."""
    word = key.removeprefix("limp_").split("_vs_")[0]
    return ACTION_WORD[word]


def _family(*keys: str) -> tuple[str, ...]:
    for k in keys:
        assert k in NEXT_CAPTIONS, k
    return keys


NEXT_FAMILY: dict[str, tuple[str, ...]] = {
    # no voluntary action in front / nobody answered with money
    "plain": _family("fold", "call", "raise", "check", "bet"),
    "plain_unchecked": _family("check", "bet"),
    # facing one bet or one raise after the hero acted (or at the first decision)
    "vs_bet": _family("fold_vs_bet", "call_vs_bet", "raise_vs_bet"),
    "vs_raise": _family("fold_vs_raise", "call_vs_raise", "raise_vs_raise"),
    # first preflop decision behind exactly one call
    "vs_limp": _family("fold_vs_call", "call_vs_call", "raise_vs_call"),
    # first decision of a street after the hero's aggression was called
    "vs_called": _family("check_vs_call", "bet_vs_call"),
    # the hero's next decision after his own preflop limp
    "limp": _family("limp_fold", "limp_call", "limp_raise"),
}
