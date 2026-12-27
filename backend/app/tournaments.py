"""The `tournaments` table: one row per (workspace, room, tournament id), written from the heads
of tournament hands at import and at rebuild, plus two counters.

Within and across batches, combine the heads with one policy (`_combined`) and widen the
first / last hand times. Importing this module loads neither duckdb nor pyarrow.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any, Iterable

if TYPE_CHECKING:
    import duckdb
    import pyarrow as pa

_TOURNAMENT = "tournament"
_log = logging.getLogger(__name__)
_KEY = ("workspace_id", "site_id", "tournament_id")
# head marks, formats first, then money marks (the layering tournament_results ranks them by)
_MARKS = ("is_spin", "is_blast", "is_double_or_nothing", "is_shootout", "is_freeroll",
          "is_knockout")
_HEAD = ("name", "buy_in", "currency", "speed", "rake", "knockout_bounty", *_MARKS,
         "spin_multiplier")
_SPAN = ("first_hand_at", "last_hand_at")
_ROW = (*_KEY, *_HEAD, *_SPAN)
_BATCH_COLUMNS = ("workspace_id", "site_id", "tournament_id", "played_at", "raw_text")


# ── what a head says ──────────────────────────────────────────────────────────────────────

def _rooms() -> dict[int, Any]:
    """Room id -> parser module (the package's registry, loaded on first use)."""
    from app.parsers import PARSER_BY_SITE_ID
    return PARSER_BY_SITE_ID


def _silent_head() -> dict[str, Any]:
    """The columns of a head that cannot be read: no name, nothing stated, no marks."""
    return {"name": "", "buy_in": None, "currency": None, "speed": None, "rake": None,
            "knockout_bounty": None, **dict.fromkeys(_MARKS, False), "spin_multiplier": 0}


def _head_says(site_id: int, raw_text: str | None) -> dict[str, Any]:
    """The head columns a hand text gives (its room parser's `tournament_info`)."""
    read = getattr(_rooms().get(site_id), "tournament_info", None)
    if read is None or not raw_text:
        return _silent_head()
    try:
        info = read(raw_text)
    except (ValueError, KeyError, IndexError):
        return _silent_head()
    if info is None:
        return _silent_head()
    said = {mark: bool(getattr(info, mark)) for mark in _MARKS}
    said.update(name=info.name or "", buy_in=info.entry_cost, currency=info.currency,
                speed=info.speed, rake=info.rake, knockout_bounty=info.knockout_bounty,
                spin_multiplier=info.spin_multiplier or 0)
    return said


# ── one policy for a re-import ────────────────────────────────────────────────────────────

_PRICE_PARTS = ("buy_in", "rake", "knockout_bounty", "currency")


def _price_rank(head: dict) -> tuple:
    """Keep a stated price, then the larger total within one currency. Break ties with
    the printed components. The tie-breaks are not checked against Hand2Note's output."""
    return (head["buy_in"] is not None, head["currency"] or "",
            *(head[c] if head[c] is not None else -1 for c in _PRICE_PARTS[:-1]))


def _combined(key: tuple, stored: dict, new: dict) -> dict:
    """Keep price, fee, bounty component and currency from the same header."""
    if any(stored[c] is not None and new[c] is not None and stored[c] != new[c]
           for c in _PRICE_PARTS):
        _log.warning("Conflicting price headers for tournament %s", key)
    source = max((stored, new), key=_price_rank)
    return {c: source[c] if c in _PRICE_PARTS else stored[c] or new[c] for c in _HEAD}


def _widened(span: tuple, at_first: Any, at_last: Any) -> tuple:
    """A first / last hand time span stretched to cover two more times (None ignored)."""
    first, last = span
    lows = [t for t in (first, at_first) if t is not None]
    highs = [t for t in (last, at_last) if t is not None]
    return (min(lows) if lows else None, max(highs) if highs else None)


# ── grouping and writing ──────────────────────────────────────────────────────────────────

def _rows_of(hands: Iterable[tuple]) -> dict[tuple, dict[str, Any]]:
    """(workspace, site, tournament) -> its new row. `hands` = (workspace_id, site_id,
    tournament_id, played_at, raw_text) in input order."""
    rows: dict[tuple, dict[str, Any]] = {}
    spans: dict[tuple, tuple] = {}
    for workspace, site, tour, at, text in hands:
        key = (int(workspace), int(site), int(tour))
        if key not in rows:
            rows[key] = _head_says(key[1], text)
            spans[key] = (at, at)
        else:
            rows[key] = _combined(key, rows[key], _head_says(key[1], text))
            spans[key] = _widened(spans[key], at, at)
    for key, (first, last) in spans.items():
        rows[key].update(first_hand_at=first, last_hand_at=last)
    return rows


def _stored(db, keys: list[tuple]) -> dict[tuple, dict[str, Any]]:
    """The rows already in the table for `keys`."""
    sql = ("SELECT " + ", ".join(f"t.{c}" for c in _ROW) +
           " FROM (SELECT unnest(?::INTEGER[]) AS w, unnest(?::INTEGER[]) AS s,"
           " unnest(?::BIGINT[]) AS i) k JOIN tournaments t"
           " ON t.workspace_id = k.w AND t.site_id = k.s AND t.tournament_id = k.i")
    params = [[k[i] for k in keys] for i in range(3)]
    found = {}
    for values in db.execute(sql, params).fetchall():
        row = dict(zip(_ROW, values))
        found[tuple(int(row[c]) for c in _KEY)] = row
    return found


def _write(db, hands: Iterable[tuple]) -> int:
    """Upserts the tournaments of `hands`; returns how many were written."""
    rows = _rows_of(hands)
    if not rows:
        return 0
    before = _stored(db, list(rows))
    records = []
    for key, row in rows.items():
        old = before.get(key)
        if old is not None:
            row = {**_combined(key, old, row),
                   **dict(zip(_SPAN, _widened((old["first_hand_at"], old["last_hand_at"]),
                                              row["first_hand_at"], row["last_hand_at"])))}
        records.append([*key, *(row[c] for c in _HEAD), *(row[c] for c in _SPAN)])
    db.executemany(f"INSERT OR REPLACE INTO tournaments ({', '.join(_ROW)}) "
                   f"VALUES ({', '.join('?' for _ in _ROW)})", records)
    return len(rows)


# ── public ────────────────────────────────────────────────────────────────────────────────

def _kinds(hands: "pa.Table | None") -> list:
    """The batch's session types (empty without a batch or a `session_type` column)."""
    if hands is None or "session_type" not in hands.column_names:
        return []
    return hands.column("session_type").to_pylist()


def tournament_rows(hands: "pa.Table | None") -> int:
    """How many rows of an import batch are tournament hands."""
    return sum(kind == _TOURNAMENT for kind in _kinds(hands))


def upsert_from_hands(db: "duckdb.DuckDBPyConnection", hands: "pa.Table") -> int:
    """Writes the tournaments of an import batch's tournament hands; returns their number."""
    kinds = _kinds(hands)
    if _TOURNAMENT not in kinds:
        return 0
    columns = zip(*(hands.column(c).to_pylist() for c in _BATCH_COLUMNS))
    return _write(db, (row for row, kind in zip(columns, kinds) if kind == _TOURNAMENT))


def upsert_from_rebuild(db: "duckdb.DuckDBPyConnection", rit: "pa.Table") -> int:
    """Rewrites the tournaments of re-parsed hands (`hid`, `ss` = session type after the
    re-parse) from the stored hands, in table order; returns their number."""
    ids = [hid for hid, kind in zip(rit.column("hid").to_pylist(), rit.column("ss").to_pylist())
           if kind == _TOURNAMENT]
    if not ids:
        return 0
    stored = db.execute(
        f"SELECT {', '.join(_BATCH_COLUMNS)} FROM hands WHERE id IN (SELECT unnest(?))"
        " AND session_type = 'tournament' AND tournament_id IS NOT NULL ORDER BY rowid",
        [ids]).fetchall()
    return _write(db, stored)


def tournament_hand_count(db: "duckdb.DuckDBPyConnection", workspace_id: int) -> int:
    """The workspace's stored tournament hands."""
    (n,) = db.execute("SELECT COUNT(*) FROM hands WHERE workspace_id = ?"
                      " AND session_type = 'tournament'", [int(workspace_id)]).fetchone()
    return int(n)
