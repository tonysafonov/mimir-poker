"""Stored hand times on the current clock: the SQL pass that rewrites hands.played_at from
hands.played_at_utc (app/clock.py has the rules and the contract).

``clock_state`` (JSON in `settings`) records what the stored ``played_at`` values were built
with: ``{"local_signature": str, "local_zone": str, "shifts": {room code: hours}}`` (shifts
non-zero only). Missing = nothing applied yet (no shifts, unknown zone).

- A changed room time zone shift (Configuration › Poker Sites) is applied by a rebuild
  (Hand2Note: "requires rebuilding stats"): the full rebuild ends with this pass; when only the
  shifts changed, the rebuild runs this pass alone (seconds, no re-parse). Until then imports
  keep using the applied shifts, so the database stays on one clock.
- A changed computer zone (``clock.local_signature``) is applied at startup, with no banner:
  Hand2Note just shows its UTC times in the computer's current zone.
"""

from __future__ import annotations

import json
import logging
from datetime import timedelta

from app import clock

logger = logging.getLogger(__name__)

STATE_KEY = "clock_state"
_startup_change = False   # check_local_zone rewrote rows (db.get_db moves the data version)


def _site_ids(db) -> dict[str, int]:
    return {code: sid for sid, code in db.execute("SELECT id, code FROM sites").fetchall()}


def read_state(db) -> dict:
    row = db.execute("SELECT value FROM settings WHERE key = ?", [STATE_KEY]).fetchone()
    if row is None:
        return {}
    try:
        state = json.loads(row[0])
    except ValueError:
        return {}
    return state if isinstance(state, dict) else {}


def applied_shift_codes(db) -> dict[str, int]:
    """{room code: hours} the stored played_at values were built with (non-zero only)."""
    shifts = read_state(db).get("shifts") or {}
    return {k: int(v) for k, v in sorted(shifts.items()) if isinstance(v, int) and v != 0}


def applied_shifts(db) -> dict[int, int]:
    """The applied shifts by site id, for import_worker.Task.shifts."""
    ids = _site_ids(db)
    return {ids[k]: v for k, v in applied_shift_codes(db).items() if k in ids}


def store_state(db, shifts: dict[str, int]) -> None:
    state = {"local_signature": clock.local_signature(), "local_zone": clock.local_zone_name(),
             "shifts": {k: v for k, v in sorted(shifts.items()) if v}}
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [STATE_KEY, json.dumps(state)])


def ensure_state(db) -> None:
    """A database with no hands adopts the current clock (nothing to rewrite)."""
    if not read_state(db):
        from app import config_sections
        store_state(db, config_sections.get_shifts(db))


def relocalize(db, shifts: dict[str, int] | None = None, *, finalize: bool = True) -> int:
    """Rewrite every hands.played_at whose value differs from
    ``to_local(played_at_utc + shift of its room)`` (and played_at_shifted_utc from
    ``played_at_utc + shift``) and record the clock in ``clock_state``.
    Rows with no played_at_utc (written by an older version) are left as they are.

    shifts: {room code: hours}; None = the configured ones (config.rooms). finalize: also
    refresh players' first / last seen and announce the change (data_generation.bump, which
    moves the persisted query cache's fingerprint); the full rebuild passes False, its
    finalize does both. Caller holds the write lock. Returns the rows changed."""
    import pyarrow as pa

    from app import config_sections, duck
    if shifts is None:
        shifts = config_sections.get_shifts(db)
    lo, hi = db.execute("SELECT MIN(played_at_utc), MAX(played_at_utc) FROM hands").fetchone()
    changed = 0
    if lo is not None:
        span = timedelta(hours=clock.SHIFT_MAX + 1)
        iv = clock.offset_intervals(lo - span, hi + span)
        ids = _site_ids(db)
        sh = [(ids[k], v) for k, v in shifts.items() if k in ids and v]
        duck.register(db, "_clock_iv", pa.table({
            "lo": pa.array([r[0] for r in iv], pa.timestamp("us")),
            "hi": pa.array([r[1] for r in iv], pa.timestamp("us")),
            "off": pa.array([r[2] for r in iv], pa.int64()),
        }))
        duck.register(db, "_clock_sh", pa.table({
            "site_id": pa.array([s for s, _ in sh], pa.int32()),
            "sh": pa.array([v for _, v in sh], pa.int64()),
        }))
        try:
            db.execute("BEGIN TRANSACTION")
            try:
                changed = db.execute("""
                    UPDATE hands SET played_at = n.local_t, played_at_shifted_utc = n.u
                    FROM (
                        SELECT h.id, h.workspace_id, h.u, h.u + to_seconds(iv.off) AS local_t
                        FROM (
                            SELECT hh.id, hh.workspace_id, hh.played_at,
                                   hh.played_at_shifted_utc AS su,
                                   hh.played_at_utc + to_hours(COALESCE(s.sh, 0)) AS u
                            FROM hands hh LEFT JOIN _clock_sh s ON s.site_id = hh.site_id
                            WHERE hh.played_at_utc IS NOT NULL
                        ) h
                        JOIN _clock_iv iv ON h.u >= iv.lo AND h.u < iv.hi
                        WHERE h.played_at IS DISTINCT FROM h.u + to_seconds(iv.off)
                           OR h.su IS DISTINCT FROM h.u
                    ) n
                    WHERE hands.id = n.id AND hands.workspace_id = n.workspace_id
                """).fetchone()[0]
                if changed:
                    # tournaments' first / last hand times are played_at values (the full
                    # rebuild refills them before this pass)
                    db.execute("""
                        UPDATE tournaments SET first_hand_at = m.f, last_hand_at = m.l
                        FROM (SELECT workspace_id, site_id, tournament_id, MIN(played_at) AS f,
                                     MAX(played_at) AS l
                              FROM hands WHERE session_type = 'tournament'
                                AND tournament_id IS NOT NULL GROUP BY ALL) m
                        WHERE tournaments.workspace_id = m.workspace_id
                          AND tournaments.site_id = m.site_id
                          AND tournaments.tournament_id = m.tournament_id
                          AND (tournaments.first_hand_at IS DISTINCT FROM m.f
                               OR tournaments.last_hand_at IS DISTINCT FROM m.l)
                    """)
                store_state(db, shifts)
                if finalize and changed:
                    from app.api.import_hands import _update_first_last_seen
                    _update_first_last_seen(db, "")
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise
        finally:
            db.unregister("_clock_iv")
            db.unregister("_clock_sh")
    else:
        store_state(db, shifts)
    if finalize and changed:
        from app import data_generation
        data_generation.bump()
    logger.info("Hand times on the %s clock (shifts %s): %d rows rewritten",
                clock.local_zone_name(), shifts or "none", changed)
    return changed


def pop_startup_change() -> bool:
    global _startup_change
    changed, _startup_change = _startup_change, False
    return changed


def check_local_zone(db) -> None:
    """Startup: the computer's zone changed since the stored times were built -> rewrite them
    with the applied shifts (a pending shift change still waits for its rebuild)."""
    global _startup_change
    state = read_state(db)
    if state.get("local_signature") == clock.local_signature():
        return
    if not state and db.execute("SELECT 1 FROM hands LIMIT 1").fetchone() is None:
        ensure_state(db)
        return
    logger.info("Local time zone changed (now %s): rewriting hand times", clock.local_zone_name())
    if relocalize(db, applied_shift_codes(db)):
        _startup_change = True
