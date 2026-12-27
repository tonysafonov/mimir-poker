"""partypoker tournament result lines: "Player X finished in ... received <prize>" and
"X has knocked out ... and won <bounty>", read for the seated players. Used by
app.parsers.partypoker."""

from __future__ import annotations

import re
from decimal import Decimal

from app.parsers.common import AMT_NUM, HandTournamentResult, chip_amount

_ZERO = Decimal(0)

FINISH_RE = re.compile(r"Player (.+?) finished in(?!\w)")
_PLACE_RE = re.compile(
    r"\s+([1-9][0-9]{0,4})(?:st|nd|rd|th)?(?: place)?(?=\.?$| (?:and )?received\b)")
KNOCKOUT_RE = re.compile(rf"(.+?) has knocked out .*? and won\D*({AMT_NUM})")
_RECEIVED_AMOUNT_RE = re.compile(rf"\D*({AMT_NUM})")


def finish_amount(line: str, start: int) -> Decimal | None:
    """The prize of a finish line: the first amount after the first `received` (only
    non-digit text in between), searched from `start`."""
    at = line.find("received", start)
    if at < 0:
        return None
    m = _RECEIVED_AMOUNT_RE.match(line, at + len("received"))
    return chip_amount(m.group(1)) if m else None


def is_result_line(line: str) -> bool:
    """The line is a finish or knockout line (of anyone)."""
    return FINISH_RE.match(line) is not None or KNOCKOUT_RE.match(line) is not None


class ResultLines:
    """Collects the result lines of one hand's seated players, in line order."""

    def __init__(self, seated: set[str]):
        self.seated = seated
        self.finishes: dict[str, tuple[int, Decimal]] = {}
        self.bounties: dict[str, Decimal] = {}    # every knockout summed

    def read(self, line: str) -> bool:
        """Takes the line when it is a seated player's finish or knockout line."""
        m = FINISH_RE.match(line)
        if m is not None and m.group(1) in self.seated:
            prize = finish_amount(line, m.end())
            match = _PLACE_RE.match(line, m.end())
            place = int(match.group(1)) if match else 0
            if place > 32767:  # hand_players.t_place is a SMALLINT
                place = 0
            if place or prize is not None:
                self.finishes[m.group(1)] = (place, prize or _ZERO)
            return True
        m = KNOCKOUT_RE.match(line)
        if m is not None and m.group(1) in self.seated:
            name = m.group(1)
            self.bounties[name] = self.bounties.get(name, _ZERO) + chip_amount(m.group(2))
            return True
        return False

    def results(self) -> dict[str, HandTournamentResult]:
        results = {}
        for name in dict.fromkeys([*self.finishes, *self.bounties]):
            place, prize = self.finishes.get(name, (0, _ZERO))
            results[name] = HandTournamentResult(place=place, won=prize,
                                                 bounty_won=self.bounties.get(name, _ZERO))
        return results
