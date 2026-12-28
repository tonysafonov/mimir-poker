"""Local preflop exercise candidates. Filter on what was known before the reply."""
from typing import Literal, Self

from fastapi import APIRouter, HTTPException
from pydantic import Field, model_validator

from app.api.study import study_snapshot
from app.h2n.replay import replay
from app.h2n.seqcodec import decode_sequence
from app.h2n.sequence import ACTION_POSSIBLE, CALL, FIRST, FOLD, P_CALL, P_OPEN, P_RAISE, RAISE
from app.session_scope import hp_cash
from app.study import Period, StrictModel, StudyScope, revision, scope_sql

Seat = Literal["EP", "MP", "CO", "BTN", "SB", "BB"]
router = APIRouter()
_ORDER = ("EP", "MP", "CO", "BTN", "SB", "BB")
_ACTIONS = {FOLD: "fold", CALL: "call", RAISE: "raise"}


class PracticeRequest(StrictModel):
    scope: StudyScope
    period: Period
    spot: Literal["vs_open", "rfi"]
    position: Seat
    opener: Seat | None
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=100, ge=1, le=500)

    @model_validator(mode="after")
    def valid_position(self) -> Self:
        if self.spot == "rfi":
            if self.opener is not None or self.position == "BB":
                raise ValueError("RFI requires an unopened pot and a seat before the BB")
        elif self.opener is None or _ORDER.index(self.opener) >= _ORDER.index(self.position):
            raise ValueError("Opener must act first")
        return self


class PracticeDecision(StrictModel):
    hand_id: str
    action_index: int
    opener: Seat | None
    action: Literal["fold", "call", "raise"]
    cards: tuple[str, str]
    open_bb: float | None
    stack_bb: float
    effective_stack_bb: float
    opener_stack_bb: float | None
    can_raise: bool
    played_at: str


class PracticePage(StrictModel):
    revision: str
    total: int
    decisions: list[PracticeDecision]


def _match(seq, hero, request):
    actions = seq.streets[0]
    actor = seq.index[hero]
    if seq.pos[actor] != request.position:
        return None
    answer = next((a for a in actions if a.actor == actor), None)
    if (answer is None or answer.eff not in _ACTIONS or not answer.has(FIRST)
            or not answer.has(P_CALL) or not answer.has(ACTION_POSSIBLE[answer.eff])):
        return None
    if request.spot == "rfi":
        return (answer, None) if answer.has(P_OPEN) and answer.has(P_RAISE) else None
    before = [a for a in actions[:answer.idx] if a.eff != FOLD]
    if len(before) != 1:
        return None
    opener = before[0]
    if (opener.pos == request.opener and opener.eff == RAISE
            and opener.has(P_OPEN) and opener.has(P_RAISE)):
        return answer, opener.to_bb
    return None


def practice_page(db, request: PracticeRequest, ids: list[str] | None = None):
    where, params = scope_sql(db, request.scope, request.period)
    if ids is not None:
        where += " AND h.id IN (SELECT unnest(?))"
        params.append(ids)
    version = revision(db)
    cursor = db.execute(f"""
        SELECT h.id, h.played_at, p.username, hp.card1, hp.card2, hp.stack_bb,
               opener.stack_bb, sq.h2n_seq, CASE WHEN sq.h2n_seq IS NULL THEN h.raw_text END
        FROM hands h
        JOIN hand_players hp ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id
        JOIN players p ON p.id = hp.player_id AND p.site_id = h.site_id
        LEFT JOIN hand_players sq ON sq.workspace_id = h.workspace_id AND sq.hand_id = h.id
            AND sq.h2n_seq IS NOT NULL AND {hp_cash('sq')}
        LEFT JOIN hand_players opener ON opener.workspace_id = h.workspace_id AND opener.hand_id = h.id
            AND opener.h2n_pos = ? AND {hp_cash('opener')}
        WHERE {where} AND coalesce(hp.h2n_valid, TRUE) AND hp.h2n_pos = ?
            AND hp.card1 IS NOT NULL AND hp.card2 IS NOT NULL
        ORDER BY h.played_at DESC, h.id
    """, [request.opener, *params, request.position])
    page = []
    total = 0
    while rows := cursor.fetchmany(512):
        for hid, played, name, c1, c2, stack, other, blob, text in rows:
            try:
                seq = decode_sequence(blob) if blob else replay(text, request.scope.site_id)
                match = _match(seq, name, request)
            except (ValueError, IndexError, KeyError, AttributeError, TypeError, ArithmeticError) as exc:
                raise HTTPException(409, "evidence_unavailable") from exc
            if match is None or not c1 or not c2:
                continue
            total += 1
            if total <= request.offset or len(page) >= request.limit:
                continue
            answer, size = match
            if stack is None or (request.opener and other is None):
                raise HTTPException(409, "evidence_unavailable")
            page.append(PracticeDecision(
                hand_id=hid, action_index=answer.idx, opener=request.opener,
                action=_ACTIONS[answer.eff], cards=(c1, c2), open_bb=size,
                stack_bb=float(stack), opener_stack_bb=float(other) if other is not None else None,
                effective_stack_bb=float(stack if other is None else min(stack, other)),
                can_raise=answer.has(P_RAISE), played_at=played.isoformat(),
            ))
    return PracticePage(revision=version, total=total, decisions=page)


@router.post("/practice")
def practice(request: PracticeRequest) -> PracticePage:
    """Page through comparable decisions with known hero cards, including folds."""
    with study_snapshot() as db:
        return practice_page(db, request)
