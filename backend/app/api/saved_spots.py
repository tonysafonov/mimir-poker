"""Saved spots store: GET/PUT /api/spots/saved?workspace_id=.

One document per workspace, stored as JSON in the `settings` table under
`saved_spots.<workspace_id>`, so it travels with a database backup and goes with the workspace
(api/workspaces.py). Contract: frontend/src/lib/spots/types.ts.

A saved spot is a situation plus references: its filter steps, its session type, the work on
it (a checkpoint id, a start time, the user's own target text) and the hands attached to it.
Numbers are never stored: "before and since" is computed from those references each time, so
a rebuild can't leave a stale baseline, and every model refuses unknown keys.

References may go dead: a deleted checkpoint or a cleared hand stays in the document, because a
PUT carries the whole document and must not fail on an edit of something else. Readers fall
back (`started_at` for a checkpoint) or skip the hand.

A stored spot that no longer validates is not in a GET (`unreadable` counts it), so it can't be
in the PUT that follows: the PUT keeps those entries as they are stored, behind the spots sent.
An update that reads them again brings them back with their work and hands.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import (
    BaseModel, ConfigDict, Field, ValidationError, field_validator, model_serializer,
    model_validator,
)

from app.db import db_lock, get_db, get_read_cursor
from app.reports.chain import CHAIN

log = logging.getLogger(__name__)

router = APIRouter()

KEY_PREFIX = "saved_spots."
MAX_SPOTS = 500
MAX_STEPS = 50
MAX_HANDS = 500          # attached to one spot
MAX_HAND_ID = 200
MAX_NAME = 200
MAX_TARGET = 500         # the work's target and its date, both the user's own text
MAX_NOTE = 10_000
# The top bar's own controls (SCOPE_KINDS in lib/modern/filter.ts): which hands, not which
# situation. Opening a spot keeps the scope the user has set.
SCOPE_KINDS = frozenset(("date", "stakes", "mode", "session"))


def settings_key(workspace_id: int) -> str:
    return f"{KEY_PREFIX}{workspace_id}"


def _text(value: Optional[str], limit: int) -> Optional[str]:
    """Optional user text: trimmed, blank = None."""
    if value is None:
        return None
    value = value.strip()
    if len(value) > limit:
        raise ValueError(f"must be at most {limit} characters")
    return value or None


def _local_time(value: str) -> str:
    """A naive local datetime with a time part, the form of an exact bound of a date step: a zone
    or a plain date would move "since" by hours."""
    t = dt.datetime.fromisoformat(value)
    if t.tzinfo is not None or len(value) <= len("YYYY-MM-DD"):
        raise ValueError("must be a local datetime without a zone, e.g. 2026-10-27T23:05:00")
    return value


def _situation_steps(steps: list[dict]) -> list[dict]:
    """Keep the original quick-filter order, upgrading exact hand strength selections."""
    try:
        chain = CHAIN.validate_python(steps)
    except ValidationError as e:
        raise ValueError(str(e)) from e
    scope = sorted({s.k for s in chain} & SCOPE_KINDS)
    if scope:
        raise ValueError(f"a saved spot holds no scope steps: {scope}")
    # Only adjacent row steps can be reordered by the query validator.
    return [validated.model_dump(exclude_none=True)
            if validated.k == "hv" and validated.cats != raw["cats"] else raw
            for raw, validated in zip(steps, chain)]


class Work(BaseModel):
    model_config = ConfigDict(extra="forbid")
    checkpoint_id: Optional[int] = None
    started_at: str
    status: Literal["active", "done"]
    target: Optional[str] = None
    target_date: Optional[str] = None

    @field_validator("started_at")
    @classmethod
    def _started(cls, v):
        return _local_time(v)

    @field_validator("target", "target_date")
    @classmethod
    def _target(cls, v):
        return _text(v, MAX_TARGET)


class SavedSpot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int
    instance_id: str | None = Field(default=None, pattern="^[a-f0-9]{32}$", exclude_if=lambda v: v is None)
    name: str
    steps: list[dict] = Field(min_length=1, max_length=MAX_STEPS)
    session_type: Literal["cash", "tournament"]
    note: Optional[str] = None
    created_at: str
    work: Optional[Work] = None
    hand_ids: list[str] = Field(default=[], max_length=MAX_HANDS)

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        v = _text(v, MAX_NAME)
        if v is None:
            raise ValueError("a saved spot needs a name")
        return v

    @field_validator("steps")
    @classmethod
    def _steps(cls, v):
        return _situation_steps(v)

    @field_validator("note")
    @classmethod
    def _note(cls, v):
        return _text(v, MAX_NOTE)

    @field_validator("created_at")
    @classmethod
    def _created(cls, v):
        return _local_time(v)

    @field_validator("hand_ids")
    @classmethod
    def _hands(cls, v):
        if any(not h or len(h) > MAX_HAND_ID for h in v):
            raise ValueError(f"a hand id must be 1-{MAX_HAND_ID} characters")
        return list(dict.fromkeys(v))   # attached once, in the order attached


class SavedSpotsDoc(BaseModel):
    model_config = ConfigDict(extra="forbid")
    spots: list[SavedSpot] = Field(max_length=MAX_SPOTS)
    unreadable: int = 0     # answers only: stored spots this version can't read, kept by every PUT

    @model_validator(mode="after")
    def _unique_ids(self):
        ids = [s.id for s in self.spots]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate spot id")
        return self

    @model_serializer(mode="wrap")
    def _says_unreadable_only_when_some(self, handler):
        out = handler(self)
        if not self.unreadable:
            out.pop("unreadable", None)
        return out


def _read(db, workspace_id: int) -> tuple[list[SavedSpot], list]:
    """The stored spots that validate, and the raw entries of those that don't (a step an older
    or a newer version wrote): one such step can't cost the user the rest of the list."""
    row = db.execute("SELECT value FROM settings WHERE key = ?",
                     [settings_key(workspace_id)]).fetchone()
    if not row:
        return [], []
    try:
        stored = json.loads(row[0])["spots"]
    except (ValueError, KeyError, TypeError):
        stored = None
    if not isinstance(stored, list):
        log.warning("saved spots of workspace %s are unreadable", workspace_id)
        return [], []
    spots: list[SavedSpot] = []
    kept: list = []
    for raw in stored:
        try:
            spots.append(SavedSpot.model_validate(raw))
        except ValueError as e:
            log.warning("workspace %s: saved spot left out: %s", workspace_id, e)
            kept.append(raw)
    return spots, kept


def _load(db, workspace_id: int) -> SavedSpotsDoc:
    spots, kept = _read(db, workspace_id)
    return SavedSpotsDoc(spots=spots, unreadable=len(kept))


def _clear_of(kept: list, spots: list[dict]) -> list:
    """`kept` with the ids `spots` took meanwhile moved aside: the client numbers a new spot from
    the spots it sees, which leaves these out."""
    taken = {s["id"] for s in spots}
    out = []
    for raw in kept:
        if isinstance(raw, dict) and raw.get("id") in taken:
            raw = {**raw, "id": max(taken) + 1}
        if isinstance(raw, dict) and isinstance(raw.get("id"), int):
            taken.add(raw["id"])
        out.append(raw)
    return out


def _check_workspace(db, workspace_id: int) -> None:
    if not db.execute("SELECT 1 FROM workspaces WHERE id = ?", [workspace_id]).fetchone():
        raise HTTPException(status_code=404, detail="Workspace not found")


@router.get("/spots/saved", response_model=SavedSpotsDoc)
def get_saved_spots(workspace_id: int = Query(1)):
    db = get_read_cursor()
    _check_workspace(db, workspace_id)
    return _load(db, workspace_id)


@router.put("/spots/saved", response_model=SavedSpotsDoc)
def put_saved_spots(doc: SavedSpotsDoc, workspace_id: int = Query(1)):
    with db_lock():
        db = get_db()
        _check_workspace(db, workspace_id)
        _read_spots, kept = _read(db, workspace_id)
        sent = doc.model_dump(mode="json", exclude={"unreadable"})
        kept = _clear_of(kept, sent["spots"])
        db.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [settings_key(workspace_id), json.dumps({"spots": [*sent["spots"], *kept]})],
        )
    return doc.model_copy(update={"unreadable": len(kept)})
