"""Translate a scoped decisions row into a public frame and a desktop replay.

Model-facing frames stop at the decision. Inline views get a separate anonymous
timeline, truncated on the server for quizzes.
"""
from typing import NamedTuple

from app.db import get_read_cursor
from app.h2n.sequence import STREET_NAMES
from app.session_scope import hands_scope, hp_scope

from .decisions import ACTIONS_TYPES, action_rows
from .errors import Denied

_MOVES = {'fold', 'check', 'call', 'bet', 'raise'}


class _Seat(NamedTuple):
    player_id: int
    username: str
    seat: int
    position: str
    stack: float
    card1: str | None
    card2: str | None
    won_bb: float
    blob: bytes | None
    hero: bool


def project(scope, request, *, desktop=False, reveal=False):
    db = get_read_cursor()
    workspace = scope['workspace_id']
    game = scope['session_type']
    args = [workspace, request.hand_id]
    row = db.execute(f"""
        SELECT h.site_id, h.raw_text, h.stakes, h.bb_amount, h.cash_drop_received,
               h.table_size, h.rit_boards, h.is_cashout
        FROM hands h WHERE h.workspace_id=? AND h.id=? AND {hands_scope(game)}
    """, args).fetchone()
    if not row or not row[1] or not row[3]:
        raise Denied('replay_unavailable')
    site, raw, stakes, bb, drop, size, runs, cashout = row
    records = db.execute(f"""
        SELECT hp.player_id, p.username, hp.seat, hp.position, hp.stack_bb,
               hp.card1, hp.card2, hp.won_bb, hp.h2n_seq, EXISTS (
                  SELECT 1 FROM hero_accounts a JOIN workspaces w ON a.workspace_id=w.id
                  WHERE a.workspace_id=hp.workspace_id AND a.username=p.username AND a.site_id=p.site_id
                  AND (a.source='manual' OR w.hero_auto_detect))
        FROM hand_players hp JOIN players p ON hp.player_id=p.id
        WHERE hp.workspace_id=? AND hp.hand_id=? AND {hp_scope(game)} ORDER BY hp.seat
    """, args).fetchall()
    seats = [_Seat(*record) for record in records]
    ids = {s.username: s.player_id for s in seats}
    by_id = {s.player_id: s for s in seats}
    blob = next((s.blob for s in seats if s.blob), None)
    try:
        events = [dict(zip(ACTIONS_TYPES, event, strict=True))
                  for event in action_rows(request.hand_id, raw, ids, site, blob)]
    except (KeyError, TypeError, ValueError, IndexError, ArithmeticError, AttributeError):
        raise Denied('replay_unavailable') from None
    target = next((e for e in events if e['action'] in _MOVES and
                   (request.before_action is None or request.before_action == e['action_index'])), None)
    if not target:
        raise Denied('invalid_decision')
    actor = by_id[target['player_id']]
    quiz = request.mode == 'quiz'
    if quiz and (not actor.hero or not actor.card1 or not actor.card2):
        raise Denied('invalid_decision')
    hero = actor if actor.hero else next((s for s in seats if s.hero), None)
    prefix = events[:target['action_index'] - 1]
    street = target['street']
    full = (desktop or request.surface == 'inline') and (not quiz or reveal)
    boards = {1: dict(flop=[], turn=[], river=[])}
    for st, card, number in db.execute("""
            SELECT street, card, board_number FROM board_cards
            WHERE workspace_id=? AND hand_id=? ORDER BY board_number, card_order
    """, args).fetchall():
        if full or (number == 1 and STREET_NAMES.index(st) <= STREET_NAMES.index(street)):
            boards.setdefault(number, dict(flop=[], turn=[], river=[]))[st].append(card)
    board = boards.pop(1)
    if any(len(board[s]) != (3 if s == 'flop' else 1)
           for s in STREET_NAMES[1:STREET_NAMES.index(street) + 1]):
        raise Denied('replay_unavailable')
    if not desktop:
        frame = dict(
            mode=request.mode, surface=request.surface, street=street, position=actor.position,
            pot_bb=target['pot_before_bb'], to_call_bb=target['facing_amount_bb'],
            effective_stack_bb=target['effective_stack_bb'],
            cards=[hero.card1, hero.card2] if hero and hero.card1 and hero.card2 else [],
            hero_position=hero.position if hero else None,
            board=[card for s in STREET_NAMES[1:STREET_NAMES.index(street) + 1] for card in board[s]],
            history=[dict(street=e['street'], position=by_id[e['player_id']].position,
                          action=e['action'], amount_bb=e['amount_bb'], all_in=bool(e['is_all_in']))
                     for e in prefix],
        )

        if request.surface != 'inline':
            return frame
    # Pseudonyms are unique even when multiple players share a position label.
    players = [dict(seat=s.seat, username=f'Seat {s.seat}', position=s.position, stack_bb=float(s.stack),
                    card1=s.card1 if full or s is hero else None, card2=s.card2 if full or s is hero else None,
                    won_bb=float(s.won_bb or 0) if full else 0, player_type='UNK', is_hero=s is hero)
               for s in seats]
    actions = []
    for e in events if full else prefix:
        seat = by_id[e['player_id']]
        actions.append(dict(street=e['street'], player=f'Seat {seat.seat}', position=seat.position,
                            action=e['action'], amount_bb=e['amount_bb'],
                            is_all_in=bool(e['is_all_in']), is_hero=seat is hero))
    # The table creates a step for each voluntary action and each new street.
    # Posts and refunds have an action_index but never create their own step.
    step = sum(e['action'] in _MOVES for e in prefix) + STREET_NAMES.index(street)
    hand = dict(id=request.hand_id, stakes=stakes, bb_amount=float(bb), table_size=size,
                cash_drop_bb=float((drop or 0)/bb), board=board, players=players, actions=actions,
                rit_boards=runs if full else 1, extra_boards=list(boards.values()),
                is_cashout=bool(cashout) if full else False, played_at='', raw_text=None,
                table_name=None, marked=False, tags=[], note=None)
    timeline = dict(hand=hand, step=step, quiz=not full, position=actor.position,
                to_call_bb=target['facing_amount_bb'], effective_stack_bb=target['effective_stack_bb'])
    if desktop:
        return timeline
    hand['id'] = ''
    return {**frame, '_inline': timeline}
