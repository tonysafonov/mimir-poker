"""Room clocks: header times -> UTC instants -> the computer's local wall-clock time.

Every datetime in and out is naive. A zone is handled through one shape, an *offset
function* ``utc -> seconds east of UTC``; the IANA zones and the operating system's zone
both reduce to it, so reading a wall time, scanning for changes and the signature share
the same code. Standard library only (spawned import workers import this module).
"""

from __future__ import annotations

import hashlib
import logging
import os
import time
from datetime import date, datetime, timedelta, timezone
from typing import Callable
from zoneinfo import ZoneInfo

log = logging.getLogger("app.clock")

# Room rules: how a parser's header time is read.
UTC: str = "utc"          # the header time is already UTC
STATED: str = "stated"    # the header names its zone
LOCAL: str = "local"      # no zone: the computer's clock

# Range of the per-room "time zone shift, hours" setting.
SHIFT_MIN: int = -23
SHIFT_MAX: int = 23

# PokerStars: abbreviation -> IANA zone, so daylight saving follows that zone's own rules.
# Abbreviations as printed in PokerStars hand histories ("ET" and "PT" in our fixtures; the
# others are the time zones PokerStars' client offers for hand histories, with both spellings
# we know of where they differ, e.g. "AET" / "AEST"); zones chosen by us: an IANA zone whose
# offset and daylight-saving rules the abbreviation names. Where other IANA zones follow the
# same rules, one of those is used (identical offsets and transitions 2005-2030, pinned by
# tests/test_clock.py), not the best-known city; an alias name is not used. An abbreviation not listed reads
# as UTC and is logged once (pokerstars_to_utc).
PS_ZONES: dict[str, str] = {
    "ACST": "Australia/Broken_Hill",
    "ACT": "Australia/Broken_Hill",
    "AEST": "Australia/Melbourne",
    "AET": "Australia/Melbourne",
    "AKT": "America/Juneau",
    "ART": "America/Argentina/Cordoba",
    "AT": "Atlantic/Bermuda",
    "AWST": "Australia/Perth",
    "AWT": "Australia/Perth",
    "BRT": "America/Sao_Paulo",
    "CCT": "Asia/Macau",
    "CET": "Europe/Paris",
    "CT": "America/Menominee",
    "EET": "Europe/Helsinki",
    "ET": "America/Detroit",
    "GMT": "Africa/Abidjan",
    "HST": "Pacific/Tahiti",
    "HT": "Pacific/Tahiti",
    "IST": "Asia/Kolkata",
    "JST": "Pacific/Palau",
    "JT": "Pacific/Palau",
    "KT": "Asia/Dili",
    "MSK": "Europe/Kirov",
    "MT": "America/Boise",
    "NT": "America/St_Johns",
    "NZT": "Pacific/Auckland",
    "PT": "America/Los_Angeles",
    "UTC": "Etc/UTC",
    "WET": "Atlantic/Canary",
}

# partypoker writes the abbreviation of the offset in force (EST in winter, EDT in summer; EST,
# EDT and UTC in our fixtures), so each one is a fixed offset in minutes east of UTC. Source:
# the abbreviations the IANA tz database (tzdata) uses for these offsets. Abbreviations tzdata
# uses for more than one offset are left out (IST: India, Ireland, Israel), except CST, read
# as North American Central like its EST / EDT neighbours (tzdata also uses it for China and
# Cuba). An abbreviation not listed reads as UTC (fixed_to_utc).
PP_OFFSETS: dict[str, int] = {
    "ACDT": 630, "ACST": 570, "ADT": -180, "AEDT": 660, "AEST": 600,
    "AKDT": -480, "AKST": -540, "AST": -240, "AWST": 480, "BST": 60,
    "CDT": -300, "CEST": 120, "CET": 60, "CST": -360, "EDT": -240,
    "EEST": 180, "EET": 120, "EST": -300, "GMT": 0, "HKT": 480,
    "HST": -600, "JST": 540, "KST": 540, "MDT": -360, "MSK": 180,
    "MST": -420, "NDT": -150, "NST": -210, "NZDT": 780, "NZST": 720,
    "PDT": -420, "PST": -480, "UTC": 0, "WEST": 60, "WET": 0,
}

# One interval of the local zone: (utc_from inclusive, utc_to exclusive, offset in seconds).
OffsetInterval = tuple[datetime, datetime, int]

OffsetFn = Callable[[datetime], int]

_ENV_VAR = "OHM_LOCAL_TZ"
_EPOCH = datetime(1970, 1, 1)
_DAY = timedelta(days=1)
_SECOND = timedelta(seconds=1)


# --------------------------------------------------------------------------- warnings

_warned: set[tuple[str, str]] = set()


def _warn_once(kind: str, value: str, message: str) -> None:
    """Log ``message`` at WARNING the first time this (kind, value) pair is seen."""
    key = (kind, value)
    if key in _warned:
        return
    _warned.add(key)
    log.warning(message, value)


# --------------------------------------------------------------------------- zones

_zone_cache: dict[str, ZoneInfo | None] = {}


def _zone(name: str) -> ZoneInfo | None:
    """The tz database zone named ``name``, or None when unknown or invalid."""
    if name in _zone_cache:
        return _zone_cache[name]
    try:
        found: ZoneInfo | None = ZoneInfo(name) if name else None
    except Exception:  # unknown key, path-like name, unreadable file ...
        found = None
    _zone_cache[name] = found
    return found


def _iana_offsets(zone: ZoneInfo) -> OffsetFn:
    """Offset function of an IANA zone."""
    def off(utc: datetime) -> int:
        try:
            delta = utc.replace(tzinfo=timezone.utc).astimezone(zone).utcoffset()
        except OverflowError:  # local time past datetime's range: read the wall's offset
            delta = zone.utcoffset(utc)
        return int(delta.total_seconds())
    return off


def _os_offset(utc: datetime) -> int:
    """The OS's GMT offset at a UTC instant; its current offset when out of range."""
    try:
        posix = (utc - _EPOCH) // _SECOND
        return int(time.localtime(posix).tm_gmtoff)
    except (OverflowError, OSError, ValueError):
        return int(time.localtime().tm_gmtoff)


def _configured_zone() -> ZoneInfo | None:
    """The zone ``OHM_LOCAL_TZ`` names, or None (unset, empty or unknown: warns)."""
    name = os.environ.get(_ENV_VAR, "")
    if not name:
        return None
    zone = _zone(name)
    if zone is None:
        _warn_once("local", name, "OHM_LOCAL_TZ=%r is not a known time zone; using the system zone")
    return zone


def _local_offsets() -> OffsetFn:
    """Offset function of the computer's local zone, decided now."""
    zone = _configured_zone()
    return _iana_offsets(zone) if zone is not None else _os_offset


# --------------------------------------------------------------------------- wall readings

def _read_wall(wall: datetime, off: OffsetFn) -> datetime:
    """UTC instant of ``wall`` on the clock ``off``.

    A unique reading wins; of two readings the one with the smaller offset; with none
    (a skipped interval) the wall minus the smaller offset around the gap.
    """
    near = {off(wall - _DAY), off(wall), off(wall + _DAY)}
    candidates = near | {off(wall - timedelta(seconds=o)) for o in near}
    readings = [o for o in candidates if off(wall - timedelta(seconds=o)) == o]
    chosen = min(readings) if readings else min(off(wall - _DAY), off(wall + _DAY))
    return wall - timedelta(seconds=chosen)


# --------------------------------------------------------------------------- local zone

def local_zone_name() -> str:
    """Display name of the local zone: the configured IANA name, else the OS abbreviations."""
    if _configured_zone() is not None:
        return os.environ[_ENV_VAR]
    names: list[str] = []
    for abbrev in time.tzname:
        if abbrev not in names:
            names.append(abbrev)
    return "/".join(names) or "system"


def offset_at(utc: datetime) -> int:
    """The local zone's offset in seconds at the UTC instant ``utc``."""
    return _local_offsets()(utc)


def to_local(utc: datetime) -> datetime:
    """Local wall-clock time of the UTC instant ``utc``."""
    return utc + timedelta(seconds=offset_at(utc))


def shifted_local(utc: datetime, shift_hours: int = 0) -> datetime:
    """Local wall-clock time of ``utc`` moved by the room's shift (offset at the moved instant)."""
    return to_local(utc + timedelta(hours=shift_hours))


def local_to_utc(wall: datetime) -> datetime:
    """UTC instant of ``wall`` read on the local clock."""
    return _read_wall(wall, _local_offsets())


def _signature_instants() -> list[datetime]:
    """Noon UTC on the 1st and 15th of every month, 2000-2040, in order."""
    return [datetime(y, m, d, 12) for y in range(2000, 2041) for m in range(1, 13) for d in (1, 15)]


def local_signature() -> str:
    """Fingerprint of the local zone's rules (32 hex chars of a SHA-256 over sampled offsets)."""
    off = _local_offsets()
    text = ",".join(str(off(t)) for t in _signature_instants())
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]


# --------------------------------------------------------------------------- room headers

def _normalise(abbrev: str) -> str:
    return abbrev.strip().upper()


def zone_to_utc(wall: datetime, iana: str) -> datetime:
    """UTC instant of ``wall`` in the IANA zone ``iana``; an unknown zone reads as UTC (warns)."""
    zone = _zone(iana)
    if zone is None:
        _warn_once("zone", iana, "unknown time zone %r; reading the time as UTC")
        return wall
    return _read_wall(wall, _iana_offsets(zone))


def pokerstars_to_utc(wall: datetime, abbrev: str) -> datetime:
    """PokerStars header time + abbreviation -> UTC, in the abbreviation's zone.

    An abbreviation PS_ZONES does not list reads as UTC and is logged once. This fallback
    has not been checked against Hand2Note's output; only a hand-built history with an
    unknown abbreviation, loaded there, would show what it does.
    """
    key = _normalise(abbrev)
    iana = PS_ZONES.get(key)
    if iana is None:
        _warn_once("stars", key, "unknown PokerStars time zone %r; reading the time as UTC")
        return wall
    return zone_to_utc(wall, iana)


def fixed_to_utc(wall: datetime, abbrev: str) -> datetime:
    """partypoker header time + fixed-offset abbreviation -> UTC; unknown reads as UTC (warns)."""
    key = _normalise(abbrev)
    minutes = PP_OFFSETS.get(key)
    if minutes is None:
        _warn_once("fixed", key, "unknown time zone abbreviation %r; reading the time as UTC")
        return wall
    return wall - timedelta(minutes=minutes)


# --------------------------------------------------------------------------- database support

def _first_change(off: OffsetFn, before: datetime, after: datetime) -> datetime:
    """First whole second in (before, after] whose offset differs from the one at ``before``."""
    base = off(before)
    lo, hi = 0, (after - before) // _SECOND  # off(before + lo) == base, off(before + hi) != base
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if off(before + timedelta(seconds=mid)) == base:
            lo = mid
        else:
            hi = mid
    return before + timedelta(seconds=hi)


def offset_intervals(lo: datetime, hi: datetime) -> list[OffsetInterval]:
    """Local offsets over [date(lo) - 2 days, date(hi) + 3 days) as consecutive intervals."""
    start = datetime.combine(lo.date(), datetime.min.time()) - 2 * _DAY
    end = datetime.combine(hi.date(), datetime.min.time()) + 3 * _DAY
    off = _local_offsets()
    if start >= end:
        return [(start, end, off(start))]
    edges: list[tuple[datetime, int]] = [(start, off(start))]
    probe = start
    while probe < end:
        nxt = min(probe + _DAY, end)
        last_end = nxt == end
        # The value at `end` itself lies outside the span; look just before it.
        tip = nxt - _SECOND if last_end else nxt
        if tip > probe and off(tip) != edges[-1][1]:
            change = _first_change(off, probe, tip)
            edges.append((change, off(change)))
        probe = nxt
    bounds = [t for t, _ in edges[1:]] + [end]
    return [(t, b, o) for (t, o), b in zip(edges, bounds)]
