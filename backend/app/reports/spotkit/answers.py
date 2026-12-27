"""Faced rows: how the other players answered the player's own action.

All rows of one hit point are worked out together (`answer_rows`) and memoised for the last hit
asked, since callers ask every street x key of a hit in a row. The memo is one immutable entry
swapped whole, so concurrent request threads never read another hand's rows (see `_rows_at`).
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType

from app.h2n import squeeze
from app.h2n.matcher import CASE, OPP
from app.h2n.sequence import BET, CALL, CHECK, FIRST, FOLD, P_TB, RAISE

from .keys import ANSWER_CAPTIONS, START_CAPTIONS
from .situation import classify_start
from .walk import (PREFLOP, action_at, after, before_on_street, can_bet, can_raise, had_blind_in,
                   is_aggressive, puts_money_in, where, window_after)

NOT_IN = (0, None)
HAPPENED = OPP | CASE

COUNT_ROWS = ("one_call", "two_calls", "three_calls", "four_plus_calls")   # row N = index + 1
COUNT_CAP = len(COUNT_ROWS)


def _row(happened: bool, act) -> tuple[int, tuple[int, int]]:
    return (HAPPENED if happened else OPP), where(act)


def _first(acts, test):
    return next((a for a in acts if test(a)), None)


@dataclass
class Answers:
    """The answers to the player's action `own` and the rows they fill, keyed `(street, key)`."""
    seq: object
    p: int
    own: object
    window: list
    rows: dict = field(default_factory=dict)

    @property
    def street(self) -> int:
        return self.own.street

    @property
    def on_street(self) -> list:
        """The answers on the player's own street."""
        return [a for a in self.window if a.street == self.street]

    def put(self, key: str, happened: bool, act) -> None:
        self.rows[(act.street, key)] = _row(happened, act)


# ── anchor and window ──────────────────────────────────────────────────────────────────────────

def _anchor(seq, p: int, own):
    """Skip consecutive checks by the player immediately after the measured action.

    For example, the big blind closes preflop with a call and then checks the flop.
    The first opponent answers the check."""
    anchor = own
    for nxt in after(seq, own):
        if nxt.actor != p or nxt.eff != CHECK:
            break
        anchor = nxt
    return anchor


# ── rows on the player's street (6.1) ──────────────────────────────────────────────────────────

def _facing(ans: Answers) -> bool:
    """The first answer on the player's street had something to call."""
    r = ans.on_street
    return bool(r) and r[0].to_call > 0


def _unbet_preflop(r: list) -> bool:
    """No one owed chips through the first non-check, even if it was a fold."""
    for a in r:
        if a.to_call != 0:
            return False
        if a.eff != CHECK:
            return True
    return True


def _all_fold(ans: Answers, r: list) -> None:
    other = _first(r, lambda a: a.eff != FOLD)
    if other is None:
        ans.put("all_fold", True, r[-1])
    else:
        ans.put("all_fold", False, other)


def _villain_raise(ans: Answers, r: list) -> None:
    answer = _first(r, lambda a: a.eff in (CALL, RAISE))
    if answer is not None:
        if can_raise(answer):
            ans.put("villain_raise", answer.eff == RAISE, answer)
        return
    could = _first(r, can_raise)
    if could is not None:
        ans.put("villain_raise", False, could)


def _callers(r: list) -> tuple[list, object | None]:
    """The calls in `r` before its first bet / raise, at most `COUNT_CAP` of them, and the bet / raise
    that stopped the count (None when no bet / raise came before the cap was reached)."""
    stop = next((i for i, a in enumerate(r) if is_aggressive(a)), len(r))
    calls = [a for a in r[:stop] if a.eff == CALL]
    if len(calls) >= COUNT_CAP:
        return calls[:COUNT_CAP], None
    return calls, (r[stop] if stop < len(r) else None)


def _row_has_enough_answers(ans: Answers, n: int) -> bool:
    """A count of n needs at least n replies before the player acts again, across streets."""
    return len(ans.window) >= n


def _count_row(n: int, calls: list, stopper, last) -> tuple[bool, object]:
    """Mimir Poker uses disjoint caller counts (1, 2, 3, 4+). The fourth call settles all
    rows at that action because `_callers` caps the count there."""
    if stopper is not None:
        return False, stopper
    happened = len(calls) == n
    return happened, (calls[-1] if happened or len(calls) == COUNT_CAP else last)


def _call_counts(ans: Answers, r: list) -> None:
    """One / Two / Three / At-least-four callers, counted before the first bet or raise."""
    calls, stopper = _callers(r)
    for n, key in enumerate(COUNT_ROWS, 1):
        if _row_has_enough_answers(ans, n):
            ans.put(key, *_count_row(n, calls, stopper, r[-1]))


def _villains_check(ans: Answers, acts: list) -> None:
    other = _first(acts, lambda a: a.eff != CHECK)
    if other is None:
        ans.put("villains_check", True, acts[-1])
    else:
        ans.put("villains_check", False, other)


def _street_rows(ans: Answers) -> None:
    r = ans.on_street
    if not r:
        return
    preflop = ans.street == PREFLOP
    facing = _facing(ans)
    _all_fold(ans, r)
    if preflop or facing:
        _villain_raise(ans, r)
    if facing:
        _call_counts(ans, r)
    if (_unbet_preflop(r) if preflop else not facing):
        _villains_check(ans, r)


# ── rows over the rest of the window (6.2) ─────────────────────────────────────────────────────

def _later_checks(ans: Answers) -> None:
    for street in range(ans.street + 1, len(ans.seq.streets)):
        acts = [a for a in ans.window if a.street == street]
        if acts:
            _villains_check(ans, acts)


def _villain_bet(ans: Answers) -> None:
    """One row for the window: did a villain lead with a bet nobody called or raised?"""
    start = max(1, ans.street + 1 if _facing(ans) else ans.street)
    earlier = [a for a in ans.window if a.street < start]
    if any(puts_money_in(a) for a in earlier):
        return
    candidates = [a for a in ans.window if a.street >= start]
    if not candidates:
        return
    lead = _first(candidates, is_aggressive)
    if lead is None:
        # A recorded check by a player already all-in cannot create a bet opportunity.
        if any(can_bet(a) for a in candidates):
            ans.put("villain_bet", False, candidates[0])
        return
    if lead.eff != BET:
        return
    rest = [a for a in candidates if a.street == lead.street and a.idx > lead.idx]
    if not any(a.eff in (CALL, RAISE) for a in rest):
        ans.put("villain_bet", True, lead)


# ── special rows (6.3) ─────────────────────────────────────────────────────────────────────────

@dataclass
class Front:
    """What happened on the player's street before his action."""
    acts: list

    @property
    def raises(self) -> int:
        return sum(1 for a in self.acts if a.eff == RAISE)

    @property
    def invested(self) -> set[int]:
        """Players who already called, bet or raised on this street."""
        return {a.actor for a in self.acts if puts_money_in(a)}

    @property
    def limpers(self) -> set[int]:
        """Players who called before the street's first raise, blind completes excluded."""
        out = set()
        for a in self.acts:
            if a.eff == RAISE:
                break
            if a.eff == CALL and not had_blind_in(a):
                out.add(a.actor)
        return out

    @property
    def only_folds(self) -> bool:
        return all(a.eff == FOLD for a in self.acts)

    @property
    def has_complete(self) -> bool:
        """A blind was completed (called with chips already in) before the street's first raise."""
        for a in self.acts:
            if a.eff == RAISE:
                return False
            if a.eff == CALL and had_blind_in(a):
                return True
        return False


def _open_call(ans: Answers, r: list, cold) -> None:
    """Did the first player to continue make a cold call?

    A missed opportunity is placed at the first re-raise, or at the first reply
    from a player new to the pot if nobody re-raised."""
    if not any(cold(a) for a in r):
        return
    first = _first(r, lambda a: a.eff != FOLD)
    if first is not None and first.eff == CALL and cold(first):
        ans.put("villain_open_call", True, first)
        return
    ans.put("villain_open_call", False, _first(r, lambda a: a.eff == RAISE) or _first(r, cold))


def _villain_squeeze(ans: Answers, r: list) -> None:
    """Count the hand once if an opponent had a P24 decision before action returned.

    A raise after the squeeze cannot undo it. If everyone passed, keep the
    first legal decision as the opportunity point. See ACTION-CONTINUATIONS.md.
    """
    first = None
    for a in r:
        if not a.flags & FIRST or not a.flags & P_TB:
            continue
        code, _ = squeeze.evaluate("P24", ans.seq, a.actor)
        if code & CASE:
            ans.put("villain_squeeze", True, a)
            return
        if code & OPP and first is None:
            first = a
    if first is not None:
        ans.put("villain_squeeze", False, first)


def _villain_3bet(ans: Answers, r: list, front: Front) -> None:
    """Count a re-raise of an open only if everyone before the opener folded.

    A posted blind's check or a small blind complete prevents this row."""
    if not front.only_folds or not any(can_raise(a) for a in r):
        return
    first_raise = _first(r, lambda a: a.eff == RAISE)
    ans.put("villain_3bet", first_raise is not None, first_raise or r[0])


def _villain_open_4bet(ans: Answers, r: list, cold) -> None:
    """The first re-raise after the player's 3-bet must come from a new player.

    An intervening cold call still allows a cold 4-bet."""
    if not any(cold(a) and can_raise(a) for a in r):
        return
    first_raise = _first(r, lambda a: a.eff == RAISE)
    hit = first_raise is not None and cold(first_raise)
    ans.put("villain_open_4bet", hit, first_raise if hit else r[0])


def _limper_rows(ans: Answers, r: list, front: Front, cold) -> None:
    """After an isolation raise the first limper who continues decides both rows.

    If one limper calls and the next raises, only the call is a case. Place a
    missed opportunity at the first limper's reply, including a fold. A blind
    complete before the isolation raise or a cold re-raise before any limper
    responds removes both rows."""
    from_limpers = [a for a in r if a.actor in front.limpers]
    if not from_limpers or front.has_complete:
        return
    if any(cold(a) and a.eff == RAISE for a in r[:r.index(from_limpers[0])]):
        return
    decider = _first(from_limpers, lambda a: a.eff != FOLD)
    for key, action in (("villain_limp_call", CALL), ("villain_limp_raise", RAISE)):
        took = decider is not None and decider.eff == action
        ans.put(key, took, decider if took else from_limpers[0])


def _special_rows(ans: Answers) -> None:
    """Open call after any raise of the player; preflop context rows by how he entered the pot."""
    r = ans.on_street
    if not r:
        return
    own = ans.own
    front = Front(before_on_street(ans.seq, own))
    invested = front.invested

    def cold(a) -> bool:
        return a.actor not in invested

    if own.eff == RAISE:
        _open_call(ans, r, cold)
    if own.street != PREFLOP:
        return
    if own.eff in (CALL, RAISE):
        _villain_squeeze(ans, r)
    if own.eff != RAISE:
        return
    raises = front.raises
    if raises == 0:
        _villain_3bet(ans, r, front)
        if front.limpers:
            _limper_rows(ans, r, front, cold)
    elif raises == 1:
        _villain_open_4bet(ans, r, cold)


# ── entry points ───────────────────────────────────────────────────────────────────────────────

def answer_rows(seq, p: int, own) -> dict:
    """Every Faced row of the player's action `own`: `{(street, key): (code, at)}`."""
    own = _anchor(seq, p, own)
    ans = Answers(seq, p, own, window_after(seq, p, own))
    _street_rows(ans)
    _later_checks(ans)
    _villain_bet(ans)
    _special_rows(ans)
    return ans.rows


@dataclass(frozen=True)
class _Computed:
    """The finished rows of one hit point, with what they were computed for. Never changed after it
    is built; the memo swaps whole instances."""
    seq: object
    p: int
    hit: tuple
    rows: Mapping

    def is_for(self, seq, p: int, hit) -> bool:
        # `seq` by identity: the instance holds it, so its id cannot be reused while it is cached
        return self.seq is seq and self.p == p and self.hit == hit


# One-slot memo of the last hit point asked (callers ask every street x key of a hit in a row).
# Safe under concurrent request threads: the slot is read once into a local and replaced by a single
# assignment of a complete, read-only `_Computed`, so a thread sees either the old entry or the new
# one, never a mix; `is_for` then checks that entry against its own arguments. A miss (another
# thread replaced the slot in between) only recomputes. `answer_rows` depends on its arguments
# alone, so a cached result always equals the uncached one, whatever the order of the calls.
_last: _Computed | None = None


def _compute(seq, p: int, hit) -> Mapping:
    own = action_at(seq, hit)
    rows = answer_rows(seq, p, own) if own is not None and own.actor == p else {}
    return MappingProxyType(rows)


def _rows_at(seq, p: int, hit) -> Mapping:
    global _last
    cached = _last
    if cached is not None and cached.is_for(seq, p, hit):
        return cached.rows
    fresh = _Computed(seq, p, hit, _compute(seq, p, hit))
    _last = fresh
    return fresh.rows


def faced_row(seq, p: int, hit, street: int, key: str):
    """`(code, at)` of a Faced row; `hit=None` asks for the hand-start situation."""
    if hit is None:
        if key not in START_CAPTIONS or street != PREFLOP:
            return NOT_IN
        found = classify_start(seq, p)
        if found is None or found[0] != key:
            return NOT_IN
        return HAPPENED, (PREFLOP, found[1])
    if key not in ANSWER_CAPTIONS:
        return NOT_IN
    return _rows_at(seq, p, hit).get((street, key), NOT_IN)
