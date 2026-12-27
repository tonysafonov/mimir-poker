"""Names: the name card, dated player notes and the replayer's seat facts (docs/specs/FIELD.md
§14.3, §14.4, §15.1). Contract: frontend/src/lib/opponents/types.ts; logic in app/player_notes.py.

  GET    /api/names/seat-facts          SeatFactsResponse   (workspace_id, ids: 1..10, else 422)
  GET    /api/names/{player_id}/card    NameCard            (workspace_id, session_type; 404)
  GET    /api/names/{player_id}/notes   PlayerNotesResponse (404)
  POST   /api/names/{player_id}/notes   PlayerNote          (NoteInput; 422 / 404)
  PUT    /api/names/notes/{note_id}     PlayerNote          (NoteInput.text; 422 / 404)
  DELETE /api/names/notes/{note_id}     {ok: true}          (404)

The reads are GETs on a read cursor; the writes run under the write lock on the main
connection. Notes are not hand data: no data_generation bump (the data-version middleware moves
the fingerprint on every non-GET request).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app import player_notes as pn
from app.db import db_lock, get_db, get_read_cursor
from app.session_scope import session_query

router = APIRouter()


# Declared before the /names/{player_id}/... routes
@router.get("/names/seat-facts", response_model=pn.SeatFactsResponse)
def get_seat_facts(
    workspace_id: int = Query(1),
    ids: Optional[str] = Query(None, description="comma-separated player ids, 1..10"),
) -> pn.SeatFactsResponse:
    try:
        parsed = pn.parse_ids(ids)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return pn.seat_facts(get_read_cursor(), workspace_id, parsed)


@router.get("/names/{player_id}/card", response_model=pn.NameCard)
def get_name_card(
    player_id: int,
    workspace_id: int = Query(1),
    session_type: Optional[str] = Query(None, description="cash (default) | tournament"),
) -> pn.NameCard:
    session = session_query(session_type)
    card = pn.name_card(get_read_cursor(), workspace_id, player_id, session)
    if card is None:
        raise HTTPException(status_code=404, detail="Player not found")
    return card


@router.get("/names/{player_id}/notes", response_model=pn.PlayerNotesResponse)
def get_notes(player_id: int) -> pn.PlayerNotesResponse:
    out = pn.list_notes(get_read_cursor(), player_id)
    if out is None:
        raise HTTPException(status_code=404, detail="Player not found")
    return out


@router.post("/names/{player_id}/notes", response_model=pn.PlayerNote)
def post_note(player_id: int, body: pn.NoteInput) -> pn.PlayerNote:
    try:
        with db_lock():
            db = get_db()
            note = pn.add_note(db, player_id, body)
    except pn.UnknownHand as e:
        raise HTTPException(status_code=422, detail=str(e))
    if note is None:
        raise HTTPException(status_code=404, detail="Player not found")
    return note


@router.put("/names/notes/{note_id}", response_model=pn.PlayerNote)
def put_note(note_id: int, body: pn.NoteInput) -> pn.PlayerNote:
    with db_lock():
        db = get_db()
        note = pn.update_note(db, note_id, body.text)
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


@router.delete("/names/notes/{note_id}")
def delete_note(note_id: int) -> dict:
    with db_lock():
        db = get_db()
        found = pn.delete_note(db, note_id)
    if not found:
        raise HTTPException(status_code=404, detail="Note not found")
    return {"ok": True}
