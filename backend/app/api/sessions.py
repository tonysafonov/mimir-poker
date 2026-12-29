"""Sessions list (contract: frontend/src/lib/sessions/types.ts).

    GET /api/sessions?workspace_id=&player_id=|alias_id=&date_from=&date_to= -> SessionsResponse
    GET /api/sessions/live?workspace_id=&player_id=|alias_id=&date_from=&date_to= -> SessionsLive

Sessions are built over all of the player's hands (app/sessions_h2n.py); for an alias
(`alias_id`, app/targets.py) over the hands of all its accounts in the workspace in one
timeline, on one clock (every room's times converted to local time: app/sessions_h2n.py
"Clock"). The date range
(ISO dates = inclusive local days; with a time part, exact times) only picks the listed sessions (any hand in range) and
what a row's Hands / Won count; Duration is always the whole session. A session page is a
Reports chain starting with the row's `filter` step (POST /api/reports/* with
`recipe: 'session'`, GET /api/hands, GET /api/reports/graph), which ignores the date range.

`session_type` (cash, the default | tournament, app/session_scope.py): the sessions of that
session type's hands only (Hand2Note lists sessions per session type). A tournament
response carries Won / Won EV in chips and per row Tournaments (each tournament id once) and
ChipEV/T (chips won EV / tournaments); both are null on cash rows.
"""

from __future__ import annotations

import datetime as _dt
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.app_settings import get_app_settings
from app.cash_currency import single_currency
from app.date_filters import bound_sql, played_at_filter
from app.db import get_read_cursor
from app.heroes import resolve_hero
from app import sessions_h2n as sh
from app.stats_engine import ResultCache
from app.session_scope import session_query
from app.targets import Target, alias_ref, as_target

router = APIRouter()

# build_sessions() rows by (workspace, player, max break, date range, day start), until the
# hand data changes. Liveness and captions depend on the clock and are computed per request.
_SESSIONS_CACHE = ResultCache("sessions.list", capacity=32)


def _player(db, workspace_id: int, player_id: int | None,
            alias_id: int | None = None, session: str = "cash", player_ids=None
            ) -> tuple[Target, dict | None] | None:
    """(target, echoed player) of a request: an alias (`alias_id`, 404 "Alias not found"),
    a multi-select (`player_ids`), a player (404 "Player not found") or the active hero; None
    without one. The echoed player is None for an alias or a multi-select (the response echoes
    it as `alias`). Hand2Note's Sessions dialog offers no multi-select; our modern layout's
    shared filter can carry one, so the endpoint takes it (one timeline, as for an alias)."""
    if player_id is None and alias_id is None and not player_ids:
        ref = resolve_hero(db, workspace_id)
        if ref is None:
            return None
        return Target.player(ref.player_id, session), {
            "id": ref.player_id, "username": ref.username, "site": ref.site_code}
    target = as_target(db, workspace_id, player_id, alias_id, session, player_ids)
    if target.is_alias:
        return target, None
    row = db.execute(
        "SELECT p.id, p.username, s.code FROM players p JOIN sites s ON s.id = p.site_id "
        "WHERE p.id = ?", [player_id]).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Player not found")
    return target, {"id": int(row[0]), "username": row[1], "site": row[2]}


def _chipev_t(won_ev: float, tournaments: int) -> float | None:
    """The ChipEV/T stat as Hand2Note shows it: chips won EV / tournament count."""
    return won_ev / tournaments if tournaments else None


def _row(s: sh.SessionRow, now: _dt.datetime, max_break_s: int,
         tournament: bool = False) -> dict:
    return {
        "id": s.id,
        "number": s.number,
        "start": sh.iso(s.start),
        "last_hand_at": sh.iso(s.last_start),
        "end": sh.iso(s.end),
        "duration_s": s.duration_s,
        "is_live": sh.is_live(s.end, now, max_break_s),
        "hands": s.hands,
        **({} if tournament else {"currency": s.currency}),
        "won": s.won,
        "won_ev": s.won_ev,
        "won_bb": s.won_bb,
        "won_ev_bb": s.won_ev_bb,
        "tournaments": s.tournaments if tournament else None,
        "chipev_t": _chipev_t(s.won_ev, s.tournaments) if tournament else None,
        "filter": {"k": "session", "start": sh.iso(s.start), "end": sh.iso(s.last_start),
                   "label": sh.caption(s.start, now=now)},
    }


def _all_sessions(db, workspace_id: int, target: Target, settings: dict,
                  date_from=None, date_to=None) -> list[sh.SessionRow]:
    """Sessions of the target, cached by its player set (`Target` hashes by its ids)."""
    max_break_s = int(settings["session_max_break_minutes"]) * 60
    day_start = int(settings["day_start_hour"])
    return _SESSIONS_CACHE.get_or_compute(
        db, (workspace_id, target, max_break_s, date_from, date_to, day_start),
        lambda: sh.build_sessions(db, workspace_id, target, max_break_s, date_from,
                                  date_to, day_start),
    )


def last_session_range(db, workspace_id: int, target) -> tuple[str, str] | None:
    """The target's (player id or `Target`) latest session as (first hand start, last hand
    start), ISO: the bounds of the "Last Session" date preset (the same range as a session
    row's `filter`). None without hands."""
    if not isinstance(target, Target):
        target = Target.player(target)
    rows = _all_sessions(db, workspace_id, target, get_app_settings(db))
    if not rows:
        return None
    last = max(rows, key=lambda r: r.start)
    return sh.iso(last.start), sh.iso(last.last_start)


def _validate_range(date_from, date_to, settings):
    try:
        played_at_filter(str(date_from) if date_from else None, str(date_to) if date_to else None,
                         settings["day_start_hour"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"invalid date range: {e}") from e


def list_sessions(db, workspace_id: int, player_id: int | None = None,
                  date_from: _dt.date | str | None = None, date_to: _dt.date | str | None = None,
                  now: _dt.datetime | None = None, alias_id: int | None = None,
                  session: str = "cash", player_ids=None) -> dict:
    settings = get_app_settings(db)
    _validate_range(date_from, date_to, settings)
    max_break_s = int(settings["session_max_break_minutes"]) * 60
    tour = session != "cash"
    out = {"player": None, "alias": None, "sessions": [], "summary": None,
           "max_break_minutes": int(settings["session_max_break_minutes"]),
           "session_type": session}
    found = _player(db, workspace_id, player_id, alias_id, session, player_ids)
    if found is None:
        return out
    target, player = found
    rows = _all_sessions(db, workspace_id, target, settings, date_from, date_to)
    if not rows:
        return out  # no hands: player and alias null (contract)
    out["player"] = player
    out["alias"] = alias_ref(db, target)
    # local naive clock, the same clock as hands.played_at (see app/sessions_h2n.py)
    now = now or _dt.datetime.now()
    ranged = date_from is not None or date_to is not None
    listed = [r for r in rows if r.hands > 0 or not ranged]
    listed.sort(key=lambda r: r.start, reverse=True)
    out["sessions"] = [_row(r, now, max_break_s, tour) for r in listed]
    if len(listed) > 1:
        # a tournament played over two sessions counts once in the summary (distinct ids)
        n_tour = (_tournaments_listed(db, workspace_id, target, listed, settings, date_from,
                                      date_to) if tour else None)
        currency = single_currency(r.currency for r in listed)
        out["summary"] = {
            **({} if tour else {"currency": currency}),
            "tournaments": n_tour,
            "chipev_t": (_chipev_t(sum(r.won_ev for r in listed), n_tour) if tour else None),
            "hands": sum(r.hands for r in listed),
            "duration_s": sum(r.duration_s for r in listed),
            "won": sum(r.won for r in listed) if tour or currency else None,
            "won_ev": sum(r.won_ev for r in listed) if tour or currency else None,
            "won_bb": sum(r.won_bb for r in listed),
            "won_ev_bb": sum(r.won_ev_bb for r in listed),
        }
    return out


_LIVE_BASE = ("FROM hand_players hp JOIN hands h ON hp.hand_id = h.id "
              "AND hp.workspace_id = h.workspace_id "
              "WHERE {player} AND h.workspace_id = ? AND {scope} "
              "AND COALESCE(hp.h2n_valid, TRUE) AND h.played_at IS NOT NULL")


def _tournaments_listed(db, workspace_id: int, target: Target, listed, settings: dict,
                        date_from=None, date_to=None) -> int:
    """Distinct tournaments of the listed sessions' in-range hands. Hand2Note's summary row
    combines the rows' stats; read as one report over the listed hands (a guess: not checked
    against Hand2Note how the summary row adds the tournament count), where a tournament counts once
    (as Hand2Note counts it), also when it spans two sessions."""
    spans = " OR ".join("h.played_at BETWEEN ? AND ?" for _ in listed)
    params: list = [target.param, workspace_id]
    for r in listed:
        params += [r.start, r.last_start]
    cond = ""
    for kind, value in (("from", date_from), ("to", date_to)):
        if value is not None:
            frag, val = bound_sql(kind, value if isinstance(value, str) else value.isoformat(),
                                  int(settings["day_start_hour"]))
            cond += f" AND {frag}"
            params.append(val)
    base = _LIVE_BASE.format(player=target.pred("hp.player_id"), scope=target.hp_scope("hp"))
    return int(db.execute(f"SELECT COUNT(DISTINCT h.tournament_id) {base} AND ({spans}){cond}",
                          params).fetchone()[0])


_LIVE_WINDOW = _dt.timedelta(hours=24)


def live_session(db, workspace_id: int, now: _dt.datetime | None = None,
                 player_id: int | None = None, date_from: str | None = None,
                 date_to: str | None = None, alias_id: int | None = None,
                 session: str = "cash", player_ids=None) -> dict:
    """Whether the Sessions dashboard has a live session (the rail badge: Hand2Note lights
    it when any session of the Sessions dashboard is live, i.e. of the
    player picked there, listed under its date filter). `player_id`: that player (default the
    hero; an unknown id is not live) or alias (`alias_id`: its accounts' hands of every room
    in one timeline, an unknown alias is not live); the date range: a live session counts
    only when it is listed (a hand in range).

    Same answer as the full sessions build, reading only the recent hands: only the newest
    session can be live; the latest hand decides liveness; the session start is found by
    walking back over a 24 h window, doubled while the window's earliest hand still belongs to
    the last session."""
    settings = get_app_settings(db)
    _validate_range(date_from, date_to, settings)
    out = {"live": False, "session_id": None, "start": None}
    # A player gone from the database (workspace clear, restore) is not live: the rail polls the
    # stored Sessions player from every screen, and only the Sessions page clears a stale one
    try:
        found = _player(db, workspace_id, player_id, alias_id, session, player_ids)
    except HTTPException:
        return out
    if found is None:
        return out
    target = found[0]
    max_break_s = int(settings["session_max_break_minutes"]) * 60
    now = now or _dt.datetime.now()
    args = [target.param, workspace_id]
    base = _LIVE_BASE.format(player=target.pred("hp.player_id"), scope=target.hp_scope("hp"))
    latest = db.execute(f"SELECT MAX(h.played_at) {base}", args).fetchone()[0]
    if latest is None:
        return out
    end = latest + _dt.timedelta(seconds=sh.HAND_SECONDS)
    if not sh.is_live(end, now, max_break_s):
        return out
    earliest = db.execute(f"SELECT MIN(h.played_at) {base}", args).fetchone()[0]
    span = _LIVE_WINDOW
    while True:
        lo = latest - span
        # one row per hand (an alias's two accounts in one hand: the same hand once)
        rows = db.execute(f"SELECT DISTINCT h.id, h.played_at {base} AND h.played_at >= ?",
                          [*args, lo]).fetchall()
        sessions = sh.split_sessions(rows, max_break_s)
        last = sessions[-1]
        first_start = min(r[1] for r in rows)
        if last.start > first_start or lo <= earliest:
            break
        span *= 2
    if not sh.is_live(last.end, now, max_break_s):
        return out
    if date_from is not None or date_to is not None:
        cond, params = [], []
        for kind, value in (("from", date_from), ("to", date_to)):
            if value is not None:
                frag, val = bound_sql(kind, value, int(settings["day_start_hour"]))
                cond.append(frag)
                params.append(val)
        listed = db.execute(
            f"SELECT COUNT(*) {base} AND h.played_at BETWEEN ? AND ? AND "
            + " AND ".join(cond), [*args, last.start, last.last_start, *params]).fetchone()[0]
        if not listed:
            return out
    out.update(live=True, session_id=sh.session_id(last.start), start=sh.iso(last.start))
    return out


@router.get("/sessions")
def get_sessions(workspace_id: int = Query(1), player_id: Optional[int] = Query(None),
                 date_from: Optional[str] = Query(None),
                 date_to: Optional[str] = Query(None),
                 alias_id: Optional[int] = Query(None, description="Report on this alias "
                                                 "(all its players in the workspace)"),
                 session_type: Optional[str] = Query(None, description="cash (default) | "
                                                     "tournament"),
                 player_ids: Optional[str] = Query(None, description="An unnamed multi-select "
                                                   "of players (comma-separated ids)")) -> dict:
    session = session_query(session_type)
    return list_sessions(get_read_cursor(), workspace_id, player_id, date_from, date_to,
                         alias_id=alias_id, session=session, player_ids=player_ids)


@router.get("/sessions/live")
def get_sessions_live(workspace_id: int = Query(1), player_id: Optional[int] = Query(None),
                      date_from: Optional[str] = Query(None),
                      date_to: Optional[str] = Query(None),
                      alias_id: Optional[int] = Query(None),
                      session_type: Optional[str] = Query(None),
                      player_ids: Optional[str] = Query(None)) -> dict:
    session = session_query(session_type)
    return live_session(get_read_cursor(), workspace_id, player_id=player_id,
                        date_from=date_from, date_to=date_to, alias_id=alias_id,
                        session=session, player_ids=player_ids)


__all__ = ["router", "list_sessions", "live_session"]
