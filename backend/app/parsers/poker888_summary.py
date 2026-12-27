"""888poker (Cassava) tournament summary files -> TournamentSummary (app/parsers/common.py).

An 888 summary is a banner, a set of `<label>: <value>` lines, and the user's own lines
`<name> performed <n> rebuys|add-ons` and `<name> finished <place>/<entrants>[ and won <x>]`.
An example, in file order:

    ***** Cassava Tournament Summary *****
    Tournament ID: 120837346
    Buy-In: $1 + $0.10
    Rebuy: $1
    Add-On: $1
    Prize pool: $150
    Hero performed 2 rebuys
    Hero performed 1 add-ons
    Hero finished 12/150 and won $2.50

The reader walks the lines once: a line whose label is in LABELS stores its value under that
field (the first one wins, in any order); the `performed` / `finished` lines are recognised by
their verbs. Must stay free of DuckDB / FastAPI imports.
"""

from __future__ import annotations

import re
from decimal import Decimal

from app.parsers.common import SummaryPlayer, TournamentSummary
from app.parsers.poker888 import SITE_ID
from app.parsers.summary_text import (
    AMOUNT, FREE, UNKNOWN_PRICE, ZERO, Price, clean_lines, detects, first_amount, first_line, has_digits,
    head_lines, standard_price, to_amount,
)

BANNERS = ("***** Cassava Tournament Summary *****", "***** Tournament Summary *****")

# Label (lower case) -> the field its value fills.
LABELS = {
    "tournament id": "tid",
    "buy-in": "price",
    "rebuy": "rebuy",
    "add-on": "addon",
    "prize pool": "pool",
}
LABEL_LINE_RE = re.compile(r"([A-Za-z][A-Za-z -]*?)\s*:\s*(.*)$")
PERFORMED_RE = re.compile(r"(.+?) performed (\d+) (rebuys|add-ons)\b")
FINISHED_RE = re.compile(r"(.+?) finished " + AMOUNT + r"/" + AMOUNT + r"(?: and won (.*))?$")

# A price part: an amount with its currency symbol before or after it.
PART_RE = re.compile(r"([$€£]?)\s*" + AMOUNT + r"\s*([$€£]?)$")
CURRENCY_OF_SYMBOL = {"$": "USD", "€": "EUR", "£": "GBP"}


def is_summary(text: str, file_name: str = "") -> bool:
    """True when the detection window holds an 888 tournament summary banner."""
    return detects(lambda: any(line.startswith(BANNERS) for line in head_lines(text)))


def parse_summary(text: str, file_name: str = "") -> TournamentSummary:
    """Read an 888 summary; raises ValueError without banner, tournament id or finish line."""
    if not any(line.startswith(BANNERS) for line in head_lines(text)):
        raise ValueError(f"Not an 888poker tournament summary: {first_line(text)}")
    fields, counts, finished = _walk(clean_lines(text))

    tid_m = re.match(r"\d+", _value(fields, "tid") or "")
    if tid_m is None:
        raise ValueError('888poker tournament summary has no "Tournament ID" line')
    tid = int(tid_m.group(0))
    if finished is None:
        raise ValueError(f'Tournament {tid} summary has no "finished" line')

    currency, price = _price(fields["price"]) if "price" in fields else (None, UNKNOWN_PRICE)
    name = finished.group(1).strip()
    won = first_amount(finished.group(4)) if finished.group(4) else None
    user = SummaryPlayer(
        name, place=int(to_amount(finished.group(2))), won=won if won is not None else ZERO,
        bounty_won=None, rebuys=counts.get((name, "rebuys"), 0),
        addons=counts.get((name, "add-ons"), 0), bounty_count=None,
    )
    return TournamentSummary(
        site_id=SITE_ID, tournament_id=tid, players=(user,), currency=currency,
        buy_in=price.buy_in, rake=price.fee, knockout_bounty=price.bounty,
        total_players=int(to_amount(finished.group(3))),
        prize_pool=_amount_of(fields, "pool"),
        rebuy_price=_amount_of(fields, "rebuy"),
        addon_price=_amount_of(fields, "addon"),
    )


Fields = dict[str, re.Match[str]]


def _walk(lines: list[str]) -> tuple[Fields, dict[tuple[str, str], int], re.Match[str] | None]:
    """One pass: labelled lines by field, `performed` counts by (name, what), the finish line."""
    fields: Fields = {}
    counts: dict[tuple[str, str], int] = {}
    finished = None
    for line in lines:
        performed = PERFORMED_RE.match(line)
        if performed:
            counts.setdefault((performed.group(1).strip(), performed.group(3)),
                              int(performed.group(2)))
            continue
        if finished is None:
            finished = FINISHED_RE.match(line)
            if finished:
                continue
        labelled = LABEL_LINE_RE.match(line)
        if labelled:
            field = LABELS.get(labelled.group(1).lower())
            if field is not None:
                fields.setdefault(field, labelled)
    return fields, counts, finished


def _price(labelled: re.Match[str]) -> tuple[str | None, Price]:
    """(currency, price) of a Buy-In value: amounts joined by `+`, the currency from the
    first amount's symbol (none = play money, still read: `100 + 10`).

    Recognise explicit free entries. Garbled text leaves the price unknown.
    """
    value = labelled.group(2).strip()
    if not has_digits(value):
        return None, FREE if value.casefold() in {"free", "freeroll", "бесплатно"} else UNKNOWN_PRICE
    parts = [PART_RE.match(raw.strip()) for raw in value.split("+")]
    price = standard_price([to_amount(p.group(2)) for p in parts if p])
    if price is None or None in parts:
        raise ValueError(f"Cannot read the buy-in: {labelled.group(0)}")
    first = parts[0]
    return CURRENCY_OF_SYMBOL.get(first.group(1) or first.group(3)), price


def _value(fields: Fields, field: str) -> str | None:
    """The trimmed value of a labelled line, None when the label is absent."""
    return fields[field].group(2).strip() if field in fields else None


def _amount_of(fields: Fields, field: str) -> Decimal | None:
    """The first amount of a labelled value, None when the label is absent."""
    value = _value(fields, field)
    return first_amount(value) if value is not None else None
