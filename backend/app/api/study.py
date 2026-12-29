"""Desktop-only study routes. Integrations must go through the consent broker."""

from contextlib import contextmanager

from fastapi import APIRouter, HTTPException, Query

from app import study_sample
from app.api import import_hands
from app.concurrency import heavy_slot
from app.db import db_lock, get_db, get_read_cursor
from app.parsers import pokerstars
from app.study import (
    Comparison, CompareRequest, DecisionPage, DecisionRequest, Options, SampleResult,
    StudyScope, compare_study, revision, sample_scope, study_decisions, study_options,
)

router = APIRouter()


@contextmanager
def study_snapshot():
    """One snapshot for both periods. Check the live revision outside it too."""
    with heavy_slot():
        db = get_read_cursor()
        version = revision(db)
        db.execute("BEGIN TRANSACTION")
        try:
            yield db
        finally:
            db.execute("ROLLBACK")
        if revision(db) != version:
            raise HTTPException(409, "study_changed")


@router.get("/options", response_model=Options)
def options(workspace_id: int = Query(gt=0, le=2**31 - 1)):
    """Six-max cash scopes for this workspace's enabled hero accounts."""
    with study_snapshot() as db:
        available = study_options(db, workspace_id)
        return {"options": available, "sample_scope": sample_scope(db, workspace_id, available)}


@router.post("/compare", response_model=Comparison)
def compare(request: CompareRequest):
    """Compare direct BB responses to BTN and SB opens in two completed periods."""
    with study_snapshot() as db:
        return compare_study(db, request.scope, request.metric)


@router.post("/decisions", response_model=DecisionPage)
def decisions(request: DecisionRequest):
    """Page through local evidence while the comparison's revision is current."""
    with study_snapshot() as db:
        return study_decisions(db, request)


@router.post("/sample", response_model=SampleResult)
def sample(workspace_id: int = Query(gt=0, le=2**31 - 1)):
    """Generate the fictional two-month example in an empty workspace only."""
    with db_lock():
        if import_hands.rebuild_running() or import_hands.active_import_jobs():
            raise HTTPException(409, "busy")
        db = get_db()
        workspace = db.execute(
            "SELECT hero_auto_detect FROM workspaces WHERE id = ?", [workspace_id]
        ).fetchone()
        if not workspace:
            raise HTTPException(404, "workspace_not_found")
        # A workspace with any hands (including tournaments) is not empty.
        if db.execute("SELECT 1 FROM hands WHERE workspace_id = ? LIMIT 1", [workspace_id]).fetchone():
            raise HTTPException(409, "workspace_not_empty")
        if not workspace[0]:
            raise HTTPException(409, "hero_detection_disabled")
        texts = [(raw, pokerstars) for _, raw in study_sample.sample_hands()]
        result = import_hands._process_batches(
            db, iter([texts]), len(texts), workspace_id, None, import_source="study_sample"
        )
        player_id = db.execute(
            "SELECT id FROM players WHERE site_id = ? AND username = ?",
            [study_sample.SITE_ID, study_sample.HERO],
        ).fetchone()[0]
        scope = StudyScope(workspace_id=workspace_id, player_id=player_id,
                           site_id=study_sample.SITE_ID, stakes=study_sample.STAKES,
                           **study_sample.PERIODS)
        return SampleResult(scope=scope, imported=result.imported)
