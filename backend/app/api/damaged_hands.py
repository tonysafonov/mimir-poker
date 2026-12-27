"""GET /api/damaged-hands: the workspace's GG cash hands damaged by the download (contract:
frontend/src/lib/damaged-hands.ts; Databases › Damaged hands).

A hand the H2N rules refuse is left out of every number (`h2n_valid` FALSE,
docs/specs/H2N-COMPATIBLE-STATS.md 2.1); on GGPoker that is almost always one amount damaged
by the download. A failed validity check also excludes a hand. The screen rechecks the
stored text and lists the rule or the current validation status, whether the
`hand_repair` setting would read it back (app/hand_repair.py), the hands read repaired while
the setting is on (`hands.text_repair`), and the days to download again: another download of
a hand is usually clean, and importing it replaces the damaged copy. It only reads.
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app import config_sections
from app.concurrency import heavy_slot
from app.db import get_read_cursor
from app.session_scope import H_CASH

router = APIRouter()

# The list a screen draws; the counts and days cover every damaged hand
LIST_LIMIT = 500


@router.get("/damaged-hands")
def damaged_hands(workspace_id: int = Query(1)) -> dict:
    db = get_read_cursor()
    refused = db.execute(
        f"""SELECT h.id, h.played_at, h.stakes, h.raw_text, h.site_id FROM hands h
            WHERE h.workspace_id = ? AND {H_CASH} AND h.id IN (
                SELECT hp.hand_id FROM hand_players hp
                WHERE hp.workspace_id = ? AND hp.h2n_valid = FALSE)
            ORDER BY h.played_at DESC, h.id""",
        [workspace_id, workspace_id]).fetchall()
    repaired = db.execute(
        f"""SELECT h.id, h.played_at, h.stakes, h.text_repair FROM hands h
            WHERE h.workspace_id = ? AND {H_CASH} AND h.text_repair IS NOT NULL
            ORDER BY h.played_at DESC, h.id""",
        [workspace_id]).fetchall()
    enabled = config_sections.hand_repair_enabled(db)

    from app.h2n import hand_rejection
    from app.hand_repair import repair
    from app.parsers import PARSER_BY_SITE_ID, ggpoker

    rows = []
    days: dict[str, int] = {}
    with heavy_slot():   # parse + rules per hand (a few hundred at most)
        for hid, played_at, stakes, raw, site_id in refused:
            day = played_at.date().isoformat()
            days[day] = days.get(day, 0) + 1
            if len(rows) >= LIST_LIMIT:
                continue
            parser = PARSER_BY_SITE_ID.get(site_id)
            reason = None
            repairable = False
            try:
                if parser is not None:
                    reason = hand_rejection(parser.parse_hand_history(raw))
                    if reason is None:
                        reason = "Hand passed validation on recheck. Rebuild stats to retry."
                    elif not enabled and site_id == ggpoker.SITE_ID:
                        repairable = repair(raw) is not None
            except Exception:
                # Keep the rule if only the repair preview failed.
                if reason is None:
                    reason = "Hand validation failed"
            rows.append({"id": hid, "played_at": played_at.isoformat(), "stakes": stakes,
                         "reason": reason, "repairable": repairable})
    repairable_count = sum(1 for r in rows if r["repairable"])
    return {
        "repair_enabled": enabled,
        "refused_count": len(refused),
        "repairable_count": repairable_count,
        "refused": rows,
        "repaired_count": len(repaired),
        "repaired": [{"id": hid, "played_at": p.isoformat(), "stakes": s, "note": note}
                     for hid, p, s, note in repaired[:LIST_LIMIT]],
        "days": [{"date": d, "hands": n} for d, n in sorted(days.items(), reverse=True)],
    }


__all__ = ["router"]
