"""App-wide settings (not per workspace), stored in the `settings` key/value table.

Contract: frontend/src/lib/app-settings.ts (`AppSettings`). Values are stored as strings
under the keys below; a missing or unreadable value falls back to its default.

- ``session_max_break_minutes`` (int 1-240, default 10): a hand that starts less than this
  after the current session's end joins the session (app/sessions_h2n.py).
- ``day_start_hour`` (int 0-23, default 0): the calendar day of every date-by-day filter is [D h:00, D+1 h:00) (Reports date step, General date_from/to, hands list, sessions date filter); not session splitting.

Retired: ``numeric_date_format`` (session captions as "17-10-2026, 20:10"). It is no longer
returned or applied; a PATCH that still sends it (an older client) is accepted and the field is
ignored, and every write deletes a value an older version stored.
"""

from __future__ import annotations

from typing import Annotated, Any, Optional

from pydantic import BaseModel, ConfigDict, Field

DEFAULTS: dict = {
    "session_max_break_minutes": 10,
    "day_start_hour": 0,
}

# Keys of retired settings: accepted in a PATCH and ignored, their stored values deleted on write
RETIRED = ("numeric_date_format",)

_RANGES = {"session_max_break_minutes": (1, 240), "day_start_hour": (0, 23)}


class AppSettings(BaseModel):
    session_max_break_minutes: int
    day_start_hour: int


class AppSettingsPatch(BaseModel):
    """Partial update; unknown keys and out-of-range / mistyped values are rejected (422).
    A retired key (`RETIRED`) is accepted with any value and ignored."""

    model_config = ConfigDict(extra="forbid")
    session_max_break_minutes: Optional[Annotated[int, Field(ge=1, le=240, strict=True)]] = None
    day_start_hour: Optional[Annotated[int, Field(ge=0, le=23, strict=True)]] = None
    numeric_date_format: Optional[Any] = None  # retired: ignored


def _decode(key: str, raw: str | None):
    default = DEFAULTS[key]
    if raw is None:
        return default
    try:
        v = int(raw)
    except ValueError:
        return default
    lo, hi = _RANGES[key]
    return v if lo <= v <= hi else default


def _encode(value) -> str:
    return str(int(value))


def get_app_settings(db) -> dict:
    """All app settings with defaults filled in."""
    keys = list(DEFAULTS)
    rows = dict(db.execute(
        f"SELECT key, value FROM settings WHERE key IN ({', '.join('?' for _ in keys)})", keys
    ).fetchall())
    return {k: _decode(k, rows.get(k)) for k in keys}


def max_break_seconds(db) -> int:
    return int(get_app_settings(db)["session_max_break_minutes"]) * 60


# Settings that change derived results (date-filter days, session splits): a change
# bumps the data generation so cached results computed under the old value are freed.
_DERIVED = ("session_max_break_minutes", "day_start_hour")


def update_app_settings(db, patch: AppSettingsPatch) -> dict:
    """Write the given keys (caller holds the write lock); returns the full settings."""
    before = get_app_settings(db)
    for key, value in patch.model_dump(exclude_none=True, exclude=set(RETIRED)).items():
        db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [key, _encode(value)])
    db.execute(f"DELETE FROM settings WHERE key IN ({', '.join('?' for _ in RETIRED)})",
               list(RETIRED))
    after = get_app_settings(db)
    if any(before[k] != after[k] for k in _DERIVED):
        from app import data_generation
        data_generation.bump()
    return after


__all__ = ["AppSettings", "AppSettingsPatch", "DEFAULTS", "get_app_settings",
           "update_app_settings", "max_break_seconds"]
