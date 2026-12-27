"""What the user's accounts paid into each tournament and what they got out of it.

Three kinds of stored evidence are combined per tournament: the hand histories' headers
(the "heads" row of ``tournaments``), the room's tournament summary (``tournament_summaries`` and
the player's ``tournament_results`` row), and the player's own hands (``hands`` /
``hand_players``, including the result lines a room prints inside hands).

Precedence is the same everywhere: the summary is written after the tournament ends, so it leads
for every figure it states; the other source only fills what the summary leaves unsaid. No value
is ever chosen as "the larger of two".

None of these rules has been checked against Hand2Note's output: no real tournament hand or
summary is among the test files.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any, Iterable

if TYPE_CHECKING:  # the connection is passed in; the module itself never opens one
    import duckdb

# Wire values of the frontend's TournamentFormat. TYPE_DEFAULT names a regular tournament.
TYPE_DEFAULT = 'default'
TYPE_SPIN = 'spin'
TYPE_FREEROLL = 'freeroll'
TYPE_SHOOTOUT = 'shootout'
TYPE_KNOCKOUT = 'knockout'
TYPE_DOUBLE_OR_NOTHING = 'double_or_nothing'
TYPE_BLAST = 'blast'

_REGULAR = TYPE_DEFAULT


# ── records ──────────────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Tournament:
    """What is known about one tournament; ``entry_cost`` None means no source states the price."""

    site_id: int
    tournament_id: int
    entry_cost: float | None = None
    rake: float = 0.0
    currency: str | None = None
    knockout_bounty: float = 0.0
    total_players: int = 0
    type: str = _REGULAR
    spin_multiplier: int = 0
    name: str = ''
    speed: str | None = None
    is_knockout: bool = False
    bounty_stated: bool = False

    @property
    def price_known(self) -> bool:
        """Some source states the full price of an entry."""
        return self.entry_cost is not None

    @property
    def buy_in(self) -> float | None:
        """The part of the price that goes to prizes and bounties (price minus fee)."""
        if self.entry_cost is None:
            return None
        return self.entry_cost - self.rake

    @property
    def is_freeroll(self) -> bool:
        """Entry is free: the price is known and it is zero (the type label plays no part)."""
        return self.entry_cost is not None and self.entry_cost == 0

    @property
    def has_bounty(self) -> bool:
        """Some evidence says this tournament may pay bounty money."""
        evidence = (self.is_knockout, self.type == TYPE_KNOCKOUT,
                    self.knockout_bounty > 0, self.bounty_stated)
        return any(evidence)


@dataclass(frozen=True)
class Result:
    """What the player received and paid in one tournament."""

    place: int = 0
    won: float = 0.0
    bounty_won: float | None = None
    reentries: int = 0
    rebuy: float | None = 0.0  # None: purchases reported, total cost unknown
    addon: float | None = 0.0
    hands: int = 0
    bust_outs: int = 0
    has_summary: bool = False
    has_hand_result: bool = False
    rebuys: int = 0
    reentries_stated: bool = False
    resumed_after_bust: int | None = None

    @property
    def counted_reentries(self) -> int:
        """Extra entries paid for: the stated count, else bust-outs after which play went on.

        When only a bust count is available, the last bust has no evidence of continued play.
        """
        if self.reentries_stated or self.reentries > 0:
            return self.reentries
        resumed = self.resumed_after_bust
        return max(0, (self.bust_outs - 1 if resumed is None else resumed) - self.rebuys)

    @property
    def result_known(self) -> bool:
        """A purchase or a knockout alone does not tell us how the player finished."""
        return _states_finish(self)

    @property
    def total_prizes(self) -> float:
        """All money received: prize plus stated bounty money."""
        return self.won + (self.bounty_won or 0.0)


@dataclass(frozen=True)
class HandsResult:
    """What the player's hands of one tournament say (input of ``merge_result``)."""

    place: int = 0
    won: float = 0.0
    bounty_won: float = 0.0
    rebuy: float = 0.0
    addon: float = 0.0
    stated: bool = False
    hands: int = 0
    bust_outs: int = 0
    rebuys: int = 0
    resumed_after_bust: int | None = None


@dataclass(frozen=True)
class HandFigures:
    """Per-hand totals of the player in one tournament."""

    hands: int = 0
    chips_won: float = 0.0
    ev_chips_won: float = 0.0
    bb_won: float = 0.0
    ev_bb_won: float = 0.0
    first_hand_at: datetime | None = None
    last_hand_at: datetime | None = None
    table_size: int | None = None
    forced_ante_hands: int = 0


@dataclass(frozen=True)
class HeroTournament:
    """One tournament of the user: its record, the player's result and the hand figures."""

    tournament: Tournament
    result: Result
    figures: HandFigures
    player_id: int | None = None
    accounts: int = 1


# ── format label ─────────────────────────────────────────────────────────────────────────

# Most specific format of play first, prize structure last.
_FORMAT_PRECEDENCE: tuple[tuple[str, str], ...] = (
    ('is_spin', TYPE_SPIN),
    ('is_blast', TYPE_BLAST),
    ('is_double_or_nothing', TYPE_DOUBLE_OR_NOTHING),
    ('is_shootout', TYPE_SHOOTOUT),
    ('is_freeroll', TYPE_FREEROLL),
    ('is_knockout', TYPE_KNOCKOUT),
)


def header_type(*, is_spin: bool, is_blast: bool = False, is_double_or_nothing: bool = False,
                is_shootout: bool, is_freeroll: bool, is_knockout: bool) -> str:
    """One format label from the heads' marks; the first set mark in precedence order wins."""
    marks = {'is_spin': is_spin, 'is_blast': is_blast,
             'is_double_or_nothing': is_double_or_nothing, 'is_shootout': is_shootout,
             'is_freeroll': is_freeroll, 'is_knockout': is_knockout}
    for mark, label in _FORMAT_PRECEDENCE:
        if marks[mark]:
            return label
    return _REGULAR


# ── merging records ──────────────────────────────────────────────────────────────────────

def _positive(value: Any) -> bool:
    return value is not None and value > 0


def _text_said(value: Any) -> bool:
    return value is not None and value != ''


# Fields the summary leads (it prints them as figures of their own) with the test that says
# the summary states the field; the heads fill the field otherwise.
_SUMMARY_LEADS = {
    'knockout_bounty': _positive,
    'currency': _text_said,
    'total_players': _positive,
    'type': lambda label: label != _REGULAR,
    'spin_multiplier': _positive,
}
# Descriptive fields printed in the hand headers; the summary fills them when the heads lack them.
_HEADS_LEAD = {
    'name': _text_said,
    'speed': _text_said,
}
# Marks: set when either source sets them.
_MARKS = ('is_knockout', 'bounty_stated')


def _different_currencies(a: Tournament, b: Tournament | None) -> bool:
    return bool(b and a.currency and b.currency and a.currency != b.currency)


def merge(a: Tournament, b: Tournament | None) -> Tournament:
    """Heads record ``a`` completed by summary record ``b``: the summary leads where it states."""
    if b is None:
        return a
    different = _different_currencies(a, b)
    price_source = b if b.price_known or different else a
    fields: dict[str, Any] = {
        'site_id': a.site_id,
        'tournament_id': a.tournament_id,
        'entry_cost': price_source.entry_cost,
        'rake': price_source.rake,
    }
    for name, said in _SUMMARY_LEADS.items():
        fields[name] = getattr(b, name) if said(getattr(b, name)) else getattr(a, name)
    if different:
        fields['knockout_bounty'] = b.knockout_bounty
    for name, said in _HEADS_LEAD.items():
        fields[name] = getattr(a, name) if said(getattr(a, name)) else getattr(b, name)
    for name in _MARKS:
        fields[name] = bool(getattr(a, name) or getattr(b, name))
    return Tournament(**fields)


def _states_finish(summary: Result) -> bool:
    return summary.place > 0 or summary.won > 0


def merge_result(h: HandsResult, summary: Result | None) -> Result:
    """The player's result: the summary leads for what it states, the hand lines fill the rest."""
    hands_say = h.stated
    if summary is None:
        summary = Result()
        has_summary = False
    else:
        has_summary = True

    if summary.place > 0:
        place = summary.place
    else:
        place = h.place if hands_say else 0

    if has_summary and _states_finish(summary):
        won = summary.won
    else:
        won = h.won if hands_say else 0.0

    if summary.bounty_won is not None:
        bounty = summary.bounty_won
    elif hands_say and h.bounty_won > 0:
        bounty = h.bounty_won
    else:
        bounty = None

    def payment(from_summary: float | None, from_hands: float) -> float | None:
        if from_summary is None or from_summary > 0:
            return from_summary
        return from_hands if hands_say else 0.0

    return Result(
        place=place,
        won=won,
        bounty_won=bounty,
        reentries=summary.reentries,
        reentries_stated=summary.reentries_stated,
        rebuy=payment(summary.rebuy, h.rebuy),
        addon=payment(summary.addon, h.addon),
        hands=h.hands,  # a summary carries no hands
        bust_outs=h.bust_outs,
        resumed_after_bust=h.resumed_after_bust,
        has_summary=has_summary,
        has_hand_result=hands_say,
        rebuys=summary.rebuys if summary.rebuys > 0 else h.rebuys,
    )


def hands_spin_multiplier(t: Tournament, first_place_won: float | None) -> int:
    """A Spin's prize multiplier from the winner's prize (the pool is a whole multiple of the price).

    0 unless the tournament is a Spin with a known positive price and the prize is positive;
    a multiplier a source states wins over the derived one.
    """
    if t.type != TYPE_SPIN or not _positive(t.entry_cost) or not _positive(first_place_won):
        return 0
    if t.spin_multiplier > 0:
        return t.spin_multiplier
    return int(round(first_place_won / t.entry_cost))


def summary_tournament(site_id: int, tournament_id: int, *, buy_in: float | None, rake: float | None,
                       currency: str | None, knockout_bounty: float, total_players: int | None,
                       prize_pool: float | None) -> Tournament:
    """The summary's view of a tournament from the price parts it states.

    Add the fee and any separate knockout component. GG already includes the bounty in
    ``buy_in`` and passes a zero separate component. The entrant count never
    sets a type. ``prize_pool`` is accepted for callers and not used here.
    """
    fee = rake or 0.0
    bounty = knockout_bounty if _positive(knockout_bounty) else 0.0
    return Tournament(
        site_id,
        tournament_id,
        entry_cost=None if buy_in is None else buy_in + bounty + fee,
        rake=fee,
        currency=currency,
        knockout_bounty=bounty,
        total_players=total_players or 0,
        type=TYPE_KNOCKOUT if bounty > 0 else _REGULAR,
    )


# ── money ────────────────────────────────────────────────────────────────────────────────

def invested(r: Result, t: Tournament) -> float | None:
    """Money paid: every entry at the full price, plus rebuys and add-ons (None: price unknown)."""
    if not t.price_known or r.rebuy is None or r.addon is None:
        return None
    entries = 1 + r.counted_reentries
    return entries * t.entry_cost + r.rebuy + r.addon


def net_won(r: Result, t: Tournament) -> float | None:
    """Money received minus money paid once both the finish and costs are known."""
    paid = invested(r, t)
    if paid is None or not r.result_known:
        return None
    return r.total_prizes - paid


def buyins_won(r: Result, t: Tournament) -> float | None:
    """Net won in entry prices; None when the price is unknown or the entry was free."""
    net = net_won(r, t)
    if net is None or t.entry_cost == 0:
        return None
    return net / t.entry_cost


def roi(r: Result, t: Tournament) -> float | None:
    """Return on investment in percent; None when nothing was paid or the price is unknown.

    ROI = net / invested is our own definition: not checked against Hand2Note's output, to be
    checked in Hand2Note before the tournament Focus is turned on.
    """
    paid = invested(r, t)
    if paid is None or paid <= 0 or not r.result_known:
        return None
    return net_won(r, t) / paid * 100


def in_the_money(r: Result, t: Tournament) -> bool | None:
    """Whether the player finished in the prizes; None when that cannot be told.

    Unknown when the result is not known, or when the prize might be bounty money only
    (the tournament may pay bounties and no bounty amount is stated).
    """
    if not r.result_known:
        return None
    if r.won <= 0:
        return False
    if t.has_bounty and r.bounty_won is None:
        return None
    return True


def stats(rows: Iterable[tuple[Tournament, Result]], *, assume_losses: bool = False) -> dict:
    """Aggregate one currency. Net won includes zero-cost prizes. ROI uses only tournaments
    with complete, positive investment, including paid extras on a free entry. Focus can
    simulate missing finishes with no further payouts. ITM uses only known cash outcomes."""
    count = freerolls = unpriced = results_known = summaries = hands = 0
    stated_reentries = extra_entries = rebuys = itm_hits = itm_sample = 0
    cost_sample = paid = 0
    paid_total = paid_net = net_total = prizes = fees = price_sum = 0.0
    buyins: float | None = None
    bounty_total: float | None = None
    for t, r in rows:
        count += 1
        freerolls += t.is_freeroll
        results_known += r.result_known
        summaries += r.has_summary
        hands += r.hands
        prizes += r.won
        stated_reentries += r.reentries
        extra_entries += r.counted_reentries
        rebuys += r.rebuys
        if r.bounty_won is not None:
            bounty_total = (bounty_total or 0.0) + r.bounty_won
        cashed = in_the_money(r, t)
        if cashed is not None:
            itm_sample += 1
            itm_hits += cashed
        if not t.price_known:
            unpriced += 1
            continue
        fees += t.rake * (1 + r.counted_reentries)
        price_sum += t.entry_cost
        cost = invested(r, t)
        if cost is None or not (r.result_known or assume_losses):
            continue
        cost_sample += 1
        net = r.total_prizes - cost
        net_total += net
        if cost > 0:
            paid += 1
            paid_total += cost
            paid_net += net
        if t.entry_cost > 0:
            buyins = (buyins or 0.0) + net / t.entry_cost
    priced = count - unpriced
    total_roi = paid_net / paid_total * 100 if paid_total else None
    return {
        'tournaments': count,
        'freerolls': freerolls,
        'price_unknown': unpriced,
        'paid': paid,
        'cost_sample': cost_sample,
        'results_known': results_known,
        'summaries_known': summaries,
        'hands': hands,
        'invested': paid_total if cost_sample else None,
        'net_won': net_total if cost_sample else None,
        'prizes': prizes,
        'bounty_won': bounty_total,
        'rake': fees,
        'reentries': stated_reentries,
        'counted_reentries': extra_entries,
        'rebuys': rebuys,
        'abi': price_sum / priced if priced else None,
        'abi_sample': priced,
        'buyins_won': buyins,
        'roi': total_roi,
        'roi_invested': total_roi,
        'itm': [itm_hits, itm_sample],
        'itm_not_stated': count - itm_sample,
    }


# ── reading the database ─────────────────────────────────────────────────────────────────

def _num(value: Any) -> float | None:
    """A stored number as float (DuckDB DECIMAL arrives as Decimal); None stays None."""
    if value is None:
        return None
    return float(value)


def _num0(value: Any) -> float:
    return _num(value) or 0.0


_ASKED_TOURNAMENTS = (
    "SELECT DISTINCT unnest(?::INTEGER[]) AS site_id, unnest(?::BIGINT[]) AS tournament_id")
_ASKED_PLAYERS = (
    "SELECT DISTINCT unnest(?::INTEGER[]) AS site_id, unnest(?::BIGINT[]) AS tournament_id, "
    "unnest(?::INTEGER[]) AS player_id")

_HEADS_SQL = f"""
SELECT t.site_id, t.tournament_id, t.buy_in, t.rake, t.knockout_bounty, t.currency, t.name,
       t.speed, t.is_knockout, t.spin_multiplier, t.is_spin, t.is_blast, t.is_double_or_nothing,
       t.is_shootout, t.is_freeroll
FROM ({_ASKED_TOURNAMENTS}) a
JOIN tournaments t ON t.workspace_id = ? AND t.site_id = a.site_id
                  AND t.tournament_id = a.tournament_id
"""

_SUMMARIES_SQL = f"""
SELECT s.site_id, s.tournament_id, s.buy_in, s.rake, s.knockout_bounty, s.currency,
       s.total_players, s.prize_pool, s.is_spin_title
FROM ({_ASKED_TOURNAMENTS}) a
JOIN tournament_summaries s ON s.workspace_id = ? AND s.site_id = a.site_id
                           AND s.tournament_id = a.tournament_id
"""

_SUMMARY_LINES_SQL = f"""
SELECT a.site_id, a.tournament_id, a.player_id, r.place, r.won, r.bounty_won, r.reentries,
       r.rebuy, r.addon, r.addons, s.rebuy_price, s.addon_price, r.rebuys, r.reentries_stated
FROM ({_ASKED_PLAYERS}) a
JOIN players p ON p.id = a.player_id AND p.site_id = a.site_id
JOIN tournament_results r ON r.workspace_id = ? AND r.site_id = a.site_id
                         AND r.tournament_id = a.tournament_id AND r.username = p.username
LEFT JOIN tournament_summaries s ON s.workspace_id = r.workspace_id AND s.site_id = r.site_id
                                AND s.tournament_id = r.tournament_id
"""

_PLAYER_HANDS_SQL = f"""
SELECT a.site_id, a.tournament_id, hp.player_id, h.played_at, h.table_size, hp.stack,
       hp.won_chips, hp.won_ev_chips, hp.won_bb, hp.all_in_ev_bb,
       hp.t_place, hp.t_won, hp.t_bounty_won, hp.t_rebuy, hp.t_addon, h.forced_ante_all_in
FROM ({_ASKED_PLAYERS}) a
JOIN hands h ON h.workspace_id = ? AND h.site_id = a.site_id
            AND h.tournament_id = a.tournament_id AND h.session_type = 'tournament'
JOIN hand_players hp ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id
                    AND hp.player_id = a.player_id
ORDER BY h.played_at NULLS FIRST, h.id, hp.player_id
"""

# The winner's prize as any player's hand line prints it: a fact about the tournament.
_WINNER_LINES_SQL = f"""
SELECT a.site_id, a.tournament_id, hp.t_won
FROM ({_ASKED_TOURNAMENTS}) a
JOIN hands h ON h.workspace_id = ? AND h.site_id = a.site_id
            AND h.tournament_id = a.tournament_id AND h.session_type = 'tournament'
JOIN hand_players hp ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id
WHERE hp.t_place = 1 AND hp.t_won > 0
ORDER BY h.played_at NULLS FIRST, h.id, hp.player_id
"""


@dataclass(frozen=True)
class _Request:
    """The distinct asked keys of one call, as bound list parameters."""

    workspace_id: int
    players: tuple[tuple[int, int, int], ...]

    @classmethod
    def build(cls, workspace_id: Any, keys: Iterable[tuple[Any, Any, Any]]) -> _Request:
        triples = sorted({(int(s), int(t), int(p)) for s, t, p in keys})
        return cls(int(workspace_id), tuple(triples))

    @property
    def tournaments(self) -> list[tuple[int, int]]:
        return sorted({(s, t) for s, t, _ in self.players})

    def tournament_params(self) -> list:
        pairs = self.tournaments
        return [[s for s, _ in pairs], [t for _, t in pairs], self.workspace_id]

    def player_params(self) -> list:
        return [[k[0] for k in self.players], [k[1] for k in self.players],
                [k[2] for k in self.players], self.workspace_id]


def _heads_record(row: tuple) -> Tournament:
    (site, tid, price, fee, bounty, currency, name, speed, knockout, multiplier,
     spin, blast, double, shootout, freeroll) = row
    label = header_type(is_spin=spin, is_blast=blast, is_double_or_nothing=double,
                        is_shootout=shootout, is_freeroll=freeroll, is_knockout=knockout)
    return Tournament(site, tid, entry_cost=_num(price), rake=_num0(fee),
                      currency=currency, knockout_bounty=_num0(bounty), type=label,
                      spin_multiplier=int(multiplier or 0), name=name or '', speed=speed,
                      is_knockout=bool(knockout))


def _summary_record(row: tuple) -> Tournament:
    """The summary's view of the tournament as stored.

    A zero price stored without any fee means the summary's price line was not read (a freeroll
    summary prints its zero fee), so such a row states no price.
    """
    site, tid, price, fee, bounty, currency, players, pool, spin_title = row
    price_stated = price is not None and (_num(price) > 0 or fee is not None)
    record = summary_tournament(site, tid, buy_in=_num(price) if price_stated else None,
                                rake=_num(fee), currency=currency,
                                knockout_bounty=_num0(bounty), total_players=players,
                                prize_pool=_num(pool))
    if not spin_title:
        return record
    multiplier = 0
    pool_value = _num(pool)
    if _positive(pool_value) and _positive(record.entry_cost):
        multiplier = int(round(pool_value / record.entry_cost))
    return replace(record, type=TYPE_SPIN, spin_multiplier=multiplier)


def _summary_line(row: tuple) -> Result:
    """Price each purchase according to the type recorded by the room."""
    (_, _, _, place, won, bounty, reentries, rebuy, addon, addons,
     rebuy_price, addon_price, rebuys, stated) = row
    reentries = int(reentries or 0)
    if rebuys is None:
        # Legacy rows pooled both counts. Keep the old interpretation until reparse.
        rebuys = 0
        if _positive(_num(rebuy_price)):
            rebuys, reentries = reentries, 0

    def payment(total, count, unit_price) -> float | None:
        if total or not count:
            return _num0(total)
        return None if unit_price is None else count * float(unit_price)

    return Result(place=int(place or 0), won=_num0(won), bounty_won=_num(bounty),
                  reentries=reentries, reentries_stated=bool(stated), rebuys=rebuys,
                  rebuy=payment(rebuy, rebuys, rebuy_price),
                  addon=payment(addon, addons, addon_price), has_summary=True)


class _HandTally:
    """One account in one tournament, in time order."""

    def __init__(self) -> None:
        self.hands = 0
        self.forced_ante_hands = 0
        self.chips = self.ev_chips = self.bb = self.ev_bb = 0.0
        self.first: datetime | None = None
        self.last: datetime | None = None
        self.table_sizes: set[int | None] = set()
        self.lines = False
        self.place = 0
        self.won = 0.0
        self.bounty = self.rebuy = self.addon = 0.0
        self.rebuys = 0
        self.bust_outs = 0
        self.last_bust = False

    def add(self, row: tuple) -> None:
        (_, _, _, played_at, table_size, stack, chips, ev_chips, bb, ev_bb,
         t_place, t_won, t_bounty, t_rebuy, t_addon, forced_ante) = row
        self.hands += 1
        self.forced_ante_hands += bool(forced_ante)
        self.chips += _num0(chips)
        self.ev_chips += _num0(ev_chips)
        self.bb += _num0(bb)
        self.ev_bb += _num0(ev_bb)
        if played_at is not None:
            self.first = played_at if self.first is None else min(self.first, played_at)
            self.last = played_at if self.last is None else max(self.last, played_at)
        self.table_sizes.add(table_size)
        if self.last_bust:
            # The earlier finish belonged to a previous entry. This one may still be live.
            self.place, self.won = 0, 0.0
        self.last_bust = _positive(stack) and chips is not None and _num0(stack) + _num0(chips) <= 0
        if self.last_bust:
            self.bust_outs += 1  # the hand left the player without chips
        line = (t_place, t_won, t_bounty, t_rebuy, t_addon)
        if any(v is not None for v in line):
            self.lines = True
        if (t_place or 0) > 0 or _num0(t_won) > 0:
            # a later finish line supersedes an earlier one
            self.place, self.won = int(t_place or 0), _num0(t_won)
        self.bounty += _num0(t_bounty)
        self.rebuy += _num0(t_rebuy)
        self.addon += _num0(t_addon)
        if _num0(t_rebuy) > 0:
            self.rebuys += 1

    def hands_result(self) -> HandsResult:
        return HandsResult(place=self.place, won=self.won, bounty_won=self.bounty,
                           rebuy=self.rebuy, addon=self.addon, stated=self.lines,
                           hands=self.hands, bust_outs=self.bust_outs, rebuys=self.rebuys,
                           resumed_after_bust=self.bust_outs - self.last_bust)

    def figures(self) -> HandFigures:
        sizes = self.table_sizes
        return HandFigures(hands=self.hands, chips_won=self.chips, ev_chips_won=self.ev_chips,
                           bb_won=self.bb, ev_bb_won=self.ev_bb, first_hand_at=self.first,
                           last_hand_at=self.last, forced_ante_hands=self.forced_ante_hands,
                           table_size=next(iter(sizes)) if len(sizes) == 1 else None)


def _describe(t: Tournament, result: Result, winner_prize: float | None) -> Tournament:
    """Completes the tournament record with what the result and the winner's line show.

    A Spin without a stated multiplier takes it from the first-place prize: the player's own when
    they won, else the winner's prize printed in the tournament's hands.
    """
    changes: dict[str, Any] = {}
    if result.bounty_won is not None and not t.bounty_stated:
        changes['bounty_stated'] = True
    if t.type == TYPE_SPIN and t.spin_multiplier == 0:
        first_prize = result.won if result.place == 1 else winner_prize
        multiplier = hands_spin_multiplier(t, first_prize)
        if multiplier:
            changes['spin_multiplier'] = multiplier
    return replace(t, **changes) if changes else t


EntryKey = tuple[int, int, int]  # site, tournament, player


def hero_tournaments(db: 'duckdb.DuckDBPyConnection', workspace_id: int,
                     keys: Iterable[EntryKey]) -> dict[EntryKey, HeroTournament]:
    """Share tournament metadata, but price and settle each account independently."""
    request = _Request.build(workspace_id, keys)
    if not request.players:
        return {}
    by_tournament = request.tournament_params()
    by_player = request.player_params()
    heads = {(r[0], r[1]): _heads_record(r)
             for r in db.execute(_HEADS_SQL, by_tournament).fetchall()}
    summaries = {(r[0], r[1]): _summary_record(r)
                 for r in db.execute(_SUMMARIES_SQL, by_tournament).fetchall()}
    summary_lines = {r[:3]: _summary_line(r)
                     for r in db.execute(_SUMMARY_LINES_SQL, by_player).fetchall()}
    tallies = defaultdict(_HandTally)
    for r in db.execute(_PLAYER_HANDS_SQL, by_player).fetchall():
        tallies[r[:3]].add(r)
    winner_prizes = {(r[0], r[1]): _num(r[2])  # rows in time order: the latest line wins
                     for r in db.execute(_WINNER_LINES_SQL, by_tournament).fetchall()}

    accounts = Counter(k[:2] for k in request.players)
    out: dict[EntryKey, HeroTournament] = {}
    for entry in request.players:
        key = entry[:2]
        tally = tallies[entry]
        hands = tally.hands_result()
        head = heads.get(key, Tournament(*key))
        summary = summaries.get(key)
        winner = winner_prizes.get(key)
        line = summary_lines.get(entry)
        if _different_currencies(head, summary):
            # No exchange rate: only the summary can state amounts in its currency.
            result = merge_result(replace(hands, stated=False), line)
            if hands.rebuy and not result.rebuy:
                result = replace(result, rebuy=None)
            if hands.addon and not result.addon:
                result = replace(result, addon=None)
            winner = None
        else:
            result = merge_result(hands, line)
        record = _describe(merge(head, summary), result, winner)
        out[entry] = HeroTournament(record, result, tally.figures(), entry[2], accounts[key])
    return out


def hero_results(db: 'duckdb.DuckDBPyConnection', workspace_id: int,
                 keys: Iterable[EntryKey]) -> dict[EntryKey, tuple[Tournament, Result]]:
    """The (tournament, result) pairs ``hero_tournaments`` returns for the same keys."""
    return {key: (hero.tournament, hero.result)
            for key, hero in hero_tournaments(db, workspace_id, keys).items()}
