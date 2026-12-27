"""Parser registry for multi-site hand history support.

Each parser module exposes:
  - SITE_ID: int
  - SITE_CODE: str
  - SITE_NAME: str
  - detect(sample: str) -> bool
  - split_hands(content: str) -> list[str]
  - extract_hand_id(hand_text: str) -> str | None
  - parse_hand_history(hand_text: str) -> ParsedHand

Parsers that read tournament hands (GGPoker, PokerStars, 888poker, Winamax, partypoker) also
expose:
  - tournament_info(hand_text: str) -> TournamentInfo | None: what the hand's head says
    about its tournament (None for a cash hand); app/tournaments.py reads it from stored hands
  - is_tournament_head(head: bytes) -> bool: a file's first bytes start a tournament hand
    (auto-import rescan)

Tournament summary readers are separate modules (<room>_summary.py: is_summary(text,
file_name), parse_summary(text, file_name)), tried in turn by app/tournament_summaries.py.
"""

from app.parsers import ggpoker, pokerstars, poker888, wpn, winamax, partypoker
from app.parsers.common import ParsedHand, _assign_positions, POSITIONS_BY_COUNT, _ZERO

# iPoker (site id 6) is no longer read: its row stays in `sites`, its stored hands were moved
# out of the stats (app/unsupported_hands.py)
PARSERS = [ggpoker, pokerstars, poker888, wpn, winamax, partypoker]
PARSER_BY_SITE_ID = {p.SITE_ID: p for p in PARSERS}


def detect_parser(sample: str):
    """Detect which parser handles this hand history content.

    Args:
        sample: First ~500 chars of a hand history file.

    Returns:
        Parser module or None if no parser matches.
    """
    for parser in PARSERS:
        if parser.detect(sample):
            return parser
    return None
