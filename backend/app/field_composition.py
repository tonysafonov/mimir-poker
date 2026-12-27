"""Who sits with the target, over time (docs/specs/FIELD.md §5.2; contract
frontend/src/lib/opponents/types.ts `CompositionBy`, `TypeCounts`, `CompositionBucket`,
`CompositionResponse`).

    GET /api/opponents/composition?by=week|month   -> CompositionResponse   (app/api/opponents.py)

The rows are the Field's (§4.1): the target's hands of the filter (the Stats tab's hands for the
same request, `field_cohorts.target_hands_sql`'s WHERE) and their field seats
(`field_cohorts.excluded_ids` left out), each seat typed by its player's class
(`field_cohorts.player_types_sql`, app/player_markers.py: reg / fish / untyped, read as of now).

Buckets are the hand's local start shifted by the day start hour (`played_at - day_start hours`):
a week starts on Monday, a month is the local year + month. Each bucket carries one date
step selecting its hands, clipped to the filter's own date range.

Per bucket: the target's hands, field seats and distinct players per type, hands with a fish
seat, hands whose field seats are all regs (at least one), the target's won bb/100, all-in EV
bb/100 and Rake Paid bb/100 (cash) with 1.96 x SD per hand / sqrt(hands) x 100 intervals. Per-hand
counts come from one GROUP BY hand first, then per bucket; `total` covers every hand of the
filter, the buckets list keeps the newest `COMPOSITION_MAX_BUCKETS[by]`.
"""

from __future__ import annotations

import datetime as dt
import math
import threading
from collections import OrderedDict
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app import data_generation
from app.player_markers import ClassRules, get_rules
from app.date_filters import bound_datetime, calendar_sql
from app.field_cohorts import cache_extras, excluded_ids, ids_sql, player_types_sql
from app.reports.chain import RAKE_BB
from app.targets import Target

CompositionBy = Literal["week", "month"]
BY_VALUES: tuple[str, ...] = ("week", "month")

# Not checked against Hand2Note: chosen. Newest buckets kept per `by` (§16.1).
COMPOSITION_MAX_BUCKETS: dict[str, int] = {"week": 104, "month": 60}

# 95% normal interval of a mean per hand (§16.1)
_Z = 1.96


class TypeCounts(BaseModel):
    reg: int
    fish: int
    untyped: int


class CompositionBucket(BaseModel):
    # `from` is a Python keyword: the field is `from_`, read and written as `from`
    model_config = ConfigDict(populate_by_name=True, serialize_by_alias=True)

    key: str                        # week: its Monday 'YYYY-MM-DD'; month 'YYYY-MM'; 'total'
    from_: str = Field(alias="from")    # first hand start (local naive ISO)
    to: str                         # last hand start
    steps: list[dict]               # one `date` step; [] on the total
    hands: int
    seats: TypeCounts
    players: TypeCounts
    hands_with_fish: int
    hands_regs_only: int
    bb100: float | None
    bb100_ci: tuple[float, float] | None
    ev_bb100: float | None
    ev_bb100_ci: tuple[float, float] | None
    rake_bb100: float | None
    rake_bb100_ci: tuple[float, float] | None


class CompositionResponse(BaseModel):
    by: CompositionBy
    session_type: str
    total: CompositionBucket
    buckets: list[CompositionBucket]
    capped: bool


# ── The filter's own date range ─────────────────────────────────────────────────────────────

# (lower bound inclusive or None, upper bound or None, upper bound inclusive)
Window = tuple[dt.datetime | None, dt.datetime | None, bool]


def date_window(db, workspace_id: int, target: Target, steps: list[dict] | None,
                day_start: int = 0) -> Window | None:
    """The intersection of the filter's `date` steps as datetimes on `played_at` (the bounds
    `date_filters.bound_sql` applies), a Last Session step expanded as the filter SQL expands it;
    None without a date step."""
    dates = [s for s in steps or [] if isinstance(s, dict) and s.get("k") == "date"]
    if not dates:
        return None
    from app.reports.chain import CHAIN, DateStep, expand_last_session
    models = CHAIN.validate_python([{k: v for k, v in s.items() if k != "preset"}
                                    for s in dates])
    models = expand_last_session(db, workspace_id, target, models)
    lo: dt.datetime | None = None
    hi: dt.datetime | None = None
    hi_incl = False
    for st in models:
        if not isinstance(st, DateStep) or st.last_session:
            continue                # an unexpanded Last Session selects no hands at all
        if st.from_:
            b, _ = bound_datetime("from", st.from_, day_start)
            lo = b if lo is None else max(lo, b)
        if st.to:
            b, incl = bound_datetime("to", st.to, day_start)
            if hi is None or b < hi or (b == hi and not incl):
                hi, hi_incl = b, incl
    return lo, hi, hi_incl


def _bound_text(value: dt.datetime) -> str:
    return value.isoformat()


def bucket_step(start: dt.datetime, end: dt.datetime, window: Window | None,
                day_start: int = 0) -> dict:
    """Clip [start, end) to the filter. Use whole dates at day boundaries."""
    lo, hi, hi_incl = start, end, False
    if window is not None:
        wlo, whi, whi_incl = window
        if wlo is not None and wlo > lo:
            lo = wlo
        if whi is not None and (whi < hi or (whi == hi and not whi_incl)):
            hi, hi_incl = whi, whi_incl
    cutoff = dt.time(day_start)
    frm = lo.date().isoformat() if lo.time() == cutoff else _bound_text(lo)
    if hi_incl:
        to = _bound_text(hi)
    elif hi.time() == cutoff:
        to = (hi - dt.timedelta(days=1)).date().isoformat()
    else:
        to = _bound_text(hi - dt.timedelta(microseconds=1))
    return {"k": "date", "from": frm, "to": to}


def bucket_range(start: dt.date, by: str, day_start: int) -> tuple[dt.datetime, dt.datetime]:
    """[first, end) of the bucket starting on `start` (a Monday / a month's first day) in local
    time, the day start hour applied."""
    first = dt.datetime(start.year, start.month, start.day) + dt.timedelta(hours=day_start)
    if by == "week":
        return first, first + dt.timedelta(days=7)
    y, m = (start.year + 1, 1) if start.month == 12 else (start.year, start.month + 1)
    return first, dt.datetime(y, m, 1) + dt.timedelta(hours=day_start)


def bucket_key(start: dt.date, by: str) -> str:
    return start.isoformat() if by == "week" else f"{start.year:04d}-{start.month:02d}"


# ── The query ───────────────────────────────────────────────────────────────────────────────


def _sql(target: Target, workspace_id: int, fsql: str, by: str, day_start: int,
         excluded: list[int], pts: str) -> str:
    ws = int(workspace_id)
    shifted = calendar_sql(day_start)
    bucket = f"CAST(date_trunc('{'week' if by == 'week' else 'month'}', {shifted}) AS DATE)"
    if target.is_tournament:
        ev = "CAST(NULL AS DOUBLE)"
        rake = "CAST(NULL AS DOUBLE)"
    else:
        ev = "CAST(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) AS DOUBLE)"
        rake = f"({RAKE_BB})"
    return f"""
        WITH tr AS MATERIALIZED (
            SELECT hp.hand_id, h.played_at, {bucket} AS bk,
                   CAST(COALESCE(hp.won_bb, 0) AS DOUBLE) AS won, {ev} AS ev, {rake} AS rake,
                   CASE WHEN h.bb_amount > 0 THEN 1 ELSE 0 END AS has_bb
            FROM hand_players hp
            JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            WHERE {target.pred('hp.player_id')} AND hp.workspace_id = ?
              AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE){fsql}
        ),
        fr AS MATERIALIZED (
            SELECT hp.hand_id, hp.player_id, pt.t
            FROM hand_players hp JOIN ({pts}) pt ON pt.player_id = hp.player_id
            WHERE hp.workspace_id = {ws} AND {target.hp_scope('hp')}
              AND COALESCE(hp.h2n_valid, TRUE) AND hp.player_id NOT IN ({ids_sql(excluded)})
              AND hp.hand_id IN (SELECT hand_id FROM tr)
        ),
        hb AS (SELECT hand_id, ANY_VALUE(bk) AS bk FROM tr GROUP BY hand_id),
        ph AS (
            SELECT hand_id, COUNT(*) AS seats,
                   COUNT(*) FILTER (WHERE t = 'reg') AS reg_n,
                   COUNT(*) FILTER (WHERE t = 'fish') AS fish_n,
                   COUNT(*) FILTER (WHERE t = 'untyped') AS untyped_n
            FROM fr GROUP BY hand_id
        ),
        a AS (
            SELECT bk, GROUPING(bk) AS g, COUNT(*) AS hands, MIN(played_at) AS first,
                   MAX(played_at) AS last, SUM(won) AS won, stddev_samp(won) AS won_sd,
                   SUM(ev) AS ev, stddev_samp(ev) AS ev_sd,
                   SUM(rake) AS rake, stddev_samp(rake) AS rake_sd,
                   SUM(has_bb) AS bb_hands
            FROM tr GROUP BY GROUPING SETS ((bk), ())
        ),
        b AS (
            SELECT hb.bk, GROUPING(hb.bk) AS g,
                   COALESCE(SUM(ph.reg_n), 0) AS reg_s, COALESCE(SUM(ph.fish_n), 0) AS fish_s,
                   COALESCE(SUM(ph.untyped_n), 0) AS untyped_s,
                   COUNT(*) FILTER (WHERE ph.fish_n > 0) AS with_fish,
                   COUNT(*) FILTER (WHERE ph.seats > 0 AND ph.reg_n = ph.seats) AS regs_only
            FROM hb LEFT JOIN ph ON ph.hand_id = hb.hand_id
            GROUP BY GROUPING SETS ((hb.bk), ())
        ),
        c AS (
            SELECT hb.bk, GROUPING(hb.bk) AS g,
                   COUNT(DISTINCT fr.player_id) FILTER (WHERE fr.t = 'reg') AS reg_p,
                   COUNT(DISTINCT fr.player_id) FILTER (WHERE fr.t = 'fish') AS fish_p,
                   COUNT(DISTINCT fr.player_id) FILTER (WHERE fr.t = 'untyped') AS untyped_p
            FROM fr JOIN hb ON hb.hand_id = fr.hand_id
            GROUP BY GROUPING SETS ((hb.bk), ())
        )
        SELECT a.g, a.bk, a.hands, a.first, a.last, a.won, a.won_sd, a.ev, a.ev_sd, a.rake, a.rake_sd,
               a.bb_hands, b.reg_s, b.fish_s, b.untyped_s, b.with_fish, b.regs_only,
               c.reg_p, c.fish_p, c.untyped_p
        FROM a
        LEFT JOIN b ON b.g = a.g AND b.bk IS NOT DISTINCT FROM a.bk
        LEFT JOIN c ON c.g = a.g AND c.bk IS NOT DISTINCT FROM a.bk
        ORDER BY a.g DESC, a.bk
    """


def _f(v) -> float | None:
    return None if v is None else float(v)


# DuckDB's parallel float aggregates (SUM, stddev_samp over DOUBLE) can differ in the last bits
# from run to run; rounding keeps a response byte-identical while its hands are unchanged.
_DIGITS = 9


def _per100(total, n: int) -> float | None:
    return None if total is None or not n else round(float(total) / n * 100.0, _DIGITS)


def _band(mean100: float | None, sd, n: int) -> tuple[float, float] | None:
    """mean +- 1.96 x SD per hand / sqrt(n) x 100; None under 2 hands or without a value."""
    if mean100 is None or sd is None or n < 2:
        return None
    sd = float(sd)
    if math.isnan(sd):
        return None
    half = _Z * sd / math.sqrt(n) * 100.0
    return (round(mean100 - half, _DIGITS), round(mean100 + half, _DIGITS))


def _bucket(row, key: str, steps: list[dict], tournament: bool) -> CompositionBucket:
    (_g, _bk, hands, first, last, won, won_sd, ev, ev_sd, rake, rake_sd, bb_hands,
     reg_s, fish_s, untyped_s, with_fish, regs_only, reg_p, fish_p, untyped_p) = row
    n = int(hands or 0)
    has_bb = int(bb_hands or 0) > 0
    bb100 = _per100(won, n) if has_bb else None
    rake100 = None if tournament or not has_bb else _per100(rake, n)
    ev100 = None if tournament or not has_bb else _per100(_f(ev), n)
    return CompositionBucket(
        key=key, from_=first.isoformat(), to=last.isoformat(), steps=steps, hands=n,
        seats=TypeCounts(reg=int(reg_s or 0), fish=int(fish_s or 0), untyped=int(untyped_s or 0)),
        players=TypeCounts(reg=int(reg_p or 0), fish=int(fish_p or 0),
                           untyped=int(untyped_p or 0)),
        hands_with_fish=int(with_fish or 0), hands_regs_only=int(regs_only or 0),
        bb100=bb100, bb100_ci=_band(bb100, won_sd, n),
        ev_bb100=ev100, ev_bb100_ci=_band(ev100, ev_sd, n),
        rake_bb100=rake100, rake_bb100_ci=_band(rake100, rake_sd, n))


def _empty_total() -> CompositionBucket:
    zero = TypeCounts(reg=0, fish=0, untyped=0)
    return CompositionBucket(key="total", from_="", to="", steps=[], hands=0, seats=zero,
                             players=zero, hands_with_fish=0, hands_regs_only=0, bb100=None,
                             bb100_ci=None, ev_bb100=None, ev_bb100_ci=None, rake_bb100=None,
                             rake_bb100_ci=None)


def empty_composition(session: str, by: str) -> CompositionResponse:
    """No target (no hero yet, an alias without players here): no hands. The total's `from` /
    `to` are empty strings (no hand to date them)."""
    return CompositionResponse(by=by, session_type=session, total=_empty_total(), buckets=[],
                               capped=False)


def compute_composition(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                        by: str, day_start: int, steps: list[dict] | None = None,
                        rules: ClassRules | None = None) -> CompositionResponse:
    """`steps`: the filter's steps as `resolve_filters` returns them (their date steps clip each
    bucket's step); `day_start`: the app's day start hour."""
    if by not in BY_VALUES:
        raise ValueError(f"by must be week or month, not {by!r}")
    if rules is None:
        rules = get_rules(db)
    day_start = int(day_start)
    excluded = excluded_ids(db, workspace_id, target)
    pts = player_types_sql(workspace_id, rules)
    rows = db.execute(_sql(target, workspace_id, fsql, by, day_start, excluded, pts),
                      [target.param, workspace_id, *fparams]).fetchall()
    total_row = next((r for r in rows if r[0]), None)
    if total_row is None or not total_row[2]:
        return empty_composition(target.session, by)
    window = date_window(db, workspace_id, target, steps, day_start)
    tournament = target.is_tournament
    buckets: list[CompositionBucket] = []
    for r in rows:
        if r[0] or r[1] is None:
            continue
        start = r[1]
        lo, hi = bucket_range(start, by, day_start)
        buckets.append(_bucket(r, bucket_key(start, by), [bucket_step(lo, hi, window, day_start)],
                               tournament))
    cap = COMPOSITION_MAX_BUCKETS[by]
    capped = len(buckets) > cap
    if capped:
        buckets = buckets[-cap:]
    return CompositionResponse(by=by, session_type=target.session,
                               total=_bucket(total_row, "total", [], tournament),
                               buckets=buckets, capped=capped)


# Finished responses per (workspace, target, session, filter SQL + params, by, day start, hero
# ids, class rules hash, manual class counter): small, so a count bound is enough;
# cleared on every data change, not stored when the data moved while computing.
_CACHE_SIZE = 32
_cache: OrderedDict[tuple, CompositionResponse] = OrderedDict()
_lock = threading.Lock()


@data_generation.on_bump
def clear_cache() -> None:
    with _lock:
        _cache.clear()


def cached_composition(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                       by: str, day_start: int,
                       steps: list[dict] | None = None) -> CompositionResponse:
    from app.opponents_field import param_key
    rules = get_rules(db)
    key = (workspace_id, target.ids, target.session, fsql, param_key(fparams), by,
           int(day_start), *cache_extras(db, workspace_id))
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out = compute_composition(db, target, workspace_id, fsql, fparams, by, day_start,
                              steps=steps, rules=rules)
    with _lock:
        if data_generation.current() == gen:     # no data change while computing
            _cache[key] = out
            while len(_cache) > _CACHE_SIZE:
                _cache.popitem(last=False)
    return out
