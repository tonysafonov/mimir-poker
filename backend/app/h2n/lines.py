"""Street lines: every seat's actions per street, stored canonical, shown as display keys.

The spot map continues past a spot's leaf into the player's line on each street (spec
`docs/specs/MODERN-UI.md` "Lines"). The import stores one canonical string per seat and street
(`hand_players.line_preflop` / `line_flop` / `line_turn` / `line_river`, filled by
`compute_h2n`); the display keys and the SQL that matches them are derived here, in Python, so
a change to the notation needs no rebuild. Only what the canonical form records does.

**Canonical form** (`street_lines`, `hand_lines`): the number of players in the hand at the
street's start (preflop: dealt in; all-in players count, folded and sitting-out seats do not),
then every action of the street in order, one letter each (`FXCBR`: fold, check, call, bet,
raise, the matcher's effective types: a raise that could not be made is a call or a check),
the seat's own actions uppercase and every other player's lowercase, up to the street's end or
the seat's fold. Nothing is collapsed or dropped. `''`: the seat was not in the hand at the
street's start, or the street was not dealt. A street is dealt when it has an action, or when
its board card is known and two or more players are in the hand.

**Display keys** (`display_line`), from the seat's side:

- Uppercase letters are the seat's actions, lowercase the other players' between two of them,
  each such group collapsed to its strongest action (`f < x < c < b < r`).
- The group before the seat's first action: dropped preflop (the line starts at the first
  decision), kept postflop.
- The group after the seat's last action: after a `B` / `R` kept (`f` when everyone folded,
  else the strongest answer); after an `X` kept only when everyone checked behind (`Xx`);
  after a `C` never (what others do behind a call, or among themselves while the seat is all
  in, changes nothing for it); after an `F` the seat's view has ended.
- `m` in front: a postflop street that started with three or more players. Preflop lines carry
  no `m` (every ring hand is dealt to three or more): the canonical count still tells heads-up
  hands apart, should a display rule want it.
- `A`: in the hand on a postflop street without a decision (the seat or everyone else is all
  in); `none`: preflop without a decision (a walk, or all in on a blind post).

`display_regex(street, key)` is the regular expression over the canonical column that matches
exactly the rows whose display key is `key` (`key*`: whose display key starts with `key`), for
`regexp_full_match` in SQL and `re.fullmatch` in Python. RE2 syntax only.

Not checked against Hand2Note: our own (the notation, the collapse, the trailing rule and the
multiway mark are Mimir Poker's).

Pure: no FastAPI, DuckDB or app.db (worker processes import it).
"""

from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import TYPE_CHECKING

from app.h2n.sequence import STREET_NAMES

if TYPE_CHECKING:
    from app.h2n.sequence import HandSeq
    from app.parsers.common import ParsedHand

__all__ = [
    "LINE_COLUMNS", "STREETS", "MAX_TOKENS", "dealt_streets", "hand_lines", "street_lines",
    "display_line", "display_regex", "compiled", "valid_key",
]

STREETS = STREET_NAMES                       # ("preflop", "flop", "turn", "river")
LINE_COLUMNS = tuple(f"line_{s}" for s in STREETS)
# Longest display key a step may carry (letters, `m` and `*` not counted): the step's pattern
# allows 48. tests/test_street_lines_stored.py checks the bench database stays below it.
MAX_TOKENS = 48

_UP = "FXCBR"            # sequence.TYPE_LETTERS: FOLD, CHECK, CALL, BET, RAISE
_LOW = "fxcbr"           # also the collapse order: f < x < c < b < r
_RANK = {c: i for i, c in enumerate(_LOW)}
_ANY = f"[{_UP}{_LOW}]*"
_ANY_LOW = f"[{_LOW}]*"
_MULTI = 3               # players at the street's start from which a line is multiway


# ── Canonical form ──────────────────────────────────────────────────────


def dealt_streets(parsed: ParsedHand) -> tuple[bool, bool, bool, bool]:
    """Which streets' board cards the hand shows (preflop always)."""
    board = parsed.board_cards or {}
    return (True, bool(board.get("flop")), bool(board.get("turn")), bool(board.get("river")))


def hand_lines(seq: HandSeq, dealt: tuple[bool, ...] = (True, True, True, True)
               ) -> list[tuple[str, str, str, str]]:
    """Canonical lines of every player index: (preflop, flop, turn, river).

    Needs a sequence from `build_sequence` (`start_left` tells the sitting-out seats, which are
    in no street). `dealt`: `dealt_streets(parsed)`."""
    n = len(seq.names)
    if seq.start_left is None:
        raise ValueError("hand_lines needs a sequence from build_sequence")
    in_hand = [math.isfinite(left) for left in seq.start_left]
    fold_street = seq.fold_street
    seq_end = seq.seq_end
    out = [["", "", "", ""] for _ in range(n)]
    for s in range(4):
        alive = [p for p in range(n)
                 if in_hand[p] and (fold_street[p] < 0 or fold_street[p] >= s)]
        acts = seq.streets[s]
        if s > 0 and (len(alive) < 2 or not (acts or dealt[s])):
            continue
        count = str(len(alive))
        actors = [a.actor for a in acts]
        upper = [_UP[a.eff] for a in acts]
        lower = [_LOW[a.eff] for a in acts]
        for p in alive:
            end = seq_end[p][s] if acts else 0
            out[p][s] = count + "".join(
                upper[i] if actors[i] == p else lower[i] for i in range(end))
    return [tuple(r) for r in out]


def street_lines(seq: HandSeq, p: int, dealt: tuple[bool, ...] = (True, True, True, True)
                 ) -> tuple[str, str, str, str]:
    """Canonical lines of player index `p` (see `hand_lines`)."""
    return hand_lines(seq, dealt)[p]


# ── Display keys ────────────────────────────────────────────────────────


def _split(raw: str) -> tuple[int, str]:
    i = 0
    while i < len(raw) and raw[i].isdigit():
        i += 1
    return (int(raw[:i]) if i else 0), raw[i:]


def _strongest(group: str) -> str:
    return max(group, key=_RANK.__getitem__)


@lru_cache(maxsize=65536)
def display_line(street: str, raw: str | None) -> str | None:
    """The display key of a canonical line (module docstring). None for None (not computed),
    '' for '' (not in the hand on that street)."""
    if raw is None or raw == "":
        return raw
    count, letters = _split(raw)
    # Runs: the group before each own action, then the group after the last one
    groups: list[str] = []
    mine: list[str] = []
    run = []
    for ch in letters:
        if ch in _UP:
            groups.append("".join(run))
            mine.append(ch)
            run = []
        else:
            run.append(ch)
    if not mine:
        return "none" if street == "preflop" else "A"
    trailing = "".join(run)
    out = []
    lead = groups[0]
    if lead and street != "preflop":
        out.append(_strongest(lead))
    for k, h in enumerate(mine):
        if k:
            g = groups[k]
            if g:
                out.append(_strongest(g))
        out.append(h)
    if trailing:
        last = mine[-1]
        top = _strongest(trailing)
        if last in "BR" or (last == "X" and top == "x"):
            out.append(top)
    key = "".join(out)
    return "m" + key if count >= _MULTI and street != "preflop" else key


# ── SQL / Python matching of display keys ───────────────────────────────


def _group_re(g: str) -> str:
    """A canonical run of other players' actions whose strongest action is `g`."""
    if g == "f":
        return "f+"
    allowed = _LOW[:_RANK[g] + 1]
    return f"[{allowed}]*{g}[{allowed}]*"


def _parse_key(street: str, key: str) -> tuple[bool, list[str], bool]:
    """(multiway, tokens, prefix) of a line key; ValueError when no line can show it."""
    if street not in STREETS:
        raise ValueError(f"unknown street {street!r}")
    prefix = key.endswith("*")
    body = key[:-1] if prefix else key
    multi = body.startswith("m")
    if multi:
        body = body[1:]
    toks = list(body)
    if not toks or len(toks) > MAX_TOKENS:
        raise ValueError(f"bad line key {key!r}")
    for i, t in enumerate(toks):
        if t not in _UP and t not in _LOW:
            raise ValueError(f"bad letter {t!r} in line key {key!r}")
        if i and t in _LOW and toks[i - 1] in _LOW:
            raise ValueError(f"two groups in a row in line key {key!r}")
        if t == "F" and i != len(toks) - 1:
            raise ValueError(f"line key {key!r} goes on after a fold")
    if street == "preflop" and (multi or toks[0] in _LOW):
        raise ValueError(f"no preflop line shows the key {key!r}")
    last = toks[-1]
    if not prefix and last in _LOW:
        before = toks[-2] if len(toks) > 1 else ""
        if not (before in ("B", "R") or (before == "X" and last == "x")):
            raise ValueError(f"no line shows the key {key!r}")
    return multi, toks, prefix


def valid_key(street: str, key: str) -> bool:
    """`key` (a display key, `key*`, `A` postflop, `none` preflop) can match a line."""
    try:
        display_regex(street, key)
    except ValueError:
        return False
    return True


@lru_cache(maxsize=4096)
def display_regex(street: str, key: str) -> str:
    """Regular expression over the canonical column (full match) for the display key `key`:
    exactly the lines `display_line(street, raw) == key`, or for `key*` those whose display
    key starts with `key`. `A` (postflop) / `none` (preflop): the lines without a decision.
    ValueError for a key no line can show."""
    if key in ("A", "none"):
        if (key == "none") != (street == "preflop"):
            raise ValueError(f"{key!r} is no {street} line")
        return f"[0-9]+{_ANY_LOW}"
    multi, toks, prefix = _parse_key(street, key)
    if street == "preflop":
        # no `m` preflop; the dropped group before the first decision
        parts = ["[0-9]+", _ANY_LOW]
    else:
        parts = ["(?:[3-9]|[1-9][0-9]+)" if multi else "[0-2]"]
    last = len(toks) - 1
    for i, t in enumerate(toks):
        if t in _UP:
            parts.append(t)
            continue
        parts.append(_group_re(t))
        if i < last:
            continue                    # a middle group: the next token is uppercase
        before = toks[i - 1] if i else ""
        kept = before in ("B", "R") or (before == "X" and t == "x")
        if prefix:
            tail = f"[{_UP}]{_ANY}"
            parts.append(f"(?:{tail})?" if kept else tail)
    if toks[-1] in _UP:
        h = toks[-1]
        if prefix:
            parts.append(_ANY)
        elif h in ("B", "R"):
            pass                        # nobody answered: the street ended (nothing after)
        elif h == "X":
            # whatever came after does not show: someone bet behind, or only folds
            parts.append(f"(?:f+|{_ANY_LOW}[cbr]{_ANY_LOW})?")
        else:
            parts.append(_ANY_LOW)      # after a call, or nothing after a fold
    return "".join(parts)


@lru_cache(maxsize=4096)
def compiled(street: str, key: str) -> re.Pattern:
    """`display_regex` compiled for Python (`.fullmatch(raw)`)."""
    return re.compile(display_regex(street, key))
