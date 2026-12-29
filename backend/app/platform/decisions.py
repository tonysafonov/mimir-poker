"""The same annotated replay as the stat popup, projected into a scoped analytics snapshot."""
from __future__ import annotations

import re

from app.h2n.replay import parser_for
from app.h2n.sequence import BET, FOLD, RAISE, STREET_NAMES
from app.hand_value import STREET_CATEGORIES
from app.moneycore.handtext import post_lines
from app.popup_records import _street_states
from app.study import decision_sequence

_NAMES = ("fold", "check", "call", "bet", "raise")
_RETURNS = re.compile(r"^Uncalled bet \([$€£]?([\d.,]+)\) returned to (.+?)\s*$", re.M)

# One schema drives the Arrow loader, SQL types and client documentation.
_FIELDS = {
    "hand_id": ("VARCHAR", "Join hands.id. Order each hand by action_index."),
    "action_index": ("INTEGER", "One-based order across all streets, including posts and returns."),
    "player_id": ("INTEGER", "Join players.id or hand_players on hand_id and player_id."),
    "street": ("VARCHAR", "preflop, flop, turn or river."),
    "action": ("VARCHAR", "Effective fold, check, call, bet or raise. Actions also has post_* and uncalled."),
    "amount_bb": ("DOUBLE", "Uncapped amount in bb. Raises and straddles are street totals, uncalled a positive refund."),
    "is_all_in": ("BOOLEAN", "Marked all-in by the room. A covering bet need not be marked."),
    "players_remaining": ("INTEGER", "Seats still in the hand before acting, including all-in players."),
    "pot_before_bb": ("DOUBLE", "Gross pot before acting, including all posts and any cash drop, before rake."),
    "effective_stack_bb": ("DOUBLE", "Chips behind at risk against the largest remaining opponent, in bb."),
    "effective_amount_bb": ("DOUBLE", "Effective amount capped by coverage, raise-to for raises."),
    "bet_pct_pot": ("DOUBLE", "Effective opening bet as percent of gross pot. 100 means pot. NULL for raises."),
    "facing_action": ("VARCHAR", "Last wager still facing this seat, or blind preflop. NULL if checking is free."),
    "facing_amount_bb": ("DOUBLE", "Extra bb to call, capped by the actor's remaining stack. Zero if free."),
    "facing_bet_pct": ("DOUBLE", "Faced opening bet as percent of pot before that bet, capped for this seat."),
    "pot_odds": ("DOUBLE", "Call / (eligible pot + call) as a fraction before rake. NULL if free or multiway."),
}
ACTIONS_TYPES = {key: spec[0] for key, spec in _FIELDS.items()}
ACTIONS_COLUMNS = {key: spec[1] for key, spec in _FIELDS.items()}


def _extras(raw, site):
    # The compact sequence omits non-decisions. Read posts and refunds without
    # reparsing the two common formats. Use site-specific parsers elsewhere.
    if site in (1, 2):
        posts = [(p.name, p.kind, float(p.amount)) for p in post_lines(raw)]
        refunds = [(name, float(n.replace(",", ""))) for n, name in _RETURNS.findall(raw)]
    else:
        parsed = parser_for(site).parse_hand_history(raw)
        posts = [(a["username"], a["action"], float(a["amount"]))
                 for a in parsed.actions_by_street.get("preflop", ())
                 if a["action"] in ("ante", "bb", "sb", "straddle")]
        refunds = [(name, float(n)) for name, n in parsed.uncalled_returns.items()]
    return posts, refunds


def action_rows(hand_id: str, raw_text: str, player_ids: dict[str, int], site_id: int, blob=None) -> list[tuple]:
    seq = decision_sequence(blob, raw_text, site_id)
    posts, refunds = _extras(raw_text, site_id)
    rows = []

    def event(name, street, kind, amount):
        if name in player_ids:
            rows.append((hand_id, len(rows) + 1, player_ids[name], street, kind, round(amount / seq.bb, 9),
                         *([None] * (len(_FIELDS) - 6))))

    for name, kind, amount in posts:
        event(name, "preflop", "post_" + kind, amount)
    live = len(seq.names)
    last = "preflop"
    for street, acts in enumerate(seq.streets):
        if not acts:
            continue
        last = STREET_NAMES[street]
        wager = None
        for act, state in zip(acts, _street_states(seq, street), strict=True):
            stack = max(0., act.stack_left_bb)
            call = max(0., min(act.to_call_bb, stack))
            pot = act.pot_bb
            facing = faced_pct = odds = None
            if call > 1e-9:
                facing = _NAMES[wager.eff] if wager else "blind"
                if wager and wager.eff == BET and wager.pot_bb > 0:
                    faced_pct = round(100 * call / wager.pot_bb, 8)
                # A short caller cannot win the uncovered portion of a shove.
                # Multiway side pots and future calls need separate analysis.
                if live == 2 and state.eff_pot > 0:
                    odds = call / (state.eff_pot + call)
            size = round(100 * act.amt_bb / pot, 8) if act.eff == BET and pot > 0 else None
            amount = act.to_bb if act.raw == RAISE else act.inc_bb
            rows.append((hand_id, len(rows) + 1, player_ids[act.name], last, _NAMES[act.eff],
                         round(amount, 9), act.is_all_in, live, round(pot, 9), round(stack, 9),
                         round(act.amt_bb, 9), size, facing, round(call, 9), faced_pct, odds))
            if act.eff in (BET, RAISE):
                wager = act
            if act.eff == FOLD:
                live -= 1
    # An unmatched remainder ends betting, even if later streets run out.
    for name, amount in refunds:
        event(name, last, "uncalled", amount)
    return rows


DECISIONS_COLUMNS = {
    **ACTIONS_COLUMNS,
    "is_hero": "True for a hero account in the approved workspace.",
    "position": "Actor's seat position.",
    "played_at": "Local hand timestamp in Mimir.",
    "stakes": "Limit as imported. Group by site and stakes.",
    "site_id": "Join sites.id.",
    "session_type": "Approved cash or tournament scope.",
    "pot_type": "Final preflop formation. Use only for postflop analysis.",
    "previous_street_line": "Player count + ordered FXCBR actions. Actor uppercase, opponents lowercase.",
    "spr": "Effective stack / gross pot immediately before this action.",
    "board": "Visible primary board in deal order, space separated.",
    "board_texture": "Paired or unpaired and max cards of one suit, e.g. unpaired/2.",
    "cards_known": "Both hole cards recorded, possibly revealed later. Unknown cards stay in the sample.",
    "hand_strength": "Mimir category key on this street, NULL if unavailable. Strength cannot establish intent.",
    "went_to_showdown": "Actor reached showdown. Outcome information, unavailable at decision time.",
}


def _strength(street):
    cases = " ".join(f"WHEN {i} THEN '{c.key}'" for i, c in enumerate(STREET_CATEGORIES[street]))
    return f"WHEN '{street}' THEN CASE hp.hv_{street} WHEN -1 THEN 'other' {cases} END"


# One row per board/street before joining seats. Keep future cards off the earlier streets.
DECISIONS_SQL = f"""
WITH boards AS (
    SELECT hand_id, street,
        list(card) OVER (PARTITION BY hand_id ORDER BY
            CASE street WHEN 'flop' THEN 1 WHEN 'turn' THEN 2 ELSE 3 END, card_order
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cards
    FROM board_cards WHERE board_number = 1
    QUALIFY row_number() OVER (PARTITION BY hand_id, street ORDER BY card_order DESC) = 1
), texture AS (
    SELECT hand_id, street, array_to_string(cards, ' ') AS board,
        CASE WHEN list_unique(list_transform(cards, lambda c: c[1])) < len(cards)
             THEN 'paired/' ELSE 'unpaired/' END ||
        list_max(map_values(list_histogram(list_transform(cards, lambda c: c[-1])))) AS board_texture
    FROM boards
)
SELECT a.*, p.is_hero, hp.position, h.played_at, h.stakes, h.site_id, h.session_type, hp.pot_type,
    CASE a.street WHEN 'flop' THEN hp.line_preflop WHEN 'turn' THEN hp.line_flop
        WHEN 'river' THEN hp.line_turn END AS previous_street_line,
    a.effective_stack_bb / nullif(a.pot_before_bb, 0) AS spr, t.board, t.board_texture,
    hp.card1 IS NOT NULL AND hp.card2 IS NOT NULL AS cards_known,
    CASE a.street {' '.join(map(_strength, STREET_NAMES[1:]))} END AS hand_strength,
    hp.went_to_showdown
FROM actions a
JOIN players p ON p.id = a.player_id
JOIN hand_players hp ON hp.hand_id = a.hand_id AND hp.player_id = a.player_id
JOIN hands h ON h.id = a.hand_id
LEFT JOIN texture t ON t.hand_id = a.hand_id AND t.street = a.street
WHERE a.action IN ('fold', 'check', 'call', 'bet', 'raise')
"""
