"""Player classification, workspace-scoped (one row per (player_id, workspace_id)).

Two independent outputs live in `player_classifications` (a separate table to avoid DuckDB FK
constraint issues with UPDATE on the referenced players table):

* ``player_type`` -- NIT/TAG/LAG/REC/MAN/UNK from VPIP/PFR ranges (legacy, unchanged).
* ``is_reg`` -- reg (TRUE) / fish (FALSE) by the configured RegRule (Configuration >
  Game types; app/config_sections.py). Base stats are the General screen's own counters, from
  the H2N bits of hand_players over hands H2N would import (``h2n_valid``):
    hands = valid player-hands in the workspace
    VPIP  = cases(V01) / opps(V01) * 100        PFR = cases(V02) / opps(V02) * 100
    limp  = cases(P22) / opps(P22) * 100  (limping possible = P22 opportunity; 0 when never)
    vpip_minus_pfr = VPIP% - PFR%  (difference of the two percentages)
  In the optional 6-max profile a player may remain unclassified even with many hands.
  Only six-seat cash tables inform that verdict. Other counts still cover all cash hands.
  In the range profile a positive auto_reg_hands threshold can force reg. Zero disables it.
  Below min_hands the base rule returns false. Otherwise a player is a reg only when
  all four values lie inside their inclusive range (1e-6 tolerance). Players with no valid
  hands get NULL.
* The classification columns (docs/specs/FIELD.md §14.2, added by app/player_markers.py
  `ensure_schema`), over the same valid cash rows: ``hands``, hits / opportunities of VPIP
  (V01), PFR (V02), 3-Bet (``tb_*``, P07), Limp (P22), Fold to Steal from the BB (``fts_*``,
  P26F), WTSD (``wtsd_*``: showdowns among hands with a flop action), ``won_bb`` (sum of the stored won
  bb) and ``bb_hands`` (rows of hands with a main blind). A player without valid cash rows gets
  ``hands = 0`` (never NULL; NULL means a row from before the columns). They are the inputs of the
  user's marker rules (app/player_markers.py) and of the name card / seat facts' numbers
  (app/player_notes.py), "as of now". Not checked against Hand2Note: chosen (which stats a
  name's numbers show).
"""

from app.config_sections import RegRule, get_reg_rule
from app.stat_registry import VALID_SQL
from app.h2n.rows import sql_case, sql_opp

_EPS = 1e-6

# Hand2Note's base stats (VPIP, PFR, Limp as hits of a sample) per player-hand, as
# the General screen counts them (rows V01, V02, P22). Summed over a player's valid rows they
# are the reg rule's inputs here and the player dialog's VPIP / PFR (app/api/players.py,
# app/targets.py): percent = SUM(hits) * 100 / SUM(sample), none without a sample.
VPIP_HIT, VPIP_OPP = sql_case("V01"), sql_opp("V01")
PFR_HIT, PFR_OPP = sql_case("V02"), sql_opp("V02")
LIMP_HIT, LIMP_OPP = sql_case("P22"), sql_opp("P22")
# 3-Bet (P07) and Fold to Steal from the big blind (P26F), for the classification columns
TB_HIT, TB_OPP = sql_case("P07"), sql_opp("P07")
FTS_HIT, FTS_OPP = sql_case("P26F"), sql_opp("P26F")
# Stats §4.7. A player can see the whole board without acting on the flop.
WTSD_OPP = sql_case("E_FLOP_ANY")


def pct_sql(hit: str, opp: str) -> str:
    """SQL of a base stat in percent over the grouped rows; NULL without a sample."""
    return f"SUM({hit}) * 100.0 / NULLIF(SUM({opp}), 0)"

_TYPE_SQL = """CASE
                    WHEN COUNT(*) < 20 THEN 'UNK'
                    WHEN SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) > 38
                         AND SUM(CASE WHEN hp.pfr THEN 1 ELSE 0 END) * 100.0 / COUNT(*) > 28 THEN 'MAN'
                    WHEN SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) > 35
                         AND SUM(CASE WHEN hp.pfr THEN 1 ELSE 0 END) * 100.0 / COUNT(*)
                             < SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) * 0.6 THEN 'REC'
                    WHEN SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) > 27
                         AND SUM(CASE WHEN hp.pfr THEN 1 ELSE 0 END) * 100.0 / COUNT(*) > 20 THEN 'LAG'
                    WHEN SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) < 18
                         AND SUM(CASE WHEN hp.pfr THEN 1 ELSE 0 END) * 100.0 / COUNT(*) < 14 THEN 'NIT'
                    WHEN SUM(CASE WHEN hp.vpip THEN 1 ELSE 0 END) * 100.0 / COUNT(*) BETWEEN 18 AND 27
                         AND SUM(CASE WHEN hp.pfr THEN 1 ELSE 0 END) * 100.0 / COUNT(*) BETWEEN 14 AND 22 THEN 'TAG'
                    ELSE 'UNK'
                END"""


def evaluate_reg(rule: RegRule, hands: int, vpip: float, pfr: float, limp: float) -> bool:
    """Reference for the range profile. The 6-max profile needs opportunity counts."""
    if rule.auto_reg_hands > 0 and hands >= rule.auto_reg_hands:
        return True
    if hands < rule.min_hands:
        return False

    def inside(v: float, r) -> bool:
        return r[0] - _EPS <= v <= r[1] + _EPS

    return (inside(vpip, rule.vpip) and inside(pfr, rule.pfr)
            and inside(vpip - pfr, rule.vpip_minus_pfr) and inside(limp, rule.limp))


# The classification columns written next to is_reg (app/player_markers.COUNT_NAMES order)
_COUNT_SQL = (
    ("vpip_hits", f"SUM({VPIP_HIT})"), ("vpip_opps", f"SUM({VPIP_OPP})"),
    ("pfr_hits", f"SUM({PFR_HIT})"), ("pfr_opps", f"SUM({PFR_OPP})"),
    ("tb_hits", f"SUM({TB_HIT})"), ("tb_opps", f"SUM({TB_OPP})"),
    ("limp_hits", f"SUM({LIMP_HIT})"), ("limp_opps", f"SUM({LIMP_OPP})"),
    ("fts_hits", f"SUM({FTS_HIT})"), ("fts_opps", f"SUM({FTS_OPP})"),
    ("wtsd_hits", f"SUM({WTSD_OPP} * COALESCE(hp.went_to_showdown, FALSE)::INTEGER)"),
    ("wtsd_opps", f"SUM({WTSD_OPP})"),
    ("won_bb", "SUM(CAST(COALESCE(hp.won_bb, 0) AS DOUBLE))"),
    ("bb_hands", "SUM(CASE WHEN h.bb_amount > 0 THEN 1 ELSE 0 END)"),
)
_COUNT_COLS = tuple(c for c, _ in _COUNT_SQL)


def six_max_verdict_sql() -> str:
    """Reg = true, Fish = false, unknown = NULL. Mimir Poker's own 6-max criteria.

    Compare counts before rounding. VPIP and PFR have different denominators.
    The 55% rule at 30 hands deliberately needs no evidence about PFR.
    """
    gap = "(six_vpip_hits * six_pfr_opps - six_pfr_hits * six_vpip_opps) * 100"
    sample = "(six_vpip_opps * six_pfr_opps)"
    return f"""CASE
        WHEN six_hands < 10 OR six_vpip_opps < 8 THEN NULL
        WHEN six_hands >= 30 AND 100 * six_vpip_hits >= 55 * six_vpip_opps THEN FALSE
        WHEN six_pfr_opps < 8 THEN NULL
        WHEN six_hands >= 30 AND 100 * six_vpip_hits >= 30 * six_vpip_opps
             AND {gap} >= 20 * {sample} THEN FALSE
        WHEN 100 * six_vpip_hits >= 55 * six_vpip_opps AND {gap} >= 25 * {sample} THEN FALSE
        WHEN six_limp_hits >= 3 AND 100 * six_limp_hits >=
             (CASE WHEN six_hands >= 20 THEN 20 ELSE 30 END) * six_limp_opps THEN FALSE
        WHEN six_hands < 20 THEN NULL
        WHEN 100 * six_vpip_hits >= 40 * six_vpip_opps AND {gap} >= 15 * {sample} THEN FALSE
        WHEN six_limp_opps >= 8 AND 100 * six_limp_hits <= 10 * six_limp_opps
             AND 100 * six_vpip_hits <= 32 * six_vpip_opps AND 100 * six_pfr_hits >= 10 * six_pfr_opps
             AND {gap} BETWEEN 0 AND 10 * {sample} THEN TRUE
        ELSE NULL END"""


def _reg_sql(rule: RegRule) -> str:
    """SELECT of (player_id, workspace_id, is_reg, hands, the classification counts) over the
    (filtered) valid cash hand_players rows."""
    def rng(expr: str, r) -> str:
        return f"({expr}) BETWEEN {float(r[0]) - _EPS!r} AND {float(r[1]) + _EPS!r}"

    counts = ",\n                ".join(f"{sql}::{'DOUBLE' if c == 'won_bb' else 'BIGINT'} AS {c}"
                                       for c, sql in _COUNT_SQL)
    verdict = f"""CASE WHEN {int(rule.auto_reg_hands)} > 0 AND hands >= {int(rule.auto_reg_hands)} THEN TRUE
                 WHEN hands < {int(rule.min_hands)} THEN FALSE
                 ELSE ({rng('vpip', rule.vpip)} AND {rng('pfr', rule.pfr)}
                       AND {rng('vpip - pfr', rule.vpip_minus_pfr)} AND {rng('limp', rule.limp)})
            END"""
    if rule.six_max_profile:
        # Keep the independent marker-rule inputs for all table sizes.
        profile = ("hands", "vpip_hits", "vpip_opps", "pfr_hits", "pfr_opps", "limp_hits", "limp_opps")
        counts += ", COUNT(*) FILTER (WHERE h.table_size = 6) AS six_hands"
        counts += "".join(f", COALESCE({expr} FILTER (WHERE h.table_size = 6), 0) AS six_{name}"
                          for name, expr in _COUNT_SQL if name in profile)
        verdict = six_max_verdict_sql()
    return f"""
        SELECT player_id, workspace_id, {verdict} AS is_reg,
            hands, {", ".join(_COUNT_COLS)}
        FROM (
            SELECT hp.player_id, hp.workspace_id, COUNT(*) AS hands,
                COALESCE({pct_sql(VPIP_HIT, VPIP_OPP)}, 0) AS vpip,
                COALESCE({pct_sql(PFR_HIT, PFR_OPP)}, 0) AS pfr,
                COALESCE({pct_sql(LIMP_HIT, LIMP_OPP)}, 0) AS limp,
                {counts}
            FROM hand_players hp
            -- LEFT: the main blind only; a row without its hand still counts as before
            LEFT JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id
            WHERE {VALID_SQL} AND hp.is_tournament IS NOT TRUE {{where}}
            GROUP BY hp.player_id, hp.workspace_id
        )"""


def batch_update_player_types(db, workspace_id: int | None = None, *,
                              players_sql: str | None = None) -> None:
    """Recompute player_type, is_reg and the classification columns (hands = 0 for a player
    without valid cash rows).

    With workspace_id only that workspace is recomputed; None recomputes every workspace
    (full rebuild). `players_sql` (a SELECT of player ids, e.g. "SELECT player_id FROM
    _finalize_players") restricts it to those players: a player's type and reg flag read only
    that player's rows, so the others' values could not change anyway. Writes via DELETE +
    INSERT (DuckDB UPDATE is DELETE+INSERT and would hit FK constraints on referenced tables).
    """
    from app.player_markers import ensure_schema
    ensure_schema(db)   # the classification columns (no-op once added)
    rule = get_reg_rule(db)
    where = "AND hp.workspace_id = ?" if workspace_id is not None else ""
    params = [workspace_id] if workspace_id is not None else []
    delete = "DELETE FROM player_classifications WHERE TRUE"
    if workspace_id is not None:
        delete += " AND workspace_id = ?"
    if players_sql is not None:
        where += f" AND hp.player_id IN ({players_sql})"
        delete += f" AND player_id IN ({players_sql})"
    db.execute(delete, params)
    cols = ("hands",) + _COUNT_COLS
    db.execute(f"""
        INSERT INTO player_classifications (player_id, workspace_id, player_type, is_reg,
                                            {", ".join(cols)})
        SELECT t.player_id, t.workspace_id, t.player_type, r.is_reg,
               {", ".join(f"COALESCE(r.{c}, 0)" for c in cols)}
        FROM (
            SELECT hp.player_id, hp.workspace_id, {_TYPE_SQL} AS player_type
            FROM hand_players hp
            WHERE TRUE {where}
            GROUP BY hp.player_id, hp.workspace_id
        ) t
        LEFT JOIN ({_reg_sql(rule).format(where=where)}) r
          ON r.player_id = t.player_id AND r.workspace_id = t.workspace_id
    """, params + params)
    # Classifications are derived data that cached results read (players list, population
    # type filters); finalize_import bumps before this rewrite, so bump again after it.
    from app import data_generation
    data_generation.bump_derived(workspace_id)
