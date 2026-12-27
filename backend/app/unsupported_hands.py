"""Hands of rooms Mimir Poker no longer reads (iPoker, site id 6): kept, out of every number.

Contract: frontend/src/lib/databases/unsupported-hands.ts (Data › the active database's tile);
endpoints in app/api/unsupported_hands.py.

A room is no longer read when its `sites` row has no parser (app/parsers PARSER_BY_SITE_ID; the
row and its id stay, ids are fixed). Its hands can't be rebuilt from their text, so a one-time
move (`move_unsupported`, run by init_schema before the STAT_VERSION check) takes every stored
hand of such a room out of the stats, workspace by workspace, each in one transaction:

- the hand's id, room, times and original text are copied to `unsupported_hands` (so they can
  still be exported, or deleted for good);
- the hand and everything derived from it goes: hand_players, actions, board_cards, the facts
  keyed by hand_players.id (hp_row_facts, hp_bets, hp_bet_answers), its note, legacy tags and
  marks; the room's tournaments, tournament summaries and results; player notes keep their text
  and lose the "From hand" link to it;
- the player-level rows are refreshed as after a hand deletion (first / last seen, player
  types, auto-detected hero accounts: `_finalize_writes` over the workspace).

Then data_generation is bumped (caches recompute) and the data version moves (the persisted
query cache no longer matches). On a database without such hands it only counts them (one
scan of hands.site_id) and writes nothing. Idempotent: a hand already in `unsupported_hands`
is not copied twice.
"""

from __future__ import annotations

import logging

log = logging.getLogger(__name__)

TABLE = "unsupported_hands"

# Set when the startup move took hands out (app/db.get_db moves the data version after loading it)
_startup_change = False


def ensure_schema(conn) -> None:
    conn.execute(f"""
        CREATE TABLE IF NOT EXISTS {TABLE} (
            workspace_id INTEGER NOT NULL,
            id VARCHAR NOT NULL,
            site_id INTEGER NOT NULL,
            played_at TIMESTAMP,
            imported_at TIMESTAMP,
            moved_at TIMESTAMP NOT NULL DEFAULT current_timestamp,
            raw_text TEXT,
            PRIMARY KEY (workspace_id, id)
        )
    """)


def unread_site_ids(conn) -> list[int]:
    """Ids of the `sites` rows no parser reads."""
    from app.parsers import PARSER_BY_SITE_ID
    return sorted(int(sid) for (sid,) in conn.execute("SELECT id FROM sites").fetchall()
                  if sid not in PARSER_BY_SITE_ID)


def move_unsupported(conn) -> int:
    """Move every stored hand of a room no longer read out of the stats (module docstring).
    Returns the number of hands moved. Caller holds the write lock (init_schema)."""
    global _startup_change
    sites = unread_site_ids(conn)
    if not sites:
        return 0
    rows = conn.execute(
        "SELECT workspace_id, COUNT(*) FROM hands WHERE site_id IN (SELECT UNNEST(?::INTEGER[])) "
        "GROUP BY workspace_id ORDER BY workspace_id", [sites]).fetchall()
    if not rows:
        return 0
    moved = 0
    for ws, n in rows:
        _move_workspace(conn, int(ws), sites)
        moved += int(n)
        log.info("Workspace %s: %d hands of rooms no longer read moved out of the stats", ws, n)
    from app import data_generation
    data_generation.bump()
    _startup_change = True
    return moved


def _move_workspace(conn, ws: int, sites: list[int]) -> None:
    from app.api.import_hands import _delete_hand_rows, _finalize_writes, reset_import_cache
    from app.heroes import invalidate_hero_cache
    conn.execute("BEGIN TRANSACTION")
    try:
        conn.execute(
            f"INSERT OR IGNORE INTO {TABLE} (workspace_id, id, site_id, played_at, imported_at, raw_text) "
            "SELECT workspace_id, id, site_id, played_at, imported_at, raw_text FROM hands "
            "WHERE workspace_id = ? AND site_id IN (SELECT UNNEST(?::INTEGER[]))", [ws, sites])
        ids = {r[0] for r in conn.execute(
            "SELECT id FROM hands WHERE workspace_id = ? AND site_id IN (SELECT UNNEST(?::INTEGER[]))",
            [ws, sites]).fetchall()}
        _delete_hand_extras(conn, ws, ids)
        _delete_hand_rows(conn, ids, ws)
        for table in ("tournaments", "tournament_results", "tournament_summaries"):
            conn.execute(f"DELETE FROM {table} WHERE workspace_id = ? "
                         "AND site_id IN (SELECT UNNEST(?::INTEGER[]))", [ws, sites])
        # first / last seen, player types and auto-detected heroes over the hands left
        _finalize_writes(conn, ws)
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    finally:
        invalidate_hero_cache(ws)
        reset_import_cache()


def _delete_hand_extras(conn, ws: int, ids: set[str]) -> None:
    """What the user attached to these hands: note, legacy tags, marks; player notes keep their
    text and lose the link."""
    import pyarrow as pa
    pa_moved = pa.table({"id": pa.array(sorted(ids), pa.string())})  # noqa: F841 (replacement scan)
    for table in ("hand_notes", "hand_tags", "marked_hand_tags", "marked_hands"):
        conn.execute(f"DELETE FROM {table} WHERE workspace_id = ? "
                     "AND hand_id IN (SELECT id FROM pa_moved)", [ws])
    conn.execute("UPDATE player_notes SET hand_id = NULL, workspace_id = NULL "
                 "WHERE workspace_id = ? AND hand_id IN (SELECT id FROM pa_moved)", [ws])


def pop_startup_change() -> bool:
    """True once after the startup move took hands out (app/db.get_db)."""
    global _startup_change
    changed, _startup_change = _startup_change, False
    return changed


# ── Reads and the delete (app/api/unsupported_hands.py) ──────────────────


def summary(conn, workspace_id: int) -> dict:
    """{count, rooms: [{site_id, room, count}]} of the workspace's kept hands, rooms by count."""
    from app.room_names import room_name
    rows = conn.execute(
        f"SELECT u.site_id, COALESCE(s.name, ''), COUNT(*) FROM {TABLE} u "
        "LEFT JOIN sites s ON s.id = u.site_id WHERE u.workspace_id = ? "
        "GROUP BY u.site_id, s.name ORDER BY COUNT(*) DESC, u.site_id", [workspace_id]).fetchall()
    rooms = [{"site_id": int(sid), "room": room_name(name), "count": int(n)} for sid, name, n in rows]
    return {"count": sum(r["count"] for r in rooms), "rooms": rooms}


def texts(conn, workspace_id: int):
    """The kept hands' original texts, oldest first (generator)."""
    cur = conn.execute(
        f"SELECT raw_text FROM {TABLE} WHERE workspace_id = ? AND raw_text IS NOT NULL "
        "ORDER BY played_at, id", [workspace_id])
    while True:
        chunk = cur.fetchmany(1000)
        if not chunk:
            return
        for (text,) in chunk:
            text = (text or "").strip()
            if text:
                yield text


def delete(conn, workspace_id: int) -> int:
    """Drop the workspace's kept hands for good; returns how many. Caller holds the write lock."""
    n = int(conn.execute(f"SELECT COUNT(*) FROM {TABLE} WHERE workspace_id = ?",
                         [workspace_id]).fetchone()[0])
    if n:
        conn.execute(f"DELETE FROM {TABLE} WHERE workspace_id = ?", [workspace_id])
    return n
