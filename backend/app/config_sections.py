"""Configuration sections stored as JSON in the `settings` table (`config.<section>` keys).

Contract: frontend/src/lib/config/types.ts. Sections: stat_appearance, game_types,
player_class_rules, auto_import (frontend/src/lib/import/types.ts section 2), rooms (Poker Sites:
the time zone shift per room), rakeback (Hand2Note's Configuration > Rakeback: a percent per
account), bonuses (Configuration > Bonuses: dated amounts per account), hand_repair (read
damaged GG hands repaired, app/hand_repair.py; off by default). Global (not per
workspace). A missing / unreadable row means the default. `player_class_rules` holds the user's
own rule for each of the two player classes, Fish and Reg (`MarkerRule`, docs/specs/FIELD.md
§14.5, resolved in app/player_markers.py); it is not part of the rebuild fingerprint. The two
classes themselves are fixed (`DEFAULT_MARKERS`); a database that still stores the retired
custom colour markers (`config.color_markers`) is folded onto them once (`fold_custom_markers`).

Also hosts the rebuild fingerprint: sha256(STAT_VERSION + canonical json of game_types, plus
a marker while hand_repair is on).
It is stored (settings `rebuild_fingerprint`) when a full rebuild completes; GET /api/health
reports `rebuild_required` when the stored value differs from the current one, or when the
room time zone shifts differ from the ones the stored hand times were built with
(app/clock_db.py `clock_state`; Hand2Note too asks for a rebuild only when the non-zero
shifts change).
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import logging
import os
import secrets
import sys
from pathlib import Path
from typing import Annotated, Any, Literal, Optional

from pydantic import (BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, field_validator,
                      model_serializer, model_validator)

logger = logging.getLogger(__name__)

FINGERPRINT_KEY = "rebuild_fingerprint"
SIX_MAX_DEFAULT_KEY = "six_max_default"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StatAppearance(_Strict):
    one_decimal_below: Annotated[float, Field(ge=0, le=100)] = 10
    show_99_for_100: Annotated[bool, Field(strict=True)] = True
    leading_zero: Annotated[bool, Field(strict=True)] = False
    shorten_amounts: Annotated[bool, Field(strict=True)] = True
    show_sample_below: Annotated[int, Field(ge=1, strict=True)] = 15
    dim_below: Annotated[int, Field(ge=1, strict=True)] = 10
    vs_user_substitute_above: Annotated[int, Field(ge=0, strict=True)] = 50
    # Hand2Note's small-sample dimming and vs-user stat settings (rows saved before
    # these existed read as the defaults).
    dim_small_samples: Annotated[bool, Field(strict=True)] = True
    show_vs_user: Annotated[bool, Field(strict=True)] = False
    show_vs_user_above: Annotated[int, Field(ge=0, strict=True)] = 15

    @model_validator(mode="before")
    @classmethod
    def _migrate_opacity(cls, data: Any):
        # Older rows stored small_sample_opacity (0..1): < 1 dimmed, 1 meant no dimming.
        if isinstance(data, dict) and "small_sample_opacity" in data:
            op = data["small_sample_opacity"]
            if isinstance(op, (int, float)) and not isinstance(op, bool) and 0 <= op <= 1:
                data = {k: v for k, v in data.items() if k != "small_sample_opacity"}
                data.setdefault("dim_small_samples", op < 1)
        return data


class RegRule(_Strict):
    # Saved rules predating the switch always mean ranges, even after an upgrade.
    six_max_profile: bool = Field(default=False, strict=True)
    min_hands: Annotated[int, Field(ge=0, strict=True)] = 10
    vpip: tuple[float, float] = (0, 35)
    pfr: tuple[float, float] = (0, 30)
    vpip_minus_pfr: tuple[float, float] = (0, 10)
    limp: tuple[float, float] = (0, 20)
    auto_reg_hands: Annotated[int, Field(ge=0, strict=True)] = 20000

    @field_validator("vpip", "pfr", "vpip_minus_pfr", "limp")
    @classmethod
    def _check_range(cls, v: tuple[float, float]):
        lo, hi = v
        if not (0 <= lo <= 100 and 0 <= hi <= 100):
            raise ValueError("range bounds must be within 0-100")
        if lo > hi:
            raise ValueError("range lower bound must not exceed the upper bound")
        return v


class GameTypesConfig(_Strict):
    reg_rule: RegRule = RegRule()


class HandRepairConfig(_Strict):
    """Read refused GGPoker cash hands repaired (app/hand_repair.py). Off by default: Hand2Note
    leaves such hands out of every number, and with this off our numbers match it. A change
    asks for a rebuild (it is part of the rebuild fingerprint when on)."""
    enabled: bool = False


# A class rule's ranges (frontend/src/lib/config/types.ts `MarkerRule`, docs/specs/FIELD.md §14.5):
# inclusive [lo, hi] in percent (bb/100 for bb100). Not checked against Hand2Note: chosen (the
# rule, its stats and their bounds are Mimir Poker's own).
_Pct = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
_Diff = Annotated[float, Field(ge=-100, le=100, allow_inf_nan=False)]
_BB100 = Annotated[float, Field(ge=-1000, le=1000, allow_inf_nan=False)]
MARKER_RULE_RANGES = ("vpip", "pfr", "vpip_minus_pfr", "three_bet", "limp", "fold_to_steal",
                      "wtsd", "bb100")


class MarkerRule(_Strict):
    """A user's own rule putting every player it matches in a class, Fish or Reg (FIELD.md
    §14.5; resolution in app/player_markers.py): at least `min_hands` valid cash hands in the
    workspace and every given range holding (an absent / null range is not checked). At least
    one range must be given, and lo <= hi; otherwise a 422. Absent ranges are left out of the
    stored JSON."""
    min_hands: Annotated[int, Field(ge=1, le=1_000_000, strict=True)]
    vpip: tuple[_Pct, _Pct] | None = None
    pfr: tuple[_Pct, _Pct] | None = None
    vpip_minus_pfr: tuple[_Diff, _Diff] | None = None
    three_bet: tuple[_Pct, _Pct] | None = None
    limp: tuple[_Pct, _Pct] | None = None
    fold_to_steal: tuple[_Pct, _Pct] | None = None
    wtsd: tuple[_Pct, _Pct] | None = None
    bb100: tuple[_BB100, _BB100] | None = None

    @model_validator(mode="after")
    def _check_ranges(self):
        given = [(k, getattr(self, k)) for k in MARKER_RULE_RANGES if getattr(self, k) is not None]
        if not given:
            raise ValueError("a marker rule needs at least one range")
        for k, (lo, hi) in given:
            if lo > hi:
                raise ValueError(f"{k}: the lower bound must not exceed the upper bound")
        return self

    @model_serializer(mode="wrap")
    def _drop_absent(self, handler):
        return {k: v for k, v in handler(self).items() if v is not None}


class PlayerClassRules(_Strict):
    """The user's own rule for each player class (FIELD.md §14.5): `fish` puts the players it
    matches in Fish, `reg` in Reg; None = no rule (the default: never shipped). A player both
    rules match is a Reg (app/player_markers.py). Not in the rebuild fingerprint: the rules read
    the classification columns, no rebuild needed."""
    fish: MarkerRule | None = None
    reg: MarkerRule | None = None


# The two player classes (frontend/src/lib/config/types.ts `PLAYER_CLASSES`): fixed, the ids are
# what players.color_tag stores for a class set by hand. Colours: the Field's type tokens
# (`chart-fish`, `chart-reg`), not tag colours (green / red read as won / lost); the frontend draws
# a class swatch by its id, so an answer with the old `tag-3` / `tag-7` draws the same.
FISH_MARKER_ID, REG_MARKER_ID = 1, 2
DEFAULT_MARKERS = [
    {"id": 1, "name": "Fish", "color": "chart-fish", "is_regular": False},
    {"id": 2, "name": "Reg", "color": "chart-reg", "is_regular": True},
]


def _path_key(path: str) -> str:
    """Comparison key of a folder path: case-insensitive on macOS / Windows."""
    return path.casefold() if sys.platform in ("darwin", "win32") else path


def _clean_dir(path: str) -> str:
    path = path.strip()
    if not path or not os.path.isabs(path):
        raise ValueError(f"folder must be an absolute path: {path!r}")
    return os.path.normpath(path)


def default_archive_dir() -> Path:
    """Archive folder when auto_import.archive_dir is null."""
    return Path.home() / "Documents" / "OHM Hand Archive"


def _is_within(path: str, root: str) -> bool:
    """path == root or path is inside root (case-insensitive on macOS / Windows)."""
    p, r = _path_key(os.path.normpath(path)), _path_key(os.path.normpath(root))
    return p == r or p.startswith(r.rstrip(os.sep) + os.sep)


class AutoImportConfig(_Strict):
    enabled: Annotated[bool, Field(strict=True)] = False
    workspace_id: Annotated[int, Field(ge=1, strict=True)] | None = None
    folders: list[str] = []
    archive_enabled: Annotated[bool, Field(strict=True)] = False
    archive_dir: str | None = None

    @field_validator("folders")
    @classmethod
    def _check_folders(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        seen: set[str] = set()
        for raw in v:
            path = _clean_dir(raw)
            key = _path_key(path)
            if key not in seen:
                seen.add(key)
                out.append(path)
        return out

    @field_validator("archive_dir")
    @classmethod
    def _check_archive_dir(cls, v: str | None) -> str | None:
        return None if v is None or not v.strip() else _clean_dir(v)


def _check_auto_import(db, value: AutoImportConfig) -> None:
    """On PUT only (a stored value that fails this still loads; the watcher then skips the
    offending folder and says so)."""
    if value.workspace_id is not None and db.execute(
        "SELECT 1 FROM workspaces WHERE id = ?", [value.workspace_id]
    ).fetchone() is None:
        raise ValueError(f"workspace {value.workspace_id} does not exist")
    # Archived files must never be watched (they would be imported and archived again) and
    # archiving must not hide a watched folder: the archive folder may sit inside a watched
    # folder, but must not be one or contain one.
    archive = value.archive_dir or str(default_archive_dir())
    for folder in value.folders:
        if _is_within(folder, archive):
            raise ValueError(f"the archive folder {archive!r} must not be or contain the watched folder {folder!r}")


# Room codes of the sites table (app/db.py), the keys of rooms.time_zone_shift. "IP" (iPoker) is
# no longer read; it stays accepted so a stored section that names it still reads (an
# unreadable section falls back to its default as a whole).
RoomCode = Literal["GG", "PS", "888", "WPN", "WMX", "IP", "PP"]
Shift = Annotated[int, Field(ge=-23, le=23, strict=True)]


class RoomsConfig(_Strict):
    """Poker Sites: Hand2Note's "Time zone shift, hours (requires rebuilding stats)" per room
    (-23..+23, default 0). A missing room = 0; zeros are dropped, so the canonical value lists
    only the shifted rooms (for Hand2Note too a zero shift is the same as none). Preferred
    seats per table size, the section's other half in Hand2Note, are HUD / replayer
    placement: not built."""
    time_zone_shift: dict[RoomCode, Shift] = {}

    @field_validator("time_zone_shift")
    @classmethod
    def _drop_zeros(cls, v: dict[str, int]) -> dict[str, int]:
        return {k: v[k] for k in sorted(v) if v[k] != 0}


Username = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class RakebackEntry(_Strict):
    room: RoomCode
    username: Username
    percent: Annotated[float, Field(ge=0, le=100)]


class RakebackConfig(_Strict):
    """Hand2Note's rakeback setting: a rakeback percent per account
    (nickname + room; the reports read percent / 100). An account listed twice is a 422.
    Default: none (the Stats tab then hides Rakeback)."""
    players: list[RakebackEntry] = []

    @field_validator("players")
    @classmethod
    def _unique(cls, v: list[RakebackEntry]) -> list[RakebackEntry]:
        keys = [(e.room, e.username) for e in v]
        if len(set(keys)) != len(keys):
            raise ValueError("an account may have one rakeback percent")
        return v


class BonusEntry(_Strict):
    """A bonus with the fields Hand2Note's bonus dialog has (amount, the account: nickname +
    room, the date received, currency, description) plus our id. Valid as Hand2Note's
    dialog saves it (the only bonuses it saves): amount > 0, a non-blank description, a
    non-blank nickname and a room; otherwise a 422.

    Mimir Poker's payout fields (the Money tab, frontend/src/lib/money/types.ts), all
    optional: `kind` (what the amount is: "rakeback" | "bonus"), `for_month` (YYYY-MM, the
    month it is for), `game` ("cash" | "mtt" | "both"). An entry without them is a bonus as
    before (kind bonus, the month of `date`, cash) and is stored without the keys; the Bonus
    stat and the graph's rakeback line read every entry the same way (amount and date)."""
    id: Annotated[int, Field(ge=1, strict=True)]
    room: RoomCode
    username: Username
    date: _dt.date
    amount: Annotated[float, Field(gt=0, allow_inf_nan=False)]
    currency: Literal["USD", "EUR", "GBP", "CNY", "INR", "CAD"] = "USD"
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    kind: Optional[Literal["rakeback", "bonus"]] = None
    for_month: Optional[Annotated[str, StringConstraints(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]] = None
    game: Optional[Literal["cash", "mtt", "both"]] = None

    @model_serializer(mode="wrap")
    def _drop_unset(self, handler):
        out = handler(self)
        for k in ("kind", "for_month", "game"):
            if out.get(k) is None:
                out.pop(k, None)
        return out


class BonusesConfig(_Strict):
    """The bonuses list (Hand2Note's Bonuses section). Default: none (the Stats tab then
    hides Bonus)."""
    bonuses: list[BonusEntry] = []

    @field_validator("bonuses")
    @classmethod
    def _unique_ids(cls, v: list[BonusEntry]) -> list[BonusEntry]:
        ids = [b.id for b in v]
        if len(set(ids)) != len(ids):
            raise ValueError("bonus ids must be unique")
        return v


class _Section:
    def __init__(self, name: str, adapter: TypeAdapter, default: Any, post=None, db_check=None):
        self.name = name
        self.adapter = adapter
        self.default = default  # JSON-able
        self.post = post
        self.db_check = db_check  # (db, validated value) -> None, raises ValueError; on PUT only

    def parse(self, raw: Any, db=None) -> Any:
        v = self.adapter.validate_python(raw)
        if self.post:
            self.post(v)
        if db is not None and self.db_check:
            self.db_check(db, v)
        return self.adapter.dump_python(v, mode="json")


SECTIONS: dict[str, _Section] = {
    "stat_appearance": _Section("stat_appearance", TypeAdapter(StatAppearance),
                                StatAppearance().model_dump(mode="json")),
    "game_types": _Section("game_types", TypeAdapter(GameTypesConfig),
                           GameTypesConfig().model_dump(mode="json")),
    "player_class_rules": _Section("player_class_rules", TypeAdapter(PlayerClassRules),
                                   PlayerClassRules().model_dump(mode="json")),
    "auto_import": _Section("auto_import", TypeAdapter(AutoImportConfig),
                            AutoImportConfig().model_dump(mode="json"),
                            db_check=_check_auto_import),
    "rooms": _Section("rooms", TypeAdapter(RoomsConfig), RoomsConfig().model_dump(mode="json")),
    "hand_repair": _Section("hand_repair", TypeAdapter(HandRepairConfig),
                            HandRepairConfig().model_dump(mode="json")),
    "rakeback": _Section("rakeback", TypeAdapter(RakebackConfig),
                         RakebackConfig().model_dump(mode="json")),
    "bonuses": _Section("bonuses", TypeAdapter(BonusesConfig),
                        BonusesConfig().model_dump(mode="json")),
}


def _key(section: str) -> str:
    return f"config.{section}"


def _default(db, section: str) -> Any:
    """The file's original default, also used by Reset. Only new files opt into 6-max."""
    default = json.loads(json.dumps(SECTIONS[section].default))
    if section == "game_types":
        default["reg_rule"]["six_max_profile"] = db.execute(
            "SELECT 1 FROM settings WHERE key = ? AND value = '1'", [SIX_MAX_DEFAULT_KEY]
        ).fetchone() is not None
    return default


def get_value(db, section: str) -> Any:
    """Effective (validated) value of a section; the default when missing or unreadable."""
    sec = SECTIONS[section]
    row = db.execute("SELECT value FROM settings WHERE key = ?", [_key(section)]).fetchone()
    if row is not None:
        try:
            return sec.parse(json.loads(row[0]))
        except Exception:
            pass
    return _default(db, section)


def _adopt_profile_if_empty(db, section: str) -> None:
    # A profile selected before the first import applies to every hand from the start.
    if section == "game_types" and db.execute("SELECT 1 FROM hands LIMIT 1").fetchone() is None:
        store_rebuild_fingerprint(db)


_FOLDER_REVIEW = "auto_import.restore_review"
_RESTORE_ID = "data_version.restore_id"


def quarantine_restored_folders(db) -> None:
    """Never carry permission to watch or move files across a database restore."""
    cfg = get_value(db, "auto_import")
    reset_value(db, "auto_import")
    # Survives approval and Reset. Even a backup with no folders must reject
    # delayed writes from the previous database, including queued UI edits.
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [_RESTORE_ID, secrets.token_hex(16)])
    if not cfg["folders"] and not cfg["archive_dir"]:
        return
    # No filesystem probes here. Paths may refer to another computer or a network share.
    cfg.update(enabled=False, archive_enabled=False)
    db.execute("INSERT INTO settings VALUES (?, ?), (?, ?)", [
        _key("auto_import"), json.dumps(cfg), _FOLDER_REVIEW, secrets.token_hex(16),
    ])


def _restore_setting(db, key: str) -> str | None:
    row = db.execute("SELECT value FROM settings WHERE key = ?", [key]).fetchone()
    return row[0] if row else None


def put_value(db, section: str, raw: Any) -> Any:
    """Validate (raises pydantic.ValidationError / ValueError) and store; caller holds the lock."""
    if section == "auto_import" and isinstance(raw, dict):
        raw = raw.copy()
        if raw.pop("restore_id", None) != _restore_setting(db, _RESTORE_ID):
            raise ValueError("The database changed. Reload auto import settings.")
    if section == "auto_import" and (review := _restore_setting(db, _FOLDER_REVIEW)):
        # Reject stale saves from before a restore. Approval only unlocks editing.
        current = get_value(db, section)
        if raw != {**current, "confirm_restore": review}:
            raise ValueError("Review the restored folders before changing auto import")
        db.execute("DELETE FROM settings WHERE key = ?", [_FOLDER_REVIEW])
        return current
    value = SECTIONS[section].parse(raw, db=db)
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [_key(section), json.dumps(value)])
    _adopt_profile_if_empty(db, section)
    return value


def reset_value(db, section: str) -> Any:
    if section == "auto_import":
        db.execute("DELETE FROM settings WHERE key IN (?, ?)", [_key(section), _FOLDER_REVIEW])
    else:
        db.execute("DELETE FROM settings WHERE key = ?", [_key(section)])
    _adopt_profile_if_empty(db, section)
    return _default(db, section)


def envelope(db, section: str) -> dict:
    value = get_value(db, section)
    default = _default(db, section)
    result = {"value": value, "default": default, "is_default": value == default}
    if section == "auto_import":
        if restore_id := _restore_setting(db, _RESTORE_ID):
            value["restore_id"] = restore_id
        if review := _restore_setting(db, _FOLDER_REVIEW):
            result["restore_review"] = review
    return result


def get_reg_rule(db) -> RegRule:
    rule = RegRule.model_validate(get_value(db, "game_types")["reg_rule"])
    # Keep the saved range profile intact for switching back. Consumers of
    # the effective rule use this floor for the base marker only.
    return rule.model_copy(update={"min_hands": 10}) if rule.six_max_profile else rule


def get_markers(db) -> list[dict]:
    """The two player classes, Fish (id 1) and Reg (id 2), with their colours. Fixed: the custom
    colour markers are retired, so a stored config.color_markers is not read here
    (fold_custom_markers moved the players marked with one onto Fish / Reg)."""
    return json.loads(json.dumps(DEFAULT_MARKERS))


def get_class_rules(db) -> dict:
    """The user's rules for the two classes: {"fish": MarkerRule dict | None, "reg": ...}."""
    return get_value(db, "player_class_rules")


# Where an unreadable stored config.color_markers is kept (the fold does not run on it).
UNREADABLE_MARKERS_KEY = "config.color_markers.unreadable"


def fold_custom_markers(db) -> int:
    """Once, when a database still stores its own colour markers: a player marked by hand with a
    marker gets Reg (id 2) when that marker was flagged regular, else Fish (id 1); a mark whose
    marker is not in the stored list (a deleted marker, an old colour name) set no class before
    and is cleared, so it sets none now either; a marker's own rule (FIELD.md §14.5, before the
    classes were fixed) becomes the rule of that class when the class has none stored yet (the
    first such marker in the stored order; an invalid rule is dropped); then the stored markers
    are removed (back to the default pair). Every mark moves in one UPDATE (a stored list that
    swaps ids 1 and 2 swaps their players, it does not chain), all in one transaction: a failure
    leaves the database as it was and the fold runs again at the next start. A stored value that
    can't be read is moved to `UNREADABLE_MARKERS_KEY` and logged; the marks stay as they are.
    Returns the players whose mark changed. Idempotent: without a stored value there is nothing
    to fold. Runs outside a transaction (it opens its own)."""
    key = _key("color_markers")
    row = db.execute("SELECT value FROM settings WHERE key = ?", [key]).fetchone()
    if row is None:
        return 0
    try:
        stored = json.loads(row[0])
        if not isinstance(stored, list):
            raise ValueError("not a list")
        regular = {str(int(m["id"])): bool(m["is_regular"]) for m in stored}
    except Exception as exc:
        logger.warning("Stored colour markers can't be read (%s): kept as %s, marks unchanged",
                       exc, UNREADABLE_MARKERS_KEY)
        db.execute("BEGIN TRANSACTION")
        try:
            db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)",
                       [UNREADABLE_MARKERS_KEY, row[0]])
            db.execute("DELETE FROM settings WHERE key = ?", [key])
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        return 0
    # One CASE over every stored id; an id not in the list (or no list at all) -> NULL
    whens, params = "", []
    for marker_id, is_reg in regular.items():
        whens += " WHEN ? THEN ?"
        params += [marker_id, str(REG_MARKER_ID if is_reg else FISH_MARKER_ID)]
    new_tag = f"(CASE TRIM(color_tag){whens} ELSE NULL END)" if whens else "CAST(NULL AS VARCHAR)"
    changed_where = f"color_tag IS NOT NULL AND {new_tag} IS DISTINCT FROM TRIM(color_tag)"
    db.execute("BEGIN TRANSACTION")
    try:
        changed = db.execute(f"SELECT COUNT(*) FROM players WHERE {changed_where}",
                             params).fetchone()[0]
        db.execute(f"UPDATE players SET color_tag = {new_tag} WHERE color_tag IS NOT NULL",
                   params)
        _fold_marker_rules(db, stored)
        db.execute("DELETE FROM settings WHERE key = ?", [key])
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    if changed:
        from app import data_version, player_markers
        player_markers.bump_marker_counter()
        data_version.note_change()
    return int(changed)


def _fold_marker_rules(db, stored) -> None:
    """The stored markers' rules onto the two classes (see fold_custom_markers); nothing when the
    classes' rules are stored already."""
    if db.execute("SELECT 1 FROM settings WHERE key = ?",
                  [_key("player_class_rules")]).fetchone() is not None:
        return
    rules: dict = {"fish": None, "reg": None}
    for m in stored if isinstance(stored, list) else []:
        try:
            cls = "reg" if bool(m["is_regular"]) else "fish"
            raw = m.get("rule")
            if raw and rules[cls] is None:
                rules[cls] = MarkerRule.model_validate(raw).model_dump(mode="json")
        except Exception:
            continue
    if rules["fish"] is not None or rules["reg"] is not None:
        put_value(db, "player_class_rules", rules)


def rakeback_rates(db, player_ids) -> dict[int, float]:
    """{player id: rakeback rate (percent / 100)} of the configured accounts among
    `player_ids` (as Hand2Note). Unlisted players: rate 0."""
    entries = get_value(db, "rakeback")["players"]
    ids = [int(i) for i in player_ids]
    if not entries or not ids:
        return {}
    rows = db.execute(
        "SELECT p.id, s.code, p.username FROM players p JOIN sites s ON s.id = p.site_id "
        "WHERE p.id = ANY(?::INTEGER[])", [ids]).fetchall()
    pct = {(e["room"], e["username"]): float(e["percent"]) for e in entries}
    return {int(pid): pct[(code, name)] / 100.0 for pid, code, name in rows
            if (code, name) in pct}


def bonuses_of(db, player_ids) -> list[dict]:
    """The configured bonuses of the accounts among `player_ids` (a report in Hand2Note counts
    the bonuses of the report player's accounts only)."""
    bonuses = get_value(db, "bonuses")["bonuses"]
    ids = [int(i) for i in player_ids]
    if not bonuses or not ids:
        return []
    keys = {(code, name) for code, name in db.execute(
        "SELECT s.code, p.username FROM players p JOIN sites s ON s.id = p.site_id "
        "WHERE p.id = ANY(?::INTEGER[])", [ids]).fetchall()}
    return [b for b in bonuses if (b["room"], b["username"]) in keys]


def get_shifts(db) -> dict[str, int]:
    """The configured room time zone shifts: {room code: hours}, non-zero only."""
    return dict(get_value(db, "rooms")["time_zone_shift"])


# ── Rebuild fingerprint ──────────────────────────────────────────────


def hand_repair_enabled(db) -> bool:
    """The hand_repair setting (app/hand_repair.py)."""
    return bool(get_value(db, "hand_repair")["enabled"])


def current_fingerprint(db) -> str:
    from app.db import STAT_VERSION
    game_types = get_value(db, "game_types")
    if not game_types["reg_rule"]["six_max_profile"]:
        # An upgrade alone must not invalidate the existing range profile.
        del game_types["reg_rule"]["six_max_profile"]
    canon = json.dumps(game_types, sort_keys=True, separators=(",", ":"))
    # Only when on, so the fingerprints stored before the setting existed stay valid
    if hand_repair_enabled(db):
        canon += "|hand_repair"
    return hashlib.sha256((str(STAT_VERSION) + canon).encode()).hexdigest()


def store_rebuild_fingerprint(db) -> None:
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [FINGERPRINT_KEY, current_fingerprint(db)])


def ensure_rebuild_fingerprint(db) -> None:
    """First run with nothing stored: adopt the current fingerprint (no banner)."""
    if db.execute("SELECT 1 FROM settings WHERE key = ?", [FINGERPRINT_KEY]).fetchone() is None:
        store_rebuild_fingerprint(db)


def rebuild_reason(db) -> str:
    """Why a rebuild is required: 'stats_format' when the stored stats come from an older
    STAT_VERSION (the startup rebuild didn't finish), else 'settings' (game_types or a room
    time zone shift changed)."""
    from app.db import STAT_VERSION
    row = db.execute("SELECT value FROM settings WHERE key = 'stat_version'").fetchone()
    stored = int(row[0]) if row else 0
    return "stats_format" if stored < STAT_VERSION else "settings"


def stats_rebuild_required(db) -> bool:
    """The stored stats / classifications were built with other inputs (fingerprint)."""
    row = db.execute("SELECT value FROM settings WHERE key = ?", [FINGERPRINT_KEY]).fetchone()
    if row is None or row[0] == current_fingerprint(db):
        return False
    return db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] > 0


def shifts_rebuild_required(db) -> bool:
    """The stored hand times were built with other room time zone shifts."""
    from app import clock_db
    if clock_db.applied_shift_codes(db) == get_shifts(db):
        return False
    return db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] > 0


def rebuild_required(db) -> bool:
    return stats_rebuild_required(db) or shifts_rebuild_required(db)
