"""Room time zones (app/clock.py, app/clock_db.py), written from Hand2Note's behaviour:

- PokerStars: "time ZONE" or "time ZONE [time ET]" (the bracketed time when the line ends with
  "]"); the zone abbreviation stands for a real zone with daylight saving; ambiguous local times
  read as standard time; an unknown abbreviation reads as UTC.
- partypoker: the abbreviation is a fixed offset (EST -5, EDT -4, CET +1, CEST +2, GMT 0).
- Winamax states UTC; GGPoker writes no zone and is read as UTC; 888poker has no zone: the computer's local time
  (a zone-less time).
- The per-room "Time zone shift, hours" is added to the UTC start,
  everything shown in local time; a changed shift requires a rebuild.

Not checked against Hand2Note's output (clock.py docstrings): WPN's old format (Hand2Note does not import it) read as local
time, BST = +01:00, an unknown partypoker zone reads as UTC.
"""

from __future__ import annotations

import datetime as dt
import logging
import time

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import clock, clock_db, config_sections as cs, data_generation
from app.api.import_hands import _run_rebuild_sync, insert_parsed_hand
from app.date_filters import played_at_filter
from app.main import app
from app.parsers import ggpoker, partypoker, poker888, pokerstars, winamax, wpn
from app import sessions_h2n as sh
from tests.test_site_parsers import FIXTURES

D = dt.datetime


@pytest.fixture
def zone(monkeypatch):
    def set_zone(name: str) -> None:
        monkeypatch.setenv("OHM_LOCAL_TZ", name)
    return set_zone


def _ps(header_time: str, hand_id: str = "920000000099") -> str:
    text = (FIXTURES / "pokerstars" / "basic.txt").read_text(encoding="utf-8-sig")
    hand = pokerstars.split_hands(text)[0]
    first, rest = hand.split("\n", 1)
    head = first[:first.index(" - ") + 3]
    head = head.replace(head[head.index("#") + 1:head.index(":")], hand_id)
    return f"{head}{header_time}\n{rest}"


def _gg(header_time: str, hand_id: str = "RC9900007777") -> str:
    text = (FIXTURES / "ggpoker" / "sample.txt").read_text(encoding="utf-8-sig")
    hand = ggpoker.split_hands(text)[0]
    first, rest = hand.split("\n", 1)
    head = first[:first.rindex(" - ") + 3]
    head = head.replace(head[head.index("#") + 1:head.index(":")], hand_id)
    return f"{head}{header_time}\n{rest}"


def _pp(date_line_tail: str) -> str:
    text = (FIXTURES / "partypoker" / "general_hand.txt").read_text(encoding="utf-8-sig")
    lines = text.split("\n")
    i = next(k for k, ln in enumerate(lines) if " - " in ln and "Hold'em" in ln)
    lines[i] = lines[i][:lines[i].index(" - ") + 3] + date_line_tail
    return "\n".join(lines)


# ── clock.py ───────────────────────────────────────────────────────────────────────────


def test_local_round_trip_and_utc(zone):
    zone("Europe/Moscow")
    assert clock.to_local(D(2026, 3, 10, 18)) == D(2026, 3, 10, 21)
    assert clock.local_to_utc(D(2026, 3, 10, 21)) == D(2026, 3, 10, 18)
    zone("UTC")
    assert clock.to_local(D(2026, 3, 10, 18)) == D(2026, 3, 10, 18)


def test_ambiguous_local_time_reads_as_standard_time(zone):
    zone("America/New_York")
    # 2014-11-02 01:30 happens twice in New York: standard time (EST, -5); not checked against Hand2Note's output
    assert clock.local_to_utc(D(2014, 11, 2, 1, 30)) == D(2014, 11, 2, 6, 30)
    # 02:30 on 2014-03-09 doesn't exist: the offset from before the jump, no failure
    assert clock.local_to_utc(D(2014, 3, 9, 2, 30)) == D(2014, 3, 9, 7, 30)


def test_offset_intervals_match_to_local(zone):
    for name, lo, hi in (("Europe/Berlin", D(2024, 3, 25), D(2024, 11, 5)),
                         ("America/St_Johns", D(2024, 3, 1), D(2024, 11, 10))):
        zone(name)
        iv = clock.offset_intervals(lo, hi)
        assert len(iv) >= 3 and iv[0][0] <= lo and iv[-1][1] >= hi
        for a, b in zip(iv, iv[1:]):
            assert a[1] == b[0] and a[2] != b[2]
        t = lo
        while t < hi:
            for start, end, off in iv:
                if start <= t < end:
                    assert t + dt.timedelta(seconds=off) == clock.to_local(t), (name, t)
            t += dt.timedelta(hours=7, minutes=13, seconds=11)
        # every change lands on the exact second
        for start, _end, off in iv[1:]:
            before = start - dt.timedelta(seconds=1)
            assert clock.offset_at(before) != off and clock.offset_at(start) == off


def test_local_signature_follows_the_zone(zone):
    zone("UTC")
    utc = clock.local_signature()
    zone("Europe/Moscow")
    assert clock.local_signature() != utc
    zone("UTC")
    assert clock.local_signature() == utc


# ── room rules ─────────────────────────────────────────────────────────────────────────


def test_pokerstars_et_winter_and_summer(zone):
    zone("UTC")
    p = pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 ET"))
    assert p.played_at_utc == D(2014, 1, 6, 6, 42, 52)        # EST, -5
    p = pokerstars.parse_hand_history(_ps("2014/07/06 1:42:52 ET"))
    assert p.played_at_utc == D(2014, 7, 6, 5, 42, 52)        # EDT, -4
    zone("Europe/Moscow")                                     # +4 in 2014
    assert pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 ET")).played_at == D(2014, 1, 6, 10, 42, 52)


def test_pokerstars_bracketed_time_wins(zone):
    zone("UTC")
    p = pokerstars.parse_hand_history(_ps("2024/01/15 19:45:12 CET [2024/01/15 13:45:12 ET]"))
    assert p.played_at_utc == D(2024, 1, 15, 18, 45, 12)
    # The ET timestamp rolls over to the next day in UTC during daylight saving.
    p = pokerstars.parse_hand_history(_ps("2022/05/12 20:30:00 PT [2022/05/12 23:30:00 ET]"))
    assert p.played_at_utc == D(2022, 5, 13, 3, 30)


def test_pokerstars_other_forms(zone):
    zone("UTC")
    assert pokerstars.parse_hand_history(_ps("2014/11/02 1:30:00 ET")).played_at_utc == D(2014, 11, 2, 6, 30)
    assert pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 XYZ")).played_at_utc == D(2014, 1, 6, 1, 42, 52)
    assert pokerstars.parse_hand_history(_ps("2014/01/06 12:42 CET")).played_at_utc == D(2014, 1, 6, 11, 42)
    assert pokerstars.parse_hand_history(_ps("2014/01/06 12:42:00 MSK")).played_at_utc == D(2014, 1, 6, 8, 42)


def test_unknown_pokerstars_abbreviation_reads_as_utc_and_logs_once(caplog):
    # an unlisted abbreviation (normalised: stripped, upper-cased) keeps the header time as
    # UTC and is logged once per abbreviation (not checked against Hand2Note's output)
    wall = D(2014, 1, 6, 1, 42, 52)
    with caplog.at_level(logging.WARNING, logger="app.clock"):
        assert clock.pokerstars_to_utc(wall, "qzx") == wall
        assert clock.pokerstars_to_utc(wall, " QZX ") == wall
        assert clock.pokerstars_to_utc(wall, "et") == D(2014, 1, 6, 6, 42, 52)
    assert len([r for r in caplog.records if "QZX" in r.getMessage()]) == 1
    assert not [r for r in caplog.records if "ET" in r.getMessage()]


def test_zone_tables_are_sorted_and_resolve():
    # our tables: alphabetical, every PokerStars zone available in the IANA database
    assert list(clock.PS_ZONES) == sorted(clock.PS_ZONES)
    assert list(clock.PP_OFFSETS) == sorted(clock.PP_OFFSETS)
    for abbrev, iana in clock.PS_ZONES.items():
        assert clock._zone(iana) is not None, abbrev
    # spellings of one zone agree; a summer date picks up each zone's own daylight saving
    summer = D(2014, 7, 6, 12)
    assert clock.pokerstars_to_utc(summer, "AET") == clock.pokerstars_to_utc(summer, "AEST") == D(2014, 7, 6, 2)
    assert clock.pokerstars_to_utc(summer, "WET") == D(2014, 7, 6, 11)       # WEST, +1
    assert clock.pokerstars_to_utc(summer, "EET") == D(2014, 7, 6, 9)        # EEST, +3
    assert clock.pokerstars_to_utc(summer, "HT") == D(2014, 7, 6, 22)        # no daylight saving


# The reference rule set of each abbreviation: the offset (minutes east of UTC) at 2005-01-01
# 00:00 UTC, then every change up to 2030-12-31 as "UTC minute=new offset". Written out here
# as data, from the zone each abbreviation names (Europe/Berlin for CET, America/New_York for
# ET, and so on; "ACT" follows "ACST", "AET" "AEST", ...); the zone PS_ZONES uses may be any
# other IANA zone with the same rules. Not checked against Hand2Note's output.
REFERENCE_RULES = {
    "ACST": (630, (
        "2005-03-26T16:30=570 2005-10-29T16:30=630 2006-04-01T16:30=570 2006-10-28T16:30=630 "
        "2007-03-24T16:30=570 2007-10-27T16:30=630 2008-04-05T16:30=570 2008-10-04T16:30=630 "
        "2009-04-04T16:30=570 2009-10-03T16:30=630 2010-04-03T16:30=570 2010-10-02T16:30=630 "
        "2011-04-02T16:30=570 2011-10-01T16:30=630 2012-03-31T16:30=570 2012-10-06T16:30=630 "
        "2013-04-06T16:30=570 2013-10-05T16:30=630 2014-04-05T16:30=570 2014-10-04T16:30=630 "
        "2015-04-04T16:30=570 2015-10-03T16:30=630 2016-04-02T16:30=570 2016-10-01T16:30=630 "
        "2017-04-01T16:30=570 2017-09-30T16:30=630 2018-03-31T16:30=570 2018-10-06T16:30=630 "
        "2019-04-06T16:30=570 2019-10-05T16:30=630 2020-04-04T16:30=570 2020-10-03T16:30=630 "
        "2021-04-03T16:30=570 2021-10-02T16:30=630 2022-04-02T16:30=570 2022-10-01T16:30=630 "
        "2023-04-01T16:30=570 2023-09-30T16:30=630 2024-04-06T16:30=570 2024-10-05T16:30=630 "
        "2025-04-05T16:30=570 2025-10-04T16:30=630 2026-04-04T16:30=570 2026-10-03T16:30=630 "
        "2027-04-03T16:30=570 2027-10-02T16:30=630 2028-04-01T16:30=570 2028-09-30T16:30=630 "
        "2029-03-31T16:30=570 2029-10-06T16:30=630 2030-04-06T16:30=570 2030-10-05T16:30=630 "
    )),
    "AEST": (660, (
        "2005-03-26T16:00=600 2005-10-29T16:00=660 2006-04-01T16:00=600 2006-10-28T16:00=660 "
        "2007-03-24T16:00=600 2007-10-27T16:00=660 2008-04-05T16:00=600 2008-10-04T16:00=660 "
        "2009-04-04T16:00=600 2009-10-03T16:00=660 2010-04-03T16:00=600 2010-10-02T16:00=660 "
        "2011-04-02T16:00=600 2011-10-01T16:00=660 2012-03-31T16:00=600 2012-10-06T16:00=660 "
        "2013-04-06T16:00=600 2013-10-05T16:00=660 2014-04-05T16:00=600 2014-10-04T16:00=660 "
        "2015-04-04T16:00=600 2015-10-03T16:00=660 2016-04-02T16:00=600 2016-10-01T16:00=660 "
        "2017-04-01T16:00=600 2017-09-30T16:00=660 2018-03-31T16:00=600 2018-10-06T16:00=660 "
        "2019-04-06T16:00=600 2019-10-05T16:00=660 2020-04-04T16:00=600 2020-10-03T16:00=660 "
        "2021-04-03T16:00=600 2021-10-02T16:00=660 2022-04-02T16:00=600 2022-10-01T16:00=660 "
        "2023-04-01T16:00=600 2023-09-30T16:00=660 2024-04-06T16:00=600 2024-10-05T16:00=660 "
        "2025-04-05T16:00=600 2025-10-04T16:00=660 2026-04-04T16:00=600 2026-10-03T16:00=660 "
        "2027-04-03T16:00=600 2027-10-02T16:00=660 2028-04-01T16:00=600 2028-09-30T16:00=660 "
        "2029-03-31T16:00=600 2029-10-06T16:00=660 2030-04-06T16:00=600 2030-10-05T16:00=660 "
    )),
    "AKT": (-540, (
        "2005-04-03T11:00=-480 2005-10-30T10:00=-540 2006-04-02T11:00=-480 "
        "2006-10-29T10:00=-540 2007-03-11T11:00=-480 2007-11-04T10:00=-540 "
        "2008-03-09T11:00=-480 2008-11-02T10:00=-540 2009-03-08T11:00=-480 "
        "2009-11-01T10:00=-540 2010-03-14T11:00=-480 2010-11-07T10:00=-540 "
        "2011-03-13T11:00=-480 2011-11-06T10:00=-540 2012-03-11T11:00=-480 "
        "2012-11-04T10:00=-540 2013-03-10T11:00=-480 2013-11-03T10:00=-540 "
        "2014-03-09T11:00=-480 2014-11-02T10:00=-540 2015-03-08T11:00=-480 "
        "2015-11-01T10:00=-540 2016-03-13T11:00=-480 2016-11-06T10:00=-540 "
        "2017-03-12T11:00=-480 2017-11-05T10:00=-540 2018-03-11T11:00=-480 "
        "2018-11-04T10:00=-540 2019-03-10T11:00=-480 2019-11-03T10:00=-540 "
        "2020-03-08T11:00=-480 2020-11-01T10:00=-540 2021-03-14T11:00=-480 "
        "2021-11-07T10:00=-540 2022-03-13T11:00=-480 2022-11-06T10:00=-540 "
        "2023-03-12T11:00=-480 2023-11-05T10:00=-540 2024-03-10T11:00=-480 "
        "2024-11-03T10:00=-540 2025-03-09T11:00=-480 2025-11-02T10:00=-540 "
        "2026-03-08T11:00=-480 2026-11-01T10:00=-540 2027-03-14T11:00=-480 "
        "2027-11-07T10:00=-540 2028-03-12T11:00=-480 2028-11-05T10:00=-540 "
        "2029-03-11T11:00=-480 2029-11-04T10:00=-540 2030-03-10T11:00=-480 "
        "2030-11-03T10:00=-540 "
    )),
    "ART": (-180, (
        "2007-12-30T03:00=-120 2008-03-16T02:00=-180 2008-10-19T03:00=-120 "
        "2009-03-15T02:00=-180 "
    )),
    "AT": (-240, (
        "2005-04-03T06:00=-180 2005-10-30T05:00=-240 2006-04-02T06:00=-180 "
        "2006-10-29T05:00=-240 2007-03-11T06:00=-180 2007-11-04T05:00=-240 "
        "2008-03-09T06:00=-180 2008-11-02T05:00=-240 2009-03-08T06:00=-180 "
        "2009-11-01T05:00=-240 2010-03-14T06:00=-180 2010-11-07T05:00=-240 "
        "2011-03-13T06:00=-180 2011-11-06T05:00=-240 2012-03-11T06:00=-180 "
        "2012-11-04T05:00=-240 2013-03-10T06:00=-180 2013-11-03T05:00=-240 "
        "2014-03-09T06:00=-180 2014-11-02T05:00=-240 2015-03-08T06:00=-180 "
        "2015-11-01T05:00=-240 2016-03-13T06:00=-180 2016-11-06T05:00=-240 "
        "2017-03-12T06:00=-180 2017-11-05T05:00=-240 2018-03-11T06:00=-180 "
        "2018-11-04T05:00=-240 2019-03-10T06:00=-180 2019-11-03T05:00=-240 "
        "2020-03-08T06:00=-180 2020-11-01T05:00=-240 2021-03-14T06:00=-180 "
        "2021-11-07T05:00=-240 2022-03-13T06:00=-180 2022-11-06T05:00=-240 "
        "2023-03-12T06:00=-180 2023-11-05T05:00=-240 2024-03-10T06:00=-180 "
        "2024-11-03T05:00=-240 2025-03-09T06:00=-180 2025-11-02T05:00=-240 "
        "2026-03-08T06:00=-180 2026-11-01T05:00=-240 2027-03-14T06:00=-180 "
        "2027-11-07T05:00=-240 2028-03-12T06:00=-180 2028-11-05T05:00=-240 "
        "2029-03-11T06:00=-180 2029-11-04T05:00=-240 2030-03-10T06:00=-180 "
        "2030-11-03T05:00=-240 "
    )),
    "AWST": (480, (
        "2006-12-02T18:00=540 2007-03-24T18:00=480 2007-10-27T18:00=540 2008-03-29T18:00=480 "
        "2008-10-25T18:00=540 2009-03-28T18:00=480 "
    )),
    "BRT": (-120, (
        "2005-02-20T02:00=-180 2005-10-16T03:00=-120 2006-02-19T02:00=-180 "
        "2006-11-05T03:00=-120 2007-02-25T02:00=-180 2007-10-14T03:00=-120 "
        "2008-02-17T02:00=-180 2008-10-19T03:00=-120 2009-02-15T02:00=-180 "
        "2009-10-18T03:00=-120 2010-02-21T02:00=-180 2010-10-17T03:00=-120 "
        "2011-02-20T02:00=-180 2011-10-16T03:00=-120 2012-02-26T02:00=-180 "
        "2012-10-21T03:00=-120 2013-02-17T02:00=-180 2013-10-20T03:00=-120 "
        "2014-02-16T02:00=-180 2014-10-19T03:00=-120 2015-02-22T02:00=-180 "
        "2015-10-18T03:00=-120 2016-02-21T02:00=-180 2016-10-16T03:00=-120 "
        "2017-02-19T02:00=-180 2017-10-15T03:00=-120 2018-02-18T02:00=-180 "
        "2018-11-04T03:00=-120 2019-02-17T02:00=-180 "
    )),
    "CCT": (480, ""),
    "CET": (60, (
        "2005-03-27T01:00=120 2005-10-30T01:00=60 2006-03-26T01:00=120 2006-10-29T01:00=60 "
        "2007-03-25T01:00=120 2007-10-28T01:00=60 2008-03-30T01:00=120 2008-10-26T01:00=60 "
        "2009-03-29T01:00=120 2009-10-25T01:00=60 2010-03-28T01:00=120 2010-10-31T01:00=60 "
        "2011-03-27T01:00=120 2011-10-30T01:00=60 2012-03-25T01:00=120 2012-10-28T01:00=60 "
        "2013-03-31T01:00=120 2013-10-27T01:00=60 2014-03-30T01:00=120 2014-10-26T01:00=60 "
        "2015-03-29T01:00=120 2015-10-25T01:00=60 2016-03-27T01:00=120 2016-10-30T01:00=60 "
        "2017-03-26T01:00=120 2017-10-29T01:00=60 2018-03-25T01:00=120 2018-10-28T01:00=60 "
        "2019-03-31T01:00=120 2019-10-27T01:00=60 2020-03-29T01:00=120 2020-10-25T01:00=60 "
        "2021-03-28T01:00=120 2021-10-31T01:00=60 2022-03-27T01:00=120 2022-10-30T01:00=60 "
        "2023-03-26T01:00=120 2023-10-29T01:00=60 2024-03-31T01:00=120 2024-10-27T01:00=60 "
        "2025-03-30T01:00=120 2025-10-26T01:00=60 2026-03-29T01:00=120 2026-10-25T01:00=60 "
        "2027-03-28T01:00=120 2027-10-31T01:00=60 2028-03-26T01:00=120 2028-10-29T01:00=60 "
        "2029-03-25T01:00=120 2029-10-28T01:00=60 2030-03-31T01:00=120 2030-10-27T01:00=60 "
    )),
    "CT": (-360, (
        "2005-04-03T08:00=-300 2005-10-30T07:00=-360 2006-04-02T08:00=-300 "
        "2006-10-29T07:00=-360 2007-03-11T08:00=-300 2007-11-04T07:00=-360 "
        "2008-03-09T08:00=-300 2008-11-02T07:00=-360 2009-03-08T08:00=-300 "
        "2009-11-01T07:00=-360 2010-03-14T08:00=-300 2010-11-07T07:00=-360 "
        "2011-03-13T08:00=-300 2011-11-06T07:00=-360 2012-03-11T08:00=-300 "
        "2012-11-04T07:00=-360 2013-03-10T08:00=-300 2013-11-03T07:00=-360 "
        "2014-03-09T08:00=-300 2014-11-02T07:00=-360 2015-03-08T08:00=-300 "
        "2015-11-01T07:00=-360 2016-03-13T08:00=-300 2016-11-06T07:00=-360 "
        "2017-03-12T08:00=-300 2017-11-05T07:00=-360 2018-03-11T08:00=-300 "
        "2018-11-04T07:00=-360 2019-03-10T08:00=-300 2019-11-03T07:00=-360 "
        "2020-03-08T08:00=-300 2020-11-01T07:00=-360 2021-03-14T08:00=-300 "
        "2021-11-07T07:00=-360 2022-03-13T08:00=-300 2022-11-06T07:00=-360 "
        "2023-03-12T08:00=-300 2023-11-05T07:00=-360 2024-03-10T08:00=-300 "
        "2024-11-03T07:00=-360 2025-03-09T08:00=-300 2025-11-02T07:00=-360 "
        "2026-03-08T08:00=-300 2026-11-01T07:00=-360 2027-03-14T08:00=-300 "
        "2027-11-07T07:00=-360 2028-03-12T08:00=-300 2028-11-05T07:00=-360 "
        "2029-03-11T08:00=-300 2029-11-04T07:00=-360 2030-03-10T08:00=-300 "
        "2030-11-03T07:00=-360 "
    )),
    "EET": (120, (
        "2005-03-27T01:00=180 2005-10-30T01:00=120 2006-03-26T01:00=180 2006-10-29T01:00=120 "
        "2007-03-25T01:00=180 2007-10-28T01:00=120 2008-03-30T01:00=180 2008-10-26T01:00=120 "
        "2009-03-29T01:00=180 2009-10-25T01:00=120 2010-03-28T01:00=180 2010-10-31T01:00=120 "
        "2011-03-27T01:00=180 2011-10-30T01:00=120 2012-03-25T01:00=180 2012-10-28T01:00=120 "
        "2013-03-31T01:00=180 2013-10-27T01:00=120 2014-03-30T01:00=180 2014-10-26T01:00=120 "
        "2015-03-29T01:00=180 2015-10-25T01:00=120 2016-03-27T01:00=180 2016-10-30T01:00=120 "
        "2017-03-26T01:00=180 2017-10-29T01:00=120 2018-03-25T01:00=180 2018-10-28T01:00=120 "
        "2019-03-31T01:00=180 2019-10-27T01:00=120 2020-03-29T01:00=180 2020-10-25T01:00=120 "
        "2021-03-28T01:00=180 2021-10-31T01:00=120 2022-03-27T01:00=180 2022-10-30T01:00=120 "
        "2023-03-26T01:00=180 2023-10-29T01:00=120 2024-03-31T01:00=180 2024-10-27T01:00=120 "
        "2025-03-30T01:00=180 2025-10-26T01:00=120 2026-03-29T01:00=180 2026-10-25T01:00=120 "
        "2027-03-28T01:00=180 2027-10-31T01:00=120 2028-03-26T01:00=180 2028-10-29T01:00=120 "
        "2029-03-25T01:00=180 2029-10-28T01:00=120 2030-03-31T01:00=180 2030-10-27T01:00=120 "
    )),
    "ET": (-300, (
        "2005-04-03T07:00=-240 2005-10-30T06:00=-300 2006-04-02T07:00=-240 "
        "2006-10-29T06:00=-300 2007-03-11T07:00=-240 2007-11-04T06:00=-300 "
        "2008-03-09T07:00=-240 2008-11-02T06:00=-300 2009-03-08T07:00=-240 "
        "2009-11-01T06:00=-300 2010-03-14T07:00=-240 2010-11-07T06:00=-300 "
        "2011-03-13T07:00=-240 2011-11-06T06:00=-300 2012-03-11T07:00=-240 "
        "2012-11-04T06:00=-300 2013-03-10T07:00=-240 2013-11-03T06:00=-300 "
        "2014-03-09T07:00=-240 2014-11-02T06:00=-300 2015-03-08T07:00=-240 "
        "2015-11-01T06:00=-300 2016-03-13T07:00=-240 2016-11-06T06:00=-300 "
        "2017-03-12T07:00=-240 2017-11-05T06:00=-300 2018-03-11T07:00=-240 "
        "2018-11-04T06:00=-300 2019-03-10T07:00=-240 2019-11-03T06:00=-300 "
        "2020-03-08T07:00=-240 2020-11-01T06:00=-300 2021-03-14T07:00=-240 "
        "2021-11-07T06:00=-300 2022-03-13T07:00=-240 2022-11-06T06:00=-300 "
        "2023-03-12T07:00=-240 2023-11-05T06:00=-300 2024-03-10T07:00=-240 "
        "2024-11-03T06:00=-300 2025-03-09T07:00=-240 2025-11-02T06:00=-300 "
        "2026-03-08T07:00=-240 2026-11-01T06:00=-300 2027-03-14T07:00=-240 "
        "2027-11-07T06:00=-300 2028-03-12T07:00=-240 2028-11-05T06:00=-300 "
        "2029-03-11T07:00=-240 2029-11-04T06:00=-300 2030-03-10T07:00=-240 "
        "2030-11-03T06:00=-300 "
    )),
    "GMT": (0, ""),
    "HST": (-600, ""),
    "IST": (330, ""),
    "JST": (540, ""),
    "KT": (540, ""),
    "MSK": (180, (
        "2005-03-26T23:00=240 2005-10-29T23:00=180 2006-03-25T23:00=240 2006-10-28T23:00=180 "
        "2007-03-24T23:00=240 2007-10-27T23:00=180 2008-03-29T23:00=240 2008-10-25T23:00=180 "
        "2009-03-28T23:00=240 2009-10-24T23:00=180 2010-03-27T23:00=240 2010-10-30T23:00=180 "
        "2011-03-26T23:00=240 2014-10-25T22:00=180 "
    )),
    "MT": (-420, (
        "2005-04-03T09:00=-360 2005-10-30T08:00=-420 2006-04-02T09:00=-360 "
        "2006-10-29T08:00=-420 2007-03-11T09:00=-360 2007-11-04T08:00=-420 "
        "2008-03-09T09:00=-360 2008-11-02T08:00=-420 2009-03-08T09:00=-360 "
        "2009-11-01T08:00=-420 2010-03-14T09:00=-360 2010-11-07T08:00=-420 "
        "2011-03-13T09:00=-360 2011-11-06T08:00=-420 2012-03-11T09:00=-360 "
        "2012-11-04T08:00=-420 2013-03-10T09:00=-360 2013-11-03T08:00=-420 "
        "2014-03-09T09:00=-360 2014-11-02T08:00=-420 2015-03-08T09:00=-360 "
        "2015-11-01T08:00=-420 2016-03-13T09:00=-360 2016-11-06T08:00=-420 "
        "2017-03-12T09:00=-360 2017-11-05T08:00=-420 2018-03-11T09:00=-360 "
        "2018-11-04T08:00=-420 2019-03-10T09:00=-360 2019-11-03T08:00=-420 "
        "2020-03-08T09:00=-360 2020-11-01T08:00=-420 2021-03-14T09:00=-360 "
        "2021-11-07T08:00=-420 2022-03-13T09:00=-360 2022-11-06T08:00=-420 "
        "2023-03-12T09:00=-360 2023-11-05T08:00=-420 2024-03-10T09:00=-360 "
        "2024-11-03T08:00=-420 2025-03-09T09:00=-360 2025-11-02T08:00=-420 "
        "2026-03-08T09:00=-360 2026-11-01T08:00=-420 2027-03-14T09:00=-360 "
        "2027-11-07T08:00=-420 2028-03-12T09:00=-360 2028-11-05T08:00=-420 "
        "2029-03-11T09:00=-360 2029-11-04T08:00=-420 2030-03-10T09:00=-360 "
        "2030-11-03T08:00=-420 "
    )),
    "NT": (-210, (
        "2005-04-03T03:31=-150 2005-10-30T02:31=-210 2006-04-02T03:31=-150 "
        "2006-10-29T02:31=-210 2007-03-11T03:31=-150 2007-11-04T02:31=-210 "
        "2008-03-09T03:31=-150 2008-11-02T02:31=-210 2009-03-08T03:31=-150 "
        "2009-11-01T02:31=-210 2010-03-14T03:31=-150 2010-11-07T02:31=-210 "
        "2011-03-13T03:31=-150 2011-11-06T04:30=-210 2012-03-11T05:30=-150 "
        "2012-11-04T04:30=-210 2013-03-10T05:30=-150 2013-11-03T04:30=-210 "
        "2014-03-09T05:30=-150 2014-11-02T04:30=-210 2015-03-08T05:30=-150 "
        "2015-11-01T04:30=-210 2016-03-13T05:30=-150 2016-11-06T04:30=-210 "
        "2017-03-12T05:30=-150 2017-11-05T04:30=-210 2018-03-11T05:30=-150 "
        "2018-11-04T04:30=-210 2019-03-10T05:30=-150 2019-11-03T04:30=-210 "
        "2020-03-08T05:30=-150 2020-11-01T04:30=-210 2021-03-14T05:30=-150 "
        "2021-11-07T04:30=-210 2022-03-13T05:30=-150 2022-11-06T04:30=-210 "
        "2023-03-12T05:30=-150 2023-11-05T04:30=-210 2024-03-10T05:30=-150 "
        "2024-11-03T04:30=-210 2025-03-09T05:30=-150 2025-11-02T04:30=-210 "
        "2026-03-08T05:30=-150 2026-11-01T04:30=-210 2027-03-14T05:30=-150 "
        "2027-11-07T04:30=-210 2028-03-12T05:30=-150 2028-11-05T04:30=-210 "
        "2029-03-11T05:30=-150 2029-11-04T04:30=-210 2030-03-10T05:30=-150 "
        "2030-11-03T04:30=-210 "
    )),
    "NZT": (780, (
        "2005-03-19T14:00=720 2005-10-01T14:00=780 2006-03-18T14:00=720 2006-09-30T14:00=780 "
        "2007-03-17T14:00=720 2007-09-29T14:00=780 2008-04-05T14:00=720 2008-09-27T14:00=780 "
        "2009-04-04T14:00=720 2009-09-26T14:00=780 2010-04-03T14:00=720 2010-09-25T14:00=780 "
        "2011-04-02T14:00=720 2011-09-24T14:00=780 2012-03-31T14:00=720 2012-09-29T14:00=780 "
        "2013-04-06T14:00=720 2013-09-28T14:00=780 2014-04-05T14:00=720 2014-09-27T14:00=780 "
        "2015-04-04T14:00=720 2015-09-26T14:00=780 2016-04-02T14:00=720 2016-09-24T14:00=780 "
        "2017-04-01T14:00=720 2017-09-23T14:00=780 2018-03-31T14:00=720 2018-09-29T14:00=780 "
        "2019-04-06T14:00=720 2019-09-28T14:00=780 2020-04-04T14:00=720 2020-09-26T14:00=780 "
        "2021-04-03T14:00=720 2021-09-25T14:00=780 2022-04-02T14:00=720 2022-09-24T14:00=780 "
        "2023-04-01T14:00=720 2023-09-23T14:00=780 2024-04-06T14:00=720 2024-09-28T14:00=780 "
        "2025-04-05T14:00=720 2025-09-27T14:00=780 2026-04-04T14:00=720 2026-09-26T14:00=780 "
        "2027-04-03T14:00=720 2027-09-25T14:00=780 2028-04-01T14:00=720 2028-09-23T14:00=780 "
        "2029-03-31T14:00=720 2029-09-29T14:00=780 2030-04-06T14:00=720 2030-09-28T14:00=780 "
    )),
    "PT": (-480, (
        "2005-04-03T10:00=-420 2005-10-30T09:00=-480 2006-04-02T10:00=-420 "
        "2006-10-29T09:00=-480 2007-03-11T10:00=-420 2007-11-04T09:00=-480 "
        "2008-03-09T10:00=-420 2008-11-02T09:00=-480 2009-03-08T10:00=-420 "
        "2009-11-01T09:00=-480 2010-03-14T10:00=-420 2010-11-07T09:00=-480 "
        "2011-03-13T10:00=-420 2011-11-06T09:00=-480 2012-03-11T10:00=-420 "
        "2012-11-04T09:00=-480 2013-03-10T10:00=-420 2013-11-03T09:00=-480 "
        "2014-03-09T10:00=-420 2014-11-02T09:00=-480 2015-03-08T10:00=-420 "
        "2015-11-01T09:00=-480 2016-03-13T10:00=-420 2016-11-06T09:00=-480 "
        "2017-03-12T10:00=-420 2017-11-05T09:00=-480 2018-03-11T10:00=-420 "
        "2018-11-04T09:00=-480 2019-03-10T10:00=-420 2019-11-03T09:00=-480 "
        "2020-03-08T10:00=-420 2020-11-01T09:00=-480 2021-03-14T10:00=-420 "
        "2021-11-07T09:00=-480 2022-03-13T10:00=-420 2022-11-06T09:00=-480 "
        "2023-03-12T10:00=-420 2023-11-05T09:00=-480 2024-03-10T10:00=-420 "
        "2024-11-03T09:00=-480 2025-03-09T10:00=-420 2025-11-02T09:00=-480 "
        "2026-03-08T10:00=-420 2026-11-01T09:00=-480 2027-03-14T10:00=-420 "
        "2027-11-07T09:00=-480 2028-03-12T10:00=-420 2028-11-05T09:00=-480 "
        "2029-03-11T10:00=-420 2029-11-04T09:00=-480 2030-03-10T10:00=-420 "
        "2030-11-03T09:00=-480 "
    )),
    "WET": (0, (
        "2005-03-27T01:00=60 2005-10-30T01:00=0 2006-03-26T01:00=60 2006-10-29T01:00=0 "
        "2007-03-25T01:00=60 2007-10-28T01:00=0 2008-03-30T01:00=60 2008-10-26T01:00=0 "
        "2009-03-29T01:00=60 2009-10-25T01:00=0 2010-03-28T01:00=60 2010-10-31T01:00=0 "
        "2011-03-27T01:00=60 2011-10-30T01:00=0 2012-03-25T01:00=60 2012-10-28T01:00=0 "
        "2013-03-31T01:00=60 2013-10-27T01:00=0 2014-03-30T01:00=60 2014-10-26T01:00=0 "
        "2015-03-29T01:00=60 2015-10-25T01:00=0 2016-03-27T01:00=60 2016-10-30T01:00=0 "
        "2017-03-26T01:00=60 2017-10-29T01:00=0 2018-03-25T01:00=60 2018-10-28T01:00=0 "
        "2019-03-31T01:00=60 2019-10-27T01:00=0 2020-03-29T01:00=60 2020-10-25T01:00=0 "
        "2021-03-28T01:00=60 2021-10-31T01:00=0 2022-03-27T01:00=60 2022-10-30T01:00=0 "
        "2023-03-26T01:00=60 2023-10-29T01:00=0 2024-03-31T01:00=60 2024-10-27T01:00=0 "
        "2025-03-30T01:00=60 2025-10-26T01:00=0 2026-03-29T01:00=60 2026-10-25T01:00=0 "
        "2027-03-28T01:00=60 2027-10-31T01:00=0 2028-03-26T01:00=60 2028-10-29T01:00=0 "
        "2029-03-25T01:00=60 2029-10-28T01:00=0 2030-03-31T01:00=60 2030-10-27T01:00=0 "
    )),
}

PS_REFERENCE = {
    "ACST": "ACST", "ACT": "ACST", "AEST": "AEST", "AET": "AEST", "AKT": "AKT", "ART": "ART",
    "AT": "AT", "AWST": "AWST", "AWT": "AWST", "BRT": "BRT", "CCT": "CCT", "CET": "CET",
    "CT": "CT", "EET": "EET", "ET": "ET", "GMT": "GMT", "HST": "HST", "HT": "HST", "IST": "IST",
    "JST": "JST", "JT": "JST", "KT": "KT", "MSK": "MSK", "MT": "MT", "NT": "NT", "NZT": "NZT",
    "PT": "PT", "UTC": "GMT", "WET": "WET",
}


def _utc(text):
    return dt.datetime.strptime(text, "%Y-%m-%dT%H:%M").replace(tzinfo=dt.timezone.utc)


def _expected_offset(rules, moment):
    base, changes = rules
    minutes = base
    for token in changes.split():
        when, new = token.split("=")
        if _utc(when) <= moment:
            minutes = int(new)
    return minutes


def test_ps_zones_follow_their_reference_rules_2005_2030():
    import zoneinfo

    assert set(PS_REFERENCE) == set(clock.PS_ZONES)
    start, end = _utc("2005-01-01T00:00"), _utc("2031-01-01T00:00")
    for abbrev, iana in clock.PS_ZONES.items():
        rules = REFERENCE_RULES[PS_REFERENCE[abbrev]]
        zone = zoneinfo.ZoneInfo(iana)

        def actual(moment):
            return int(moment.astimezone(zone).utcoffset().total_seconds()) // 60

        probes = []
        moment = start
        while moment < end:                       # every 6 hours: no unlisted change
            probes.append(moment)
            moment += dt.timedelta(hours=6)
        for token in rules[1].split():            # each listed change, the minute around it
            at = _utc(token.split("=")[0])
            probes += [at - dt.timedelta(minutes=1), at]
        for moment in probes:
            assert actual(moment) == _expected_offset(rules, moment), (abbrev, iana, moment)


def test_partypoker_fixed_offsets(zone):
    zone("UTC")
    p = partypoker.parse_hand_history(_pp("Sunday, January 05, 19:00:42 EST 2014"))
    assert p.played_at_utc == D(2014, 1, 6, 0, 0, 42)
    assert partypoker.parse_hand_history(_pp("Sunday, July 06, 19:00:42 EDT 2014")).played_at_utc == D(2014, 7, 6, 23, 0, 42)
    assert partypoker.parse_hand_history(_pp("Sunday, July 06, 19:00:42 CEST 2014")).played_at_utc == D(2014, 7, 6, 17, 0, 42)
    assert partypoker.parse_hand_history(_pp("Sunday, January 05, 19:00:42 GMT 2014")).played_at_utc == D(2014, 1, 5, 19, 0, 42)
    # BST = British Summer Time here (Hand2Note shows -03:00); not checked against its output
    assert partypoker.parse_hand_history(_pp("Sunday, July 06, 19:00:42 BST 2014")).played_at_utc == D(2014, 7, 6, 18, 0, 42)
    # unknown: read as UTC, the hand imports (Hand2Note does not import it)
    assert partypoker.parse_hand_history(_pp("Sunday, July 06, 19:00:42 QQQ 2014")).played_at_utc == D(2014, 7, 6, 19, 0, 42)


def test_winamax_states_utc(zone):
    zone("Europe/Paris")
    text = (FIXTURES / "winamax" / "basic.txt").read_text(encoding="utf-8-sig")
    p = winamax.parse_hand_history(winamax.split_hands(text)[0])
    assert p.played_at_utc == D(2024, 1, 15, 14, 30)
    assert p.played_at == D(2024, 1, 15, 15, 30)


@pytest.mark.parametrize("name", ["Europe/Moscow", "America/Los_Angeles", "UTC"])
def test_gg_header_is_utc(zone, name):
    zone(name)
    p = ggpoker.parse_hand_history(_gg("2026/03/10 18:00:00"))
    assert p.played_at_utc == D(2026, 3, 10, 18)
    assert p.played_at == clock.to_local(D(2026, 3, 10, 18))
    assert ggpoker.CLOCK == clock.UTC


@pytest.mark.parametrize("name", ["Europe/Moscow", "America/Los_Angeles", "UTC"])
def test_rooms_without_a_zone_keep_their_header_time(zone, name):
    zone(name)
    t = (FIXTURES / "poker888" / "basic.txt").read_text(encoding="utf-8-sig")
    p = poker888.parse_hand_history(poker888.split_hands(t)[0])
    assert p.played_at == D(2024, 1, 15, 14, 30)   # "*** 15 01 2024 14:30:00"
    t = (FIXTURES / "wpn" / "basic.txt").read_text(encoding="utf-8-sig")
    p = wpn.parse_hand_history(wpn.split_hands(t)[0])
    assert p.played_at == D(2024, 1, 15, 14, 30)


def test_shift_moves_the_local_time(zone):
    from app.import_worker import apply_shift
    zone("Europe/Moscow")
    p = pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 ET"))
    apply_shift(p, {pokerstars.SITE_ID: 3})
    assert p.played_at == clock.to_local(D(2014, 1, 6, 9, 42, 52)) == D(2014, 1, 6, 13, 42, 52)
    assert p.played_at_utc == D(2014, 1, 6, 6, 42, 52)   # the stored UTC stays unshifted


def test_ps_rake_rule_date_is_utc(zone):
    from app.rake_rules import street_rake_rule
    zone("UTC")
    # 2016-03-27 22:00 ET = 2016-03-28 02:00 UTC: already the new tables in Hand2Note
    late = pokerstars.parse_hand_history(_ps("2016/03/27 22:00:00 ET"))
    early = pokerstars.parse_hand_history(_ps("2016/03/27 19:00:00 ET"))
    assert late.played_at_utc >= D(2016, 3, 28) > early.played_at_utc
    assert street_rake_rule(late) == street_rake_rule(pokerstars.parse_hand_history(_ps("2016/04/02 12:00:00 ET")))


# ── sessions and date filters on one clock ─────────────────────────────────────────────


def test_rooms_line_up_in_one_session(zone):
    zone("Europe/Moscow")
    ps = pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 ET"))     # 10:42:52 Moscow
    gg = ggpoker.parse_hand_history(_gg("2014/01/06 06:44:00"))         # GG in UTC: 10:44 Moscow
    sessions = sh.split_sessions([("ps", ps.played_at), ("gg", gg.played_at)], 600)
    assert len(sessions) == 1


def test_today_puts_an_et_hand_in_the_local_day(zone):
    zone("Europe/Moscow")
    p = pokerstars.parse_hand_history(_ps("2014/01/06 23:30:00 ET"))   # 2014-01-07 08:30 Moscow
    assert played_at_filter("2014-01-07", "2014-01-07")(p.played_at)
    assert not played_at_filter("2014-01-06", "2014-01-06")(p.played_at)


# ── stored times: relocalize, rebuild, shifts ──────────────────────────────────────────


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _times(db):
    return dict(db.execute("SELECT id, played_at FROM hands").fetchall())


def _seed_rooms(db):
    insert_parsed_hand(db, pokerstars.parse_hand_history(_ps("2014/01/06 1:42:52 ET", "1001")))
    insert_parsed_hand(db, ggpoker.parse_hand_history(_gg("2014/01/06 10:44:00", "RC1002")))
    t = (FIXTURES / "poker888" / "basic.txt").read_text(encoding="utf-8-sig")
    insert_parsed_hand(db, poker888.parse_hand_history(poker888.split_hands(t)[0]))
    db.execute("INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)", [str(app_db.STAT_VERSION)])
    cs.ensure_rebuild_fingerprint(db)


def test_relocalize_follows_the_computer_zone(db, zone):
    zone("UTC")
    _seed_rooms(db)
    clock_db.store_state(db, {})
    before = _times(db)
    assert before["1001"] == D(2014, 1, 6, 6, 42, 52) and before["RC1002"] == D(2014, 1, 6, 10, 44)
    zone("Europe/Moscow")
    gen = data_generation.current()
    clock_db.check_local_zone(db)
    after = _times(db)
    assert after["1001"] == D(2014, 1, 6, 10, 42, 52)
    # GG states UTC; they move with the zone, as in Hand2Note
    assert after["RC1002"] == D(2014, 1, 6, 14, 44)
    assert data_generation.current() != gen
    first, last = db.execute("SELECT MIN(first_seen), MAX(last_seen) FROM players").fetchone()
    assert first == min(after.values()) and last == max(after.values())
    # idempotent
    assert clock_db.relocalize(db, {}) == 0
    assert clock_db.read_state(db)["local_signature"] == clock.local_signature()


def test_rebuild_keeps_the_local_room_utc_and_fills_old_rows(db, zone):
    zone("UTC")
    _seed_rooms(db)
    db.execute("UPDATE hands SET played_at_utc = NULL WHERE id = '1001'")    # an older version's row
    zone("Europe/Moscow")
    _run_rebuild_sync(db)
    after = _times(db)
    utc = dict(db.execute("SELECT id, played_at_utc FROM hands").fetchall())
    assert utc["1001"] == D(2014, 1, 6, 6, 42, 52) and after["1001"] == D(2014, 1, 6, 10, 42, 52)
    # GG's header is UTC: re-read, the same instant
    assert utc["RC1002"] == D(2014, 1, 6, 10, 44) and after["RC1002"] == D(2014, 1, 6, 14, 44)
    # 888's UTC from the import (zone UTC) survives the rebuild: a local-clock room
    h888 = db.execute("SELECT id FROM hands WHERE site_id = ?", [poker888.SITE_ID]).fetchone()[0]
    assert utc[h888] == D(2024, 1, 15, 14, 30) and after[h888] == D(2024, 1, 15, 17, 30)


def _wait_rebuild():
    for _ in range(200):
        if not app_db.get_rebuild_status()["active"]:
            return
        time.sleep(0.05)
    raise AssertionError("rebuild did not finish")


def test_shift_change_requires_a_rebuild_and_rebuilds_times_only(client, db, zone, monkeypatch):
    zone("UTC")
    _seed_rooms(db)
    clock_db.ensure_state(db)
    assert client.get("/api/health").json()["rebuild_required"] is False
    r = client.put("/api/config/rooms", json={"time_zone_shift": {"PS": 3, "GG": 0}})
    assert r.status_code == 200 and r.json()["value"] == {"time_zone_shift": {"PS": 3}}
    h = client.get("/api/health").json()
    assert h["rebuild_required"] is True and h["rebuild_reason"] == "settings"
    # an import before the rebuild stays on the applied clock (no shift yet)
    insert_parsed_hand(db, pokerstars.parse_hand_history(_ps("2014/01/06 2:00:00 ET", "1003")))
    assert _times(db)["1003"] == D(2014, 1, 6, 7)
    # the rebuild only rewrites the times (no re-parse)
    import app.api.import_hands as ih
    monkeypatch.setattr(ih, "_run_rebuild_sync", lambda *a, **k: (_ for _ in ()).throw(AssertionError("full rebuild")))
    hp_before = db.execute("SELECT COUNT(*) FROM hand_players").fetchone()[0]
    assert client.post("/api/import/rebuild").json()["status"] == "started"
    _wait_rebuild()
    assert app_db.get_rebuild_status()["error"] is None
    t = _times(db)
    assert t["1001"] == D(2014, 1, 6, 9, 42, 52) and t["1003"] == D(2014, 1, 6, 10)
    assert t["RC1002"] == D(2014, 1, 6, 10, 44)   # other rooms unchanged
    assert db.execute("SELECT COUNT(*) FROM hand_players").fetchone()[0] == hp_before
    assert client.get("/api/health").json()["rebuild_required"] is False
    # imports now use the new shift
    insert_parsed_hand(db, pokerstars.parse_hand_history(_ps("2014/01/06 2:10:00 ET", "1004")))
    assert _times(db)["1004"] == D(2014, 1, 6, 10, 10)


def test_rooms_section_validation(client):
    assert client.get("/api/config/rooms").json()["value"] == {"time_zone_shift": {}}
    assert client.put("/api/config/rooms", json={"time_zone_shift": {"XX": 1}}).status_code == 422
    assert client.put("/api/config/rooms", json={"time_zone_shift": {"PS": 24}}).status_code == 422
    assert client.put("/api/config/rooms", json={"time_zone_shift": {"PS": 1.5}}).status_code == 422
    assert client.put("/api/config/rooms", json={"time_zone_shift": {"WMX": -23}}).status_code == 200
    assert client.delete("/api/config/rooms").json()["is_default"] is True


def test_sites_say_how_times_are_read(client):
    clocks = {s["code"]: s["clock"] for s in client.get("/api/sites").json()}
    # iPoker (IP) is no longer read: its sites row is not listed
    assert clocks == {"GG": "utc", "PS": "stated", "888": "local", "WPN": "local",
                      "WMX": "utc", "PP": "stated"}


def test_no_banner_for_shifts_without_hands(client, db):
    clock_db.ensure_state(db)
    client.put("/api/config/rooms", json={"time_zone_shift": {"PS": 2}})
    assert client.get("/api/health").json()["rebuild_required"] is False
