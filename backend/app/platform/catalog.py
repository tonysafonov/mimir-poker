"""Public columns are an explicit allowlist shared by describe and the snapshot reader."""
from app.hand_value import STREET_CATEGORIES

from .contracts import MAX_BYTES, MAX_ROWS, TIMEOUT_MS
from .decisions import ACTIONS_COLUMNS, ACTIONS_TYPES, DECISIONS_COLUMNS
from .errors import Denied

HANDS = {
    'id': 'Room hand ID, unique in the approved database. Join hand_id on other tables.',
    'site_id': 'Poker room. Join sites.id.',
    'session_type': 'Approved cash or tournament game type.',
    'played_at': 'Hand start in Mimir local time. Use id for stable ordering of ties.',
    'played_at_utc': 'UTC hand start, without a timezone suffix.',
    'game_type': 'Game and betting structure.',
    'game_mode': 'Room-specific game variant.',
    'stakes': 'Limit label. Group money by site and currency, never add amounts in different currencies.',
    'sb_amount': 'Small blind in cash units or tournament chips.',
    'bb_amount': 'Main blind used as one bb, in cash units or tournament chips.',
    'limit_bb': 'Table big blind printed in the stakes. May differ from the main blind.',
    'table_size': 'Table capacity. Count hand_players for the actual number of seats dealt in.',
    'button_seat': 'Dealer seat number.',
    'cash_drop_received': 'Cash drop added by the room, in cash units.',
    'rit_boards': 'Number of runouts, including the primary board.',
    'is_cashout': 'Hand included a cash-out.',
    'forced_ante_all_in': 'Forced ante all-in hand.',
    'tournament_id': 'Join tournaments by site_id and tournament_id. NULL for cash.',
    'tournament_level': 'Tournament level when known.',
    'ante': 'Ante in chips when printed.',
}

SEATS = {
    'hand_id': 'Join hands.id.',
    'player_id': 'Join players.id. One row per hand and player.',
    'seat': 'Seat number at the table.',
    'position': 'Starting position as recorded for this hand.',
    'h2n_pos': 'Report position bucket. Heads-up button is SB.',
    'stack': 'Starting stack in cash units or tournament chips.',
    'stack_bb': 'Starting stack in main blinds.',
    'card1': 'First hole card, e.g. Ah. NULL if unknown. Revealed cards may be known only later.',
    'card2': 'Second hole card. NULL if unknown.',
    'won': 'Net result in cash units. For tournaments use won_chips.',
    'won_bb': 'Net result in main blinds. For bb/100 use 100 * sum(won_bb) / count(*) for one player.',
    'all_in_ev_bb': 'All-in adjusted net result in bb. Equals won_bb for hands without an adjustment.',
    'rake': 'Attributed rake in cash units.',
    'rake_bb': 'Attributed rake in main blinds.',
    'jackpot': 'Attributed jackpot fee in cash units.',
    'jackpot_bb': 'Attributed jackpot fee in main blinds.',
    'won_chips': 'Tournament net chip result. NULL for cash.',
    'won_ev_chips': 'Tournament all-in adjusted chip result.',
    't_place': 'Tournament finishing position if stated by this hand.',
    't_won': 'Tournament prize stated in the hand, in buy-in currency.',
    't_bounty_won': 'Bounty in buy-in currency stated by this hand.',
    't_rebuy': 'Rebuy in buy-in currency stated by this hand.',
    't_addon': 'Add-on in buy-in currency stated by this hand.',
    'pot_type': 'Final preflop formation: limped, SRP, 3BP, 4BP or 5BP.',
    'is_multiway': 'At least three players reached the flop.',
    'postflop_ip': 'In position postflop, when known.',
    'vpip': 'Voluntarily put money in preflop. Basic seat flag per dealt hand.',
    'pfr': 'Raised preflop. Basic seat flag per dealt hand.',
    'limp': 'Limped preflop.',
    'limp_fold': 'Folded after limping.',
    'faced_steal': 'Faced a late-position steal.',
    'faced_squeeze': 'Faced a squeeze.',
    'went_to_showdown': 'Reached showdown. Stats WTSD requires a legal flop action. A dealt board alone does not qualify.',
    'won_at_showdown': 'Won at showdown. Count non-NULL values as opportunities.',
    'is_winner': 'Showdown winner, or still in when the hand ended without showdown.',
    'h2n_valid': 'Valid for Mimir report calculations. Basic seat flags may use different rules.',
}
for flag, label in {
    'open_raise': 'Open raise', 'call_open_raise': 'Call an open raise',
    'three_bet': 'Three-bet', 'four_bet': 'Four-bet', 'five_bet': 'Five-bet',
    'squeeze': 'Squeeze', 'iso_raise': 'Isolation raise', 'bb_defense': 'Big blind defense',
    'steal_attempted': 'Steal attempt',
}.items():
    opp = 'steal_opp' if flag == 'steal_attempted' else flag + '_opp'
    SEATS[flag] = f'{label}. Use only rows where {opp} is true.'
    SEATS[opp] = f'Opportunity for {flag}. Count true rows as denominator.'
for flag in ('fold_to_steal', 'call_steal', 'three_bet_vs_steal'):
    SEATS[flag] = flag.replace('_', ' ').capitalize() + '. Count true hits over all seats with faced_steal=true.'
for flag in ('fold_to_3bet', 'fold_to_4bet', 'fold_to_squeeze'):
    SEATS[flag] = flag.replace('_', ' ').capitalize() + '. Count non-NULL rows as opportunities.'
for street, categories in STREET_CATEGORIES.items():
    SEATS['saw_' + street] = f'Saw the {street}.'
    SEATS['hv_' + street] = 'First board category, NULL unknown, -1 other. ' + ', '.join(
        f'{i} {category.key}' for i, category in enumerate(categories))
    for kind in ('bets', 'raises', 'calls', 'folds', 'checks'):
        SEATS[f'{street}_{kind}'] = f'Number of {kind} on the {street}.'
    for kind in ('cbet', 'donk_bet'):
        key = f'{kind}_{street}'
        SEATS[key] = f'{kind} on the {street}. Use only rows where {key}_opp is true.'
        SEATS[key + '_opp'] = f'Opportunity for {key}. Count true rows as denominator.'
    SEATS['fold_to_cbet_' + street] = f'Fold to {street} continuation bet. Count non-NULL rows as opportunities.'
for street in ('preflop', 'flop', 'turn', 'river'):
    SEATS['line_' + street] = 'Player count + actions through fold or street end. Actor uppercase, opponents lowercase.'

_TOURNAMENT_KEY = {'site_id': 'Poker room. Join sites.id.', 'tournament_id': 'Tournament ID within this site.'}
_TOURNAMENTS = {
    **_TOURNAMENT_KEY, 'name': 'Room tournament title.', 'buy_in': 'Full entry price including rake and bounty.',
    'currency': 'Buy-in currency.', 'is_knockout': 'Knockout format.', 'speed': 'Tournament speed.',
    'is_spin': 'Spin format.', 'is_freeroll': 'Freeroll.', 'is_shootout': 'Shootout.',
    'first_hand_at': 'First recorded hand in local time.', 'last_hand_at': 'Last recorded hand in local time.',
    'rake': 'Entry fee portion in buy-in currency.', 'knockout_bounty': 'Bounty portion of the price.',
    'spin_multiplier': 'Spin multiplier. Zero when unknown.',
}
_SUMMARIES = {
    **_TOURNAMENT_KEY, 'currency': 'Buy-in currency.', 'buy_in': 'Entry including bounty, excluding rake.',
    'rake': 'Fee in buy-in currency.', 'knockout_bounty': 'Bounty portion of buy-in.',
    'total_players': 'Entrants reported in summary.', 'prize_pool': 'Total prize pool in buy-in currency.',
    'started_at_utc': 'Tournament start in UTC.', 'finished_at_utc': 'Tournament end in UTC.',
    'rebuy_price': 'One rebuy in buy-in currency.', 'addon_price': 'One add-on in buy-in currency.',
}
_RESULTS = {
    **_TOURNAMENT_KEY, 'username': 'Name as shown by the room. Join players by site_id and username if present.',
    'place': 'Finishing position. Zero when unknown.', 'won': 'Reported prize in buy-in currency.',
    'bounty_won': 'Reported bounties in buy-in currency. NULL if unavailable.',
    'reentries': 'Re-entries.', 'reentries_stated': 'Whether a re-entry count was explicitly printed.',
    'rebuy': 'Rebuy expense in buy-in currency.', 'addon': 'Add-on expense in buy-in currency.',
    'addons': 'Number of add-ons.', 'rebuys': 'Number of rebuys.', 'bounty_count': 'Knockouts reported.',
}

_HAND = 'hand_id = hands.id'
_PLAYER = 'player_id = players.id'
_SITE = 'site_id = sites.id'
_EVENT = 'site_id, tournament_id = tournament_summaries.site_id, tournament_summaries.tournament_id'
TABLES = {
    'hands': ('One row per hand in this game type. All bb values use bb_amount.', [_SITE], HANDS),
    'players': ('Only players seated in this sample. Filter is_hero for hero accounts.', [_SITE], {
        'id': 'Player ID for this room account.', 'site_id': 'Poker room.', 'username': 'Room screen name.',
        'is_hero': 'An enabled hero account in this database, including manual accounts.',
    }),
    'sites': ('Poker room directory.', ['id = hands.site_id'], {
        'id': 'Room ID.', 'name': 'Room name.', 'code': 'Room code.',
    }),
    'hand_players': ('One seat per hand. Compute rates on eligible seats before joining actions. '
                     'Stored seat flags can differ from the report matcher.', [_HAND, _PLAYER], SEATS),
    'board_cards': ('One exposed card per runout. Order by street then card_order.', [_HAND], {
        'hand_id': 'Join hands.id.', 'board_number': 'Primary board is 1.',
        'street': 'flop, turn, river in that order.', 'card': 'Rank and suit, e.g. Ac.',
        'card_order': 'Deal order within street.',
    }),
    'actions': ('Replay events including posts and returns. Order by action_index within each hand. '
                'Hands that cannot be replayed have no events.', [_HAND, _PLAYER], ACTIONS_COLUMNS),
    'decisions': ('One voluntary action per actor and decision point, including folds and checks. '
                  'Use count(DISTINCT hand_id) for hands. Requires a replayable hand.',
                  [_HAND, _PLAYER, 'hand_id, action_index = actions.hand_id, actions.action_index'], DECISIONS_COLUMNS),
}
TOURNAMENTS = {
    'tournaments': ('Tournament headers from hands. One row per site and tournament.', [_SITE, _EVENT], _TOURNAMENTS),
    'tournament_summaries': ('One imported summary per tournament, even without hands.', [_SITE], _SUMMARIES),
    'tournament_results': ('One summary result per listed player. Coverage depends on room.', [_SITE, _EVENT], _RESULTS),
}


def catalog(session_type):
    return TABLES | TOURNAMENTS if session_type == 'tournament' else TABLES


def describe(db, session, table, sources):
    tables = catalog(session)
    if table is not None and table not in tables:
        raise Denied('unknown_table')
    entries = []
    for name, (description, joins, fields) in tables.items():
        if table and name != table:
            continue
        columns = []
        if table:
            if name in ('actions', 'decisions'):
                types = ACTIONS_TYPES | {
                    'is_hero': 'BOOLEAN', 'site_id': 'INTEGER', 'played_at': 'TIMESTAMP', 'spr': 'DOUBLE',
                    'went_to_showdown': 'BOOLEAN', 'cards_known': 'BOOLEAN',
                }
            else:
                sql, args = sources[name]
                types = {k: str(t) for k, t, *_ in db.execute(sql + ' LIMIT 0', args).description}
            columns = [dict(name=key, type=types.get(key, 'VARCHAR'), description=text)
                       for key, text in fields.items()]
        entries.append(dict(name=name, description=description, joins=joins, columns=columns))
    return dict(session_type=session, tables=entries,
                limits=dict(rows=MAX_ROWS, bytes=MAX_BYTES, timeout_ms=TIMEOUT_MS))
