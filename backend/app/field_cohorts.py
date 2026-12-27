"""Who the Field counts, and by which cohort (docs/specs/FIELD.md §1.1, §3, §17.1, §17.2).

Contract: frontend/src/lib/opponents/types.ts (`CohortKey`, `TypeCohort`). Every Field reader
(app/opponents_field.py, app/field_composition.py, app/field_bets.py, app/field_audits.py,
app/field_shoves.py) takes these from here, so the field and its cohorts mean the same thing in
every block:

- `excluded_ids`: the seats left out of the field (§1.1);
- `target_hands_sql`: the target's hands of the filter, the hands the Stats tab counts (§1.1);
- `player_types_sql` / `cohort_sql`: each player's class cohort (§3.2, app/player_markers.py);
- `parse_cohort`: the `cohort` request parameter (§7-§9);
- `to_answer_sql`: the players still to answer a bet, as the cohort of a bet reads them (§6.4);
- `on_alias`: app.h2n.spot_facts' SQL constants (written against `hp.`) on another alias (§17.1);
- `cache_extras`: what every Field cache key adds to the request (§17.2).

Hand2Note shows no field: the rules here are Mimir Poker's own.
"""

from __future__ import annotations

import re

from fastapi import HTTPException

from app import player_markers
from app.heroes import hero_account_ids
from app.player_markers import ClassRules
from app.targets import Target

# The class cohorts, which add up to every field seat (§3.2).
COHORT_TYPES: tuple[str, ...] = player_markers.COHORTS

_HP_REF = re.compile(r"\bhp\.")


def parse_cohort(raw: str | None) -> str:
    """The `cohort` request parameter as a CohortKey: absent or empty = 'all'; 'all', 'reg',
    'fish' or 'untyped'. Anything else is a 422, the retired `marker:<id>` keys included (the
    frontend drops a stored one before asking, §3.4)."""
    if raw is None or raw == "":
        return "all"
    if raw == "all" or raw in COHORT_TYPES:
        return raw
    raise HTTPException(status_code=422, detail=f"invalid cohort: {raw!r}")


# ── Who the field is (§1.1) ─────────────────────────────────────────────────────────────────


def hero_ids(db, workspace_id: int) -> tuple[int, ...]:
    """Every hero account of the workspace (app.heroes.hero_account_ids), sorted."""
    return tuple(sorted(int(i) for i in hero_account_ids(db, workspace_id)))


def is_hero_target(db, workspace_id: int, target: Target) -> bool:
    """Every target id is a hero account of the workspace (a target without ids is not)."""
    if not target.ids:
        return False
    heroes = set(hero_ids(db, workspace_id))
    return all(int(i) in heroes for i in target.ids)


def excluded_ids(db, workspace_id: int, target: Target) -> list[int]:
    """Player ids whose seats are not field seats, sorted.

    Not checked against Hand2Note: chosen. A hero target leaves out every hero account of the
    workspace (a second account of the user is never his opponent); any other target (an
    opponent, an alias, a selection with a non-hero player) leaves out only its own ids, so the
    hero is part of an opponent's field."""
    ids = {int(i) for i in target.ids}
    if is_hero_target(db, workspace_id, target):
        ids |= set(hero_ids(db, workspace_id))
    return sorted(ids)


def ids_sql(ids) -> str:
    """A validated id list as SQL literals (never empty: `NULL` matches nothing in IN)."""
    vals = [str(int(i)) for i in ids]
    return ", ".join(vals) if vals else "NULL"


def target_hands_sql(target: Target, workspace_id: int, fsql: str,
                     fparams: list) -> tuple[str, list]:
    """(SQL, params) of `SELECT hp.hand_id ...`: the target's hands of the filter, General's WHERE
    for the target (`fsql` from general_filters.resolve_filters reads `hp` and, when not empty,
    `hands h`), in the target's session type, H2N-valid. A hand appears once per target row."""
    join = (" JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id"
            if fsql.strip() else "")
    sql = (f"SELECT hp.hand_id FROM hand_players hp{join} "
           f"WHERE {target.pred('hp.player_id')} AND hp.workspace_id = ? "
           f"AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE){fsql}")
    return sql, [target.param, workspace_id, *fparams]


# ── Cohorts (§3.2) ──────────────────────────────────────────────────────────────────────────


def player_types_sql(workspace_id: int, rules: ClassRules) -> str:
    """A subquery `(player_id, t)`: every player's class cohort in the workspace, 'reg' | 'fish' |
    'untyped' (app/player_markers.py `class_sql`: set by hand, else the user's rule of a class,
    else the reg rule's verdict with at least its min_hands hands, else No type). Not checked
    against Hand2Note: chosen. Validated integers and literals are inlined: no `?` parameter."""
    ws = int(workspace_id)
    return (f"SELECT p.id AS player_id, {player_markers.class_sql(rules, pc='pc', p='p')} AS t "
            f"FROM players p LEFT JOIN player_classifications pc "
            f"ON pc.player_id = p.id AND pc.workspace_id = {ws}")


def cohort_sql(key: str, player_col: str, workspace_id: int, rules: ClassRules) -> str:
    """Boolean SQL: the player in `player_col` is in the cohort `key` (a `parse_cohort` result);
    'all' = TRUE. A semi-join on `player_types_sql`; no `?` parameter."""
    if key == "all":
        return "TRUE"
    if key not in COHORT_TYPES:
        raise ValueError(f"not a cohort key: {key!r}")
    pts = player_types_sql(workspace_id, rules)
    return f"({player_col} IN (SELECT pt.player_id FROM ({pts}) pt WHERE pt.t = '{key}'))"


def to_answer_sql(ws: int, bet_hand: str, bet_hp: str, street: str, idx: str,
                  where: str = "TRUE") -> str:
    """Boolean SQL: a player still to answer the bet at (`street`, `idx`) of the hand `bet_hand`
    by the row `bet_hp` matches `where` (on `ar`, his hand_players row). The players still to
    answer a bet (FIELD.md §6.4): its responders and everyone who answers a later raise on the
    street (`hp_bet_answers` keyed at a later idx of the same street), the bettor excepted: every
    opponent still holding cards and chips when it is made, however it was answered.
    Not checked against Hand2Note: chosen."""
    return f"""EXISTS (
              SELECT 1 FROM hp_bet_answers a
              JOIN hand_players ar ON ar.id = a.hp_id AND ar.workspace_id = a.workspace_id
              WHERE a.workspace_id = {int(ws)} AND ar.hand_id = {bet_hand}
                AND a.street = {street} AND a.idx >= {idx} AND a.hp_id <> {bet_hp}
                AND {where})"""


def on_alias(sql: str, alias: str) -> str:
    """`sql` written against the alias `hp.` (app.h2n.spot_facts' constants, HEADS_UP_SQL) on
    `alias` instead: only whole `hp.` references move (`xhp.`, `_hp.`, `hp_x.` stay)."""
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", alias):
        raise ValueError(f"not an SQL alias: {alias!r}")
    return _HP_REF.sub(f"{alias}.", sql)


# ── Cache keys (§17.2) ──────────────────────────────────────────────────────────────────────


def cache_extras(db, workspace_id: int) -> tuple:
    """What every Field cache key adds to the request: the hero account ids (hero edits bump no
    data generation), the class rules' hash (the user's Fish / Reg rules and the reg rule's
    min_hands) and the manual class counter (rule and class edits bump nothing either)."""
    return (hero_ids(db, workspace_id), player_markers.rules_hash(player_markers.get_rules(db)),
            player_markers.marker_counter())
