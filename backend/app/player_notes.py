"""Names: dated player notes, the name card and the replayer's seat facts (docs/specs/FIELD.md
§14.3, §14.4, §15.1).

Contract: frontend/src/lib/opponents/types.ts (`PlayerNote`, `PlayerNotesResponse`, `NoteInput`,
`NoteSummary`, `NameStats`, `NameCard`, `SeatFacts`, `SeatFactsResponse`); routes in
app/api/names.py. Hand2Note shows no such panel: every rule here is Mimir Poker's own.

Notes belong to the player (room + name), like `players.notes`: global across workspaces (a
workspace delete or clear leaves them). The old single text `players.notes` is carried over once
as one undated note with `legacy = TRUE` (`migrate_legacy_notes`, setting
`player_notes_migrated`) and kept in step both ways: PATCH /api/players/{id}/notes `{notes}` (the
Extras page) replaces the legacy note's text (`mirror_legacy_note`), and a PUT / DELETE of the
legacy note writes `players.notes`. Writes run under the write lock (callers: `with db_lock():
db = get_db()`); they are not hand data, so no data_generation bump (the data-version
middleware moves the fingerprint on the non-GET request).

Times are the computer's local naive clock (app/clock.py `to_local`), as the hand times.

`NameStats` read the classification columns (app/player_classification.py, §14.2): cash, valid
hands, whole workspace, "as of now", each frequency with its Wilson 95% interval.
"""

from __future__ import annotations

import datetime as _dt
import math
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app import player_markers as pm
from app.cash_currency import CASH_CURRENCY, single_currency
from app.room_names import room_name
from app.stat_registry import VALID_SQL
from app.targets import Target

# Not checked against Hand2Note: chosen (FIELD.md §16.1).
NOTE_MAX_CHARS = 4000        # a note's length after trimming
NOTE_PREVIEW_CHARS = 140     # the newest note's text in a NoteSummary
SEAT_FACTS_MAX_IDS = 10      # ids per seat-facts request (a table's seats)
HAND_ID_MAX_CHARS = 200      # a note's hand id (any room's hand id fits)
# Rooms whose names can't be trusted for long (as shown on screen, app/room_names.py); the same
# list as the frontend's UNSTABLE_NAME_ROOMS (lib/opponents/model.ts).
UNSTABLE_NAME_ROOMS = ("GG Network",)
# 95% interval of money per hand (FIELD.md §16.1)
CI_Z = 1.96

MIGRATED_SETTING = "player_notes_migrated"
LEGACY_SORT = "updated_at DESC NULLS LAST, id DESC"

TypeCohort = Literal["reg", "fish", "untyped"]
MarkerSource = Literal["manual", "rule", "type"]


# ── Models (frontend/src/lib/opponents/types.ts) ────────────────────────────────────────────


class MarkerRef(BaseModel):
    id: int
    name: str
    color: str


class Frequency(BaseModel):
    hits: int
    opps: int
    pct: float | None
    ci: list[float] | None


class NameStats(BaseModel):
    hands: int
    vpip: Frequency | None = None
    pfr: Frequency | None = None
    three_bet: Frequency | None = None
    limp: Frequency | None = None
    fold_to_steal: Frequency | None = None
    wtsd: Frequency | None = None
    bb100: float | None = None


class NoteLatest(BaseModel):
    text: str
    updated_at: str | None


class NoteSummary(BaseModel):
    count: int = 0
    latest: NoteLatest | None = None


class PlayerNote(BaseModel):
    """One dated note (FIELD.md §14.4; contract `PlayerNote` in frontend lib/opponents/types.ts).
    `hand_id`: the hand it was written from, NULL otherwise; `workspace_id`: the workspace it was
    written in (information only), NULL when unknown. Both become NULL when that workspace is
    deleted or its hands are cleared, and a workspace-less `hand_id` whose hand is stored nowhere
    is dropped then too (`unlink_workspace`); text and dates are kept."""

    id: int
    player_id: int
    text: str
    created_at: str | None
    updated_at: str | None
    hand_id: str | None
    workspace_id: int | None
    legacy: bool


class PlayerNotesResponse(BaseModel):
    player_id: int
    notes: list[PlayerNote]


class NoteInput(BaseModel):
    """POST / PUT body: `text` 1..NOTE_MAX_CHARS characters after trimming (else 422)."""
    model_config = ConfigDict(extra="ignore")
    text: str
    hand_id: Annotated[str, Field(max_length=HAND_ID_MAX_CHARS)] | None = None
    workspace_id: Annotated[int, Field(ge=1)] | None = None

    @field_validator("text")
    @classmethod
    def _trim(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("a note needs some text")
        if len(v) > NOTE_MAX_CHARS:
            raise ValueError(f"a note holds at most {NOTE_MAX_CHARS} characters")
        return v

    @field_validator("hand_id")
    @classmethod
    def _hand(cls, v: str | None) -> str | None:
        return (v.strip() or None) if v is not None else None


class NameCard(BaseModel):
    id: int
    username: str
    site_id: int
    site: str | None
    unstable_name: bool
    is_hero: bool
    hands: int
    six_max_hands: int | None = None
    first_seen: str | None
    last_seen: str | None
    reg: bool | None
    cohort: TypeCohort
    marker: MarkerRef | None
    marker_source: MarkerSource | None
    color_tag: str | None
    stats: NameStats | None
    hands_with_you: int
    won_from_you_currency: str | None = None
    won_from_you: float | None
    won_from_you_ci: list[float] | None
    # The unit of `won_from_you` and its interval: the session type's ('money' = the cash
    # tables' currency, 'chips' in tournaments), as the names list's Won from you column
    won_from_you_unit: Literal["money", "chips"]
    notes: NoteSummary


class SeatFacts(BaseModel):
    player_id: int
    username: str
    reg: bool | None
    cohort: TypeCohort
    marker: MarkerRef | None
    marker_source: MarkerSource | None
    color_tag: str | None
    stats: NameStats | None
    notes: NoteSummary


class SeatFactsResponse(BaseModel):
    as_of: str
    players: list[SeatFacts]


# ── Schema and migration ────────────────────────────────────────────────────────────────────


def ensure_schema(conn) -> None:
    """The player_notes table (FIELD.md §14.4)."""
    conn.execute("CREATE SEQUENCE IF NOT EXISTS seq_player_notes START 1")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_notes (
            id BIGINT PRIMARY KEY DEFAULT nextval('seq_player_notes'),
            player_id INTEGER NOT NULL,
            text VARCHAR NOT NULL,
            created_at TIMESTAMP,
            updated_at TIMESTAMP,
            hand_id VARCHAR,
            workspace_id INTEGER,
            legacy BOOLEAN NOT NULL DEFAULT FALSE
        )
    """)


def migrate_legacy_notes(db) -> int:
    """Once (setting `player_notes_migrated`): every non-empty `players.notes` becomes one undated
    legacy note. Returns the number of notes written."""
    if db.execute("SELECT 1 FROM settings WHERE key = ?", [MIGRATED_SETTING]).fetchone():
        return 0
    ensure_schema(db)
    db.execute("BEGIN TRANSACTION")
    try:
        n = db.execute("""
            INSERT INTO player_notes (player_id, text, created_at, updated_at, legacy)
            SELECT p.id, p.notes, NULL, NULL, TRUE FROM players p
            WHERE p.notes IS NOT NULL AND TRIM(p.notes) <> ''
              AND p.id NOT IN (SELECT player_id FROM player_notes WHERE legacy)
            ORDER BY p.id
            RETURNING id
        """).fetchall()
        db.execute("INSERT OR REPLACE INTO settings VALUES (?, '1')", [MIGRATED_SETTING])
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    return len(n)


# ── Notes ───────────────────────────────────────────────────────────────────────────────────


def now_local() -> _dt.datetime:
    """The computer's local wall-clock time (naive, whole seconds), as the hand times."""
    from app.clock import to_local
    utc = _dt.datetime.now(_dt.timezone.utc).replace(tzinfo=None, microsecond=0)
    return to_local(utc)


def _iso(v) -> str | None:
    return v.isoformat() if v is not None else None


_NOTE_COLS = "id, player_id, text, created_at, updated_at, hand_id, workspace_id, legacy"


def _note(row) -> PlayerNote:
    return PlayerNote(id=int(row[0]), player_id=int(row[1]), text=row[2],
                      created_at=_iso(row[3]), updated_at=_iso(row[4]), hand_id=row[5],
                      workspace_id=int(row[6]) if row[6] is not None else None,
                      legacy=bool(row[7]))


def player_exists(db, player_id: int) -> bool:
    return db.execute("SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone() is not None


def list_notes(db, player_id: int) -> PlayerNotesResponse | None:
    """The player's notes, newest first by updated_at (undated last); None for an unknown id."""
    if not player_exists(db, player_id):
        return None
    rows = db.execute(f"SELECT {_NOTE_COLS} FROM player_notes WHERE player_id = ? "
                      f"ORDER BY {LEGACY_SORT}", [player_id]).fetchall()
    return PlayerNotesResponse(player_id=player_id, notes=[_note(r) for r in rows])


class UnknownHand(ValueError):
    """A note's `hand_id` names no hand (in its `workspace_id` when given): the API's 422."""


def hand_exists(db, hand_id: str, workspace_id: int | None) -> bool:
    """The hand is stored (in `workspace_id` when given, else in any workspace)."""
    if workspace_id is None:
        return db.execute("SELECT 1 FROM hands WHERE id = ? LIMIT 1", [hand_id]).fetchone() is not None
    return db.execute("SELECT 1 FROM hands WHERE workspace_id = ? AND id = ? LIMIT 1",
                      [workspace_id, hand_id]).fetchone() is not None


def add_note(db, player_id: int, note: NoteInput) -> PlayerNote | None:
    """A new dated note (created = updated = now); None for an unknown player; `UnknownHand` when
    its `hand_id` names no stored hand (in its workspace when given): the panel's "From hand"
    link would open nothing. Caller holds the write lock."""
    if not player_exists(db, player_id):
        return None
    if note.hand_id is not None and not hand_exists(db, note.hand_id, note.workspace_id):
        raise UnknownHand(f"unknown hand {note.hand_id!r}")
    now = now_local()
    row = db.execute(
        f"INSERT INTO player_notes (player_id, text, created_at, updated_at, hand_id, "
        f"workspace_id, legacy) VALUES (?, ?, ?, ?, ?, ?, FALSE) RETURNING {_NOTE_COLS}",
        [player_id, note.text, now, now, note.hand_id, note.workspace_id]).fetchone()
    return _note(row)


def unlink_workspace(db, workspace_id: int) -> None:
    """The "From hand" links of notes into a workspace whose hands are gone (workspace delete,
    /import/clear): `hand_id` and `workspace_id` set to NULL, text and dates kept, so the panel
    shows a plain note instead of a link that opens nothing. A link without a workspace is
    dropped too when its hand is stored in no workspace any more. Call after the hands are
    deleted (in the same transaction when there is one); caller holds the write lock."""
    db.execute("UPDATE player_notes SET hand_id = NULL, workspace_id = NULL "
               "WHERE workspace_id = ?", [workspace_id])
    db.execute("UPDATE player_notes SET hand_id = NULL WHERE workspace_id IS NULL "
               "AND hand_id IS NOT NULL "
               "AND NOT EXISTS (SELECT 1 FROM hands h WHERE h.id = player_notes.hand_id)")


def update_note(db, note_id: int, text: str) -> PlayerNote | None:
    """A note's new text (updated = now; hand_id / workspace_id unchanged); the legacy note also
    writes players.notes. None for an unknown note. Caller holds the write lock."""
    row = db.execute("SELECT player_id, legacy FROM player_notes WHERE id = ?",
                     [note_id]).fetchone()
    if row is None:
        return None
    now = now_local()
    db.execute("BEGIN TRANSACTION")
    try:
        db.execute("UPDATE player_notes SET text = ?, updated_at = ? WHERE id = ?",
                   [text, now, note_id])
        if row[1]:
            db.execute("UPDATE players SET notes = ? WHERE id = ?", [text, row[0]])
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    return _note(db.execute(f"SELECT {_NOTE_COLS} FROM player_notes WHERE id = ?",
                            [note_id]).fetchone())


def delete_note(db, note_id: int) -> bool:
    """Delete a note; deleting the legacy note empties players.notes too (the Extras page shows
    no note either). Not checked against Hand2Note: chosen. False for an unknown note. Caller
    holds the write lock."""
    row = db.execute("SELECT player_id, legacy FROM player_notes WHERE id = ?",
                     [note_id]).fetchone()
    if row is None:
        return False
    db.execute("BEGIN TRANSACTION")
    try:
        db.execute("DELETE FROM player_notes WHERE id = ?", [note_id])
        if row[1]:
            db.execute("UPDATE players SET notes = NULL WHERE id = ?", [row[0]])
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    return True


def mirror_legacy_note(db, player_id: int, notes: str | None) -> None:
    """PATCH /api/players/{id}/notes `{notes}` wrote players.notes: replace the text of the
    player's legacy note (created when missing, deleted when the text is emptied), updated = now.
    The caller holds the write lock (and writes players.notes itself)."""
    text = notes if notes is not None and notes.strip() else None
    ids = [r[0] for r in db.execute(
        "SELECT id FROM player_notes WHERE player_id = ? AND legacy ORDER BY id",
        [player_id]).fetchall()]
    if text is None:
        if ids:
            db.execute("DELETE FROM player_notes WHERE player_id = ? AND legacy", [player_id])
        return
    now = now_local()
    if ids:
        db.execute("UPDATE player_notes SET text = ?, updated_at = ? WHERE id = ?",
                   [text, now, ids[0]])
        if len(ids) > 1:   # never written so; keep one
            db.execute("DELETE FROM player_notes WHERE id = ANY(?::BIGINT[])", [ids[1:]])
    else:
        db.execute("INSERT INTO player_notes (player_id, text, created_at, updated_at, legacy) "
                   "VALUES (?, ?, NULL, ?, TRUE)", [player_id, text, now])


# ── Summaries ───────────────────────────────────────────────────────────────────────────────


def _latest_cte() -> str:
    """CTE `nl(player_id, cnt, text, updated_at)`: per player of `?` (an id list) his note count
    and newest note (by updated_at, undated last)."""
    return (f"nl AS (SELECT player_id, COUNT(*) OVER (PARTITION BY player_id) AS cnt, text, "
            f"updated_at FROM player_notes WHERE player_id = ANY(?::INTEGER[]) "
            f"QUALIFY row_number() OVER (PARTITION BY player_id ORDER BY {LEGACY_SORT}) = 1)")


def _summary(cnt, text, updated_at) -> NoteSummary:
    if not cnt:
        return NoteSummary()
    return NoteSummary(count=int(cnt), latest=NoteLatest(text=(text or "")[:NOTE_PREVIEW_CHARS],
                                                          updated_at=_iso(updated_at)))


def note_summaries(db, ids) -> dict[int, NoteSummary]:
    """{player id: NoteSummary} for every id asked (count 0 without notes)."""
    ids = [int(i) for i in ids]
    out = {i: NoteSummary() for i in ids}
    if not ids:
        return out
    for pid, cnt, text, upd in db.execute(
            f"WITH {_latest_cte()} SELECT player_id, cnt, text, updated_at FROM nl",
            [ids]).fetchall():
        out[int(pid)] = _summary(cnt, text, upd)
    return out


# ── Cohort, stats ───────────────────────────────────────────────────────────────────────────


def cohort_of(cls: dict | None, rules: "pm.ClassRules", color_tag: str | None = None) -> str:
    """The player's class cohort, 'reg' | 'fish' | 'untyped' (FIELD.md §3.2; app/player_markers.py
    `resolve_class`: set by hand, else the user's rule of a class, else the reg rule's verdict
    with at least its `min_hands` valid cash hands, else No type)."""
    return pm.resolve_class(rules, color_tag, cls)[0]


def _freq(hits, opps) -> Frequency | None:
    from app.reports.spot_tree import frequency
    if not opps:
        return None
    return Frequency(**frequency(int(hits or 0), int(opps)))


def name_stats(cls: dict | None) -> NameStats | None:
    """NameStats from a classification row; None without one, with hands 0, or on a row from
    before the columns (hands NULL)."""
    if cls is None or not cls.get("hands"):
        return None
    bb = pm.stat_value(cls, "bb100")
    return NameStats(
        hands=int(cls["hands"]),
        vpip=_freq(cls.get("vpip_hits"), cls.get("vpip_opps")),
        pfr=_freq(cls.get("pfr_hits"), cls.get("pfr_opps")),
        three_bet=_freq(cls.get("tb_hits"), cls.get("tb_opps")),
        limp=_freq(cls.get("limp_hits"), cls.get("limp_opps")),
        fold_to_steal=_freq(cls.get("fts_hits"), cls.get("fts_opps")),
        wtsd=_freq(cls.get("wtsd_hits"), cls.get("wtsd_opps")),
        bb100=round(bb, 2) if bb is not None else None,
    )


def _class_parts(rules, color_tag, cls) -> tuple[str, MarkerRef | None, str | None]:
    """(cohort, the class's marker, source) of a player (app/player_markers.py)."""
    cohort, src = pm.resolve_class(rules, color_tag, cls)
    ref = pm.class_marker(cohort)
    return cohort, (MarkerRef(**ref) if ref else None), src


# ── Name card ───────────────────────────────────────────────────────────────────────────────


def _won_from_you(db, ws: int, player_id: int, users: list[int],
                  target: Target) -> tuple[int, float | None, list[float] | None, str | None]:
    """(shared hands, won from the hero accounts, its 95% interval) of a non-hero player, in the
    hand currency of the session type: money in cash, chips in tournaments (FIELD.md §14.3).

    As the names list's Won from you column (the Players split's Won From User,
    app/reports/split.won_from_user, over the session type's hands) reads stored rows: the
    hand's user is the lowest seat a hero account sits in; a row counts its stored
    h2n_won_from_ref (the hand currency: chips on tournament rows) when its reference seat is
    that seat, else 0 (the list replays those hands from their text; the card does not). Shared
    hands = his valid rows of the session type in hands where a hero account sits. Interval:
    1.96 x SD per shared hand x sqrt(n) around the total (Not checked against Hand2Note:
    chosen); none under 2 hands."""
    if not users:
        return 0, None, None, None
    n, total, sd, codes = db.execute(f"""
        SELECT COUNT(*), SUM(x), stddev_samp(x), LIST(DISTINCT currency) FROM (
            SELECT {CASH_CURRENCY} AS currency, CASE WHEN hp.h2n_vs_seat = hu.seat
                        THEN CAST(COALESCE(hp.h2n_won_from_ref, 0) AS DOUBLE) ELSE 0.0 END AS x
            FROM hand_players hp
            JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id
            JOIN (SELECT u.hand_id, MIN(u.seat) AS seat FROM hand_players u
                  WHERE u.workspace_id = ? AND u.player_id = ANY(?::INTEGER[])
                    AND {target.hp_scope("u")}
                  GROUP BY u.hand_id) hu ON hu.hand_id = hp.hand_id
            WHERE hp.workspace_id = ? AND hp.player_id = ? AND {target.hp_scope("hp")}
              AND {VALID_SQL}
        )""", [ws, users, ws, player_id]).fetchone()
    n = int(n or 0)
    currency = None if target.is_tournament else single_currency(codes or [])
    if n == 0 or (currency is None and not target.is_tournament):
        return n, None, None, currency
    won = round(float(total or 0.0), 2)
    if n < 2 or sd is None or not math.isfinite(float(sd)):
        return n, won, None, currency
    half = CI_Z * float(sd) * math.sqrt(n)
    return n, won, [round(won - half, 2), round(won + half, 2)], currency


def name_card(db, ws: int, player_id: int, session: str) -> NameCard | None:
    """The Names panel's header (FIELD.md §14.3); None for an unknown player id.
    `session`: 'cash' | 'tournament' (checked by the caller)."""
    from app.config_sections import get_reg_rule, stats_rebuild_required
    from app.heroes import hero_account_ids
    row = db.execute(f"""
        SELECT p.id, p.username, p.site_id, s.name, p.color_tag, p.first_seen, p.last_seen,
               {pm.classification_sql("pc")}
        FROM players p
        LEFT JOIN sites s ON s.id = p.site_id
        LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = ?
        WHERE p.id = ?""", [ws, player_id]).fetchone()
    if row is None:
        return None
    cls = pm.classification_row(row[7:])
    target = Target.player(player_id, session)
    six_max_hands = None
    # A pending profile change may still show a verdict from the old ranges.
    if get_reg_rule(db).six_max_profile and not stats_rebuild_required(db):
        # The selected session can be a tournament. The profile always reads cash.
        hands, six_max_hands = db.execute(
            f"SELECT COUNT(*) FILTER (WHERE {target.hp_scope('hp')}), "
            "COUNT(*) FILTER (WHERE hp.is_tournament IS NOT TRUE AND h.table_size = 6) "
            "FROM hand_players hp LEFT JOIN hands h ON h.workspace_id = hp.workspace_id AND h.id = hp.hand_id "
            f"WHERE hp.workspace_id = ? AND hp.player_id = ? AND {VALID_SQL}",
            [ws, player_id]).fetchone()
    else:
        hands = db.execute(
            f"SELECT COUNT(*) FROM hand_players hp WHERE hp.workspace_id = ? AND hp.player_id = ? "
            f"AND {target.hp_scope('hp')} AND {VALID_SQL}", [ws, player_id]).fetchone()[0]
    users = hero_account_ids(db, ws)
    is_hero = player_id in users
    if is_hero:
        shared, won, ci, currency = 0, None, None, None
    else:
        shared, won, ci, currency = _won_from_you(db, ws, player_id, users, target)
    cohort, marker, source = _class_parts(pm.get_rules(db), row[4], cls)
    site = room_name(row[3])
    return NameCard(
        id=int(row[0]), username=row[1], site_id=int(row[2]), site=site,
        unstable_name=site in UNSTABLE_NAME_ROOMS, is_hero=is_hero, hands=int(hands or 0),
        six_max_hands=six_max_hands,
        first_seen=_iso(row[5]), last_seen=_iso(row[6]),
        reg=cls.get("is_reg") if cls else None,
        cohort=cohort,
        marker=marker, marker_source=source, color_tag=row[4],
        stats=name_stats(cls),
        won_from_you_currency=currency,
        hands_with_you=shared, won_from_you=won, won_from_you_ci=ci,
        won_from_you_unit="chips" if target.is_tournament else "money",
        notes=note_summaries(db, [player_id])[player_id],
    )


# ── Seat facts ──────────────────────────────────────────────────────────────────────────────


def parse_ids(raw: str | None) -> list[int]:
    """`ids` of GET /api/names/seat-facts: comma-separated player ids, 1..SEAT_FACTS_MAX_IDS
    (ValueError otherwise). Repeated ids are read once, in their first place."""
    parts = [p.strip() for p in (raw or "").split(",") if p.strip()]
    if not parts:
        raise ValueError("ids: at least one player id")
    if len(parts) > SEAT_FACTS_MAX_IDS:
        raise ValueError(f"ids: at most {SEAT_FACTS_MAX_IDS} player ids")
    try:
        ids = [int(p) for p in parts]
    except ValueError:
        raise ValueError("ids: comma-separated integers") from None
    return list(dict.fromkeys(ids))


def seat_facts(db, ws: int, ids: list[int]) -> SeatFactsResponse:
    """The replayer's seat facts (FIELD.md §15.1): one per asked id that exists, in the asked
    order; cash numbers, marker, notes, "as of now". One SQL read (no cache: cheap by id)."""
    ids = [int(i) for i in ids]
    as_of = now_local().isoformat()
    if not ids:
        return SeatFactsResponse(as_of=as_of, players=[])
    rows = db.execute(f"""
        WITH {_latest_cte()}
        SELECT p.id, p.username, p.color_tag, nl.cnt, nl.text, nl.updated_at,
               {pm.classification_sql("pc")}
        FROM players p
        LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = ?
        LEFT JOIN nl ON nl.player_id = p.id
        WHERE p.id = ANY(?::INTEGER[])""", [ids, ws, ids]).fetchall()
    rules = pm.get_rules(db)
    by_id = {}
    for r in rows:
        cls = pm.classification_row(r[6:])
        cohort, marker, source = _class_parts(rules, r[2], cls)
        by_id[int(r[0])] = SeatFacts(
            player_id=int(r[0]), username=r[1],
            reg=cls.get("is_reg") if cls else None,
            cohort=cohort, marker=marker, marker_source=source,
            color_tag=r[2], stats=name_stats(cls), notes=_summary(r[3], r[4], r[5]))
    return SeatFactsResponse(as_of=as_of, players=[by_id[i] for i in ids if i in by_id])


__all__ = [
    "NOTE_MAX_CHARS", "NOTE_PREVIEW_CHARS", "SEAT_FACTS_MAX_IDS", "UNSTABLE_NAME_ROOMS",
    "ensure_schema", "migrate_legacy_notes", "list_notes", "add_note", "update_note",
    "delete_note", "unlink_workspace", "mirror_legacy_note", "note_summaries", "name_card", "seat_facts",
    "parse_ids", "cohort_of", "name_stats", "NoteInput", "NoteSummary", "NameCard",
    "SeatFactsResponse", "PlayerNote", "PlayerNotesResponse",
]
