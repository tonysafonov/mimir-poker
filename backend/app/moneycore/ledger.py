"""Who put what into the hand, street by street (SPEC §4.1.1, §4.2.1).

The ledger replays the posts and the voluntary actions once and records, per player, the
dead money, the live street bets, the fold, the street he went all-in on, and the hand-level
facts later rules read (out-of-turn big blind posters, the last street with action, ...).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from decimal import Decimal

from . import handtext
from .blinds import winamax_dead_sb

log = logging.getLogger(__name__)

Z = Decimal(0)
STREETS = ("preflop", "flop", "turn", "river")
SITE_GG, SITE_PS, SITE_WINAMAX = 1, 2, 5
POST_ACTIONS = frozenset(("ante", "sb", "bb", "straddle"))
VOLUNTARY = frozenset(("fold", "check", "call", "bet", "raise"))


@dataclass
class Ledger:
    names: list[str]                                   # seated players, then other actors
    seat_of: dict[str, int]
    stack_of: dict[str, Decimal]
    dead: dict[str, Decimal] = field(default_factory=dict)
    regular: dict[str, Decimal] = field(default_factory=dict)
    bets: list[dict[str, Decimal]] = field(default_factory=lambda: [{}, {}, {}, {}])
    folded: set[str] = field(default_factory=set)
    allin_street: dict[str, int] = field(default_factory=dict)
    oot_posters: list[str] = field(default_factory=list)   # out-of-turn big blind posters
    dead_sb: set[str] = field(default_factory=set)         # posters who have a dead SB
    voluntary_count: int = 0
    non_fold_voluntary: int = 0
    last_street: int = -1                              # last street with money or action
    returned: dict[str, Decimal] = field(default_factory=dict)
    tournament_antes: dict[str, Decimal] = field(default_factory=dict)  # included in dead

    def forced_ante_allin(self) -> bool:
        """Every participant committed their whole stack through tournament antes alone."""
        return (
            len(self.tournament_antes) >= 2 and not self.voluntary_count
            and not any(any(b.values()) for b in self.bets)
            and all(a == self.tournament_antes.get(n, Z) for n, a in self.dead.items())
            and self.tournament_antes == {n: s for n, s in self.stack_of.items() if s > 0}
        )

    def layered_antes(self) -> dict[str, Decimal]:
        """A short stack can cap its share of individual tournament antes (§7.2).

        Keep a single table ante and other unequal posts without stack evidence in
        the main pot. This rule is not checked against Hand2Note's output.
        """
        antes = self.tournament_antes
        if len(antes) < 2:
            return {}
        largest = max(antes.values())
        short = [n for n, a in antes.items() if a < largest]
        if not short or any(antes[n] != self.stack_of[n] or n in self.folded for n in short):
            return {}
        return antes

    def invested(self, name: str) -> Decimal:
        return self.dead.get(name, Z) + sum((b.get(name, Z) for b in self.bets), Z)

    def total_invested(self) -> Decimal:
        return sum((self.invested(n) for n in self.names), Z)

    def top_bettor(self) -> tuple[str | None, Decimal]:
        """The player whose unmatched bet was returned, and the amount X (0: none)."""
        for name, amount in self.returned.items():
            if amount > 0:
                return name, amount
        return None, Z

    # ── recording ──

    def _ensure(self, name: str) -> None:
        if name not in self.seat_of and name not in self.stack_of:
            self.names.append(name)
            self.stack_of[name] = Z

    def _check_allin(self, name: str, street: int, flagged: bool) -> None:
        if name in self.allin_street:
            return
        stack = self.stack_of.get(name, Z)
        if flagged or (stack > 0 and self.invested(name) >= stack):
            self.allin_street[name] = street

    def add_dead(self, name: str, amount: Decimal, flagged: bool = False,
                 *, tournament_ante: bool = False) -> None:
        """Antes and dead small blinds do not count towards a street bet."""
        self.dead[name] = self.dead.get(name, Z) + amount
        if tournament_ante and amount > 0:
            self.tournament_antes[name] = self.tournament_antes.get(name, Z) + amount
        self._check_allin(name, 0, flagged)

    def add_live(self, name: str, street: int, amount: Decimal, flagged: bool = False) -> None:
        bets = self.bets[street]
        bets[name] = bets.get(name, Z) + amount
        self._check_allin(name, street, flagged)

    def set_regular(self, name: str, amount: Decimal, flagged: bool = False) -> None:
        """A regular blind or straddle: replaces the player's earlier regular blind."""
        old = self.regular.get(name, Z)
        self.regular[name] = amount
        self.add_live(name, 0, amount - old, flagged)

    def raise_to(self, name: str, street: int, total: Decimal, flagged: bool) -> None:
        current = self.bets[street].get(name, Z)
        self.add_live(name, street, max(Z, total - current), flagged)


# ── posts ──

def _text_posts(ledger: Ledger, parsed, lines: list[handtext.PostLine]) -> None:
    """The post lines of the text (GGPoker, PokerStars), by the kinds of SPEC §1.2."""
    sb_seen = bb_seen = False
    for line in lines:
        name = line.name
        if name not in ledger.seat_of:
            continue
        kind = line.kind
        if kind == "sb":
            if not sb_seen:
                sb_seen = True
                ledger.set_regular(name, line.amount)
            else:
                ledger.add_dead(name, parsed.sb_amount)
                ledger.dead_sb.add(name)
        elif kind == "bb":
            if not bb_seen:
                bb_seen = True
                ledger.set_regular(name, line.amount)
            else:
                ledger.add_live(name, 0, line.amount)
                ledger.oot_posters.append(name)
        elif kind == "sb+bb":
            ledger.add_live(name, 0, max(Z, line.amount - parsed.sb_amount))
            ledger.add_dead(name, parsed.sb_amount)
            ledger.dead_sb.add(name)
            ledger.oot_posters.append(name)
        elif kind == "missed":
            ledger.add_dead(name, parsed.sb_amount)
            ledger.dead_sb.add(name)
        elif kind == "ante":
            ledger.add_dead(name, line.amount, tournament_ante=parsed.is_tournament)
        else:   # straddle kinds
            ledger.set_regular(name, line.amount)


def _action_post(ledger: Ledger, parsed, a: dict, state: dict) -> None:
    """A post from the parser's preflop actions: ante dead, blinds and straddles live."""
    name, kind, amount = a["username"], a["action"], a["amount"]
    flagged = bool(a.get("is_all_in"))
    ledger._ensure(name)
    if kind == "ante":
        ledger.add_dead(name, amount, flagged, tournament_ante=parsed.is_tournament)
        return
    if kind == "sb" and name == state["dead_sb"]:   # Winamax dead small blind
        state["dead_sb"] = None
        ledger.add_dead(name, parsed.sb_amount, flagged)
        return
    if kind == "bb":
        if state["bb_seen"]:
            ledger.add_live(name, 0, amount, flagged)
            if parsed.site_id != SITE_GG:
                ledger.oot_posters.append(name)
            return
        state["bb_seen"] = True
    elif kind == "sb":
        if state["sb_seen"]:
            ledger.add_live(name, 0, amount, flagged)
            return
        state["sb_seen"] = True
    ledger.set_regular(name, amount, flagged)


# ── GGPoker amounts as the Hand2Note-compatible sequence counts them ──

def _gg_amounts(parsed) -> dict[tuple[int, int], tuple[str, str, Decimal]] | None:
    """{(street, n-th seated voluntary action): ("call" | "raise", player, amount)} for a
    GGPoker cash hand the sequence accepts; None otherwise (the text's amounts stay).

    A raise line the sequence reads as a call (raw RAISE, effective type not RAISE: nobody
    left in can call more) keeps the text's raise-to amount: the part nobody can match
    comes back as the returned bet either way, so the matched money, won, rake and pots
    are the same. For example, "raises $2.75 to $3" against a lone opponent all-in for $1
    records $3 invested and $2 returned. This split has not been checked against Hand2Note."""
    if parsed.site_id != SITE_GG or parsed.is_tournament or not handtext.text_of(parsed):
        return None
    try:
        from app.h2n.sequence import CALL, RAISE, build_sequence
        seq = build_sequence(parsed)
    except Exception as e:  # noqa: BLE001 - keep the text's amounts
        log.debug("sequence failed for %s: %s", parsed.hand_id, e)
        return None
    if seq.reject is not None:
        return None
    out = {}
    for s, acts in enumerate(seq.streets):
        for i, act in enumerate(acts):
            if act.raw == CALL:
                out[(s, i)] = ("call", act.name, Decimal(str(round(act.inc, 2))))
            elif act.raw == RAISE and act.eff == RAISE:
                out[(s, i)] = ("raise", act.name, Decimal(str(round(act.to, 2))))
    return out


def build_ledger(parsed) -> Ledger:
    """Replay the hand's posts and actions into a Ledger (returned bet included)."""
    seat_of = {s["username"]: s["seat"] for s in parsed.seats}
    stack_of = {s["username"]: (s.get("stack") or Z) for s in parsed.seats}
    ledger = Ledger(names=list(seat_of), seat_of=seat_of, stack_of=stack_of)
    for name in ledger.names:
        ledger.dead.setdefault(name, Z)

    lines = (handtext.post_lines(handtext.text_of(parsed))
             if parsed.site_id in (SITE_GG, SITE_PS) else [])
    text_mode = bool(lines)
    if text_mode:
        _text_posts(ledger, parsed, lines)
    state = {"sb_seen": False, "bb_seen": False,
             "dead_sb": winamax_dead_sb(parsed) if parsed.site_id == SITE_WINAMAX else None}
    gg = _gg_amounts(parsed)

    for s, street in enumerate(STREETS):
        acts = parsed.actions_by_street.get(street) or []
        if acts:
            ledger.last_street = s
        n_seated = 0
        for a in acts:
            kind = a["action"]
            name = a["username"]
            if kind in POST_ACTIONS:
                if not text_mode:
                    _action_post(ledger, parsed, a, state)
                continue
            if kind not in VOLUNTARY:
                continue
            ledger._ensure(name)
            ledger.voluntary_count += 1
            amount = a.get("amount") or Z
            if name in seat_of:
                if gg is not None:
                    hit = gg.get((s, n_seated))
                    if hit is not None and hit[1] == name:
                        kind, amount = hit[0], hit[2]
                n_seated += 1
            flagged = bool(a.get("is_all_in"))
            if kind == "fold":
                ledger.folded.add(name)
                continue
            ledger.non_fold_voluntary += 1
            if kind == "check":
                if flagged:
                    ledger._check_allin(name, s, True)
                continue
            if kind == "raise":
                ledger.raise_to(name, s, amount, flagged)
            else:
                ledger.add_live(name, s, amount, flagged)
    if ledger.last_street < 0 and any(ledger.invested(n) > 0 for n in ledger.names):
        ledger.last_street = 0
    _returned_bet(ledger)
    return ledger


def unmatched(bets: dict[str, Decimal]) -> tuple[str | None, Decimal]:
    """The amount paid by only one player, excluded from the pot."""
    ranked = sorted(((b, n) for n, b in bets.items() if b > 0), key=lambda x: x[0], reverse=True)
    if not ranked:
        return None, Z
    top, name = ranked[0]
    second = ranked[1][0] if len(ranked) > 1 else Z
    if top > second:
        return name, top - second
    return None, Z


def _returned_bet(ledger: Ledger) -> None:
    """A lone covering stack can have both excess ante and an unmatched blind."""
    ledger.returned = dict.fromkeys(ledger.names, Z)
    if ledger.last_street < 0:
        return
    for bets in (ledger.layered_antes(), ledger.bets[ledger.last_street]):
        if bets:
            name, amount = unmatched(bets)
            if name is not None:
                ledger.returned[name] += amount
