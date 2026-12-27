"""PokerStars per-street rake (SPEC §9): the published table row a cash hand falls in, and the
rake taken from a gross pot.

Scope: only PokerStars cash hands get a per-street rule; every other room's rake (and a
PokerStars hand without a row) is read from the hand text.

Data: every table is a tuple of `Row` literals, one per row of the published page, with the
page's columns: the big blinds the row covers (`low` to `high`, both included; `high` None
for "and above"), the percent, and the cap for 2, 3-4 and 5+ players. `_SCHEDULE` lists the
tables of each currency newest first under the day they came into force; a lookup takes the
first one not after the hand's day.

Source of every table: PokerStars' "Poker Table Rake" page,
https://www.pokerstars.com/poker/room/rake/ (current page fetched 2026-11-14), and its
Wayback Machine captures https://web.archive.org/web/<capture>/https://www.pokerstars.com/
poker/room/rake/ ; the captures each table was read from are named above it. "No Limit and
Pot Limit" tables only. The pages say: "Ring game rake is calculated as a true percentage
using the 'round half to even' method of rounding", and "'Number of players' ... refers to
the players who were dealt into that particular hand".

Change dates (first day of the new tables, at 00:00 UTC):
- 2012-02-01: the true-percentage tables "as of February 1, 2012" (capture 20120206120334);
  before it PokerStars charged incremental rake (capture 20111228142847), which is no share
  with a cap: no rule (not checked against Hand2Note's output).
- 2014-11-04: the full GBP table. Seen first in capture 20150106052750, absent from
  20140906053947; the date is the one PokerStars announced for its late-2014 rake changes,
  not established; not checked against Hand2Note's output.
- 2016-03-28: PokerNews, "PokerStars Announces Rake Increase" (March 2016): "The changes,
  which will take effect March 28". Agrees with the captures: 20151223062717 still shows the
  old tables, 20160405202100 the new ones (20160321192710 is the pre-announcement).
- 2024-04-02: pokerfuse, "PokerStars to increase rake in cash games and SNGs" (2024): "come
  into effect on Tuesday, April 2", Zoom tables excluded (captures 20240304123524 before,
  20240527130339 after).
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import ROUND_HALF_EVEN, Decimal
from typing import NamedTuple

from app.money import big_blind_unit

SITE_PS = 2


class Row(NamedTuple):
    """One row of a published table (amounts as printed, in the table's currency)."""
    low: str                # smallest big blind of the row
    high: str | None        # largest big blind of the row; None = "and above"
    percent: str
    cap_2: str              # cap, 2 players dealt in
    cap_3_4: str            # cap, 3-4 players
    cap_5_plus: str         # cap, 5 or more players

    def covers(self, bb: Decimal) -> bool:
        return Decimal(self.low) <= bb and (self.high is None or bb <= Decimal(self.high))


# ── the tables ──

# USD 2012-02-01 .. 2016-03-27. Captures 20120206120334 .. 20151223062717 (20120424153545,
# 20120906015853, 20131005205232, 20140906053947, 20150106052750, 20150525221709 agree);
# the $0.03/$0.06 row is listed on 20120206120334 only.
USD_2012 = (
    Row("0.02", "0.02", "3.50", "0.30", "0.30", "0.30"),
    Row("0.05", "0.05", "4.15", "0.50", "0.50", "1.00"),
    Row("0.06", "0.06", "4.25", "0.50", "0.50", "1.00"),
    Row("0.10", "0.16", "4.50", "0.50", "1.00", "1.50"),
    Row("0.25", "0.25", "4.50", "0.50", "1.00", "2.00"),
    Row("0.50", "0.50", "4.50", "0.50", "1.50", "2.50"),
    Row("1", "6", "4.50", "0.50", "1.50", "2.80"),
    Row("10", "20", "4.50", "0.50", "1.50", "3.00"),
    Row("50", "50", "4.50", "0.50", "2.00", "3.00"),
    Row("100", "100", "4.50", "2.00", "3.00", "5.00"),
    Row("200", None, "4.50", "2.00", "5.00", "5.00"),
)

# EUR 2012-02-01 .. 2016-03-27. Same captures as USD_2012.
EUR_2012 = (
    Row("0.02", "0.02", "3.50", "0.25", "0.25", "0.25"),
    Row("0.05", "0.05", "4.15", "0.50", "0.50", "0.75"),
    Row("0.10", "0.10", "4.50", "0.50", "0.75", "1.25"),
    Row("0.25", "0.25", "4.50", "0.50", "0.75", "1.50"),
    Row("0.50", "0.50", "4.50", "0.50", "1.25", "2.00"),
    Row("1", "6", "4.50", "0.50", "1.25", "2.15"),
    Row("10", "10", "4.50", "0.50", "1.25", "2.25"),
)

# GBP 2012-02-01 .. 2014-11-03: one row. Captures 20120206120334 .. 20140906053947.
GBP_2012 = (
    Row("0.25", "0.25", "4.50", "0.50", "0.50", "1.25"),
)

# GBP 2014-11-04 .. 2016-03-27. Captures 20150106052750, 20150525221709, 20151223062717.
GBP_2014 = (
    Row("0.02", "0.02", "3.50", "0.20", "0.20", "0.20"),
    Row("0.05", "0.05", "4.15", "0.30", "0.30", "0.60"),
    Row("0.10", "0.10", "4.50", "0.30", "0.60", "1.00"),
    Row("0.25", "0.25", "4.50", "0.30", "0.60", "1.25"),
    Row("0.50", "0.50", "4.50", "0.30", "1.00", "1.60"),
    Row("1", "2", "4.50", "0.30", "1.00", "1.80"),
)

# USD stakes from $0.10/$0.25 up, from 2016-03-28 (unchanged in 2024). Captures
# 20160405202100, 20170109004404, 20181215224624, 20190531074556, 20201225001306,
# 20211011074055, 20221205005845, 20231128161421, 20240304123524, and for 2024 on
# 20240527130339, 20240912055903, 20250716204122 and the current page. (The heads-up 5.0%
# high-stakes variant of the 20160321192710 pre-announcement is on no later capture: not used.)
_USD_2016_FROM_025 = (
    Row("0.25", "0.25", "4.50", "0.50", "1.00", "2.00"),
    Row("0.50", "0.50", "5.00", "0.75", "0.75", "2.00"),
    Row("1", "1", "5.00", "1.00", "1.00", "2.50"),
    Row("2", "2", "5.00", "1.25", "1.25", "2.75"),
    Row("4", "4", "5.00", "1.50", "1.50", "3.00"),
    Row("5", "5", "5.00", "1.50", "1.50", "3.00"),
    Row("6", "6", "5.00", "1.50", "1.50", "3.50"),
    Row("10", "10", "4.50", "1.50", "1.50", "3.00"),
    Row("20", "20", "4.50", "1.75", "1.75", "3.00"),
    Row("50", "50", "4.50", "2.25", "2.00", "3.00"),
    Row("100", "100", "4.50", "2.50", "3.00", "5.00"),
    Row("200", None, "4.50", "3.00", "5.00", "5.00"),
)

# USD micro stakes 2016-03-28 .. 2024-04-01 (same captures up to 20240304123524).
_USD_MICRO_2016 = (
    Row("0.02", "0.02", "3.50", "0.30", "0.30", "0.30"),
    Row("0.05", "0.05", "4.15", "0.50", "0.50", "1.00"),
    Row("0.10", "0.16", "4.50", "0.50", "1.00", "1.50"),
)

# USD micro stakes from 2024-04-02, regular tables. Captures 20240527130339, 20240912055903,
# 20250716204122 and the current page.
_USD_MICRO_2024 = (
    Row("0.02", "0.02", "5.00", "1.00", "1.00", "1.00"),
    Row("0.05", "0.05", "5.00", "1.00", "1.00", "1.00"),
    Row("0.10", "0.10", "5.00", "1.00", "1.00", "1.00"),
)

# USD from 2024-04-02, "No Limit Hold'em Zoom Micro Stakes" (same captures). The other
# stakes of a Zoom hand read the regular rows.
_USD_ZOOM_MICRO_2024 = (
    Row("0.02", "0.02", "3.50", "0.30", "0.30", "0.30"),
    Row("0.05", "0.05", "4.15", "0.50", "0.50", "1.00"),
    Row("0.10", "0.10", "4.50", "0.50", "1.00", "1.50"),
)

USD_2016 = _USD_MICRO_2016 + _USD_2016_FROM_025
USD_2024 = _USD_MICRO_2024 + _USD_2016_FROM_025
USD_ZOOM_2024 = _USD_ZOOM_MICRO_2024 + _USD_2016_FROM_025

# EUR from 2016-03-28 (unchanged in 2024). Captures 20160405202100 .. 20250716204122 and the
# current page; the EUR 2.50/5 row is listed from 20201225001306 and used for the whole
# period (not checked against Hand2Note's output).
EUR_2016 = (
    Row("0.02", "0.02", "3.50", "0.25", "0.25", "0.25"),
    Row("0.05", "0.05", "4.15", "0.50", "0.50", "0.75"),
    Row("0.10", "0.10", "4.50", "0.50", "0.75", "1.25"),
    Row("0.25", "0.25", "4.50", "0.50", "0.75", "1.50"),
    Row("0.50", "0.50", "5.00", "0.70", "0.70", "1.80"),
    Row("1", "1", "5.00", "0.90", "0.90", "2.25"),
    Row("2", "2", "5.00", "1.15", "1.15", "2.50"),
    Row("4", "4", "5.00", "1.35", "1.35", "2.75"),
    Row("5", "5", "5.00", "1.35", "1.35", "2.75"),
    Row("6", "6", "5.00", "1.35", "1.35", "3.20"),
    Row("10", "10", "4.50", "1.35", "1.35", "2.75"),
)

# GBP from 2016-03-28 (unchanged in 2024). Captures 20160405202100 .. 20250716204122 and the
# current page.
GBP_2016 = (
    Row("0.02", "0.02", "3.50", "0.20", "0.20", "0.20"),
    Row("0.05", "0.05", "4.15", "0.30", "0.30", "0.60"),
    Row("0.10", "0.10", "4.50", "0.30", "0.60", "1.00"),
    Row("0.25", "0.25", "4.50", "0.30", "0.60", "1.25"),
    Row("0.50", "0.50", "5.00", "0.50", "0.50", "1.40"),
    Row("1", "1", "5.00", "0.70", "0.70", "1.40"),
    Row("2", "2", "5.00", "0.90", "0.90", "1.95"),
)

# Per (currency, Zoom hand?), newest first: (first day in force, table). A key not listed
# reads the currency's regular entry.
_SCHEDULE: dict[tuple[str, bool], tuple[tuple[date, tuple[Row, ...]], ...]] = {
    ("USD", False): ((date(2024, 4, 2), USD_2024), (date(2016, 3, 28), USD_2016),
                     (date(2012, 2, 1), USD_2012)),
    ("USD", True): ((date(2024, 4, 2), USD_ZOOM_2024), (date(2016, 3, 28), USD_2016),
                    (date(2012, 2, 1), USD_2012)),
    ("EUR", False): ((date(2016, 3, 28), EUR_2016), (date(2012, 2, 1), EUR_2012)),
    ("GBP", False): ((date(2016, 3, 28), GBP_2016), (date(2014, 11, 4), GBP_2014),
                     (date(2012, 2, 1), GBP_2012)),
}


# ── reading a hand ──

def _currency(parsed) -> str:
    head = (parsed.raw_text or "").split("\n", 1)[0]
    if "€" in head or "EUR" in head:
        return "EUR"
    if "£" in head or "GBP" in head:
        return "GBP"
    return "USD"


def _utc_day(parsed) -> date | None:
    """The UTC calendar day of the hand start (a naive time is taken as UTC)."""
    t = parsed.played_at_utc or parsed.played_at
    if t is None:
        return None
    if not isinstance(t, datetime):
        return t
    if t.tzinfo is not None:
        t = t.astimezone(timezone.utc)
    return t.date()


def table_for(currency: str, zoom: bool, day: date) -> tuple[Row, ...]:
    """The table in force on `day` for the currency (`zoom`: a Zoom hand's table); empty
    before 2012-02-01."""
    schedule = _SCHEDULE.get((currency, zoom)) or _SCHEDULE[(currency, False)]
    return next((rows for start, rows in schedule if day >= start), ())


def street_rake_rule(parsed) -> tuple[float, float] | None:
    """(share, cap) of the PokerStars table row of a cash hand, None = no rule.

    The row is looked up by the hand's big blind unit in the table of its own currency. A
    big blind with no row there has no rule, whatever another currency's table lists: a
    built `£2/£4` 2020 hand, above the GBP table's top row £1/£2, gets None, so its rake is
    the one its hand text states. Chosen now, until a real hand shows otherwise (no real
    PokerStars EUR / GBP hand above its currency's table is at hand); not checked against
    Hand2Note's output."""
    if parsed.site_id != SITE_PS or parsed.is_tournament:
        return None
    day = _utc_day(parsed)
    if day is None:
        return None
    zoom = parsed.game_mode == "Fast Fold"
    bb = big_blind_unit(parsed)
    row = next((r for r in table_for(_currency(parsed), zoom, day) if r.covers(bb)), None)
    if row is None:
        return None
    # The rake page: "'Number of players' ... refers to the players who were dealt into that
    # particular hand". The parser's seats are the players dealt in.
    dealt_in = len(parsed.seats)
    cap = row.cap_2 if dealt_in <= 2 else row.cap_3_4 if dealt_in <= 4 else row.cap_5_plus
    return float(row.percent) / 100.0, float(cap)


def street_rake(rule: tuple[float, float] | None, gross_pot: float) -> float:
    """Rake taken by the start of a street with `gross_pot` in: the true percentage of the
    pot (the decimal product of the two amounts as written), capped, half to even to cents.

    At 4.5% a $45 pot gives 2.025, rounded to $2.02, and a $65 pot gives 2.925,
    rounded to $2.92. The decimal product matters at a tie the binary one
    misses: 0.1 x 0.05 = 0.005 -> 0.00 (the double is 0.005000000000000001).

    A $1.89 pot at $0.05/$0.10 once showed $0.08 rake even though
    1.89 x 0.045 = 0.08505 rounds to $0.09. Keep the published rule until
    the discrepancy is explained."""
    if rule is None or gross_pot <= 0:
        return 0.0
    share, cap = rule
    raw = min(Decimal(repr(gross_pot)) * Decimal(repr(share)), Decimal(repr(cap)))
    return float(raw.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN))
