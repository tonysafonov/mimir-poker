"""Shared raw-text action parser for hand histories."""

import re
from app.models import ActionItem

# ── Regex patterns ───────────────────────────────────────────────────

# An amount as the room writes it: cash with its currency sign ("$1.50", PokerStars "€2"),
# tournament chips without one and with thousands commas ("1,557"); read with _amt()
_AMT = r"[$€£]?(\d[\d,]*(?:\.\d+)?)"
RE_FOLD = re.compile(r"^(.+?): folds")
RE_CHECK = re.compile(r"^(.+?): checks")
RE_CALL = re.compile(r"^(.+?): calls " + _AMT)
RE_BET = re.compile(r"^(.+?): bets " + _AMT)
RE_RAISE = re.compile(r"^(.+?): raises [$€£]?[\d.,]+ to " + _AMT)
# Posts: blinds, antes and GG straddles ("X: posts straddle $Y" or "X: straddle $Y")
RE_BLIND = re.compile(
    r"^(.+?): (?:posts (?:small blind|big blind|(?:the )?ante|straddle)|straddle) " + _AMT)
RE_STREET = re.compile(r"^\*\*\* (HOLE CARDS|FLOP|FIRST FLOP|SECOND FLOP|TURN|FIRST TURN|SECOND TURN|RIVER|FIRST RIVER|SECOND RIVER|FIRST SHOWDOWN|SECOND SHOWDOWN|SHOWDOWN|SUMMARY) \*\*\*")
RE_SEAT_CHIPS = re.compile(r"^Seat \d+: (.+?) \(" + _AMT + " in chips", re.M)
RE_ALL_IN = re.compile(r"and is all-in")
# Money that leaves the pot / joins it outside the betting lines
RE_UNCALLED = re.compile(r"^Uncalled bet \(" + _AMT + r"\) returned to (.+?)\s*$")
RE_CASH_DROP = re.compile(r"^Cash Drop to Pot\s*:\s*total \$([0-9.,]+)")
RE_RAKE_LINE = re.compile(r"Total pot [^|\n]*\|\s*Rake \D?([\d.,]+)\s*\|\s*Jackpot \D?([\d.,]+)")

STREET_MAP = {
    "HOLE CARDS": "preflop",
    "FLOP": "flop",
    "FIRST FLOP": "flop",
    "TURN": "turn",
    "FIRST TURN": "turn",
    "RIVER": "river",
    "FIRST RIVER": "river",
}


def _amt(text: str) -> float:
    """An amount matched by _AMT ("1,557" -> 1557.0)."""
    return float(text.replace(",", ""))


def runout_cut(raw_text: str) -> float:
    """Money taken off the pot of a street dealt after an all-in with no action on it (as Hand2Note
    does): the hand's rake + jackpot
    from the "Total pot ... | Rake ... | Jackpot ..." summary line, 0 without one. Shared by the
    hand list (`parse_actions_from_raw(net_runout_pot=True)`) and the stat popup's hand rows
    (app/api/general_popup._street_pots)."""
    m = RE_RAKE_LINE.search(raw_text)
    return (float(m.group(1).replace(",", "")) + float(m.group(2).replace(",", ""))) if m else 0.0


def _whole_bb(amount: float, bb_amount: float) -> int | None:
    """Python's round() is half-to-even, which gives the whole big blinds Hand2Note shows."""
    return round(amount / bb_amount) if bb_amount > 0 else None


def parse_actions_from_raw(raw_text: str, hero_username: str, bb_amount: float, net_runout_pot: bool = False):
    """Parse raw hand history text and return per-street action summaries + pot sizes.

    Each ActionItem in the returned streets also carries:
      - `p`: player username (always set)
      - `ai`: True when action line contains 'and is all-in'

    Each street's `pot` is the money in the middle when it is dealt, as Hand2Note's hands list
    shows it: everything put in on the earlier streets, less the uncalled bets returned
    ("Uncalled bet ($X) returned to P"), plus GG's "Cash Drop to Pot : total $X" (in from the
    start). A GG straddle ("X: straddle $Y", also after the player's own small blind) is the
    player's total post Y. Replace the previous live post.

    `net_runout_pot` (hand list): the pot of a street dealt after an all-in with no action on it is
    net of the hand's rake and jackpot (as Hand2Note shows that street's pot), read from the
    "Total pot ... | Rake ... | Jackpot ..." summary line.

    For the hand detail (replayer) the result also carries, uncapped:
      - `ActionItem.f`: the bet / raise-to / call amount in bb as written (`v` is the hands
        list's value, capped at the biggest stack left); not serialized
      - `streets["preflop"]["posts"]`: the posts before the cards in order, `{"p", "kind", "v"}`
        with kind "sb" / "bb" / "ante" / "straddle" (v = the straddler's total) in bb
      - `streets["preflop"]["cash_drop"]`: the GG cash drop in bb (0 without one)
      - `streets[s]["returns"]`: the uncalled bets returned on that street, `{"p", "v"}` in bb
    """
    bb_div = bb_amount if bb_amount > 0 else None

    def _bb(amount: float) -> float:
        return round(amount / bb_div, 2) if bb_div else 0
    # Effective-stack cap on a shown bet / raise (Hand2Note: an
    # amount above the biggest stack among the players left shows that stack; same rule as the
    # stat popup's Act.amt_bb). Needs the seats' "($X in chips)" lines; without them no cap.
    stack: dict[str, float] = {}
    live: set[str] = set()
    for sm_ in RE_SEAT_CHIPS.finditer(raw_text.split("*** HOLE CARDS ***", 1)[0]):
        stack[sm_.group(1)] = _amt(sm_.group(2))
    live.update(stack)
    st_bet: dict[str, float] = {}  # per-street commitment incl. preflop blinds (not antes)

    def _cover(player: str, with_bet: bool) -> float | None:
        if not stack:
            return None
        best = 0.0
        for q in live:
            if q != player:
                c = stack.get(q, 0.0) + (st_bet.get(q, 0.0) if with_bet else 0.0)
                if c > best:
                    best = c
        return best

    streets = {
        "preflop": {"actions": [], "pot": 0, "returns": [], "posts": [], "cash_drop": 0},
        "flop": {"actions": [], "pot": 0, "returns": []},
        "turn": {"actions": [], "pot": 0, "returns": []},
        "river": {"actions": [], "pot": 0, "returns": []},
    }

    current_street = None
    running_pot = 0.0
    street_investments: dict[str, float] = {}  # player -> total invested this street
    # Live posts (blinds, straddles; not antes): a preflop "raises $X to $Y" counts the poster's
    # post in Y. Start the street total there and subtract the post once.
    posted: dict[str, float] = {}

    for line in raw_text.split("\n"):
        line = line.strip()
        if not line:
            continue

        # Street markers
        sm = RE_STREET.match(line)
        if sm:
            street_name = STREET_MAP.get(sm.group(1))
            if street_name:
                current_street = street_name
                street_investments = dict(posted) if street_name == "preflop" else {}
                if street_name != "preflop":
                    st_bet = {}
                # the street's pot: everything put in before it (Hand2Note's hand view shows
                # the street's total pot)
                streets[current_street]["pot"] = round(running_pot / bb_amount, 2) if bb_amount > 0 else 0
            else:
                # SECOND FLOP/TURN/RIVER, SHOWDOWN variants, SUMMARY — stop parsing
                current_street = None
            continue

        if current_street is None:
            # Posts and the cash drop before HOLE CARDS
            m = RE_BLIND.match(line)
            if m:
                player, amt = m.group(1), _amt(m.group(2))
                verb = line[len(player) + 1:]
                kind = ("ante" if "ante" in verb else "straddle" if "straddle" in verb
                        else "sb" if "small blind" in verb else "bb")
                if kind == "straddle":
                    # A straddle is the player's total post (his small blind included):
                    # a player posts $0.05, straddles $0.2 then $0.4, calls $1.8 and has
                    # $2.2 in, the flop pot is 66 bb (Hand2Note), not 68.5
                    add = max(0.0, amt - posted.get(player, 0.0))
                    posted[player] = max(amt, posted.get(player, 0.0))
                else:
                    add = amt
                    if kind != "ante":
                        posted[player] = posted.get(player, 0.0) + amt
                running_pot += add
                if player in stack:
                    stack[player] -= add
                    if kind != "ante":
                        st_bet[player] = st_bet.get(player, 0.0) + add
                streets["preflop"]["posts"].append({"p": player, "kind": kind, "v": _bb(amt)})
                continue
            m = RE_CASH_DROP.match(line)
            if m and not streets["preflop"]["cash_drop"]:
                drop = _amt(m.group(1))
                running_pot += drop
                streets["preflop"]["cash_drop"] = _bb(drop)
            continue

        if current_street not in streets:
            continue

        m = RE_UNCALLED.match(line)
        if m:
            # The returned part of a bet nobody called leaves the pot (and the bettor's street total)
            amt, player = _amt(m.group(1)), m.group(2)
            running_pot -= amt
            street_investments[player] = street_investments.get(player, 0.0) - amt
            if player in stack:
                stack[player] += amt
                st_bet[player] = st_bet.get(player, 0.0) - amt
            streets[current_street]["returns"].append({"p": player, "v": _bb(amt)})
            continue

        is_hero = False
        action_item = None
        all_in = bool(RE_ALL_IN.search(line))

        m = RE_RAISE.match(line)
        if m:
            player, to_amt_str = m.group(1), m.group(2)
            is_hero = player == hero_username
            to_amt = _amt(to_amt_str)
            prev = street_investments.get(player, 0)
            running_pot += to_amt - prev
            street_investments[player] = to_amt
            shown = to_amt
            cov = _cover(player, True)
            if cov is not None and to_amt > cov:
                shown = cov
            if player in stack:
                stack[player] -= to_amt - st_bet.get(player, 0.0)
                st_bet[player] = to_amt
            v = round(shown / bb_amount, 2) if bb_amount > 0 else 0
            action_item = ActionItem(a="R", v=v, h=is_hero, p=player, ai=all_in, w=_whole_bb(shown, bb_amount),
                                     f=_bb(to_amt))
        else:
            m = RE_BET.match(line)
            if m:
                player, amt_str = m.group(1), m.group(2)
                is_hero = player == hero_username
                amt = _amt(amt_str)
                running_pot += amt
                street_investments[player] = amt
                shown = amt
                cov = _cover(player, False)
                if cov is not None and amt > cov:
                    shown = cov
                if player in stack:
                    stack[player] -= amt
                    st_bet[player] = st_bet.get(player, 0.0) + amt
                v = round(shown / bb_amount, 2) if bb_amount > 0 else 0
                action_item = ActionItem(a="B", v=v, h=is_hero, p=player, ai=all_in, w=_whole_bb(shown, bb_amount),
                                         f=_bb(amt))
            else:
                m = RE_CALL.match(line)
                if m:
                    player, amt_str = m.group(1), m.group(2)
                    is_hero = player == hero_username
                    amt = _amt(amt_str)
                    running_pot += amt
                    street_investments[player] = street_investments.get(player, 0) + amt
                    if player in stack:
                        stack[player] -= amt
                        st_bet[player] = st_bet.get(player, 0.0) + amt
                    v = round(amt / bb_amount, 2) if bb_amount > 0 else 0
                    action_item = ActionItem(a="C", v=v, h=is_hero, p=player, ai=all_in, w=_whole_bb(amt, bb_amount),
                                             f=v)
                else:
                    m = RE_CHECK.match(line)
                    if m:
                        player = m.group(1)
                        is_hero = player == hero_username
                        action_item = ActionItem(a="X", h=is_hero, p=player, ai=False)
                    else:
                        m = RE_FOLD.match(line)
                        if m:
                            player = m.group(1)
                            live.discard(player)
                            is_hero = player == hero_username
                            action_item = ActionItem(a="F", h=is_hero, p=player, ai=False)
                        else:
                            m = RE_BLIND.match(line)
                            if m:
                                amt = _amt(m.group(2))
                                player = m.group(1)
                                running_pot += amt
                                street_investments[player] = street_investments.get(player, 0) + amt
                                continue

        if action_item:
            streets[current_street]["actions"].append(action_item)

    if net_runout_pot and bb_amount > 0:
        cut = runout_cut(raw_text)
        if cut > 0:
            seen_all_in = False
            for name in ("preflop", "flop", "turn", "river"):
                st = streets[name]
                if seen_all_in and not st["actions"] and st["pot"]:
                    st["pot"] = round(max(st["pot"] - cut / bb_amount, 0), 2)
                if any(a.ai for a in st["actions"]):
                    seen_all_in = True
    return streets
