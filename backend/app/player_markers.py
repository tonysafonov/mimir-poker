"""A player's class, Fish or Reg: one resolution, in SQL and in Python (docs/specs/FIELD.md §3.2,
§14.5).

Contract: frontend/src/lib/opponents/types.ts (`TypeCohort`, `MarkerRef`, `MarkerSource`) and
frontend/src/lib/config/types.ts (`PLAYER_CLASSES`, `PlayerClassRules`, `MarkerRule`). Every
reader of a player's class goes through here: the players list and its marker filter, the player
dialog and header (app/api/players.py), the players split rows (app/reports/split.py
`apply_player_types`), the name card and the seat facts (app/player_notes.py), the Field's
cohorts (app/field_cohorts.py), the `vs` filter step (app/reports/chain.py `class_ids_sql`), and
the spot tree's regulars baseline and table-mix level (app/reports/spot_tree.py), so the Names
list, the panel, the seat popover, the Field's Fish / Regs / No type and the reports count the
same players.

The classes are fixed (config_sections.DEFAULT_MARKERS): Fish (id 1) and Reg (id 2). A player's
class (Not checked against Hand2Note: chosen; Hand2Note's player markers are set by hand):
  1. set by hand: `players.color_tag` is '1' (Fish) or '2' (Reg) -> that class, `manual`;
  2. else the user's rule of a class (config `player_class_rules`) matches his classification
     columns (`player_classifications` in the workspace: hands >= the rule's min_hands and every
     given range holds, inclusive with the reg rule's 1e-6 tolerance) -> `rule`; the Reg rule is
     read first, so a player both rules match is a Reg;
  3. else the reg rule's verdict (`is_reg`) when he has at least the reg rule's `min_hands` valid
     cash hands (the reg rule calls every shorter name a fish for lack of hands) -> `type`;
  4. else none: the No type cohort (`untyped`), no marker.
A range over a stat without a sample (opportunities 0, or no hand with a main blind for bb100)
does not hold. `class_sql` / `class_source_sql` give the same as `resolve_class`
(tests/test_player_markers.py compares them on a table of cases).

The classification columns (§14.2, written by app/player_classification.py
`batch_update_player_types`) are cash only: in tournaments a rule or type class comes from the
player's cash hands. They are added here (`ensure_schema`); a database from before them gets one
full classification pass at startup (`backfill_counts_if_needed`).

Caches that read classes (the Field's cohorts, the players list's marker filter) put
`rules_hash(rules)` (the two rules and the reg rule's min_hands) and `marker_counter()` in their
keys (FIELD.md §17.2): neither a rule edit nor a `players.color_tag` write bumps a data
generation. `marker_counter()` is an in-process integer raised on every `color_tag` write
(`bump_marker_counter`).
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
from dataclasses import dataclass

logger = logging.getLogger(__name__)

# Not checked against Hand2Note: chosen (the reg rule's tolerance, app/player_classification.py).
EPS = 1e-6

# Classification columns (FIELD.md §14.2): (name, DuckDB type).
COUNT_COLUMNS: tuple[tuple[str, str], ...] = (
    ("hands", "INTEGER"),
    ("vpip_hits", "INTEGER"), ("vpip_opps", "INTEGER"),
    ("pfr_hits", "INTEGER"), ("pfr_opps", "INTEGER"),
    ("tb_hits", "INTEGER"), ("tb_opps", "INTEGER"),
    ("limp_hits", "INTEGER"), ("limp_opps", "INTEGER"),
    ("fts_hits", "INTEGER"), ("fts_opps", "INTEGER"),
    ("wtsd_hits", "INTEGER"), ("wtsd_opps", "INTEGER"),
    ("won_bb", "DOUBLE"),
    ("bb_hands", "INTEGER"),
)
COUNT_NAMES: tuple[str, ...] = tuple(c for c, _ in COUNT_COLUMNS)

# A rule's percent stats -> (hits column, opportunities column)
PCT_STATS: dict[str, tuple[str, str]] = {
    "vpip": ("vpip_hits", "vpip_opps"),
    "pfr": ("pfr_hits", "pfr_opps"),
    "three_bet": ("tb_hits", "tb_opps"),
    "limp": ("limp_hits", "limp_opps"),
    "fold_to_steal": ("fts_hits", "fts_opps"),
    "wtsd": ("wtsd_hits", "wtsd_opps"),
}
RANGE_KEYS: tuple[str, ...] = ("vpip", "pfr", "vpip_minus_pfr", "three_bet", "limp",
                               "fold_to_steal", "wtsd", "bb100")

COUNTS_SETTING = "classification_counts"


# ── Schema and the one-time fill ────────────────────────────────────────────────────────────


def ensure_schema(conn) -> None:
    """Add the classification columns to player_classifications (idempotent, cheap)."""
    from app.db import _add_column_if_missing
    for col, ddl in COUNT_COLUMNS:
        _add_column_if_missing(conn, "player_classifications", col, ddl)


_ready = False


def ensure_ready() -> None:
    """Make sure the classification columns and the player_notes table exist before a reader uses
    them. The startup adds them (app/db.py init: `ensure_schema`, `player_notes.ensure_schema`);
    this covers a process whose database was opened by older code (a dev server reloaded onto
    new code). Checked once per process on a read cursor; the write lock only when missing."""
    global _ready
    if _ready:
        return
    from app.db import db_lock, get_db, get_read_cursor
    cur = get_read_cursor()
    have = {r[0] for r in cur.execute(
        "SELECT table_name FROM duckdb_columns() WHERE database_name = current_database() "
        "AND schema_name = current_schema() AND ((table_name = 'player_classifications' "
        "AND column_name = 'bb_hands') OR table_name = 'player_notes')").fetchall()}
    if have != {"player_classifications", "player_notes"}:
        from app.player_notes import ensure_schema as ensure_notes
        with db_lock():
            conn = get_db()
            ensure_schema(conn)
            ensure_notes(conn)
    _ready = True


def _rebuild_pending(db) -> bool:
    """A STAT_VERSION rebuild is running or has not finished: its finalize writes the columns."""
    from app.db import STAT_VERSION, get_rebuild_status
    if get_rebuild_status().get("active"):
        return True
    row = db.execute("SELECT value FROM settings WHERE key = 'stat_version'").fetchone()
    try:
        stored = int(row[0]) if row else 0
    except (TypeError, ValueError):
        stored = 0
    # An empty database stores the current STAT_VERSION at startup (db._check_stat_version)
    return stored < STAT_VERSION


def backfill_counts_if_needed(db) -> bool:
    """A database from before the classification columns (a row with NULL `hands`) gets one full
    classification pass, once (setting `classification_counts` = '1'). Skipped, and tried again
    at the next start, while a rebuild is pending. Not inside a transaction (it runs its own).
    Returns whether the pass ran."""
    row = db.execute("SELECT value FROM settings WHERE key = ?", [COUNTS_SETTING]).fetchone()
    if row is not None and row[0] == "1":
        return False
    if _rebuild_pending(db):
        return False
    ensure_schema(db)
    ran = False
    if db.execute("SELECT 1 FROM player_classifications WHERE hands IS NULL LIMIT 1").fetchone():
        from app.player_classification import batch_update_player_types
        logger.info("Filling the player classification counts (one pass)...")
        db.execute("BEGIN TRANSACTION")
        try:
            batch_update_player_types(db)
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        ran = True
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, '1')", [COUNTS_SETTING])
    return ran


# ── The classes and the rules ───────────────────────────────────────────────────────────────

FISH_ID, REG_ID = 1, 2
CLASS_IDS: dict[str, int] = {"fish": FISH_ID, "reg": REG_ID}
COHORTS: tuple[str, ...] = ("reg", "fish", "untyped")


@dataclass(frozen=True)
class ClassRules:
    """What a player's class reads besides his own row: the reg rule's `min_hands` (step 3) and
    the user's rules of the two classes (MarkerRule dicts, None = no rule)."""
    min_hands: int
    reg: dict | None = None
    fish: dict | None = None


def get_rules(db) -> ClassRules:
    """The current rules: Settings' reg rule (`game_types`) and `player_class_rules`."""
    from app.config_sections import get_class_rules, get_reg_rule
    rules = get_class_rules(db)
    return ClassRules(min_hands=int(get_reg_rule(db).min_hands),
                      reg=rules.get("reg"), fish=rules.get("fish"))


def rules_hash(rules: ClassRules) -> str:
    """A stable hash of the rules (part of the keys of caches reading classes)."""
    canon = json.dumps([rules.min_hands, rules.reg, rules.fish], sort_keys=True,
                       separators=(",", ":"), default=str)
    return hashlib.sha256(canon.encode()).hexdigest()[:16]


def class_marker(cohort: str | None) -> dict | None:
    """The class's {id, name, color} (config_sections.DEFAULT_MARKERS); None for No type."""
    from app.config_sections import DEFAULT_MARKERS
    cid = CLASS_IDS.get(cohort or "")
    m = next((m for m in DEFAULT_MARKERS if m["id"] == cid), None)
    return {"id": m["id"], "name": m["name"], "color": m["color"]} if m else None


def manual_class(color_tag: str | None) -> str | None:
    """The class set by hand: 'fish' for '1', 'reg' for '2' (spaces trimmed as SQL's TRIM); any
    other stored value (a retired marker id, an old colour name) sets none."""
    if color_tag is None:
        return None
    tag = color_tag.strip(" ")
    return "fish" if tag == str(FISH_ID) else "reg" if tag == str(REG_ID) else None


_counter_lock = threading.Lock()
_counter = 0


def marker_counter() -> int:
    """In-process count of manual class writes (part of the keys of caches reading classes)."""
    return _counter


def bump_marker_counter() -> int:
    """Called after every `players.color_tag` write."""
    global _counter
    with _counter_lock:
        _counter += 1
        return _counter


# ── The rule, shared parts ──────────────────────────────────────────────────────────────────


def _bounds(rng) -> tuple[float, float]:
    """A range's inclusive bounds with the tolerance, computed once for SQL and Python alike."""
    lo, hi = rng
    return float(lo) - EPS, float(hi) + EPS


def _rule_ranges(rule: dict) -> list[tuple[str, tuple[float, float]]]:
    return [(k, _bounds(rule[k])) for k in RANGE_KEYS if rule.get(k) is not None]


def _rule_order(rules: ClassRules) -> list[tuple[str, dict]]:
    """Step 2's rules in the order read: Reg first (a player both match is a Reg)."""
    return [(c, r) for c, r in (("reg", rules.reg), ("fish", rules.fish)) if r]


# ── Python ──────────────────────────────────────────────────────────────────────────────────


def _pct(cls: dict, stat: str) -> float | None:
    hits_col, opps_col = PCT_STATS[stat]
    hits, opps = cls.get(hits_col), cls.get(opps_col)
    if hits is None or not opps:
        return None
    return float(hits) * 100.0 / opps


def stat_value(cls: dict, key: str) -> float | None:
    """A rule stat of a classification row (dict of COUNT_NAMES); None without a sample."""
    if key in PCT_STATS:
        return _pct(cls, key)
    if key == "vpip_minus_pfr":
        v, p = _pct(cls, "vpip"), _pct(cls, "pfr")
        return None if v is None or p is None else v - p
    if key == "bb100":
        won, n = cls.get("won_bb"), cls.get("bb_hands")
        if won is None or not n:
            return None
        return float(won) * 100.0 / n
    raise KeyError(key)


def rule_matches(rule: dict, cls: dict | None) -> bool:
    """Step 2 for one rule: hands >= min_hands and every given range holds."""
    if cls is None:
        return False
    hands = cls.get("hands")
    if hands is None or hands < int(rule["min_hands"]):
        return False
    for key, (lo, hi) in _rule_ranges(rule):
        v = stat_value(cls, key)
        if v is None or not (lo <= v <= hi):
            return False
    return True


def resolve_class(rules: ClassRules, color_tag: str | None,
                  cls: dict | None) -> tuple[str, str | None]:
    """(cohort 'reg' | 'fish' | 'untyped', source 'manual' | 'rule' | 'type' | None) of a
    player. `color_tag`: players.color_tag; `cls`: his player_classifications row in the
    workspace as a dict (`is_reg` + COUNT_NAMES; missing keys read as no value), None without
    a row."""
    manual = manual_class(color_tag)
    if manual is not None:
        return manual, "manual"
    for cohort, rule in _rule_order(rules):
        if rule_matches(rule, cls):
            return cohort, "rule"
    if cls is not None and cls.get("is_reg") is not None:
        hands = cls.get("hands")
        if hands is not None and hands >= int(rules.min_hands):
            return ("reg" if cls["is_reg"] else "fish"), "type"
    return "untyped", None


def resolve_marker(rules: ClassRules, color_tag: str | None,
                   cls: dict | None) -> tuple[dict | None, str | None]:
    """(the class's {id, name, color} | None, source | None): `resolve_class` as a marker."""
    cohort, source = resolve_class(rules, color_tag, cls)
    return class_marker(cohort), source


# ── SQL ─────────────────────────────────────────────────────────────────────────────────────


def _pct_sql(pc: str, stat: str) -> str:
    hits_col, opps_col = PCT_STATS[stat]
    return f"(CAST({pc}.{hits_col} AS DOUBLE) * 100.0 / NULLIF({pc}.{opps_col}, 0))"


def _stat_sql(pc: str, key: str) -> str:
    if key in PCT_STATS:
        return _pct_sql(pc, key)
    if key == "vpip_minus_pfr":
        return f"({_pct_sql(pc, 'vpip')} - {_pct_sql(pc, 'pfr')})"
    if key == "bb100":
        return f"(CAST({pc}.won_bb AS DOUBLE) * 100.0 / NULLIF({pc}.bb_hands, 0))"
    raise KeyError(key)


def _rule_sql(rule: dict, pc: str) -> str:
    parts = [f"{pc}.hands >= {int(rule['min_hands'])}"]
    for key, (lo, hi) in _rule_ranges(rule):
        parts.append(f"{_stat_sql(pc, key)} BETWEEN {lo!r} AND {hi!r}")
    # COALESCE: a range without a sample (NULL) does not hold
    return "COALESCE(" + " AND ".join(parts) + ", FALSE)"


def _branches(rules: ClassRules, pc: str, p: str) -> list[tuple[str, str, str]]:
    """(condition, cohort, source) in resolution order."""
    out: list[tuple[str, str, str]] = [
        (f"TRIM({p}.color_tag) = '{FISH_ID}'", "fish", "manual"),
        (f"TRIM({p}.color_tag) = '{REG_ID}'", "reg", "manual"),
    ]
    for cohort, rule in _rule_order(rules):
        out.append((_rule_sql(rule, pc), cohort, "rule"))
    typed = f"COALESCE({pc}.hands >= {int(rules.min_hands)}, FALSE)"
    out.append((f"{pc}.is_reg IS TRUE AND {typed}", "reg", "type"))
    out.append((f"{pc}.is_reg IS FALSE AND {typed}", "fish", "type"))
    return out


def class_sql(rules: ClassRules, pc: str = "pc", p: str = "p") -> str:
    """SQL CASE giving the player's cohort 'reg' | 'fish' | 'untyped', over `p` (players) and
    `pc` (his player_classifications row in the workspace, LEFT JOINed). Validated literals
    only: no `?` parameter."""
    whens = " ".join(f"WHEN {cond} THEN '{c}'" for cond, c, _ in _branches(rules, pc, p))
    return f"(CASE {whens} ELSE 'untyped' END)"


def class_source_sql(rules: ClassRules, pc: str = "pc", p: str = "p") -> str:
    """SQL CASE giving where the class came from: 'manual' | 'rule' | 'type' | NULL."""
    whens = " ".join(f"WHEN {cond} THEN '{src}'" for cond, _, src in _branches(rules, pc, p))
    return f"(CASE {whens} ELSE CAST(NULL AS VARCHAR) END)"


def marker_id_sql(rules: ClassRules, pc: str = "pc", p: str = "p") -> str:
    """SQL CASE giving the class id (1 Fish, 2 Reg) or NULL (No type)."""
    whens = " ".join(f"WHEN {cond} THEN {CLASS_IDS[c]}" for cond, c, _ in _branches(rules, pc, p))
    return f"(CASE {whens} ELSE CAST(NULL AS INTEGER) END)"


def classification_sql(pc: str = "pc") -> str:
    """The select list of a classification row as `resolve_class` / `name_stats` read it:
    is_reg then COUNT_NAMES, in that order."""
    return ", ".join([f"{pc}.is_reg"] + [f"{pc}.{c}" for c in COUNT_NAMES])


def classification_row(values) -> dict | None:
    """A dict of `classification_sql`'s columns (is_reg + COUNT_NAMES) from a result slice; None
    when the player has no classification row (every column NULL)."""
    vals = list(values)
    if all(v is None for v in vals):
        return None
    return dict(zip(("is_reg",) + COUNT_NAMES, vals))


__all__ = [
    "ClassRules", "get_rules", "rules_hash", "class_marker", "manual_class", "resolve_class",
    "resolve_marker", "class_sql", "class_source_sql", "marker_id_sql",
    "marker_counter", "bump_marker_counter", "ensure_schema", "backfill_counts_if_needed",
    "ensure_ready", "FISH_ID", "REG_ID", "CLASS_IDS", "COHORTS",
    "classification_sql", "classification_row", "rule_matches", "stat_value", "COUNT_NAMES",
    "COUNT_COLUMNS", "PCT_STATS", "RANGE_KEYS", "EPS",
]
