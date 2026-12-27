"""Lines of the hand history text the money rules read themselves (SPEC §1.2).

Every reader is a small pure function over `raw_text`; none of them looks at the parser's
fields except where the spec says so.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from app.parsers.common import AMT_NUM, chip_amount

from .rounding import half_even

SITE_GG, SITE_PS, SITE_WINAMAX = 1, 2, 5

HOLE = "*** HOLE CARDS ***"
SUMMARY = "*** SUMMARY ***"

# An amount with an optional currency sign in front ("$1.5", "€2", "EUR 3", "1,250").
_MONEY = r"(?:(?:EUR|GBP) ?|[$€£])?(" + AMT_NUM + r")"

# Post kinds as written -> our kind names.
_POST_KINDS = {
    "posts small & big blinds": "sb+bb",
    "posts small blind": "sb",
    "posts big blind": "bb",
    "posts missed blind": "missed",
    "posts the ante": "ante",
    "posts ante": "ante",
    "posts second straddle": "straddle",
    "posts straddle": "straddle",
    "posts button blind": "straddle",
    "straddle": "straddle",
}
_POST_LINE = re.compile(
    r"^(.+?): (" + "|".join(re.escape(k) for k in _POST_KINDS) + r") " + _MONEY, re.M)
_BODY_COLLECTED = re.compile(r"^(.+?) collected " + _MONEY + r" from (?:pot|main pot|side pot)", re.M)
_GG_RECEIVES = re.compile(
    r"^(.+?): Receives (?:Cashout|All-in Insurance compensation) \(" + _MONEY + r"\)", re.M)
_GG_PAYS_RISK = re.compile(r"^(.+?): Pays Cashout Risk \(" + _MONEY + r"\)", re.M)
_PS_CASHED_OUT = re.compile(r"^(.+?) cashed out the hand for " + _MONEY, re.M)
_TOTAL_POT = re.compile(r"^Total pot " + _MONEY + r"(.*)$", re.M)
_RAKE_PART = re.compile(r"Rake " + _MONEY)
_JACKPOT_PART = re.compile(r"Jackpot " + _MONEY)
_CC_PART = re.compile(r"^CC " + _MONEY)


@dataclass(frozen=True)
class PostLine:
    name: str
    kind: str          # sb, bb, sb+bb, missed, ante, straddle
    amount: Decimal
    text: str          # the amount as written (no sign)


def text_of(parsed) -> str:
    return parsed.raw_text or ""


def before_deal(text: str) -> str:
    """The text before the hole cards line ("" when the hand has none)."""
    end = text.find(HOLE)
    return text[:end] if end >= 0 else ""


def body(text: str) -> str:
    """The text between the hole cards line and the summary."""
    start = text.find(HOLE)
    if start < 0:
        return ""
    end = text.find(SUMMARY, start)
    return text[start:end] if end >= 0 else text[start:]


def post_lines(text: str) -> list[PostLine]:
    """Blind / ante / straddle post lines before the deal, in order."""
    return [PostLine(m.group(1), _POST_KINDS[m.group(2)], chip_amount(m.group(3)), m.group(3))
            for m in _POST_LINE.finditer(before_deal(text))]


def _amounts(part: str, pattern: re.Pattern[str]) -> dict[str, Decimal]:
    out: dict[str, Decimal] = {}
    for m in pattern.finditer(part):
        out[m.group(1)] = out.get(m.group(1), Decimal(0)) + chip_amount(m.group(2))
    return out


def body_collected(text: str) -> dict[str, Decimal]:
    """GGPoker body "collected ... from pot" lines summed per player."""
    return _amounts(body(text), _BODY_COLLECTED)


def gg_cashout_lines(text: str) -> tuple[dict[str, Decimal], dict[str, Decimal]]:
    """Receipts and risk payments per player across all streets (§7.4).

    A history can report $1.75 and $3.71 in the body and $5.46 in the
    summary. Count both payments once. Multiple receipts are treated the
    same way (not checked against Hand2Note's output).
    """
    part = body(text)
    return _amounts(part, _GG_RECEIVES), _amounts(part, _GG_PAYS_RISK)


def ps_cashout_lines(text: str) -> dict[str, Decimal]:
    return {m.group(1): chip_amount(m.group(2)) for m in _PS_CASHED_OUT.finditer(text)}


def _gg_summary_rake(rest: str) -> Decimal:
    bar = rest.find("|")
    if bar < 0:
        return Decimal(0)
    part = rest[bar + 1:].strip()
    cc = _CC_PART.match(part)
    if cc:
        return chip_amount(cc.group(1))
    total = Decimal(0)
    for rx in (_RAKE_PART, _JACKPOT_PART):
        m = rx.search(part)
        if m:
            total += chip_amount(m.group(1))
    return half_even(total)


def _winamax_summary_rake(rest: str) -> Decimal:
    bar = rest.find("|")
    if bar < 0:
        return Decimal(0)
    m = _RAKE_PART.search(rest[bar + 1:])
    return chip_amount(m.group(1)) if m else Decimal(0)


def summary_totals(parsed) -> tuple[Decimal | None, Decimal | None]:
    """(Total pot, summary rake) as the room prints them; None = not read."""
    site = parsed.site_id
    text = text_of(parsed)
    if site in (SITE_GG, SITE_PS):
        start = text.find(SUMMARY)
        if start < 0:
            return None, None
        m = _TOTAL_POT.search(text, start)
    elif site == SITE_WINAMAX:
        m = _TOTAL_POT.search(text)
    else:
        return None, None
    if m is None:
        return None, None
    total = chip_amount(m.group(1))
    total_read = total if total != 0 else None
    if site == SITE_GG:
        rake = Decimal(0) if parsed.is_tournament else _gg_summary_rake(m.group(2))
    elif site == SITE_WINAMAX:
        rake = _winamax_summary_rake(m.group(2))
    else:
        rake = None
    return total_read, rake
