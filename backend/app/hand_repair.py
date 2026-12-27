"""Repair of GGPoker cash hand texts that the H2N rules refuse (Databases › Damaged hands ›
"Repair damaged GG hands", config section `hand_repair`; off by default).

Hand2Note leaves a hand out of every number when its amounts don't add up
(docs/specs/H2N-COMPATIBLE-STATS.md 2.1). On GGPoker almost all such hands are damaged by the
download: about one hand in 750 per download has one amount changed on one line ("posts small
blind $0.15" at $0.05/$0.10, "calls $14" for $1.4, "collected $025"), and another download of
the same hand is usually clean (the import then replaces it,
app/api/import_hands._clean_copy). With the setting on, a refused hand whose damage can be
undone with confidence is read repaired instead; everything else stays refused. Our choice,
not Hand2Note's: with the setting on, these hands count where Hand2Note leaves them out.

The stored `hands.raw_text` stays the downloaded text; `hands.text_repair` says what was read
differently (NULL = nothing). The import and the rebuild repeat the repair from the stored
text, so switching the setting off and rebuilding gives Hand2Note's result again.

Repairs:
- a "<player>: Bet & Muck folds" line is read as "<player>: folds" (GG writes it for a fold;
  Hand2Note does not know the line and refuses the hand);
- one amount, when another record of the same amount in the hand says what it was:
  the header blinds from the blind posts, a blind post from the header (also in a hand that is
  not refused but whose big blind post sets a big blind other than the table's, "NL $124" at
  $0.02/$0.05), a raise's size from
  its total and the other way round, a call from the amount to call, a bet from the call that
  answers it, a "collected ... from pot" line from the player's summary line and the other way
  round. The repaired hand must not be refused and its money must add up three ways: the chips
  put in (less uncalled bets, plus a Cash Drop) equal "Total pot", the amounts collected plus
  the site's fees equal "Total pot", and the summary lines' amounts equal the amounts
  collected; and the blind posts must equal the header's blinds. Exactly one proposal may pass;
  two different ones that pass leave the hand refused.

Checked on 84 refused hands of one player's 225,676 GG hands: 72 repaired (the other 12 have
two damaged amounts or no second record), and on the 27 of them with a clean copy in another
download, every repaired text equals the clean one (seat stacks aside: a damaged stack is not
something the rules refuse, and it is left as it is).

Pure (no DB, no FastAPI): runs in the import workers (app/import_worker.py).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

_BET_AND_MUCK = re.compile(r"^(.+?): Bet & Muck folds\s*$", re.M)

_NUM = r"[\d,]*\.?\d+"
_HEADER_BLINDS = re.compile(rf"\(\$({_NUM})/\$({_NUM})\)")
_POST = re.compile(rf"^(.+?): posts (small|big) blind \$({_NUM})")
_ANY_POST = re.compile(rf"^(.+?): posts (?:small blind|big blind|straddle) \$({_NUM})")
_RAISE = re.compile(rf"^(.+?): raises \$({_NUM}) to \$({_NUM})")
_CALL = re.compile(rf"^(.+?): calls \$({_NUM})")
_BET = re.compile(rf"^(.+?): bets \$({_NUM})")
_AGGRESSION = re.compile(r"^.+?: (?:raises|bets) ")
_COLLECTED = re.compile(rf"^(.+?) collected \$({_NUM}) from pot")
_SUMMARY_WIN = re.compile(r"^Seat \d+: (.+?) (?:\(.*?\) )?(?:showed .*? and )?(?:collected|won) \(\$")
_SUMMARY_AMOUNT = re.compile(rf"(?:collected|won) \(\$({_NUM})\)")
_TOTAL_POT = re.compile(rf"^Total pot \$({_NUM})", re.M)

# Standard GG cash big blinds and the small blinds that are not half of them
_STANDARD_BB = frozenset(Decimal(x) for x in (
    "0.02", "0.05", "0.1", "0.2", "0.25", "0.5", "1", "2", "5", "10", "25", "50", "100", "200", "500"))
_ODD_SB = {Decimal("0.05"): Decimal("0.02"), Decimal("0.25"): Decimal("0.1")}
_CENT = Decimal("0.011")
_ZERO = Decimal(0)


@dataclass(frozen=True)
class Repair:
    text: str   # the text to read
    note: str   # what was read differently, for hands.text_repair


def _dec(text: str) -> Decimal:
    return Decimal(text.replace(",", ""))


def _shown(value: Decimal) -> str:
    """An amount as GG prints it: no trailing zeros ("0.1", "2.3", "100")."""
    return f"{value.normalize():f}"


def _standard_pair(sb: Decimal, bb: Decimal) -> bool:
    return bb in _STANDARD_BB and sb == _ODD_SB.get(bb, bb / 2)


def _refused(text: str) -> bool:
    from app.h2n import hand_rejection
    from app.parsers import ggpoker
    try:
        return hand_rejection(ggpoker.parse_hand_history(text)) is not None
    except Exception:
        return True


def adds_up(text: str) -> bool:
    """The hand reads, is not refused, its money adds up three ways and its blind posts are
    the header's blinds (module docstring)."""
    from app.h2n import hand_rejection
    from app.money import compute_hand_money
    from app.parsers import ggpoker
    try:
        parsed = ggpoker.parse_hand_history(text)
        if hand_rejection(parsed) is not None:
            return False
        total = _TOTAL_POT.search(text)
        if total is None:
            return False
        pot = _dec(total.group(1))
        money = compute_hand_money(parsed, with_ev=False)
        put_in = (sum((p.invested for p in money.players.values()), _ZERO)
                  - sum(parsed.uncalled_returns.values(), _ZERO))
        if abs(put_in + parsed.cash_drop_received - pot) > _CENT:
            return False
        paid = sum(parsed.collected.values(), _ZERO)
        if abs(paid + parsed.fees - pot) > _CENT:
            return False
        lines = text.split("\n")
        summary = sum((_dec(a) for line in lines
                       if line.startswith("Seat ") and " in chips)" not in line
                       for a in _SUMMARY_AMOUNT.findall(line)), _ZERO)
        if abs(summary - paid) > _CENT:
            return False
        head = _HEADER_BLINDS.search(lines[0])
        sb = next((m for m in map(_POST.match, lines) if m and m.group(2) == "small"), None)
        bb = next((m for m in map(_POST.match, lines) if m and m.group(2) == "big"), None)
        if head and sb and bb and (_dec(sb.group(3)), _dec(bb.group(3))) != (
                _dec(head.group(1)), _dec(head.group(2))):
            return False
        return True
    except (Exception, InvalidOperation):
        return False


@dataclass(frozen=True)
class _Edit:
    line: int
    start: int
    end: int
    new: str
    why: str


def _proposals(lines: list[str]) -> list[_Edit]:
    """One-amount edits, each taken from another record of the same amount."""
    out: list[_Edit] = []
    head = _HEADER_BLINDS.search(lines[0])
    posts: dict[str, tuple[int, re.Match]] = {}
    for i, line in enumerate(lines):
        m = _POST.match(line)
        if m and m.group(2) not in posts:
            posts[m.group(2)] = (i, m)
    if head and "small" in posts and "big" in posts:
        h_sb, h_bb = _dec(head.group(1)), _dec(head.group(2))
        p_sb, p_bb = _dec(posts["small"][1].group(3)), _dec(posts["big"][1].group(3))
        if _standard_pair(p_sb, p_bb) and (h_sb, h_bb) != (p_sb, p_bb):
            out.append(_Edit(0, head.start(1), head.end(2), f"{_shown(p_sb)}/${_shown(p_bb)}",
                             "header blinds from the blind posts"))
        if _standard_pair(h_sb, h_bb):
            for kind, want in (("small", h_sb), ("big", h_bb)):
                i, m = posts[kind]
                if _dec(m.group(3)) != want:
                    out.append(_Edit(i, m.start(3), m.end(3), _shown(want),
                                     f"{kind} blind post from the header"))
    # Raises, calls and bets against the bet each one faced on its street
    bet = _ZERO
    put: dict[str, Decimal] = {}
    for i, line in enumerate(lines):
        if line.startswith("*** "):
            if any(s in line for s in ("FLOP", "TURN", "RIVER")):
                bet, put = _ZERO, {}
            continue
        m = _ANY_POST.match(line)
        if m:
            put[m.group(1)] = put.get(m.group(1), _ZERO) + _dec(m.group(2))
            bet = max(bet, put[m.group(1)])
            continue
        m = _RAISE.match(line)
        if m:
            size, total = _dec(m.group(2)), _dec(m.group(3))
            if total - bet > 0 and total - bet != size:
                out.append(_Edit(i, m.start(2), m.end(2), _shown(total - bet),
                                 "raise size from its total"))
            if size + bet != total:
                out.append(_Edit(i, m.start(3), m.end(3), _shown(size + bet),
                                 "raise total from its size"))
            put[m.group(1)] = total
            bet = max(bet, total)
            continue
        m = _CALL.match(line)
        if m:
            amount = _dec(m.group(2))
            owed = bet - put.get(m.group(1), _ZERO)
            if owed > 0 and owed != amount and "all-in" not in line:
                out.append(_Edit(i, m.start(2), m.end(2), _shown(owed),
                                 "call from the amount to call"))
            put[m.group(1)] = put.get(m.group(1), _ZERO) + amount
            continue
        m = _BET.match(line)
        if m:
            amount = _dec(m.group(2))
            for later in lines[i + 1:]:
                if later.startswith("***") or _AGGRESSION.match(later):
                    break
                c = _CALL.match(later)
                if c and "all-in" not in later:
                    if _dec(c.group(2)) != amount:
                        out.append(_Edit(i, m.start(2), m.end(2), _shown(_dec(c.group(2))),
                                         "bet from the call that answers it"))
                    break
            put[m.group(1)] = put.get(m.group(1), _ZERO) + amount
            bet = max(bet, put[m.group(1)])
    # "collected ... from pot" lines against the summary
    collected: dict[str, list[tuple[int, re.Match]]] = {}
    for i, line in enumerate(lines):
        m = _COLLECTED.match(line)
        if m:
            collected.setdefault(m.group(1), []).append((i, m))
    for i, line in enumerate(lines):
        m = _SUMMARY_WIN.match(line)
        if not m or len(collected.get(m.group(1), ())) != 1:
            continue
        amounts = list(_SUMMARY_AMOUNT.finditer(line))
        if len(amounts) != 1:
            continue
        ci, cm = collected[m.group(1)][0]
        said, summed = _dec(cm.group(2)), _dec(amounts[0].group(1))
        if said != summed:
            out.append(_Edit(ci, cm.start(2), cm.end(2), _shown(summed),
                             "collected amount from the summary"))
            out.append(_Edit(i, amounts[0].start(1), amounts[0].end(1), _shown(said),
                             "summary amount from the collected line"))
    return out


def _amount_repair(text: str) -> Repair | None:
    lines = text.split("\n")
    passed: dict[str, str] = {}
    for e in _proposals(lines):
        line = lines[e.line]
        new_line = line[:e.start] + e.new + line[e.end:]
        candidate = "\n".join(lines[:e.line] + [new_line] + lines[e.line + 1:])
        if candidate not in passed and adds_up(candidate):
            passed[candidate] = f'{e.why}: "{line.strip()}" read as "{new_line.strip()}"'
    if len(passed) != 1:
        return None   # nothing passes, or two different readings: leave the hand refused
    return Repair(*next(iter(passed.items())))


def repair(text: str, odd_blind: bool = False) -> Repair | None:
    """The repaired text of a refused GG cash hand, or None when no repair applies or the
    repaired hand would still be refused. odd_blind: the hand is not refused, but a blind post
    sets a big blind other than the table's ("NL $124" at $0.02/$0.05): its amounts are tried
    too, under the same checks."""
    notes: list[str] = []
    if "Bet & Muck" in text:
        fixed, n = _BET_AND_MUCK.subn(r"\1: folds", text)
        if n:
            text = fixed
            notes.append('"Bet & Muck folds" read as a fold')
            if not _refused(text):
                return Repair(text, notes[0])
    fix = _amount_repair(text) if (odd_blind or _refused(text)) else None
    if fix is None:
        return None
    return Repair(fix.text, "; ".join(notes + [fix.note]))
