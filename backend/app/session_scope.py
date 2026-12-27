"""Which hands a screen reads: the session type it reports on (cash or tournament).

Hand2Note shows every report for one session type (cash / tournament) and never mixes the
two in one report. Mimir Poker stores
tournament hands of GGPoker, PokerStars, 888poker, Winamax and partypoker
(hands.session_type =
'tournament', hand_players.is_tournament).

The Hand2Note screens (General, Reports, Sessions, Statistics, graphs, hand lists, the player
dialog) report on one session type, picked by the user (Cash / Tournament, contract:
frontend/src/lib/players/types.ts `SessionType`) and carried by the report target
(`app.targets.Target.session`): they filter with `hp_scope` / `hands_scope` (or the target's
own `hp_scope`). A request without `session_type` is cash, so every older caller and the
parity suites are unchanged.

Mimir Poker's own Extras (Stats, Compare, Cash Drop, Population, the Extras player pages) and
player classification stay cash-only (`HP_CASH` / `H_CASH`). Hero detection counts every hand
(app/heroes.py: a tournament-only account is still the hero's). A writer, a delete
or a workspace-wide count that means every hand is listed in tests/test_session_scope.py
instead (the ratchet over app/).
"""

from __future__ import annotations

SESSION_CASH = "cash"
SESSION_TOURNAMENT = "tournament"
SESSION_TYPES = (SESSION_CASH, SESSION_TOURNAMENT)


# NULL counts as cash: rows written before the columns existed, and rows inserted without them
# (the table rebuilds of old migrations dropped the column defaults, app/db.py).


def hp_cash(alias: str = "hp") -> str:
    """SQL predicate: the hand_players row `alias` is of a cash hand."""
    return f"{alias}.is_tournament IS NOT TRUE"


def hands_cash(alias: str = "h") -> str:
    """SQL predicate: the hands row `alias` is a cash hand."""
    return f"{alias}.session_type IS DISTINCT FROM 'tournament'"


# Ready-made forms for SQL written as plain strings
HP_CASH = hp_cash()
H_CASH = hands_cash()


def check_session(session: str | None) -> str:
    """A request's session type: None = cash; anything but 'cash' / 'tournament' raises
    ValueError (the endpoints answer 422)."""
    if session is None:
        return SESSION_CASH
    if session not in SESSION_TYPES:
        raise ValueError(f"unknown session type {session!r}")
    return session


def hp_scope(session: str = SESSION_CASH, alias: str = "hp") -> str:
    """SQL predicate: the hand_players row `alias` is of a hand of `session`."""
    if session == SESSION_TOURNAMENT:
        return f"{alias}.is_tournament IS TRUE"
    return hp_cash(alias)


def hands_scope(session: str = SESSION_CASH, alias: str = "h") -> str:
    """SQL predicate: the hands row `alias` is a hand of `session`."""
    if session == SESSION_TOURNAMENT:
        return f"{alias}.session_type = 'tournament'"
    return hands_cash(alias)


def session_query(session_type: str | None):
    """The session type of a request (None = cash); 422 on an unknown value."""
    try:
        return check_session(session_type)
    except ValueError as e:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=str(e)) from e
