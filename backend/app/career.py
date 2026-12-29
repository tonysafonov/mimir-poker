"""The player's career in numbers, for the modern Home screen (contract:
frontend/src/lib/home/types.ts): what the player card, the badges and the record hands read.

Every figure a screen already has stays with that screen's endpoint (VPIP, money, the graph), so
Home and Stats can't disagree. This module adds what no report has: counts over a whole career
(aces dealt, river raises that took the pot), the record hands, the hand-count milestones and the
player's own study work (read by the study badges). Nothing here has a Hand2Note number to match.

Reads one session type at a time through the target's scope (app/session_scope.py): a cash figure
and a tournament figure never add up here. Badge thresholds and words live in the frontend
(lib/home/badges.ts); the backend only counts.
"""

from __future__ import annotations

import json

from app.api.saved_spots import settings_key
from app.api.sessions import list_sessions
from app.cash_currency import CASH_CURRENCY, single_currency
from app.concurrency import heavy_slot
from app.hand_value import (MADE_FLUSH, MADE_FULL_HOUSE, MADE_QUADS, MADE_STRAIGHT,
                            MADE_STRAIGHT_FLUSH, STREET_CATEGORIES, hand_facts)
from app.reports.chain import _EV as EV_AMOUNT, _WON_ANY as WON_AMOUNT, EV_BB, WON_BB
from app.session_scope import SESSION_CASH, SESSION_TOURNAMENT
from app.targets import Target, alias_ref, as_target

# Hands at which the graph carries a pin. Not checked against Hand2Note: chosen.
MILESTONE_HANDS = (1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000)
# A stake counts as played once this many hands were played at it. Not checked against
# Hand2Note: chosen, so one hand at a stray table doesn't read as moving up.
STAKE_MIN_HANDS = 1_000
# Only these categories can contain a record hand. The exact rank still
# comes from the cards, so quads and royal flushes count separately.
_RIVER_RECORDS = ",".join(str(i) for i, c in enumerate(STREET_CATEGORIES["river"])
                          if c.key in {"straight", "flush", "full_house_plus"})
# An all-in's result differs from its EV by at least this much, in big blinds. Rounds out the
# stored two decimals of `won_bb`. Not checked against Hand2Note: chosen.
_LUCK_MIN_BB = 0.05

_RANK_1 = "LEFT(hp.card1, 1)"
_RANK_2 = "LEFT(hp.card2, 1)"
_ACES = f"({_RANK_1} = 'A' AND {_RANK_2} = 'A')"
# Seven-deuce offsuit, in either order
_HAMMER = (f"(({_RANK_1} = '7' AND {_RANK_2} = '2') OR ({_RANK_1} = '2' AND {_RANK_2} = '7')) "
           "AND RIGHT(hp.card1, 1) <> RIGHT(hp.card2, 1)")

# The biggest bluff requires river air. Low pairs are weak but still have showdown value.
_RIVER_AIR = tuple(i for i, c in enumerate(STREET_CATEGORIES["river"])
                   if c.group == "nothing")
_RIVER_AGGRESSION = "(COALESCE(hp.river_bets, 0) + COALESCE(hp.river_raises, 0)) > 0"

# Best hand made, strongest first. A royal flush is a straight flush named apart. Below a straight
# no hand is a record: two pair beats nothing worth showing.
BEST_HANDS = ("royal_flush", MADE_STRAIGHT_FLUSH, MADE_QUADS, MADE_FULL_HOUSE, MADE_FLUSH,
              MADE_STRAIGHT)

RECORD_KINDS = ("biggest_pot", "biggest_loss", "best_suckout", "worst_beat", "best_hand",
                "biggest_bluff", "best_call", "biggest_fold", "aces_cracked", "hammer_win")


def _base(target: Target) -> tuple[str, list]:
    """FROM and WHERE of the target's report hands, with their params after the workspace's."""
    sql = ("FROM hand_players hp "
           "JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
           f"WHERE hp.workspace_id = ? AND {target.pred('hp.player_id')} "
           f"AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE)")
    return sql, [target.param]


def _made_hands(db, workspace_id: int, target: Target, won: str) -> tuple[dict, tuple | None]:
    """Quads, straight flushes and royal flushes the player held to the river, and the best hand
    made (hand id, its name from `BEST_HANDS`; the most `won` among equals), or None below a
    straight. Only river hands of at least that rank need evaluation. The
    player's cards must play: a board that holds quads by itself doesn't count."""
    base, params = _base(target)
    rows = db.execute(
        f"""SELECT hp.hand_id, hp.card1, hp.card2, ANY_VALUE(hp.won),
                   LIST(b.card ORDER BY b.card_order)
            FROM (SELECT hp.hand_id, hp.card1, hp.card2, {won} AS won {base}
                  AND hp.hv_river IN ({_RIVER_RECORDS}) AND hp.saw_river
                  AND COALESCE(hp.river_folds, 0) = 0) hp
            JOIN board_cards b ON b.hand_id = hp.hand_id AND b.workspace_id = ?
                AND b.board_number = 1
            GROUP BY hp.hand_id, hp.card1, hp.card2""",
        [workspace_id, *params, workspace_id]).fetchall()
    quads = straight_flushes = royal_flushes = 0
    best: tuple | None = None  # (strength, won, hand id, name)
    with heavy_slot():
        for hand_id, card1, card2, amount, board in rows:
            if not card1 or not card2 or len(board) < 5:
                continue
            made = hand_facts((card1, card2), board[:5]).made
            if made == MADE_QUADS:
                quads += 1
            elif made == MADE_STRAIGHT_FLUSH:
                straight_flushes += 1
                suit = next((s for s in "shdc"
                             if sum(c.endswith(s) for c in (card1, card2, *board[:5])) >= 5), "")
                ranks = {c[0] for c in (card1, card2, *board[:5]) if c.endswith(suit)}
                if set("TJQKA") <= ranks:
                    royal_flushes += 1
                    made = "royal_flush"
            if made not in BEST_HANDS:
                continue
            key = (len(BEST_HANDS) - BEST_HANDS.index(made), float(amount or 0), hand_id, made)
            if best is None or key[:2] > best[:2]:
                best = key
    counts = {"quads": quads, "straight_flushes": straight_flushes, "royal_flushes": royal_flushes}
    return counts, (best[2], best[3]) if best else None


def _records(db, workspace_id: int, target: Target, picks: dict[str, str | None],
             made: str | None) -> list[dict]:
    """The record hands by id, each with what it took to open and draw it. `made`: the name of
    the best hand's holding."""
    ids = [i for i in picks.values() if i]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    base, params = _base(target)
    rows = db.execute(
        f"SELECT h.id, hp.player_id, hp.card1, hp.card2, h.played_at, h.stakes, {WON_BB}, {EV_BB}, "
        f"CAST({WON_AMOUNT} AS DOUBLE), CAST({EV_AMOUNT} AS DOUBLE) "
        f"{base} AND h.id IN ({marks})", [workspace_id, *params, *ids]).fetchall()
    by_id = {r[0]: r for r in rows}
    out = []
    cash = target.session == SESSION_CASH
    for kind in RECORD_KINDS:
        row = by_id.get(picks.get(kind))
        if row is None:
            continue
        out.append({"kind": kind, "session_type": target.session, "hand_id": row[0],
                    "player_id": row[1], "card1": row[2], "card2": row[3],
                    "played_at": row[4].isoformat(), "stakes": row[5],
                    "won_bb": float(row[6] or 0), "ev_bb": float(row[7] or 0),
                    "won": float(row[8] or 0) if cash else None,
                    "ev": float(row[9] or 0) if cash else None,
                    "made": made if kind == "best_hand" else None})
    return out


def _milestones(db, workspace_id: int, target: Target) -> list[dict]:
    """When the player reached each hand count: the time of that hand."""
    base, params = _base(target)
    marks = ",".join(str(n) for n in MILESTONE_HANDS)
    rows = db.execute(
        f"""SELECT n, played_at FROM (
                SELECT ROW_NUMBER() OVER (ORDER BY h.played_at, h.id) AS n, h.played_at {base}
            ) WHERE n IN ({marks}) ORDER BY n""", [workspace_id, *params]).fetchall()
    return [{"hands": int(n), "at": t.isoformat()} for n, t in rows]


def _sessions(db, workspace_id: int, target: Target, who: dict) -> dict:
    """The session figures of the list every screen shows, so the counts agree with Review.
    `who`: the request's player_id / alias_id / player_ids, as that list takes them."""
    res = list_sessions(db, workspace_id, session=target.session, **who)
    rows = res["sessions"]
    won = (lambda s: s.get("won_bb") or 0)
    # Rank only comparable amounts across the full career.
    currency = single_currency(s.get("currency") for s in rows)
    key = (lambda s: s.get("won") or 0) if currency else won
    top = max(rows, key=key, default=None)
    best = None if top is None or won(top) <= 0 else {
        "start": top["start"], "duration_s": int(top["duration_s"] or 0), "hands": int(top["hands"]),
        "currency": currency,
        "won": float(top["won"]) if currency and top.get("won") is not None else None,
        "won_bb": float(won(top)), "won_ev_bb": float(top.get("won_ev_bb") or 0)}
    return {
        "best_session": best,
        "sessions": len(rows),
        "played_s": sum(int(s["duration_s"] or 0) for s in rows),
        "longest_session_s": max((int(s["duration_s"] or 0) for s in rows), default=0),
        "winning_sessions": sum(1 for s in rows if won(s) > 0),
        "best_session_bb": max((float(won(s)) for s in rows), default=0.0),
    }


def _facts(db, workspace_id: int, target: Target, who: dict) -> tuple[dict | None, list[dict]]:
    """One session type's counts and record hands; None when the target has no such hand."""
    base, params = _base(target)
    allin = f"ABS(({WON_BB}) - ({EV_BB})) >= {_LUCK_MIN_BB}"
    # A cash record is the most money, so a big pot at NL2 doesn't outrank a bigger one at NL25; a
    # tournament hand has no money of its own, so its records go by big blinds. Badges read bb.
    currency = None
    if target.session == SESSION_CASH:
        currency = single_currency(r[0] for r in db.execute(
            f"SELECT DISTINCT {CASH_CURRENCY} {base}", [workspace_id, *params]).fetchall())
    if currency:
        won, luck = f"CAST({WON_AMOUNT} AS DOUBLE)", f"CAST({WON_AMOUNT} AS DOUBLE) - CAST({EV_AMOUNT} AS DOUBLE)"
    else:
        won, luck = WON_BB, f"({WON_BB}) - ({EV_BB})"
    row = db.execute(
        f"""SELECT COUNT(*),
                   COUNT(DISTINCT CAST(h.played_at AS DATE)),
                   COUNT(DISTINCT h.site_id),
                   COUNT(*) FILTER (WHERE hp.went_to_showdown),
                   COUNT(*) FILTER (WHERE hp.won_at_showdown),
                   COUNT(*) FILTER (WHERE hp.three_bet),
                   COUNT(*) FILTER (WHERE hp.four_bet),
                   COUNT(*) FILTER (WHERE hp.five_bet),
                   COUNT(*) FILTER (WHERE hp.squeeze),
                   COUNT(*) FILTER (WHERE hp.steal_attempted),
                   COUNT(*) FILTER (WHERE COALESCE(hp.river_raises, 0) > 0 AND hp.is_winner
                                    AND NOT hp.went_to_showdown),
                   COUNT(*) FILTER (WHERE {_ACES}),
                   COUNT(*) FILTER (WHERE {_ACES} AND ({WON_BB}) < 0 AND hp.vpip),
                   COUNT(*) FILTER (WHERE {_ACES} AND NOT hp.vpip AND NOT hp.is_winner),
                   COUNT(*) FILTER (WHERE {_HAMMER} AND hp.vpip AND ({WON_BB}) > 0),
                   COUNT(*) FILTER (WHERE {allin}),
                   MAX({WON_BB}), MIN({WON_BB}),
                   MAX(({WON_BB}) - ({EV_BB})) FILTER (WHERE {allin}),
                   MIN(({WON_BB}) - ({EV_BB})) FILTER (WHERE {allin}),
                   SUM(({WON_BB}) - ({EV_BB})),
                   ARG_MAX(h.id, {won}), ARG_MIN(h.id, {won}),
                   ARG_MAX(h.id, {luck}) FILTER (WHERE {allin}),
                   ARG_MIN(h.id, {luck}) FILTER (WHERE {allin}),
                   MIN(h.played_at), MAX(h.played_at)
            {base}""", [workspace_id, *params]).fetchone()
    if not row or not row[0]:
        return None, []
    day = db.execute(
        f"SELECT MAX(n) FROM (SELECT COUNT(*) AS n {base} GROUP BY CAST(h.played_at AS DATE))",
        [workspace_id, *params]).fetchone()
    # The room and (cash) stake with the most hands: what the player card names
    room = db.execute(
        f"SELECT s.name FROM (SELECT h.site_id, COUNT(*) AS n {base} GROUP BY h.site_id) r "
        "JOIN sites s ON s.id = r.site_id ORDER BY r.n DESC, s.name LIMIT 1",
        [workspace_id, *params]).fetchone()
    main_stake = None
    if target.session == SESSION_CASH:
        main_stake = db.execute(
            f"SELECT CAST(h.bb_amount AS DOUBLE) {base} GROUP BY h.bb_amount "
            "ORDER BY COUNT(*) DESC, h.bb_amount DESC LIMIT 1", [workspace_id, *params]).fetchone()
    stake = None
    if target.session == SESSION_CASH:
        stake = db.execute(
            f"SELECT MAX(bb) FROM (SELECT CAST(h.bb_amount AS DOUBLE) AS bb {base} "
            f"GROUP BY h.bb_amount HAVING COUNT(*) >= {STAKE_MIN_HANDS})",
            [workspace_id, *params]).fetchone()
    number = lambda v: float(v) if v is not None else 0.0  # noqa: E731 (DuckDB's Decimal)
    facts = {
        "hands": int(row[0]), "days": int(row[1]), "rooms": int(row[2]),
        "best_day_hands": int(day[0] or 0),
        "top_stake_bb": float(stake[0]) if stake and stake[0] is not None else None,
        "main_stake_bb": float(main_stake[0]) if main_stake and main_stake[0] is not None else None,
        "main_room": room[0] if room else None,
        "showdowns": int(row[3]), "showdown_wins": int(row[4]),
        "three_bets": int(row[5]), "four_bets": int(row[6]), "five_bets": int(row[7]),
        "squeezes": int(row[8]), "steals": int(row[9]), "river_raise_takedowns": int(row[10]),
        "aces_dealt": int(row[11]), "aces_cracked": int(row[12]), "aces_folded": int(row[13]),
        "hammer_wins": int(row[14]), "allin_hands": int(row[15]),
        "biggest_pot_bb": max(number(row[16]), 0.0), "biggest_loss_bb": max(-number(row[17]), 0.0),
        "best_suckout_bb": max(number(row[18]), 0.0), "worst_beat_bb": max(-number(row[19]), 0.0),
        "luck_bb": number(row[20]),
        "first_hand_at": row[25].isoformat(), "last_hand_at": row[26].isoformat(),
        **_sessions(db, workspace_id, target, who),
        "milestones": _milestones(db, workspace_id, target),
    }
    made_counts, best_hand = _made_hands(db, workspace_id, target, won)
    facts.update(made_counts)
    picks = dict(zip(RECORD_KINDS[:4], row[21:25]))
    picks.update(_play_records(db, target, base, [workspace_id, *params], won))
    if best_hand:
        picks["best_hand"] = best_hand[0]
    return facts, _records(db, workspace_id, target, picks, best_hand[1] if best_hand else None)


def _play_records(db, target: Target, base: str, params: list, won: str) -> dict:
    """The record hands of a kind of play or a holding, each the most `won` (or lost) of its kind.
    Our own definitions, nothing to match in Hand2Note:
    - biggest_bluff: won without a showdown after a river bet or raise, with no pair of the
      player's own on the river (`_RIVER_AIR`);
    - best_call: won at the showdown after calling on the river without betting or raising there;
    - biggest_fold: the most lost in a hand folded on the river;
    - aces_cracked: the most lost with aces and money put in voluntarily;
    - hammer_win: the most won with seven-deuce offsuit played."""
    air = ",".join(str(i) for i in _RIVER_AIR)
    row = db.execute(
        f"""SELECT ARG_MAX(h.id, {won}) FILTER (WHERE hp.is_winner AND NOT hp.went_to_showdown
                       AND {_RIVER_AGGRESSION} AND hp.hv_river IN ({air}) AND ({WON_BB}) > 0),
                   ARG_MAX(h.id, {won}) FILTER (WHERE hp.won_at_showdown
                       AND COALESCE(hp.river_calls, 0) > 0 AND NOT {_RIVER_AGGRESSION}
                       AND ({WON_BB}) > 0),
                   ARG_MIN(h.id, {won}) FILTER (WHERE COALESCE(hp.river_folds, 0) > 0
                       AND ({WON_BB}) < 0),
                   ARG_MIN(h.id, {won}) FILTER (WHERE {_ACES} AND hp.vpip AND ({WON_BB}) < 0),
                   ARG_MAX(h.id, {won}) FILTER (WHERE {_HAMMER} AND hp.vpip AND ({WON_BB}) > 0)
            {base}""", params).fetchone()
    kinds = ("biggest_bluff", "best_call", "biggest_fold", "aces_cracked", "hammer_win")
    return dict(zip(kinds, row or ()))


def _study(db, workspace_id: int, target: Target) -> dict:
    """The player's own review work. It belongs to no session type: a note is a note."""
    notes = db.execute("SELECT COUNT(*) FROM hand_notes WHERE workspace_id = ?",
                       [workspace_id]).fetchone()
    marked = db.execute(
        "SELECT COUNT(*) FROM marked_hands "
        f"WHERE workspace_id = ? AND {target.pred('player_id')}",
        [workspace_id, target.param]).fetchone()
    checkpoints = db.execute("SELECT COUNT(*) FROM checkpoints WHERE workspace_id = ?",
                             [workspace_id]).fetchone()
    saved = db.execute("SELECT value FROM settings WHERE key = ?",
                       [settings_key(workspace_id)]).fetchone()
    spots = 0
    if saved and saved[0]:
        try:
            spots = len(json.loads(saved[0]).get("spots", []))
        except (ValueError, AttributeError):
            spots = 0
    return {"notes": int(notes[0]), "marked_hands": int(marked[0]),
            "checkpoints": int(checkpoints[0]), "saved_spots": spots}


def career(db, workspace_id: int, player_id: int | None = None, alias_id: int | None = None,
           player_ids=None) -> dict:
    """`CareerResponse`: both session types of the target, or an empty career without a hero."""
    target = as_target(db, workspace_id, player_id, alias_id, player_ids=player_ids)
    if target is None or not target.ids:
        return {"player": None, "cash": None, "tournament": None, "records": [],
                "study": {"notes": 0, "marked_hands": 0, "checkpoints": 0, "saved_spots": 0}}
    who = {"player_id": player_id, "alias_id": alias_id, "player_ids": player_ids}
    cash, cash_records = _facts(db, workspace_id, target.with_session(SESSION_CASH), who)
    tour, tour_records = _facts(db, workspace_id, target.with_session(SESSION_TOURNAMENT), who)
    alias = alias_ref(db, target)
    if alias is not None:
        player = {"name": alias["name"] or "Alias", "room": None}
    else:
        row = db.execute(
            "SELECT p.username, s.name FROM players p LEFT JOIN sites s ON s.id = p.site_id "
            "WHERE p.id = ?", [target.ids[0]]).fetchone()
        player = {"name": row[0], "room": row[1]} if row else None
    return {"player": player, "cash": cash, "tournament": tour,
            "records": cash_records + tour_records, "study": _study(db, workspace_id, target)}


__all__ = ["career", "BEST_HANDS", "MILESTONE_HANDS", "RECORD_KINDS", "STAKE_MIN_HANDS"]
