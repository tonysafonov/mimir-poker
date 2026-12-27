"""Tournament summary files: storage (tables tournament_summaries / tournament_results,
app/db.py _ensure_tournament_summaries).

A summary import writes one tournament_summaries row per (workspace, site, tournament id)
with the file's text (and the file / zip member name it came from) and what it says about
the tournament, plus one tournament_results row per player the file has a result for (GG:
"Hero"; 888 / Winamax: the user; PokerStars: every player listed). Only identical stored
texts count as duplicates. A conflicting file is reported as an import error and the
original is retained. No hand changes: the caller reports the
commit as a derived change (data_generation.bump_derived).

The import date range does not apply to summaries: GG, PokerStars, 888 and Winamax
summaries show no start date in Hand2Note (its import date range skips them). A summary whose
tournament has no hands in the workspace shows on no screen (every screen reads tournaments
through the hands it counts), so importing it is harmless.

Summaries arrive from files and zips (app/api/import_hands.py) and auto-import
(app/auto_import.py). A rebuild re-parses every stored text (reparse_all), so a parser
fix needs only a STAT_VERSION bump.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Iterable

if TYPE_CHECKING:
    import duckdb

# Rows of one workspace, for clear / workspace delete (app/api/workspaces._WORKSPACE_TABLES)
TABLES = ("tournament_results", "tournament_summaries")

_log = logging.getLogger(__name__)


# Summary readers, tried in this order (PokerStars,
# 888, Winamax, ..., GG). Each module: is_summary(text, file_name), parse_summary(text,
# file_name).
_READERS = ("pokerstars_summary", "poker888_summary", "winamax_summary", "ggpoker_summary")


def _reader_modules():
    import importlib
    return [importlib.import_module(f"app.parsers.{name}") for name in _READERS]


def is_summary_text(text: str, file_name: str = "") -> bool:
    """A tournament summary of a room we read summaries of (PokerStars, 888, Winamax,
    GGPoker)."""
    return any(m.is_summary(text, file_name) for m in _reader_modules())


def parse(text: str, file_name: str = ""):
    """TournamentSummary of a summary text (ValueError when it does not parse or no reader
    takes it)."""
    for m in _reader_modules():
        if m.is_summary(text, file_name):
            summary = m.parse_summary(text, file_name)
            break
    else:
        # Any other text goes to the GG reader last (its error names the form).
        from app.parsers import ggpoker_summary
        summary = ggpoker_summary.parse_summary(text, file_name)
    players = {}
    for p in summary.players:
        if players.setdefault(p.username, p) != p:
            raise ValueError(f"Conflicting results for {p.username} in tournament "
                             f"#{summary.tournament_id}")
    return summary


def stored_text(text: str) -> str:
    """Use the same import normalization when checking whether a file can be archived."""
    return text.replace("\x00", "").strip()


def _write(db: "duckdb.DuckDBPyConnection", workspace_id: int, s, text: str | None,
           source_name: str | None = None) -> None:
    """Insert (text given) or refresh (text None: the row exists) one parsed summary and
    replace its result rows (one per player the file lists)."""
    cols = (s.currency, s.buy_in, s.rake, s.knockout_bounty, s.total_players, s.prize_pool,
            s.is_spin_title, s.rebuy_price, s.addon_price, s.target_buy_in, s.started_at_utc,
            s.finished_at_utc)
    key = [workspace_id, s.site_id, s.tournament_id]
    if text is not None:
        db.execute(
            "INSERT INTO tournament_summaries (workspace_id, site_id, tournament_id, raw_text, "
            "currency, buy_in, rake, knockout_bounty, total_players, prize_pool, is_spin_title, "
            "rebuy_price, addon_price, target_buy_in, started_at_utc, finished_at_utc, "
            "source_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            key + [text, *cols, source_name or None])
    else:
        db.execute(
            "UPDATE tournament_summaries SET currency = ?, buy_in = ?, rake = ?, "
            "knockout_bounty = ?, total_players = ?, prize_pool = ?, is_spin_title = ?, "
            "rebuy_price = ?, addon_price = ?, target_buy_in = ?, started_at_utc = ?, "
            "finished_at_utc = ? "
            "WHERE workspace_id = ? AND site_id = ? AND tournament_id = ?", [*cols] + key)
    db.execute("DELETE FROM tournament_results WHERE workspace_id = ? AND site_id = ? "
               "AND tournament_id = ?", key)
    rows, seen = [], set()
    for p in s.players:
        if p.username in seen:  # identical line repeated, checked in parse()
            continue
        seen.add(p.username)
        rows.append(key + [p.username, p.place, p.won, p.bounty_won, p.reentries, p.addons,
                           p.bounty_count, p.rebuys, p.reentries_stated])
    if rows:
        db.executemany(
            "INSERT INTO tournament_results (workspace_id, site_id, tournament_id, username, "
            "place, won, bounty_won, reentries, addons, bounty_count, rebuys, reentries_stated) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)


def import_texts(db: "duckdb.DuckDBPyConnection", workspace_id: int,
                 texts: Iterable) -> dict:
    """Store summary texts in the caller's transaction. Each item is a text or a (text,
    file name) pair (the name of the file / zip member it came from: some readers need it).
    Returns {"summaries": imported, "summary_duplicates": already stored (or twice in
    `texts`), "errors": [detail, ...]}."""
    out = {"summaries": 0, "summary_duplicates": 0, "errors": []}
    for item in texts:
        text, name = (item, "") if isinstance(item, str) else item
        text = stored_text(text)
        try:
            s = parse(text, name)
        except ValueError as e:
            out["errors"].append(f"Tournament summary: {e}")
            continue
        existing = summary_text(db, workspace_id, s.site_id, s.tournament_id)
        if existing is not None:
            if existing == text:
                out["summary_duplicates"] += 1
            else:
                out["errors"].append(f"Tournament summary conflict for site {s.site_id}, "
                                     f"tournament #{s.tournament_id}. Kept the stored version.")
            continue
        _write(db, workspace_id, s, text, name)
        out["summaries"] += 1
    return out


def reparse_all(db: "duckdb.DuckDBPyConnection") -> int:
    """Re-parse every stored summary (rebuild, in its transaction): the summary columns and
    the result rows come from raw_text again. A text that no longer parses keeps its old
    rows (logged). Returns the number re-parsed."""
    rows = db.execute(
        "SELECT workspace_id, site_id, tournament_id, raw_text, source_name "
        "FROM tournament_summaries").fetchall()
    n = 0
    for ws, site, tid, text, name in rows:
        try:
            s = parse(text, name or "")
        except ValueError:
            _log.warning("Tournament summary %s / %s no longer parses; kept as it was", site, tid)
            continue
        if (s.site_id, s.tournament_id) != (site, tid):
            _log.warning("Tournament summary %s / %s now parses as %s / %s; kept as it was",
                         site, tid, s.site_id, s.tournament_id)
            continue
        _write(db, ws, s, None)
        n += 1
    return n


def delete_workspace(db: "duckdb.DuckDBPyConnection", workspace_id: int) -> None:
    for table in TABLES:
        db.execute(f"DELETE FROM {table} WHERE workspace_id = ?", [workspace_id])


def summary_text(db: "duckdb.DuckDBPyConnection", workspace_id: int, site_id: int,
                 tournament_id: int) -> str | None:
    """The stored summary text of a tournament, None when the workspace has none
    (Hand2Note's "Show Tournament Summary": "Tournament Summary not found")."""
    row = db.execute(
        "SELECT raw_text FROM tournament_summaries WHERE workspace_id = ? AND site_id = ? "
        "AND tournament_id = ?", [workspace_id, site_id, tournament_id]).fetchone()
    return row[0] if row else None


def summary_count(db: "duckdb.DuckDBPyConnection", workspace_id: int) -> int:
    return int(db.execute("SELECT COUNT(*) FROM tournament_summaries WHERE workspace_id = ?",
                          [workspace_id]).fetchone()[0])
