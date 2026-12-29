"""Workspace-owned study journal. Snapshots travel with a database backup, never an assignment."""
from __future__ import annotations

from datetime import datetime
import json
from uuid import uuid4
from typing import Annotated, Literal, Self

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from app.api import saved_spots
from app.db import STAT_VERSION, db_lock, get_db, get_read_cursor
from app.api.study_practice import Chart, PracticeRequest, Seat, exclusion, practice_page
from app.study import StudyScope, revision

router = APIRouter()
Key = Annotated[str, Field(min_length=1, max_length=160)]
MAX_BYTES = 4 * 1024 * 1024


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Assignment(Record):
    kind: Literal["mimir-assignment"]
    version: Literal[1]
    spot: Literal["vs_open", "rfi"]
    position: Seat
    opener: Seat | None
    count: int = Field(ge=1, le=30)
    question: str = Field(min_length=1, max_length=500, pattern=r"\S")


class Decision(Record):
    hand_id: Key
    action_index: int = Field(ge=0)
    fingerprint: str | None = Field(default=None, pattern="^[0-9a-f]{64}$", exclude_if=lambda value: value is None)


class Period(Record):
    date_from: Key
    date_to: Key


class FixedScope(Record):
    workspace_id: int
    site_id: int
    player_id: int
    stakes: Key
    A: Period
    B: Period
    period: Literal["A", "B"]
    stat_version: int
    revision: Key
    queue: list[Decision] = Field(max_length=500)
    checkpoint_id: int | None
    checkpoint_date: Key | None


class Exercise(Record):
    id: Key
    spot_id: int | None
    spot_instance_id: Key | None = None
    assignment: Assignment
    scope: FixedScope
    # An opaque, local snapshot. The practice UI validates chart versions and weights before use.
    chart: dict[str, JsonValue] | None
    created_at: Key


class Attempt(Decision):
    exercise_id: Key
    choice: Literal["fold", "call", "raise", "unsure"]
    repeat: bool
    note: str = Field(max_length=1000)
    answered_at: Key


class Journal(Record):
    version: Literal[1]
    revision: int = Field(ge=0)
    exercises: list[Exercise] = Field(max_length=250)
    attempts: list[Attempt] = Field(max_length=5000)

    @model_validator(mode="after")
    def check_references(self) -> Self:
        queues = {x.id: {(d.hand_id, d.action_index) for d in x.scope.queue} for x in self.exercises}
        if len(queues) != len(self.exercises):
            raise ValueError("Duplicate exercise")
        for a in self.attempts:
            if (a.hand_id, a.action_index) not in queues.get(a.exercise_id, ()):
                raise ValueError("Attempt does not belong to this exercise")
        return self


def journal_key(workspace_id: int) -> str:
    return f"study.journal.v1.{workspace_id}"


def _load(db, workspace_id: int) -> Journal:
    row = db.execute(
        "SELECT s.value FROM workspaces w LEFT JOIN settings s ON s.key = ? WHERE w.id = ?",
        [journal_key(workspace_id), workspace_id],
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Workspace not found")
    if row[0] is None:
        return Journal(version=1, revision=0, exercises=[], attempts=[])
    try:
        return Journal.model_validate_json(row[0])
    except ValueError:
        # Refuse to overwrite newer or damaged journals.
        raise HTTPException(409, "Unreadable study journal") from None


@router.get("/journal")
def get_journal(workspace_id: int = Query(ge=1)) -> Journal:
    return _load(get_read_cursor(), workspace_id)


@router.put("/journal")
def put_journal(doc: Journal, workspace_id: int = Query(ge=1)) -> Journal:
    if any(x.scope.workspace_id != workspace_id for x in doc.exercises):
        raise HTTPException(422, "Study scope belongs to another workspace")
    with db_lock():
        db = get_db()
        previous = _load(db, workspace_id)
        if previous.revision != doc.revision:
            raise HTTPException(409, "Study journal changed. Reload before saving.")
        existing = {e.id: e for e in previous.exercises}
        # Only /start can create a definition or bind an exact decision.
        # JSON booleans and numbers are distinct even when Python compares them equal.
        if any(e.id not in existing or existing[e.id] != e
               or json.dumps(existing[e.id].chart, sort_keys=True) != json.dumps(e.chart, sort_keys=True)
               for e in doc.exercises):
            raise HTTPException(422, "Cannot replace an exercise")
        kept = {e.id for e in doc.exercises}
        history = [a for a in previous.attempts if a.exercise_id in kept]
        if doc.attempts[:len(history)] != history:
            raise HTTPException(422, "Cannot replace previous answers")
        return _save(db, workspace_id, doc)


def _save(db, workspace_id: int, doc: Journal) -> Journal:
    saved = doc.model_copy(update={"revision": doc.revision + 1})
    payload = saved.model_dump_json()
    if len(payload.encode()) > MAX_BYTES:
        raise HTTPException(413, "Journal exceeds 4 MiB")
    db.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
        [journal_key(workspace_id), payload],
    )
    return saved


class Start(Record):
    exercise: Exercise
    revision: int = Field(ge=0)
    target: str = Field(max_length=saved_spots.MAX_TARGET)
    spot_name: str = Field(min_length=1, max_length=saved_spots.MAX_NAME)
    spot_steps: list[dict] = Field(min_length=1, max_length=saved_spots.MAX_STEPS)
    attach: bool


@router.post("/start")
def start_exercise(request: Start, workspace_id: int = Query(ge=1)) -> Journal:
    """Save the spot and the exercise together. A rejected journal must leave neither."""
    exercise = request.exercise
    scope = exercise.scope
    if scope.workspace_id != workspace_id or exercise.spot_id is not None:
        raise HTTPException(422, "Invalid exercise scope")
    ids = [d.hand_id for d in scope.queue]
    if not ids or len(ids) > exercise.assignment.count or len(ids) != len(set(ids)):
        raise HTTPException(422, "Invalid decision queue")

    with db_lock():
        db = get_db()
        journal = _load(db, workspace_id)
        if journal.revision != request.revision:
            raise HTTPException(409, "Study journal changed")
        if len(journal.exercises) >= 250:
            raise HTTPException(413, "Study journal full")
        if any(x.id == exercise.id for x in journal.exercises):
            raise HTTPException(409, "Exercise already saved")
        if scope.revision != revision(db) or scope.stat_version != STAT_VERSION:
            raise HTTPException(409, "study_changed")
        if scope.checkpoint_id is not None:
            checkpoint = db.execute(
                "SELECT checkpoint_at FROM checkpoints WHERE workspace_id=? AND id=?",
                [workspace_id, scope.checkpoint_id],
            ).fetchone()
            if checkpoint is None or checkpoint[0].isoformat() != scope.checkpoint_date:
                raise HTTPException(409, "Checkpoint changed")
        # Verify the exact actor, action index, position and period under the write lock.
        try:
            practice = PracticeRequest(
                scope=StudyScope.model_validate(scope.model_dump(include=set(StudyScope.model_fields))),
                period=scope.period, spot=exercise.assignment.spot,
                position=exercise.assignment.position, opener=exercise.assignment.opener,
            )
        except ValueError:
            raise HTTPException(422, "Invalid practice scope") from None
        try:
            chart = Chart.model_validate(exercise.chart) if exercise.chart is not None else None
        except ValueError:
            raise HTTPException(422, "Invalid study chart") from None
        page = practice_page(db, practice, ids)
        if any(exclusion(d, practice, chart) for d in page.decisions):
            raise HTTPException(422, "Decision outside chart")
        if {(d.hand_id, d.action_index) for d in page.decisions} != {
            (d.hand_id, d.action_index) for d in scope.queue
        }:
            raise HTTPException(409, "Missing decisions")
        spots = saved_spots._load(db, workspace_id)
        if len(spots.spots) >= saved_spots.MAX_SPOTS:
            raise HTTPException(413, "Saved spots full")
        spot_id = 1 + max((s.id for s in spots.spots), default=0)
        now = datetime.now().isoformat(timespec="seconds")
        try:
            spot = saved_spots.SavedSpot(
                id=spot_id, instance_id=uuid4().hex, name=request.spot_name, steps=request.spot_steps, session_type="cash",
                created_at=now, hand_ids=ids if request.attach else [],
                work=saved_spots.Work(
                    status="active", started_at=now, checkpoint_id=scope.checkpoint_id, target=request.target,
                ),
            )
        except ValueError:
            raise HTTPException(422, "Invalid spot") from None
        # Reimport after a clear can reuse an ID for a different deal. Bind each
        # reference to the original local text, ignoring client-supplied fingerprints.
        fingerprints = {d.hand_id: d.fingerprint for d in page.decisions}
        if not all(fingerprints.values()):
            raise HTTPException(409, "Original hand unavailable")
        pinned = [d.model_copy(update={"fingerprint": fingerprints[d.hand_id]}) for d in scope.queue]
        new = exercise.model_copy(update={"spot_id": spot_id, "spot_instance_id": spot.instance_id,
                                          "scope": scope.model_copy(update={"queue": pinned})})
        journal.exercises.append(new)
        spots.spots.append(spot)
        db.execute("BEGIN")
        try:
            saved_spots.put_saved_spots(spots, workspace_id)
            result = _save(db, workspace_id, journal)
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        return result
