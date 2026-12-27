"""The hand's blinds as Hand2Note reads them (SPEC §8.1, §8.2, §8.5, §8.6)."""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from app.parsers.common import AMT_NUM, chip_amount

from . import handtext

SITE_GG, SITE_WINAMAX = 1, 5

_HEADER_BLINDS = re.compile(r"\(\$(" + AMT_NUM + r")/\$(" + AMT_NUM + r")\)")
_PLAIN_POST = re.compile(r": posts (small|big) blind [$€£]?(" + AMT_NUM + r")")


@dataclass(frozen=True)
class RegularPost:
    """A regular blind poster that may move the unit: kind 'sb' / 'bb', his post, his
    seat and everything he posted before the deal."""
    kind: str
    amount: Decimal
    seat: int
    posted: Decimal


def _first_line(parsed) -> str:
    text = handtext.text_of(parsed)
    return text.split("\n", 1)[0]


def gg_header_text(parsed) -> tuple[str, str] | None:
    """The GGPoker header's `($SB/$BB)` amounts as written, or None."""
    m = _HEADER_BLINDS.search(_first_line(parsed))
    return (m.group(1), m.group(2)) if m else None


def header_blinds(parsed) -> tuple[Decimal, Decimal]:
    """(small, big) blind of the header: GGPoker from its first text line when written as
    `($SB/$BB)`, otherwise the parsed amounts."""
    if parsed.site_id == SITE_GG:
        written = gg_header_text(parsed)
        if written is not None:
            return chip_amount(written[0]), chip_amount(written[1])
    return parsed.sb_amount, parsed.bb_amount


def _seat_info(parsed) -> dict[str, tuple[int, Decimal]]:
    return {s["username"]: (s["seat"], s.get("stack") or Decimal(0)) for s in parsed.seats}


def regular_posts(parsed) -> list[RegularPost]:
    """The first small blind and first big blind post of seated players before the deal
    that are not all-in by posting, ordered largest total posted first, then lower seat."""
    seats = _seat_info(parsed)
    if parsed.site_id == SITE_GG:
        posts = [(p.name, p.kind, p.amount)
                 for p in handtext.post_lines(handtext.text_of(parsed))]
    else:
        posts = [(a["username"], a["action"], a["amount"])
                 for a in parsed.actions_by_street.get("preflop", ())
                 if a["action"] in ("ante", "sb", "bb", "straddle")]
    posted: dict[str, Decimal] = {}
    for name, _, amount in posts:
        posted[name] = posted.get(name, Decimal(0)) + amount
    chosen: dict[str, tuple[str, Decimal]] = {}
    for name, kind, amount in posts:
        if kind in ("sb", "bb") and kind not in chosen and name in seats:
            chosen[kind] = (name, amount)
    out = []
    for kind, (name, amount) in chosen.items():
        seat, stack = seats[name]
        if stack <= posted[name]:
            continue   # all-in by posting
        out.append(RegularPost(kind, amount, seat, posted[name]))
    out.sort(key=lambda r: (-r.posted, r.seat))
    return out


def big_blind_unit(parsed) -> Decimal:
    if parsed.site_id == SITE_GG and not handtext.text_of(parsed):
        return parsed.bb_amount
    head_sb, head_bb = header_blinds(parsed)
    if head_bb <= 0:
        return parsed.bb_amount
    unit = head_bb
    for post in regular_posts(parsed):
        if post.kind == "bb":
            if post.amount != head_bb:
                unit = post.amount
        elif post.amount != head_sb and unit < 2 * post.amount:
            unit = 2 * post.amount
    return unit


def gg_plain_blinds(parsed) -> tuple[str, str] | None:
    if parsed.site_id != SITE_GG:
        return None
    text = handtext.text_of(parsed)
    if not text:
        return None
    written = gg_header_text(parsed)
    if written is None:
        return None
    end = text.find(handtext.HOLE)
    head = text if end < 0 else text[:end]
    want = {"small": written[0], "big": written[1]}
    for m in _PLAIN_POST.finditer(head):
        if m.group(2) != want[m.group(1)]:
            return None
    return written


def _pair_problem(sb: Decimal, bb: Decimal) -> str | None:
    if sb <= 0 or bb <= 0:
        return "a blind is not above zero"
    if bb < sb:
        return "the big blind is below the small blind"
    return None


def _g(x: Decimal) -> str:
    return format(x, "g")


def h2n_blinds_rejection(parsed) -> str | None:
    if parsed.site_id != SITE_GG or parsed.is_tournament or not handtext.text_of(parsed):
        return None
    head_sb, head_bb = header_blinds(parsed)
    why = _pair_problem(head_sb, head_bb)
    if why:
        return f"header blinds {_g(head_sb)}/{_g(head_bb)}: {why}"
    if gg_plain_blinds(parsed) is not None:
        return None
    sb, bb = head_sb, head_bb
    for post in regular_posts(parsed):
        amt = post.amount
        if post.kind == "bb":
            if amt != head_bb and amt != bb:
                why = _pair_problem(sb, amt)
                if why:
                    return f"big blind post {_g(amt)}: blinds {_g(sb)}/{_g(amt)}: {why}"
                bb = amt
            continue
        if amt == head_sb:
            continue
        if bb < 2 * amt:
            why = _pair_problem(sb, 2 * amt)
            if why:
                return f"small blind post {_g(amt)}: blinds {_g(sb)}/{_g(2 * amt)}: {why}"
            bb = 2 * amt
        if amt != sb:
            why = _pair_problem(amt, bb)
            if why:
                return f"small blind post {_g(amt)}: blinds {_g(amt)}/{_g(bb)}: {why}"
            sb = amt
    return None


def winamax_dead_sb(parsed) -> str | None:
    if parsed.site_id != SITE_WINAMAX or len(parsed.seats) < 3:
        return None
    preflop = parsed.actions_by_street.get("preflop", ())
    sb_name = next((a["username"] for a in preflop if a["action"] == "sb"), None)
    bb_name = next((a["username"] for a in preflop if a["action"] == "bb"), None)
    ordered = sorted(parsed.seats, key=lambda s: s["seat"])
    names = [s["username"] for s in ordered]
    if sb_name is None or sb_name not in names:
        return None
    nxt = ordered[(names.index(sb_name) + 1) % len(ordered)]
    if nxt["username"] == bb_name:
        return None
    antes = sum((a["amount"] for a in preflop
                 if a["action"] == "ante" and a["username"] == nxt["username"]), Decimal(0))
    if (nxt.get("stack") or Decimal(0)) == antes:
        return None
    return sb_name
