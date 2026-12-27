"""Hands of rooms no longer read (iPoker), kept out of the stats (app/unsupported_hands.py;
contract: frontend/src/lib/databases/unsupported-hands.ts; Data › the active database's tile).

- GET /api/unsupported-hands?workspace_id= → {count, rooms: [{site_id, room, count}]}
- GET /api/unsupported-hands/export?workspace_id= → the original texts as one text/plain
  attachment, oldest first, separated by two blank lines (404 when there are none)
- DELETE /api/unsupported-hands?workspace_id= → {deleted}: drops them for good
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

from app import unsupported_hands
from app.db import db_lock, get_db, get_read_cursor

router = APIRouter()

EXPORT_FILE = "hands-no-longer-read.txt"


@router.get("/unsupported-hands")
def unsupported_summary(workspace_id: int = Query(1)) -> dict:
    return unsupported_hands.summary(get_read_cursor(), workspace_id)


@router.get("/unsupported-hands/export")
def unsupported_export(workspace_id: int = Query(1)):
    cur = get_db().cursor()
    if unsupported_hands.summary(cur, workspace_id)["count"] == 0:
        cur.close()
        raise HTTPException(status_code=404, detail="No hands of rooms no longer read")

    def stream():
        try:
            first = True
            for text in unsupported_hands.texts(cur, workspace_id):
                yield (("" if first else "\n\n\n") + text).encode("utf-8")
                first = False
            if not first:
                yield b"\n"
        finally:
            cur.close()

    return StreamingResponse(stream(), media_type="text/plain; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="{EXPORT_FILE}"'})


@router.delete("/unsupported-hands")
def unsupported_delete(workspace_id: int = Query(1)) -> dict:
    with db_lock():
        deleted = unsupported_hands.delete(get_db(), workspace_id)
    # No stat reads these rows; the data version moves with every non-GET request (main.py)
    return {"deleted": deleted}
