"""Stat-row definitions: a small step language and its evaluator over one hand for one player.

A definition such as ``pre: H:R[fr,last]; flop: H:B`` lists parts (one per street). Every part but
the last is a condition the player's hand must meet; the last part decides whether the player had
the opportunity (some decision of the same situation, marked possible by the sequence) and whether
the case happened (the measured step itself matched).
"""
from __future__ import annotations

import functools
import math
import operator
from typing import NamedTuple

from app.h2n import sequence as _sq
from app.h2n.sequence import HandSeq

__all__ = ['FilterAct', 'Part', 'StatDef', 'compile_def', 'evaluate', 'evaluate_code', 'gate',
           'first_part_binds', 'evaluate_rest', 'RowResult', 'AMOUNT_EPS', 'OPP', 'CASE', 'RowStep',
           'Outcome']

AMOUNT_EPS = 1e-06
OPP = 1
CASE = 2

FOLD, CHECK, CALL, BET, RAISE = _sq.FOLD, _sq.CHECK, _sq.CALL, _sq.BET, _sq.RAISE
PREFLOP = _sq.PREFLOP

# ── vocabulary of the language ────────────────────────────────────────────────────────────

STREET_WORDS = {"pre": 0, "preflop": 0, "flop": 1, "turn": 2, "river": 3}
LETTER_TYPES = {letter: code for code, letter in enumerate(_sq.TYPE_LETTERS)}
POSITION_LABELS = frozenset({"BTN", "SB", "BB", "EP", "MP", "CO"})
SKIP_NONE, SKIP_CALLS, SKIP_ALL = 0, 1, 2
SKIP_WORDS = {"skipc": SKIP_CALLS, "skipa": SKIP_ALL}


class FlagWord(NamedTuple):
    """What one flag word of a step means, fixed when the step is parsed.

    ``on_action``: the bit the matched action must carry. ``on_alternative``: the bit an
    alternative of the step must carry when the step is the last of its row. A word that
    states what the action *was* asks only that it was possible elsewhere in the same decision;
    a word about the spot (first, last, positions in play) asks the same of every alternative.
    ``measurable``: False when the word is refused on a measured step.
    """
    on_action: int
    on_alternative: int
    measurable: bool = True


def _spot(bit: int) -> FlagWord:
    return FlagWord(bit, bit)


FLAG_WORDS = {
    "fr": FlagWord(_sq.FR, _sq.P_FR),
    "open": FlagWord(_sq.OPEN, _sq.P_OPEN),
    "3b": FlagWord(_sq.TB, _sq.P_TB),
    "limp": FlagWord(_sq.LIMP, _sq.P_LIMP),
    "first": _spot(_sq.FIRST),
    "last": _spot(_sq.LAST),
    "ipl": _spot(_sq.IPL),
    "oopl": _spot(_sq.OOPL),
    "ipv": _spot(_sq.IPV),
    "oopv": _spot(_sq.OOPV),
    # A continuation bet is a fact about an earlier street's aggressor, never a decision to measure.
    "cb": FlagWord(_sq.CB, _sq.CB, measurable=False),
}

_ALTERNATIVE_OF_BIT = {w.on_action: w.on_alternative for w in FLAG_WORDS.values()}


def _meaning_on_alternative(req: int) -> int:
    """What ``req`` asks of an alternative, read through ``FLAG_WORDS`` (for steps built without
    the parser, which records the meaning word by word)."""
    out, rest = 0, req
    while rest:
        bit = rest & -rest
        out |= _ALTERNATIVE_OF_BIT.get(bit, bit)
        rest ^= bit
    return out


# What an amount range is compared with: the action's size, or the call the actor faced (capped by
# the chips behind). The size is what the line builder means by an amount: the total a raise goes
# to, the chips a bet or call puts in (the sequence's ``amt_bb``), never the chips a raise adds on
# top of what the raiser already had in. The parser always writes SIZE; a measured call's
# alternatives compare the same range with FACED_CALL (the player faced a call of that size).
SIZE, FACED_CALL = "size", "faced_call"
AMOUNT_MEASURES = {
    SIZE: lambda act: act.amt_bb,
    FACED_CALL: lambda act: min(act.to_call_bb, act.stack_left_bb),
}

# Decision situations: measured type -> (types that share the decision, flag marking the measured
# type possible). Preflop differs for checks and raises because of the big blind's option.
_FACING_BET = (FOLD, CALL, RAISE)
_UNOPENED = (CHECK, BET)
SITUATIONS_POSTFLOP = {
    FOLD: (_FACING_BET, _sq.P_CALL),
    CALL: (_FACING_BET, _sq.P_CALL),
    RAISE: (_FACING_BET, _sq.P_RAISE),
    BET: (_UNOPENED, _sq.P_BET),
    CHECK: (_UNOPENED, _sq.P_CHECK),
}
SITUATIONS_PREFLOP = dict(SITUATIONS_POSTFLOP)
SITUATIONS_PREFLOP[RAISE] = ((FOLD, CHECK, CALL, RAISE), _sq.P_RAISE)
SITUATIONS_PREFLOP[CHECK] = ((CHECK, RAISE), _sq.P_CHECK)
AGGRESSIVE = (BET, RAISE)
PASSIVE = (FOLD, CHECK)


# ── compiled structure ────────────────────────────────────────────────────────────────────

class RowStep:
    """One test on one action: side, type, required flags, positions and one amount range.

    The amount range (``amt_lo``..``amt_hi``) is compared with what ``amount_of`` names: the
    action's size (``SIZE``) or the call the actor faced, capped by the actor's chips
    (``FACED_CALL``). The contract fields ``lo``/``hi`` and ``call_lo``/``call_hi`` are views of
    that one range. ``alt_req`` is what the step's flag words require of an alternative (recorded
    by the parser word by word; read from ``FLAG_WORDS`` otherwise) and ``refusal`` says why the
    step may not be measured (None: it may). Both are derived bookkeeping and stay out of equality.
    """

    __slots__ = ("hero", "typ", "req", "pos", "amt_lo", "amt_hi", "amount_of", "bound", "skip",
                 "alt_req", "refusal")
    _FIELDS = ("hero", "typ", "req", "pos", "lo", "hi", "bound", "call_lo", "call_hi", "skip")

    def __init__(self, hero: bool, typ: int, req: int = 0, pos: frozenset | None = None,
                 lo: float | None = None, hi: float | None = None, bound: bool = False,
                 call_lo: float | None = None, call_hi: float | None = None, skip: int = 0,
                 *, alt_req: int | None = None, refusal: str | None = None):
        if lo is not None and call_lo is not None:
            raise ValueError("a step carries one amount range: give lo/hi or call_lo/call_hi")
        self.hero = hero
        self.typ = typ
        self.req = req
        self.pos = pos
        self.bound = bound
        self.skip = skip
        self.amount_of = FACED_CALL if call_lo is not None else SIZE
        self.amt_lo, self.amt_hi = (call_lo, call_hi) if call_lo is not None else (lo, hi)
        self.alt_req = _meaning_on_alternative(req) if alt_req is None else alt_req
        self.refusal = refusal

    def _range_if(self, measure: str, value: float | None) -> float | None:
        return value if self.amount_of == measure else None

    @property
    def lo(self) -> float | None:
        """Lower bound on the action's size, or None."""
        return self._range_if(SIZE, self.amt_lo)

    @property
    def hi(self) -> float | None:
        """Upper bound on the action's size (may be inf), or None."""
        return self._range_if(SIZE, self.amt_hi)

    @property
    def call_lo(self) -> float | None:
        """Lower bound on the faced call, or None."""
        return self._range_if(FACED_CALL, self.amt_lo)

    @property
    def call_hi(self) -> float | None:
        """Upper bound on the faced call (may be inf), or None."""
        return self._range_if(FACED_CALL, self.amt_hi)

    def _values(self) -> tuple:
        return tuple(getattr(self, f) for f in self._FIELDS)

    def __eq__(self, other) -> bool:
        if not isinstance(other, RowStep):
            return NotImplemented
        return self._values() == other._values()

    def __hash__(self) -> int:
        return hash(self._values())

    def __repr__(self) -> str:
        side = "H" if self.hero else ("V1" if self.bound else "V")
        extras = [f"{f}={getattr(self, f)!r}" for f in self._FIELDS[2:]
                  if f != "bound" and getattr(self, f) not in (None, 0)]
        return f"RowStep({side}:{_sq.TYPE_LETTERS[self.typ]}{', ' if extras else ''}{', '.join(extras)})"

    def as_alternative(self, typ: int, req: int, amount_of: str) -> RowStep:
        """A copy of this step for action type ``typ`` with ``req`` and the range read as ``amount_of``."""
        alt = RowStep(self.hero, typ, req, self.pos, bound=self.bound, skip=self.skip)
        alt.amt_lo, alt.amt_hi, alt.amount_of = self.amt_lo, self.amt_hi, amount_of
        return alt

    def accepts(self, act, player: int, villain: int | None) -> bool:
        """True when this step matches ``act`` for ``player`` (``villain``: the bound V1 or None).

        Require the recorded response itself to be available, too. In particular a free
        fold is neither a response to a bet nor a declined check, bet or blind option.
        """
        if act.eff != self.typ or not act.flags & _sq.ACTION_POSSIBLE[self.typ]:
            return False
        actor = act.actor
        if self.hero:
            if actor != player:
                return False
        elif actor == player or (self.bound and villain is not None and actor != villain):
            return False
        req = self.req
        if act.flags & req != req:
            return False
        if self.pos is not None and act.pos not in self.pos:
            return False
        return self.amt_lo is None or _within(AMOUNT_MEASURES[self.amount_of](act),
                                              self.amt_lo, self.amt_hi)

    def lets_through(self, act, player: int, villain: int | None) -> bool:
        """True when ``act`` may stand between the previous matched step and this one.

        Folds always may; checks unless this step waits for an already bound villain (that
        villain must act before anyone else checks); calls with ``skipc``; anything with
        ``skipa``. The player's own call, bet or raise never passes, whatever the skip words
        say: it makes the spot another one. A player step takes the player's next action; only
        ``skipa`` lets the player's own checks (and folds) pass.
        """
        if act.actor == player:
            if act.eff not in PASSIVE:
                return False
            if self.hero:
                return self.skip == SKIP_ALL
        if self.skip == SKIP_ALL:
            return True
        kind = act.eff
        if kind == FOLD:
            return True
        if kind == CHECK:
            return not (self.bound and villain is not None)
        if kind == CALL:
            return self.skip == SKIP_CALLS
        return False


FilterAct = RowStep


def _within(x: float, lo: float, hi: float | None) -> bool:
    top = math.inf if hi is None else hi
    return lo - AMOUNT_EPS <= x <= top + AMOUNT_EPS


def _alternatives(row: tuple[RowStep, ...], street: int) -> tuple[RowStep, ...]:
    """Steps for every action type of the measured step's decision situation, ordered by type.

    The situation comes from the measured type and street (tables above); once the row has put a
    bet or raise in front of the player, checking is no longer an option, so a check alternative
    is dropped (never the measured type itself). Each alternative requires what the measured
    step's flag words mean on an alternative (``alt_req``, set by the parser) plus the flag that
    marks the measured type possible; a measured call's range is read as the faced call.
    """
    step = row[-1]
    table = SITUATIONS_PREFLOP if street == PREFLOP else SITUATIONS_POSTFLOP
    types, possible = table[step.typ]
    if step.typ != CHECK and any(s.typ in AGGRESSIVE for s in row[:-1]):
        types = tuple(t for t in types if t != CHECK)
    amount_of = FACED_CALL if step.typ == CALL else step.amount_of
    return tuple(step.as_alternative(t, step.alt_req | possible, amount_of) for t in sorted(types))


class Part:
    """The rows of one street; ``alts[i]`` are the alternatives of row i's last step."""

    def __init__(self, street: int, rows: list[tuple[RowStep, ...]], key: str):
        self.street = street
        self.rows = rows
        self.key = key
        self.alts = [_alternatives(row, street) for row in rows]
        self.bound = [any(s.bound for s in row) for row in rows]

    @property
    def n_hero(self) -> list[int]:
        """Number of player steps per row (derived; recorded by the catalog)."""
        return [sum(1 for s in row if s.hero) for row in self.rows]

    def __repr__(self) -> str:
        return f"Part({self.key!r})"


class StatDef:
    """A compiled definition with the summary fields callers use for quick filtering."""

    def __init__(self, parts: list[Part], text: str):
        self.builtin = None  # Optional evaluator for a named, role-based decision.
        self.parts = parts
        self.text = text
        last = parts[-1]
        self.street = last.street
        if all(row[-1].hero for row in last.rows):
            alternatives = [a for alts in last.alts for a in alts]
            self.anchor_types = 0
            for a in alternatives:
                self.anchor_types |= 1 << a.typ
            self.anchor_req = functools.reduce(operator.and_, (a.req for a in alternatives))
        else:
            # A villain's measured step says nothing about the player's own action types.
            self.anchor_types = (1 << len(_sq.TYPE_LETTERS)) - 1
            self.anchor_req = 0
        self.min_hero = min(sum(1 for s in row if s.hero) for row in last.rows)
        self.lead = _lead(parts)

    def __repr__(self) -> str:
        return f"StatDef({self.text!r})"


def _lead(parts: list[Part]):
    """(fr/open mask, positions) of the villain raise every row of a one-part definition opens with."""
    if len(parts) != 1:
        return None
    leads = set()
    for row in parts[0].rows:
        first = row[0]
        mask = first.req & (_sq.FR | _sq.OPEN)
        if first.hero or len(row) < 2 or not mask:
            return None
        leads.add((mask, first.pos))
    return leads.pop() if len(leads) == 1 else None


# ── parsing ───────────────────────────────────────────────────────────────────────────────

def compile_def(text: str) -> StatDef:
    """Parse definition text into a StatDef; malformed text raises ValueError."""
    chunks = [c.strip() for c in text.split(";")]
    if not any(chunks):
        raise ValueError("definition text is empty")
    parts: list[Part] = []
    for chunk in chunks:
        word, colon, body = chunk.partition(":")
        street = STREET_WORDS.get(word.strip())
        if not colon or street is None or (parts and street <= parts[-1].street):
            raise ValueError(f"street missing, unknown or not after the previous one: {chunk!r}")
        body = body.strip()
        rows = [tuple(_parse_step(s) for s in row.split(">")) for row in body.split("|")]
        parts.append(Part(street, rows, f"{street}:{body}"))
    for row in parts[-1].rows:
        if row[-1].refusal is not None:
            raise ValueError(f"not allowed on the measured step: {row[-1].refusal}")
    return StatDef(parts, text)


def _parse_step(text: str) -> RowStep:
    """One step; each item word records what it requires of the action, of an alternative, and
    whether it may stand on a measured step (``FLAG_WORDS``; ``amt=`` only on a call)."""
    text = text.strip()
    head, bracket, tail = text.partition("[")
    if bracket:
        # The item list runs to "]" or, leniently, to the end of the step.
        inner = tail.rstrip()
        items = [i.strip() for i in (inner[:-1] if inner.endswith("]") else inner).split(",")]
    else:
        items = []
    side, colon, letter = (x.strip() for x in head.partition(":"))
    if not colon or side not in ("H", "V", "V1") or letter not in LETTER_TYPES:
        raise ValueError(f"step needs side H/V/V1 and a letter of {_sq.TYPE_LETTERS}: {text!r}")
    typ = LETTER_TYPES[letter]
    step = RowStep(side == "H", typ, bound=side == "V1")
    refusals = []
    for item in items:
        if not item:
            continue
        word = FLAG_WORDS.get(item)
        if word is not None:
            step.req |= word.on_action
            step.alt_req |= word.on_alternative
            if not word.measurable:
                refusals.append(item)
        elif item in SKIP_WORDS:
            step.skip = max(step.skip, SKIP_WORDS[item])
        elif item.startswith("pos="):
            labels = frozenset(x.strip() for x in item[4:].split("+"))
            if not labels <= POSITION_LABELS:
                raise ValueError(f"position not one of {sorted(POSITION_LABELS)}: {item!r}")
            step.pos = labels
        elif item.startswith("amt="):
            lo, dash, hi = item[4:].partition("-")
            if not dash:
                raise ValueError(f"amount needs the form lo-hi, lo- or -hi: {item!r}")
            # A missing low bound reads as 0, a missing high bound as no bound.
            step.amt_lo = float(lo) if lo.strip() else 0.0
            step.amt_hi = float(hi) if hi.strip() else math.inf
            if typ != CALL:
                refusals.append(f"{item} (an amount only on a call)")
        else:
            raise ValueError(f"unknown step item {item!r}")
    step.refusal = ", ".join(refusals) if refusals else None
    return step


# ── matching ──────────────────────────────────────────────────────────────────────────────

def _scan(steps: tuple[RowStep, ...], acts: list, player: int, villain: int | None,
          from_street_start: bool) -> tuple[int, int | None]:
    """Match a row over one street.

    Returns (smallest index the last step accepted or -1, villain bound at the end of the scan).
    Matches are tried by start, then by each step's action in turn; the first action a V1 step
    accepts binds that villain for the rest of the scan, even if that attempt fails later.
    ``from_street_start``: the first step must be reached from the street's first action through
    passable actions only (a V1 first step whose villain an earlier part bound).
    """
    n_acts, n_steps = len(acts), len(steps)
    state = [villain, -1]  # bound villain, best last index

    def extend(k: int, prev: int, gapped: bool) -> None:
        step = steps[k]
        stop = n_acts - (n_steps - 1 - k)
        for j in range(prev + 1, stop):
            if state[1] != -1 and j >= state[1]:
                return  # every completion would end later than the best already found
            act = acts[j]
            if step.accepts(act, player, state[0]):
                if step.bound and state[0] is None:
                    state[0] = act.actor
                if k == n_steps - 1:
                    state[1] = j
                    return
                extend(k + 1, j, True)
            if gapped and not step.lets_through(act, player, state[0]):
                return

    extend(0, -1, from_street_start)
    return state[1], state[0]


def _in_street(seq: HandSeq, player: int, street: int) -> bool:
    """Whether the player has decisions on ``street`` (the sequence's ``has_seq``).

    A player the sequence gives no decision sequence there (folded or all in before it, or past
    the street of an action the sequence could not read as a decision) is not in the street:
    player steps accept none of that player's actions there, and the street holds no measured
    decision for that player at all. This replaces any test on chips behind, which the sequence
    gets wrong on doubtful hands.
    """
    has_seq = getattr(seq, "has_seq", None)
    return has_seq is None or bool(has_seq[player][street])


def _street_as_seen(seq: HandSeq, player: int, street: int) -> list:
    """The street's actions up to and including the player's own fold on it.

    What follows his fold is not part of his hand, whatever the side of a step that would match
    it. The sequence states the end (``seq_end``, exclusive); without it, the end is found from
    the actions.
    """
    acts = seq.streets[street]
    ends = getattr(seq, "seq_end", None)
    if ends is not None and ends[player][street] > 0:
        return acts[:ends[player][street]]
    for a in acts:
        if a.actor == player and a.eff == FOLD:
            return acts[:a.idx + 1]
    return acts


def _usable(row: tuple[RowStep, ...], in_street: bool) -> bool:
    """A row with a player step cannot match on a street the player is not in."""
    return in_street or not any(s.hero for s in row)


def _part_matches(part: Part, seq: HandSeq, player: int,
                  villain: int | None) -> list[tuple[int, int | None]]:
    """(best last index, bound villain) for every row of ``part`` that matches."""
    acts = _street_as_seen(seq, player, part.street)
    in_street = _in_street(seq, player, part.street)
    found = []
    for row in part.rows:
        if not _usable(row, in_street):
            continue
        best, bound = _scan(row, acts, player, villain, _starts_street(row, villain))
        if best != -1:
            found.append((best, bound))
    return found


def _starts_street(row: tuple[RowStep, ...], villain: int | None) -> bool:
    """A row opening with V1 whose villain an earlier part bound must start the street."""
    return row[0].bound and villain is not None


def _conditions(parts: list[Part], seq: HandSeq, player: int,
                villains: list[int | None]) -> list[int | None]:
    """Run condition parts in order; return the villains still possible (empty: not met)."""
    for part in parts:
        nxt: list[int | None] = []
        for v in villains:
            for _best, bound in _part_matches(part, seq, player, v):
                if bound not in nxt:
                    nxt.append(bound)
        villains = nxt
        if not villains:
            break
    return villains


def _measure(part: Part, seq: HandSeq, player: int,
             villains: list[int | None]) -> tuple[int, tuple[int, int] | None]:
    """Code and hit of the last part: case at the earliest case match, else opportunity at the
    earliest alternative match, over every row and every villain carried in.

    A street the player is no longer in holds no measured decision for him, whatever the sides
    of the rows (a villain-measured row included)."""
    if not villains or not _in_street(seq, player, part.street):
        return 0, None
    acts = _street_as_seen(seq, player, part.street)
    # Shortcut only (same result): player-measured rows cannot match if the player never acted.
    if not any(a.actor == player for a in acts) and all(row[-1].hero for row in part.rows):
        return 0, None
    case_at = opp_at = -1
    for v in villains:
        for row, alts in zip(part.rows, part.alts):
            restart = _starts_street(row, v)
            prefix = row[:-1]
            target = row[-1]
            for alt in alts:
                best, bound = _scan(prefix + (alt,), acts, player, v, restart)
                if best == -1:
                    continue
                if opp_at == -1 or best < opp_at:
                    opp_at = best
                # Both tests must pass at this decision. A call range, for
                # example, tests the price first and the actual payment here.
                if (alt.typ == target.typ and (case_at == -1 or best < case_at)
                        and target.accepts(acts[best], player, bound)):
                    case_at = best
    if case_at != -1:
        return OPP | CASE, (part.street, case_at)
    if opp_at != -1:
        return OPP, (part.street, opp_at)
    return 0, None


# ── public evaluation ─────────────────────────────────────────────────────────────────────

class RowResult:
    """Outcome of one definition for one player: case, opportunity and the measured point."""

    __slots__ = ("case", "opp", "hit")

    def __init__(self, case: bool = False, opp: bool = False, hit: tuple[int, int] | None = None):
        self.case = case
        self.opp = opp
        self.hit = hit

    @property
    def measured_at(self) -> tuple[int, int] | None:
        """(street, index) of the measured decision, or None."""
        return self.hit

    def __eq__(self, other) -> bool:
        if not isinstance(other, RowResult):
            return NotImplemented
        return (self.case, self.opp, self.hit) == (other.case, other.opp, other.hit)

    def __hash__(self) -> int:
        return hash((self.case, self.opp, self.hit))

    def __repr__(self) -> str:
        return f"Outcome(case={self.case}, opp={self.opp}, measured_at={self.hit})"


Outcome = RowResult


def evaluate_code(d: StatDef, seq: HandSeq, p: int, cache: dict | None = None,
                  pre_cache: dict | None = None):
    """(code, hit): code 3 when the case happened, 1 for an opportunity only, else (0, None).

    ``cache`` / ``pre_cache`` are accepted for callers and not used.
    """
    if d.builtin is not None:
        return d.builtin(seq, p)
    villains = _conditions(d.parts[:-1], seq, p, [None])
    return _measure(d.parts[-1], seq, p, villains)


def first_part_binds(d: StatDef, seq: HandSeq, p: int) -> tuple[int, ...]:
    """Villains bound by the first part's matching rows, in order, -1 for a match binding none."""
    part = d.parts[0]
    out: list[int] = []
    for _best, bound in _part_matches(part, seq, p, None):
        seat = -1 if bound is None else bound
        if seat not in out:
            out.append(seat)
    return tuple(out)


def evaluate_rest(d: StatDef, seq: HandSeq, p: int, binds: tuple[int, ...],
                  cache: dict | None = None):
    """(code, hit) of parts 2..n given the first part's binds (-1 = none bound)."""
    if d.builtin is not None:
        return d.builtin(seq, p)
    villains = [None if b == -1 else b for b in binds]
    if len(d.parts) == 1:
        return _measure(d.parts[0], seq, p, villains)
    villains = _conditions(d.parts[1:-1], seq, p, villains)
    return _measure(d.parts[-1], seq, p, villains)


def evaluate(d: StatDef, seq: HandSeq, p: int, cache: dict | None = None) -> RowResult:
    """evaluate_code as an Outcome."""
    code, hit = evaluate_code(d, seq, p, cache)
    return RowResult(bool(code & CASE), bool(code & OPP), hit)


def gate(d: StatDef, seq: HandSeq, p: int) -> bool:
    """Quick necessary test for an opportunity, from the StatDef summary fields only."""
    if d.builtin is not None:
        return bool(seq.own[p][d.street])
    acts = seq.streets[d.street]
    own = [a for a in acts if a.actor == p]
    if not acts or len(own) < d.min_hero:
        return False
    if not _in_street(seq, p, d.street):
        return False  # sound: a street the player is not in holds no measured decision
    if d.min_hero and not any((d.anchor_types >> a.eff) & 1 and a.flags & d.anchor_req == d.anchor_req
                              for a in own):
        return False
    if d.lead is not None:
        mask, positions = d.lead
        idx = seq.first_raise_idx[d.street] if mask & _sq.FR else seq.open_idx[d.street]
        if idx is None or idx < 0 or idx >= len(acts):
            return False
        lead_act = acts[idx]
        if lead_act.actor == p or (positions is not None and lead_act.pos not in positions):
            return False
    return True
