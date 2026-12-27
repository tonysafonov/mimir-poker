"""Reports page recipes and the stat catalog (pure, no DuckDB).

Contract: frontend/src/lib/reports/types.ts (`SpotKind`, `SpotStat`, `SplitColumn`, the stat ids
listed there). Values: app/reports/split.py (`stat_values`).

What this module answers for the Reports screen and its lower reports:

* the stat catalog: every stat's screen name, short caption, number format, sample key and whether
  it is a money result (`REGISTRY`, `stat_def`, Next / Faced ids);
* the page context: from a filter chain, where the hit point is, whose action it is, which action
  types happen at the hit, on which street and at which bet level, plus the session type and the
  target of the request (`category`, `with_session`);
* the page recipe: the ordered stats a page shows, each in its headline group (`recipe`);
* the shared columns of a lower report whose rows are pages of different kinds (`split_columns`).

Hit point of a page. Quick-filter rows, lines and Next / Faced steps set an action hit point; the
spot context of the chain says where it is. A hand value on a street or the hand's result (known at
the end of the hand) is a point in the hand too: when it lies later in the hand than the action
hit, the page is about that point instead, unless a Next / Faced step after it drills into an
action. An all-in filter names the page only when nothing else does. Session, table and
named-opponent views are pages with no hit point at all.

Bet level of a page: how far the betting has gone at the hit point, as the screen has always shown
it. Preflop the blinds are the first bet (1 = blinds only, 2 = one raise, 3 = a 3-bet, 4 = a 4-bet);
postflop it counts the bets on the hit street (0 = no bet, 1 = a bet, 2 = a raise). The page reads
it off its spot line: a quick-filter row names the level it stands at, each Next / Faced step on
the same street adds the bets it describes, and a step on a later street starts that street's
betting afresh. On the screen the level tells a preflop 3-bet from a 4-bet and a call of a single
raise (which can still face a squeeze) from other calls.

Recipes are data, described per screen next to the templates below. The plain page lists Rakeback
(the rake paid x the account's rakeback percent from Configuration > Rakeback) and, on the Stats
tab only, Bonus (the Configuration > Bonuses records of the target's accounts dated from the
report's first to last hand's day: Hand2Note's Bonus stat counts every bonus of the accounts
whatever its date; the day filter is ours, views docstring). Their values are filled after the
cached response (views.apply_money_config: a settings change needs no rebuild), and the Stats tab
hides Rakeback while no rakeback is configured and Bonus while no bonus is (as Hand2Note does).
Rakeback is cash only here: tournament rakeback would need the tournament fee most tournament
heads don't print (left out of the tournament recipes, like Tournament Rake Paid).

Next-action stats are ids `next:<street>:<key>` / `faced:<street>:<key>`: equal only when the
action and the street match. Their cell caption is the bare action name ("Fold vs. Raise"),
the hover title "<name> Next" (Hand2Note's next-action stat names).

The module runs no queries and computes no values: callers compute the values of the ids listed
here.
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import NamedTuple

from app.h2n.first import LIMP_CAPTIONS
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE

__all__ = ['StatDef', 'Category', 'START', 'category', 'with_session', 'tournament_scope',
           'tournament_columns', 'fmt_for', 'spot_kind', 'recipe', 'recipe_ids', 'split_ids',
           'split_columns', 'SPOT_HANDS', 'summary_columns', 'needs', 'next_id', 'parse_next',
           'stat_def', 'is_fold', 'uses_default_stats', 'split_uses_default_stats', 'next_level',
           'ALT_PROFITS', 'COMMON', 'is_plain_start_page', 'split_row_is_plain_start_page',
           'keeps_whole_tournaments', 'start_situation_level', 'REGISTRY', 'TOURNAMENT_STATS']

STREET_NAMES = ('preflop', 'flop', 'turn', 'river')
RIVER = len(STREET_NAMES) - 1
# The hand's result is known once the hand is over: one step past the river.
HAND_END = RIVER + 1


# ── stat catalog ──────────────────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class StatDef:
    """One stat as the screen shows it: `name` (the full name, the split header's hover),
    `abbrev` (the cell / header caption when it differs), the cash number format (types.ts
    `ValueFormat`), `winnings` (coloured as a money result) and `sample` (the key in a values dict
    holding its sample size; None: no sample)."""
    id: str
    name: str
    fmt: str
    abbrev: str | None = None
    winnings: bool = False
    sample: str | None = None

    @property
    def caption(self) -> str:
        """The short caption when the stat has one, else its full name."""
        return self.name if self.abbrev is None else self.abbrev


# id, screen name, short caption, cash format, sample key, money result
_CATALOG_ROWS = (
    ('hands', 'Hands', None, 'count', None, False),
    ('opps', 'Opportunities To Hit', 'Opp-s to hit', 'count', None, False),
    # How common the hit point is among all of the player's hands.
    ('hits1000', 'Hits Per 1000 Hands', None, 'ratio', 'total_hands', False),
    ('stat_value', 'Stat Value', None, 'pct', 'stat_value_opps', False),
    ('vpip', 'VPIP', None, 'pct', 'vpip_opps', False),
    ('pfr', 'PFR', None, 'pct', 'pfr_opps', False),
    ('threebet', '3Bet', None, 'pct', 'threebet_opps', False),
    ('ag', 'Aggression', 'Ag.', 'ratio', 'ag_opps', False),
    ('wtsd', 'Went to Showdown', 'WTSD', 'pct', 'wtsd_opps', False),
    ('wsd', 'Won at Showdown', 'W%SD', 'pct', 'wsd_opps', False),
    ('wwsf', 'Won When Saw Flop', 'WWSF%', 'pct', 'wwsf_opps', False),
    ('won_hand', 'Won Hand', None, 'pct', 'hands', False),
    ('won', 'Won', None, 'money', 'hands', True),
    ('won_bb', 'Won, bb', None, 'bb', 'hands', True),
    ('won_ev', 'Won EV', None, 'money', 'hands', True),
    ('won_ev_bb', 'Won EV, bb', None, 'bb', 'hands', True),
    ('bb100', 'Win Rate, bb/100', None, 'bb100', 'hands', True),
    ('ev_bb100', 'Win Rate EV, bb/100', None, 'bb100', 'hands', True),
    ('won_nsd_bb100', 'Won Without Showdown, bb/100', None, 'bb100', 'hands', True),
    ('ev_h', 'EV Won / h', None, 'money', None, True),
    ('hands_h', 'Hands / h', None, 'rate', None, False),
    ('duration', 'Duration', None, 'duration', None, False),
    ('avg_tables', 'Average Number of Tables', 'Avg. Tables', 'ratio', None, False),
    ('rake', 'Rake Paid', 'Rake paid', 'money', None, True),
    # Rakeback and Bonus: values from Configuration > Rakeback / Bonuses (views.apply_money_config).
    ('rakeback', 'Rakeback', None, 'money', None, True),
    ('bonus', 'Bonus', None, 'money', None, True),
    ('rake_bb100', 'Rake Paid, bb/100', None, 'bb100', 'hands', True),
    ('dispersion', 'Dispersion, bbs', None, 'bb', 'hands', False),
    ('avg_pot', 'Average Pot Size, bb', None, 'bb', 'avg_pot_n', False),
    ('ev_diff', 'All-in EV Difference', 'EV diff.', 'money', None, True),
    ('won_from_user', 'Won From User', None, 'money', 'hands', True),
    # Hand2Note 4.1.261 names the stat "Action Profit, bbs" and captions it "Action Profit, bb" on
    # the Stats tab.
    ('ap_bbs', 'Action Profit, bbs', 'Action Profit, bb', 'bb', 'ap_n', True),
    ('ap_bbh', 'Action Profit, bb/hand', None, 'bbh', 'ap_n', True),
    ('ap_weak', 'Action Profit Weak, bb/hand', None, 'bbh', 'ap_weak_n', True),
    ('ap_vs_user', 'Action Profit vs. User, bb/hand', None, 'bbh', 'ap_vs_user_n', True),
    ('call_profit', 'Call Profit, bb/hand', None, 'bbh', 'call_profit_n', True),
    ('raise_profit', 'Raise Profit, bb/hand', None, 'bbh', 'raise_profit_n', True),
    ('check_profit', 'Check Profit, bb/hand', None, 'bbh', 'check_profit_n', True),
    ('bet_profit', 'Bet Profit, bb/hand', None, 'bbh', 'bet_profit_n', True),
    ('cbet_flop', 'Continuation Bet Flop', 'Cbet Flop', 'pct', 'cbet_flop_opps', False),
    ('barrel2_turn', '2nd Barrel Turn', '2BTurn', 'pct', 'barrel2_turn_opps', False),
    ('barrel3', '3rd Barrel', '3BRiver', 'pct', 'barrel3_opps', False),
    ('four_bet_range', '4Bet Range', None, 'pct', 'four_bet_range_opps', False),
    ('tournaments', 'Tournament Count', None, 'count', None, False),
    # The tournament result column of the per-tournament lists, coloured as a money result: the
    # summed chips won EV / tournament count, a plain number like Ag. (our 'ratio' format).
    ('chipev_t', 'ChipEV per tournament', 'ChipEV/T', 'ratio', 'tournaments', True),
    # The usual buy-in of the tournaments the page covers (buy-in with rake, from the hand heads),
    # next to the tournament count; sample: the tournaments with a known buy-in
    # (views.tournament_values).
    ('abi', 'Average Buy-In', 'ABI', 'bb', 'abi_n', False),
)

REGISTRY: dict[str, StatDef] = {
    sid: StatDef(sid, name, fmt, abbrev, money, sample)
    for sid, name, abbrev, fmt, sample, money in _CATALOG_ROWS}

# Stats that exist only for tournaments.
TOURNAMENT_STATS = frozenset({'tournaments', 'chipev_t', 'abi'})

# Amounts won or lost at a tournament table are chips; rake, rakeback and bonus stay real money.
_COUNTED_IN_CHIPS = frozenset({'won', 'won_ev', 'ev_h', 'ev_diff', 'won_from_user'})

# Stats that need the player's session time.
_NEEDS_SESSION_TIME = frozenset({'ev_h', 'hands_h', 'duration', 'avg_tables'})

# The profit of the action hero did not take, by that action's type.
ALT_PROFITS = {'call_profit': CALL, 'raise_profit': RAISE, 'check_profit': CHECK, 'bet_profit': BET}

NEXT_CAPTIONS = {
    **LIMP_CAPTIONS,
    'fold_vs_raise': 'Fold vs. Raise', 'call_vs_raise': 'Call vs. Raise',
    'raise_vs_raise': 'Raise vs. Raise',
    'fold_vs_bet': 'Fold vs. Bet', 'call_vs_bet': 'Call vs. Bet', 'raise_vs_bet': 'Raise vs. Bet',
    'fold_vs_call': 'Fold vs. Call', 'call_vs_call': 'Call vs. Call',
    'raise_vs_call': 'Raise vs. Call', 'check_vs_call': 'Check vs. Call',
    'bet_vs_call': 'Bet vs. Call',
    'check': 'Check', 'bet': 'Bet', 'fold': 'Fold', 'call': 'Call', 'raise': 'Raise',
    'limp_fold': 'Limp Fold', 'limp_call': 'Limp Call', 'limp_raise': 'Limp Raise'}
FACED_CAPTIONS = {
    'all_fold': 'All Villains Fold', 'villain_bet': 'Villain Bet', 'villain_raise': 'Villain Raise',
    'villain_squeeze': 'Villain Squeeze', 'one_call': 'One Villain Call',
    'two_calls': 'Two Villains Call', 'three_calls': 'Three Villains Call',
    'four_plus_calls': 'At Least Four Villains Call', 'villains_check': 'Villains Check',
    'villain_3bet': 'Villain 3-Bet', 'villain_open_4bet': 'Villain Open 4-Bet',
    'villain_limp_call': 'Villain Limp-Call', 'villain_limp_raise': 'Villain Limp-Raise',
    'villain_open_call': 'Villain Open Call', 'unopened': 'Unopened', 'one_limp': 'One Limp',
    'two_plus_limps': '2+ Limps', 'posted_blind': 'Posted Blind', 'open_raise': 'Open Raise',
    'open_raise_3bet': 'Open Raise and 3-Bet', 'raise_and_call': '1 Raise and 1 Call',
    'raise_and_calls': '1 Raise and 2 or 3 Calls', 'open_raise_allin': 'Open Raise All-in',
    'limp_and_raise': '1 Limp and Raise', 'open_complete': 'Open Complete On Blinds'}

_CAPTIONS_BY_WHICH = {'next': NEXT_CAPTIONS, 'faced': FACED_CAPTIONS}

# Preflop bet level of each hand-start situation: blinds only = 1, one raise in = 2, a 3-bet = 3
# (the same numbers as `app.reports.spots.FACED_START`).
_START_SITUATION_LEVEL = {
    'unopened': 1, 'posted_blind': 1, 'one_limp': 1, 'two_plus_limps': 1, 'open_complete': 1,
    'open_raise': 2, 'open_raise_allin': 2, 'raise_and_call': 2, 'raise_and_calls': 2,
    'limp_and_raise': 2, 'open_raise_3bet': 3}


def fmt_for(d: StatDef, session: str = 'cash') -> str:
    """The stat's number format in this session type (table results are chips in tournaments)."""
    if session == 'tournament' and d.id in _COUNTED_IN_CHIPS:
        return 'chips'
    return d.fmt


def tournament_columns(columns: list[dict], report_type: str | None = None) -> list[dict]:
    """Columns for a tournament session: tournament-only stats only on the per-tournament lower
    report, chip formats where table results are counted in chips. Returns new dicts."""
    out = []
    for col in columns:
        sid = col['id']
        if sid in TOURNAMENT_STATS and report_type != 'tournaments':
            continue
        new = dict(col)
        if sid in _COUNTED_IN_CHIPS:
            new['format'] = 'chips'
        out.append(new)
    return out


def next_id(which: str, street: int, key: str) -> str:
    """The id of a Next / Faced stat: `<which>:<street name>:<key>`; IndexError off the streets."""
    if not 0 <= street <= RIVER:
        raise IndexError(f'no street {street}')
    return f'{which}:{STREET_NAMES[street]}:{key}'


def parse_next(stat_id: str) -> tuple[str, int, str] | None:
    """`(which, street index, key)` of a Next / Faced id (key unchecked), else None."""
    parts = stat_id.split(':')
    if len(parts) != 3:
        return None
    which, street, key = parts
    if which not in _CAPTIONS_BY_WHICH or street not in STREET_NAMES:
        return None
    return which, STREET_NAMES.index(street), key


def stat_def(stat_id: str) -> StatDef:
    """The catalog entry of a stat id; KeyError for an id that names no stat."""
    known = REGISTRY.get(stat_id)
    if known is not None:
        return known
    parsed = parse_next(stat_id)
    caption = _CAPTIONS_BY_WHICH[parsed[0]].get(parsed[2]) if parsed else None
    if caption is None:
        raise KeyError(f'no stat with id {stat_id!r}')
    return StatDef(stat_id, f'{caption} Next', 'pct', caption, False, f'{stat_id}:opps')


def needs(ids) -> dict[str, bool]:
    """Extra data the caller must load for these ids: session time, alternative-action profits,
    per-hit action tables (Next / Faced stats)."""
    ids = list(ids)
    return {'time': any(i in _NEEDS_SESSION_TIME for i in ids),
            'alt': any(i in ALT_PROFITS for i in ids),
            'tables': any(parse_next(i) is not None for i in ids)}


# ── page context ──────────────────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Category:
    """The page context, field for field as callers build and read it (the public contract):
    page kind, whose action is at the hit point, the action types at the hit, its street and bet
    level, whether the page has no hit point at all, the request's session type, whether the page
    keeps whole tournaments (as its wire word, `tournament_scope`) and its target (player set or one
    player).
    The recipe never reads this record as a whole: it reads the page facts (`_Page`) and the
    request facts (`_Request`), two values built separately below."""
    kind: str = 'default'
    side: str = 'start'
    types: frozenset = field(default_factory=frozenset)
    street: int = 0
    level: int | None = None
    at_start: bool = True
    session: str = 'cash'
    scope: str = 'tournaments'
    multi: bool = False


START = Category()
# Hands of a hit page in a lower report: they count hands that reach the hit, not all hands. The id
# string is the lower-report contract.
SPOT_HANDS = 'spot_hands'

# Page kinds as callers and the frontend read them. The plain page keeps its old wire value
# "default" in `Category.kind` (the default and every caller's input); `spot_kind` gives the
# frontend word "plain".
_PLAIN_KIND = 'default'
_HAND_VALUE_KIND = 'hand_value'
_ALLIN_KIND = 'allin'

# Our screen question behind `tournament_scope()` / `Category.scope`: does the page keep whole
# tournaments (so per-tournament lists mean something)? The answer travels as the wire words the
# callers and the frontend's tournament contract read: True -> "tournaments", False ->
# "hand_winnings".
_SCOPE_WIRE = {True: 'tournaments', False: 'hand_winnings'}

# Filters that pick single hands inside a tournament: a per-tournament list would mix hands that
# pass with hands that don't, so such a page shows per-hand results only. Every other filter keeps
# or drops whole tournaments or whole time spans.
# not checked against Hand2Note's output: chosen for the step kinds beyond row / next / faced.
_PICKS_SINGLE_HANDS = frozenset({
    'row', 'next', 'faced', 'line', 'pos', 'cells', 'known', 'hv', 'allin', 'pot', 'raiser',
    'covering', 'sline', 'noallin', 'stack', 'stakes'})

# How each step kind shapes the page.
_ACTION_HIT_STEPS = frozenset({'row', 'line', 'next', 'faced'})   # the spot context places the hit
# Filters that narrow the hands without moving the hit point; the spot context never sees them.
_SAME_HIT_FILTERS = frozenset({'sline', 'pot', 'raiser', 'covering', 'nohu', 'noallin', 'bounty',
                               'vs'})
# Views of one item of the player's history: a page with no hit point that the item names.
_VIEW_KIND_OF_STEP = {'session': 'session', 'table': 'table', 'with': 'opponent'}

# Lower-report rows that keep the view they are listed on: a Results row (game) and a Bet Sizing
# row (betsize) of a session, table or opponent page open that same view.
# not checked against Hand2Note's output: kept as the module showed it before this rewrite.
_KEEPS_VIEW_ROWS = frozenset({'game', 'betsize'})


class _HandPoint(NamedTuple):
    """A point in the hand that a hand-situation filter names, and the page it opens there."""
    street: int
    kind: str
    side: str


def _hand_point(step) -> _HandPoint | None:
    """The point in the hand a hand value (on its street) or a hand result (at the hand's end)
    names; None for other steps. All-in steps are handled apart (`_allin_page`)."""
    if step.k == 'hv':
        return _HandPoint(STREET_NAMES.index(step.street), _HAND_VALUE_KIND, 'start')
    if step.k == 'result':
        return _HandPoint(HAND_END, _PLAIN_KIND, 'start')
    return None


def keeps_whole_tournaments(chain) -> bool:
    """True when no filter of the chain picks single hands, so the page keeps whole tournaments."""
    return not any(step.k in _PICKS_SINGLE_HANDS for step in chain or ())


def tournament_scope(chain) -> str:
    """`keeps_whole_tournaments(chain)` as the wire word: "tournaments" when the page
    keeps whole tournaments, "hand_winnings" when a filter picks single hands."""
    return _SCOPE_WIRE[keeps_whole_tournaments(chain)]


def with_session(cat: Category, session: str, chain=None, multi: bool = False) -> Category:
    """The page context for a request of this session type and target. Only a tournament request
    asks whether the page keeps whole tournaments; a cash request leaves `scope` as it was."""
    if session == 'tournament':
        return replace(cat, session=session, multi=multi, scope=tournament_scope(chain))
    return replace(cat, session=session, multi=multi)


def next_level(prev: Category, prev_street: int, street: int, key: str) -> int | None:
    """Bet level of the page a Next / Faced step opens, as far as the step key alone says it: the
    level of a preflop hand-start situation (`start_situation_level`), otherwise unknown. The
    first three parameters are kept for the callers and say nothing more without the spot context.
    not checked against Hand2Note's output: chosen to leave the level unknown without the spot
    context."""
    return start_situation_level(key)


def start_situation_level(key: str) -> int | None:
    """The preflop bet level a hand-start situation stands at; None for any other key."""
    return _START_SITUATION_LEVEL.get(key)


# Bet level along the spot line. Bets a Next / Faced step adds to the betting of the
# street the line is already on: hero's raise over a bet or a raise (`raise_vs_raise`,
# `raise_vs_bet`) puts in two; any other bet or raise, hero's or a villain's, puts in one; checks,
# calls and folds put in none. Preflop these
# numbers tell a 3-bet (level 3) and a 4-bet (level 4) from a single raise (level 2); postflop
# they count the bets on the hit street. Keys not listed here add no bet.
# not checked against Hand2Note's output: kept as the previous version gave it (e.g. Raise vs.
# Raise twice = 2 + 2 = 4; Raise vs. Call then Raise vs. Raise = 1 + 2 = 3).
_BETS_ADDED = {
    'raise_vs_limp': 1, 'raise_vs_bb_limp': 1, 'raise_vs_sb_complete': 1,
    'raise_vs_raise': 2, 'raise_vs_bet': 2,
    'raise_vs_call': 1, 'raise': 1, 'limp_raise': 1, 'bet_vs_call': 1, 'bet': 1,
    'villain_bet': 1, 'villain_raise': 1, 'villain_squeeze': 1, 'villain_3bet': 1,
    'villain_open_4bet': 1, 'villain_limp_raise': 1}
# Steps whose action on a street with no betting yet is a check, or the first bet.
_CHECK_STEPS = frozenset({'check_vs_bb_limp', 'check_vs_sb_complete', 'check', 'check_vs_call', 'villains_check'})
_FIRST_BET_STEPS = frozenset({'bet', 'bet_vs_call', 'villain_bet'})

# Quick-filter rows describe the whole line up to their hit point, so each names the level it
# stands at: preflop rows count the blinds as the first bet (P01 raise first in = 2, P03 a 3-bet =
# 3, P13 a 4-bet = 4, V01 / P22 entering an unraised pot = 1); postflop rows count the bets on
# their street (RM01 a check = 0, RC01-RC03 a bet = 1, RC08 a raise = 2).
# not checked against Hand2Note's output: kept as the previous version gave it.
_ROW_LEVEL = {
    'C04': 1, 'C05': 1, 'C06': 1, 'C12': 1, 'N01': 1, 'P01': 2, 'P02': 2, 'P03': 3, 'P06': 2,
    'P07': 3, 'P13': 4, 'P19': 4, 'P20': 4, 'P21': 5, 'P22': 1, 'P23': 2, 'P24': 3, 'RC01': 1,
    'RC02': 1, 'RC03': 1, 'RC07': 1, 'RC08': 2, 'RM01': 0, 'V01': 1}


def _level_opening_street(key: str) -> int:
    """The level at a step that opens a later (postflop) street of the line: the earlier betting
    no longer counts; a check stands at no bet, the first bet at one bet, a raise at two, and the
    other steps (calls, folds) at the one bet they answer.
    not checked against Hand2Note's output: kept as the previous version gave it (e.g. a flop Call
    vs. Bet = 1, a flop Raise vs. Raise = 2, a flop Check vs. Call = 0)."""
    if key in _CHECK_STEPS:
        return 0
    if key in _FIRST_BET_STEPS or not _BETS_ADDED.get(key):
        return 1
    return 2


def _line_level(steps, ctx_of) -> int | None:
    """The bet level at the hit point, walking the spot line step by step. Before any step the line
    stands preflop with nothing in (level 0). A Next / Faced step on the street the line is on adds
    its bets; one on a later street starts that street's betting afresh; a row or a hand-start
    situation sets the level it stands at. Filters that set no hit keep the level."""
    level: int | None = 0
    street = 0              # street of the page so far (the spot context's, once a hit exists)
    for i, step in enumerate(steps):
        if step.k == 'row':
            # not checked against Hand2Note's output: chosen, a row after other steps also sets
            # the level its situation stands at; a row the table doesn't list stands where the
            # spot context puts its hit point.
            level = _ROW_LEVEL.get(step.key)
            if level is None:
                level = _context_level(ctx_of(steps[:i + 1]))
        elif step.k in ('next', 'faced'):
            step_street = STREET_NAMES.index(step.street)
            if step.a not in _CAPTIONS_BY_WHICH[step.k]:
                level = None
            elif step.k == 'faced' and step.a in _START_SITUATION_LEVEL:
                # not checked against Hand2Note's output: chosen, a hand-start situation describes
                # the whole preflop betting up to it, wherever it comes in the line.
                level = start_situation_level(step.a)
            elif step_street > street:
                level = _level_opening_street(step.a)
            elif step_street == street:
                level = None if level is None else level + _BETS_ADDED.get(step.a, 0)
            # A step on an earlier street than the page keeps the level, as the previous version
            # did (e.g. 3rd Barrel, then a turn Raise: the river row's level 1). Real chains never
            # have one. not checked against Hand2Note's output.
        elif step.k == 'line':
            # not checked against Hand2Note's output: chosen, a line names no bets of its own: it
            # keeps the level the spot line has reached, and leaves it unknown when it comes first.
            if not any(earlier.k in _ACTION_HIT_STEPS for earlier in steps[:i]):
                level = None
        else:
            continue        # other filters keep the level
        ctx = ctx_of(steps[:i + 1])
        if ctx is not None:
            street = ctx.street
    return level


def _context_level(ctx) -> int | None:
    """The bet level the spot context itself knows at its hit point (preflop level, or the bet
    level on the hit street postflop)."""
    if ctx is None:
        return None
    return ctx.level if ctx.street == 0 else ctx.plevel


def _hit_types(ctx) -> frozenset:
    """The action types at the hit point, from the spot context."""
    if ctx.types is not None:
        return frozenset(ctx.types)
    return frozenset() if ctx.typ is None else frozenset({ctx.typ})


def _action_hit_page(chain, ctx_of) -> Category | None:
    """The page of the action hit point the spot context places, or None when the chain sets no
    action hit (no row / line / Next / Faced step, or a context with no hit point)."""
    if not any(step.k in _ACTION_HIT_STEPS for step in chain):
        return None
    steps = [step for step in chain if step.k not in _SAME_HIT_FILTERS]
    ctx = ctx_of(steps)
    if ctx is None:
        return None
    types = _hit_types(ctx)
    if ctx.side == 'start' and not types:
        return None
    # A line whose hit rows are hero's and villains' actions together reads as the mixed side.
    side = 'mixed' if getattr(ctx, 'mixed_sides', False) else ctx.side
    return Category(side=side, types=types, street=ctx.street,
                    level=_line_level(steps, ctx_of), at_start=False)


def _latest_hand_point(chain) -> _HandPoint | None:
    """The latest point in the hand that a hand value / hand result names, among the steps after
    the chain's last Next / Faced step: such a step opens the page of the action it names, so a
    hand situation before it no longer decides the page."""
    # not checked against Hand2Note's output: chosen, a Next / Faced step drills into its action
    # whatever came before it; quick-filter rows and lines filter whole hands and don't.
    drill_steps = [i for i, step in enumerate(chain) if step.k in ('next', 'faced')]
    after = chain[drill_steps[-1] + 1:] if drill_steps else chain
    points = [p for p in map(_hand_point, after) if p is not None]
    return max(points, default=None)


def _view_kind(chain) -> str | None:
    """The view a session / table / named-opponent step opens, when it is the chain's last step
    that narrows the hands (filters that keep the hit point and hand situations aside)."""
    # not checked against Hand2Note's output: chosen from our screen question "does a later step
    # narrow which hands the view describes?". A view describes all of one session's / table's /
    # opponent's hands; a later filter that narrows them (positions, dates, ...) leaves a plain
    # page of the narrowed hands. Filters that keep the hit point and hand situations (hand
    # values, results, all-in) only pick a point inside the hands the chain already has, and
    # are handled by their own pages, so they don't count here.
    narrowing = [step.k for step in chain
                 if step.k not in _SAME_HIT_FILTERS and step.k not in _KEEPS_VIEW_ROWS
                 and step.k not in ('hv', 'result', 'allin')]
    return _VIEW_KIND_OF_STEP.get(narrowing[-1]) if narrowing else None


def _allin_page(chain) -> Category | None:
    """Hero's all-in on the street of the chain's last all-in step."""
    streets = [STREET_NAMES.index(step.street) for step in chain if step.k == 'allin']
    if not streets:
        return None
    return Category(kind=_ALLIN_KIND, side='hero', street=streets[-1], at_start=False)


def category(chain, ctx_of) -> Category:
    """The page context of a filter chain. `ctx_of` is the chain module's spot context for a list of
    steps (it may answer None: no hit point). The page is, first match:

    * the later of the action hit point and a hand value / hand result point in the hand (an equal
      street keeps the action hit: the hand value then filters the hit hands; a Next / Faced step
      after the hand situation keeps the action hit too);
    * a session, table or named-opponent view;
    * hero's all-in;
    * the plain start page (filters only)."""
    if not chain:
        return START
    hit = _action_hit_page(chain, ctx_of)
    point = _latest_hand_point(chain)
    # not checked against Hand2Note's output: chosen, a hand situation later in the hand than the
    # action hit takes the page; an all-in never replaces an action hit (it is that action or the
    # answer to it).
    if point is not None and (hit is None or point.street > hit.street):
        return Category(kind=point.kind, side=point.side, street=point.street, at_start=False)
    if hit is not None:
        return hit
    view = _view_kind(chain)
    if view is not None:
        return Category(kind=view)
    return _allin_page(chain) or START


# ── page views read by the recipe ─────────────────────────────────────────────────────────────────

class _Hit(NamedTuple):
    """The hit point as the recipe reads it: whose page it is, the action the page is about (None:
    several hero action types, the mixed page), the street and the bet level."""
    hero: bool
    action: int | None
    street: int
    level: int | None


class _Page(NamedTuple):
    """The page facts the recipe reads: its kind, its hit point, and whether it is the start."""
    kind: str
    hit: _Hit | None        # None: no hit page (plain page, views, hand situations)
    start_page: bool


class _Request(NamedTuple):
    """The request facts the recipe reads: session type, target, and (tournament requests only;
    None on cash) whether the page keeps whole tournaments."""
    tournament: bool
    player_set: bool
    whole_tournaments: bool | None


# Pages about a point in the hand: they take the page whatever the action types.
_HAND_SITUATION_KINDS = frozenset({_HAND_VALUE_KIND, _ALLIN_KIND})
# Hero's action types read as one action: betting or raising is one aggression, shown on the raise
# page. not checked against Hand2Note's output: chosen.
_HERO_TYPES_AS_ONE = {frozenset({BET, RAISE}): RAISE}


def _hit_of(cat: Category) -> _Hit | None:
    """The hit page the action types at the hit point make, or None for no hit page.

    Two inputs real chains never give follow the pages the previous version gave, not checked
    against Hand2Note's output:
    * a villain hit of several action types has no hit page: the plain page (spot kind "plain"),
      e.g. villain {BET, RAISE} or {FOLD, CALL} preflop;
    * a hit where both sides act (side "mixed") is the hero mixed page whatever its types, e.g.
      mixed {CHECK} or {FOLD, CALL, RAISE} preflop."""
    types = cat.types
    if not types or cat.side == 'start':
        return None
    if cat.side == 'villain':
        if len(types) != 1:
            return None
        (action,) = types
        return _Hit(False, action, cat.street, cat.level)
    if cat.side != 'hero':
        action = None
    elif len(types) == 1:
        (action,) = types
    else:
        action = _HERO_TYPES_AS_ONE.get(types)
    return _Hit(True, action, cat.street, cat.level)


def _page_of(cat: Category) -> _Page:
    hit = None if cat.kind in _HAND_SITUATION_KINDS else _hit_of(cat)
    return _Page(cat.kind, hit, cat.at_start)


def _request_of(cat: Category) -> _Request:
    tournament = cat.session == 'tournament'
    whole_tournaments = cat.scope == _SCOPE_WIRE[True] if tournament else None
    return _Request(tournament, cat.multi, whole_tournaments)


# ── small classifiers ─────────────────────────────────────────────────────────────────────────────

_ACTION_WORD = {FOLD: 'fold', CHECK: 'check', CALL: 'call', BET: 'bet', RAISE: 'raise'}


def spot_kind(cat: Category) -> str:
    """The frontend spot kind of the page: the hit page's kind, else the page kind ("plain" for
    the plain page)."""
    page = _page_of(cat)
    if page.hit is None:
        return 'plain' if page.kind == _PLAIN_KIND else page.kind
    if not page.hit.hero:
        return 'villain'
    if page.hit.action is None:
        return 'hero_mixed'
    return 'hero_' + _ACTION_WORD[page.hit.action]


def is_fold(cat: Category) -> bool:
    """True when the only action type at the hit is hero's or the villains' fold."""
    return cat.side in ('hero', 'villain') and cat.types == frozenset({FOLD})


def is_plain_start_page(cat: Category) -> bool:
    """True for the start page: no hit point, the plain-page stats."""
    return cat.at_start and cat.kind == _PLAIN_KIND


def split_row_is_plain_start_page(cat: Category) -> bool:
    """True when a lower-report row of this page is the plain start page: in a cash session only
    (a tournament session's start page has its own per-tournament lists)."""
    return is_plain_start_page(cat) and cat.session != 'tournament'


def uses_default_stats(cat: Category) -> bool:
    """The start page uses the plain-page stats: `is_plain_start_page` under the older name the
    callers use (views.py)."""
    return is_plain_start_page(cat)


def split_uses_default_stats(cat: Category) -> bool:
    """A lower-report row of the start page uses the plain-page stats:
    `split_row_is_plain_start_page` under the older name the callers use (split.py)."""
    return split_row_is_plain_start_page(cat)


# ── page recipes ──────────────────────────────────────────────────────────────────────────────────

H1, H2, H3, GRID = 'headline1', 'headline2', 'headline3', 'grid'


def _ids(text: str) -> tuple[str, ...]:
    return tuple(text.split())


def _expand(template) -> list[tuple[str, str]]:
    return [(sid, group) for group, text in template for sid in _ids(text)]


# Overview pages compare the same decisions across targets. The first headline
# gives the sample and the result specific to that target (REPORT-COLUMNS.md).
_PREFLOP = 'vpip pfr threebet'
_POSTFLOP = 'ag wwsf wtsd wsd'
_COSTS = 'rake_bb100 rake'
_REWARDS = 'rakeback bonus'
_PLAIN_PAGE = (
    (H1, 'hands bb100 ev_bb100'),
    (H2, _PREFLOP),
    (H3, 'won won_ev'),
    (GRID, f'{_POSTFLOP} won_nsd_bb100 dispersion hands_h ev_h {_COSTS} {_REWARDS}'),
)
_OPPONENT_PAGE = (
    (H1, 'hands won_from_user'),
    (H2, _PREFLOP),
    (H3, _POSTFLOP),
    (GRID, f'bb100 won_nsd_bb100 ev_diff dispersion {_COSTS} {_REWARDS}'),
)

# The tournament list puts performance next to the buy-in. Opening an entry
# adds the tournament count and the player's full preflop profile.
_TOURNAMENT_RATES = 'chipev_t ev_bb100 won_nsd_bb100'
_PER_TOURNAMENT_REPORT = (
    (GRID, f'hands abi {_TOURNAMENT_RATES} threebet {_POSTFLOP} dispersion'),
)
_PER_TOURNAMENT_START = (
    (H1, 'tournaments abi hands'),
    (H2, _PREFLOP),
    (H3, _TOURNAMENT_RATES),
    (GRID, f'{_POSTFLOP} dispersion bonus'),
)

# Separate the amount of play from the pace during active time.
_PACE = 'hands_h avg_tables'
_TIME_PAGE = (
    (H1, 'hands duration'),
    (H2, _PACE),
    (H3, 'won_bb ev_bb100'),
    (GRID, f'won won_ev {_PREFLOP} {_POSTFLOP} {_COSTS}'),
)
_TOURNAMENT_SESSION_PAGE = (
    (H1, 'tournaments duration hands'),
    (H2, _PACE),
    (H3, 'chipev_t ev_bb100'),
    (GRID, f'won ev_diff won_nsd_bb100 {_PREFLOP} {_POSTFLOP}'),
)

# Stats a request drops from the no-hit pages: a lower report has no bonus line, a player set has
# no single session time, a tournament session pays no rake at the table.
_LOWER_REPORT_DROPS = frozenset({'bonus'})
_PLAYER_SET_DROPS = frozenset({'ev_h', 'hands_h'})
_TOURNAMENT_DROPS = frozenset({'rakeback', 'rake', 'rake_bb100'})
# The Tables lower report: each row is one table, so it has no average number of tables.
# not checked against Hand2Note's output.
_TABLES_REPORT_DROPS = frozenset({'avg_tables'})


def _request_drops(request: _Request, report_type: str | None) -> frozenset:
    drops = set()
    if report_type is not None:
        drops |= _LOWER_REPORT_DROPS
    if request.player_set:
        drops |= _PLAYER_SET_DROPS
    if request.tournament:
        drops |= _TOURNAMENT_DROPS
    return frozenset(drops)


def _keep(stats, drops) -> list[tuple[str, str]]:
    return [item for item in stats if item[0] not in drops]


def _plain_frame_page(template, page: _Page, request: _Request,
                      report_type: str | None) -> list[tuple[str, str]]:
    """Plain and opponent pages: in a tournament session, the per-tournament lists for the
    Tournaments lower report and for the start page that shows them; otherwise the frame, plus
    Average Pot once the page is off the start."""
    if request.tournament and report_type == 'tournaments':
        stats = _expand(_PER_TOURNAMENT_REPORT)
    elif request.whole_tournaments and report_type is None and page.start_page:
        stats = _expand(_PER_TOURNAMENT_START)
    else:
        stats = _expand(template)
        if not page.start_page:
            stats.append(('avg_pot', GRID))
    return _keep(stats, _request_drops(request, report_type))


def _time_page(kind: str, request: _Request, report_type: str | None) -> list[tuple[str, str]]:
    """Session and table views (a tournament session view has its own list)."""
    if request.tournament and kind == 'session':
        stats = _expand(_TOURNAMENT_SESSION_PAGE)
    else:
        stats = _expand(_TIME_PAGE)
    drops = _request_drops(request, report_type) - _PLAYER_SET_DROPS
    if report_type == 'tables':
        drops |= _TABLES_REPORT_DROPS
    return _keep(stats, drops)


def _hand_situation_page(kind: str, request: _Request) -> list[tuple[str, str]]:
    """Measure the sample first, then compare actual and adjusted results in like units.

    See docs/specs/REPORT-COLUMNS.md for the different denominators on these pages.
    """
    strength = kind == _HAND_VALUE_KIND
    sample = 'hands opps stat_value' if strength else 'hands won_hand'
    results = 'won won_ev ev_diff'
    if request.tournament and not strength:
        results += ' chipev_t'
    detail = 'wwsf wtsd wsd' if strength else 'wtsd wsd'
    return _expand(((H1, sample), (H2, 'won_bb won_ev_bb'), (H3, results),
                    (GRID, f'dispersion {detail} hits1000')))


# Pages with no hit page, by page kind: (page, request, report type) -> stats.
_NO_HIT_PAGES = {
    _PLAIN_KIND: lambda page, request, rt: _plain_frame_page(_PLAIN_PAGE, page, request, rt),
    'opponent': lambda page, request, rt: _plain_frame_page(_OPPONENT_PAGE, page, request, rt),
    'session': lambda page, request, rt: _time_page('session', request, rt),
    'table': lambda page, request, rt: _time_page('table', request, rt),
    _HAND_VALUE_KIND: lambda page, request, rt: _hand_situation_page(_HAND_VALUE_KIND, request),
    _ALLIN_KIND: lambda page, request, rt: _hand_situation_page(_ALLIN_KIND, request),
}


# Action pages use the same three questions across streets. See REPORT-COLUMNS.md.
_ACTION_SAMPLE = ('hands', 'opps', 'stat_value')
_POT_AND_RESULT = ('avg_pot', 'won_hand', 'ev_bb100')
_RESULT_DETAIL = ('wwsf', 'wtsd', 'wsd', 'dispersion', 'won_ev_bb', 'won', 'won_ev')
COMMON = _POT_AND_RESULT + _RESULT_DETAIL

# Per-hand profits can be compared across actions even when their counts differ.
_COMPARISONS = {
    BET: ('check_profit',),
    CHECK: ('bet_profit',),
    RAISE: ('call_profit',),
    CALL: ('raise_profit',),
    FOLD: ('call_profit', 'raise_profit'),
    None: (),  # Several actions have no single alternative.
}


def _actions(which: str, street: int, *keys: str) -> list[str]:
    """Keep the street explicit on every drill-down and stop at the river."""
    if street > RIVER:
        return []
    return [next_id(which, street, key) for key in keys]


def _hero_followups(hit: _Hit) -> list[str]:
    """Group replies by street, starting with the action that prompted a decision."""
    now = hit.street
    later = now + 1
    versus_raise = _actions('next', now, 'fold_vs_raise', 'call_vs_raise', 'raise_vs_raise')
    if hit.action in (RAISE, BET):
        replies = _actions('faced', now, 'all_fold', 'one_call', 'villain_raise')
        # After a flat call the opener can still face a squeeze. The first
        # continuation alone (Villain Raise) cannot show this branch.
        if now == 0 and hit.level == 2:
            replies.append(next_id('faced', now, 'villain_squeeze'))
        if now == 0 and hit.level == 3:
            replies.append(next_id('faced', now, 'villain_open_4bet'))
        replies.extend(versus_raise)
        replies.extend(_actions('next', later, 'check_vs_call', 'bet_vs_call'))
        if now == 0:
            replies.append('cbet_flop')
        if now <= 1:
            replies.extend(('barrel2_turn', 'barrel3'))
        return replies

    if hit.action in (CALL, CHECK):
        replies = []
        if hit.action == CHECK:
            replies.extend(_actions('faced', now, 'villain_bet', 'villains_check'))
        elif now == 0 and hit.level == 2:
            replies.append(next_id('faced', now, 'villain_squeeze'))
        replies.extend(_actions('faced', later, 'villain_bet', 'villains_check'))
        if hit.action == CALL:
            replies.extend(_actions('next', later, 'fold_vs_bet', 'call_vs_bet', 'raise_vs_bet'))
        replies.extend(_actions('next', later, 'check', 'bet'))
        return replies

    if hit.action is None:
        # Mixed decisions, in increasing order of the aggression faced.
        if now == 0:
            return versus_raise
        return _actions('next', now, 'check', 'bet', 'fold_vs_bet', 'call_vs_bet',
                        'raise_vs_bet') + versus_raise
    return []  # A fold ends the player's decisions.


def _villain_replies(hit: _Hit) -> tuple[list[str], list[str]]:
    """The player's first response choices, then any follow-up on the next street."""
    if hit.action in (BET, RAISE):
        return _actions('next', hit.street, 'fold', 'call', 'raise'), []
    if hit.action in (CALL, CHECK):
        later = _actions('next', hit.street + 1, 'check', 'bet')
        if hit.action == CHECK:
            return _actions('next', hit.street, 'check', 'bet'), later
        return later, []
    return [], []


def _hit_page(hit: _Hit, request: _Request) -> list[tuple[str, str]]:
    """Sample, pot and result, player's decision, then supporting detail."""
    sample = list(_ACTION_SAMPLE)
    context = _POT_AND_RESULT
    if hit.hero:
        if hit.action is None:
            sample.remove('stat_value')
        elif hit.street == 0 and hit.action in (BET, RAISE) and hit.level == 4:
            sample.append('four_bet_range')
        decision = ['ap_bbh', *_COMPARISONS[hit.action]]
        detail = _hero_followups(hit)
        if hit.action == FOLD:
            context = ('avg_pot', 'won_bb', 'bb100')
        else:
            if hit.street > 0:
                detail.append('ap_weak')
            detail.append('ap_vs_user')
        detail.append('ap_bbs')
    else:
        decision, detail = _villain_replies(hit)

    detail.append('hits1000')
    if hit.hero and hit.action == FOLD:
        detail.extend(('dispersion', 'won'))
    else:
        detail.extend(_RESULT_DETAIL)
        if request.tournament:
            detail.append('chipev_t')
    groups = ((H1, sample), (H2, context), (H3, decision), (GRID, detail))
    return [(sid, group) for group, ids in groups for sid in ids]


def _page_recipe(page: _Page, request: _Request, report_type: str | None) -> list[tuple[str, str]]:
    if page.hit is not None:
        return _hit_page(page.hit, request)
    return _NO_HIT_PAGES.get(page.kind, _NO_HIT_PAGES[_PLAIN_KIND])(page, request, report_type)


def recipe(cat: Category, report_type: str | None = None) -> list[tuple[str, str]]:
    """The page recipe: `(stat id, headline group)` in screen order. Hand-value and all-in pages
    show their own recipe; otherwise action types that make a hit page show it, and the page kind
    picks the recipe of a page with no hit page (plain page, session / table / opponent views)."""
    return _page_recipe(_page_of(cat), _request_of(cat), report_type)


def recipe_ids(cat: Category, report_type: str | None = None) -> list[str]:
    """The ids of the page recipe, in order."""
    return [sid for sid, _group in recipe(cat, report_type)]


def split_ids(cat: Category, report_type: str | None = None) -> list[str]:
    """The ids of a lower-report row of this page; on hit pages Hands counts hands with the hit
    (`SPOT_HANDS`)."""
    ids = recipe_ids(cat, report_type)
    if _page_of(cat).hit is not None and ids and ids[0] == 'hands':
        ids[0] = SPOT_HANDS
    return ids


# ── lower-report columns ──────────────────────────────────────────────────────────────────────────

# Hit-page Hands in a lower report that also has plain-page rows: a reserved id no column shows.
_HIT_HANDS_APART = '-hands'

# Mixed rows share the same sample and pot summary. Sort drill-downs last.
# Keep actions in street and caption order even when the first hand changes (§10.3).
_MIXED_COLUMN_ORDER = tuple(dict.fromkeys((
    *_ACTION_SAMPLE, *_POT_AND_RESULT, 'ap_bbh', *ALT_PROFITS, 'ap_weak', 'ap_vs_user',
    'ap_bbs', 'hits1000', *_RESULT_DETAIL, 'chipev_t', *REGISTRY,
    *(next_id(which, street, key) for street in range(RIVER + 1)
      for which, captions in _CAPTIONS_BY_WHICH.items() for key in captions),
)))


def split_columns(rows: list[tuple[list[str], bool]]) -> tuple[list[str], list[set[str]]]:
    """Keep a single recipe's order. For different recipes, show the ids shared by all non-fold
    rows in a fixed order. All-fold reports keep the union. Each row fills only its own ids.
    Hit-page Hands share the Hands column only when every row is a hit page."""
    if not rows:
        return [], []
    all_hit_pages = all(SPOT_HANDS in ids for ids, _fold in rows)
    hit_hands = 'hands' if all_hit_pages else _HIT_HANDS_APART

    def read(sid: str) -> str:
        return hit_hands if sid == SPOT_HANDS else sid

    ordered = [[read(sid) for sid in ids] for ids, _fold in rows]
    built = [set(ids) for ids in ordered]
    if all(ids == ordered[0] for ids in ordered):
        return list(dict.fromkeys(ordered[0])), built

    deciding = [b for b, (_ids_, fold) in zip(built, rows) if not fold]
    present = set.intersection(*deciding) if deciding else set.union(*built)
    columns = [sid for sid in _MIXED_COLUMN_ORDER if sid in present]
    columns.extend(sorted(present.difference(columns)))
    return columns, built


def summary_columns(cols: list[str], built: list[set[str]]) -> list[str]:
    """The columns every row has, in column order (the summary line)."""
    return [c for c in cols if all(c in b for b in built)]
