"""Local preflop exercise candidates. Filter on what was known before the reply."""
from collections import Counter
from hashlib import sha256
from itertools import islice
from random import randrange
from typing import Literal, Self

from fastapi import APIRouter, HTTPException
from pydantic import ConfigDict, Field, model_validator

from app.api.study import study_snapshot
from app.db import STAT_VERSION
from app.stats_engine import ResultCache
from app.h2n.sequence import ACTION_POSSIBLE, CALL, FIRST, FOLD, P_CALL, P_OPEN, P_RAISE, RAISE
from app.session_scope import hp_cash
from app.study import Period, StrictModel, StudyScope, decision_sequence, revision, scope_sql

Seat = Literal["EP", "MP", "CO", "BTN", "SB", "BB"]
router = APIRouter()
_ORDER = ("EP", "MP", "CO", "BTN", "SB", "BB")
_ACTIONS = {FOLD: "fold", CALL: "call", RAISE: "raise"}


class DecisionRef(StrictModel):
    hand_id: str = Field(min_length=1, max_length=160)
    action_index: int = Field(ge=0)
    fingerprint: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")


class Situation(StrictModel):
    spot: Literal["vs_open", "rfi"]
    position: Seat
    opener: Seat | None

    @model_validator(mode="after")
    def valid_position(self) -> Self:
        if self.spot == "rfi":
            if self.opener is not None or self.position == "BB":
                raise ValueError("RFI requires an unopened pot and a seat before the BB")
        elif self.opener is None or _ORDER.index(self.opener) >= _ORDER.index(self.position):
            raise ValueError("Opener must act first")
        return self


class Filters(Situation):
    scope: StudyScope
    period: Period


class PracticeRequest(Filters):
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=100, ge=1, le=500)
    queue: list[DecisionRef] | None = Field(default=None, min_length=1, max_length=30)


RANKS = "AKQJT98765432"
CLASSES = {a + b + suffix for i, a in enumerate(RANKS) for b in RANKS[i:]
           for suffix in (("",) if a == b else ("s", "o"))}
EPS = 1e-8


class Weights(StrictModel):
    fold: float = Field(ge=0, le=1)
    call: float = Field(ge=0, le=1)
    raise_: float = Field(alias="raise", ge=0, le=1)

    @model_validator(mode="after")
    def normalized(self) -> Self:
        if abs(self.fold + self.call + self.raise_ - 1) >= EPS:
            raise ValueError("Weights must sum to one")
        return self


class Chart(Situation):
    model_config = ConfigDict(allow_inf_nan=False)
    kind: Literal["mimir-chart"]
    version: Literal[1]
    format: Literal["cash_6max"]
    revision: str = Field(min_length=1, max_length=64)
    open_bb: float | None = Field(gt=1)
    min_stack_bb: float = Field(gt=0)
    max_stack_bb: float = Field(gt=0)
    cells: dict[str, Weights] = Field(min_length=1, max_length=169)

    @model_validator(mode="after")
    def consistent(self) -> Self:
        if ((self.spot == "rfi") != (self.open_bb is None) or self.min_stack_bb > self.max_stack_bb
                or not self.revision.strip() or self.cells.keys() - CLASSES):
            raise ValueError("Invalid chart")
        return self


class DrawRequest(Filters):
    chart: Chart | None


class PracticeDecision(StrictModel):
    # Only materialized for a small local queue. No history or fingerprint in report responses.
    fingerprint: str | None = Field(default=None, exclude=True)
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
    stat_version: int = STAT_VERSION
    revision: str
    total: int
    decisions: list[PracticeDecision]


class DrawResult(PracticePage):
    eligible: int
    reasons: dict[str, int]


def exclusion(d: PracticeDecision, request: Filters, chart: Chart | None) -> str | None:
    if chart and (request.position != chart.position or request.opener != chart.opener):
        return "Different position"
    if len(set(d.cards)) != 2 or not all(len(c) == 2 and c[0] in RANKS and c[1] in "cdhs" for c in d.cards):
        return "Unknown cards"
    if chart is None:
        return None
    if chart.open_bb is not None and (d.open_bb is None or abs(chart.open_bb - d.open_bb) > EPS):
        return "Different open size"
    if not chart.min_stack_bb - EPS <= d.effective_stack_bb <= chart.max_stack_bb + EPS:
        return "Outside the stack range"
    a, b = sorted(d.cards, key=lambda c: RANKS.index(c[0]))
    cls = a[0] + b[0] + ("" if a[0] == b[0] else "s" if a[1] == b[1] else "o")
    if cls not in chart.cells:
        return "Missing chart cell"
    if chart.cells[cls].raise_ > 0 and not d.can_raise:
        return "Raise unavailable"
    return None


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


def _candidates(db, request: Filters, ids: list[str] | None = None):
    where, params = scope_sql(db, request.scope, request.period)
    if ids is not None:
        where += " AND h.id IN (SELECT unnest(?))"
        params.append(ids)
    cursor = db.execute(f"""
        SELECT h.id, h.played_at, p.username, hp.card1, hp.card2, hp.stack_bb,
               opener.stack_bb, sq.h2n_seq, h.raw_text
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
    while rows := cursor.fetchmany(512):
        for hid, played, name, c1, c2, stack, other, blob, text in rows:
            try:
                seq = decision_sequence(blob, text, request.scope.site_id)
                match = _match(seq, name, request)
            except (ValueError, IndexError, KeyError, AttributeError, TypeError, ArithmeticError) as exc:
                raise HTTPException(409, "evidence_unavailable") from exc
            if match is None or not c1 or not c2:
                continue
            answer, size = match
            if stack is None or (request.opener and other is None):
                raise HTTPException(409, "evidence_unavailable")
            yield PracticeDecision(
                fingerprint=sha256(text.encode()).hexdigest() if ids is not None and text else None,
                hand_id=hid, action_index=answer.idx, opener=request.opener,
                action=_ACTIONS[answer.eff], cards=(c1, c2), open_bb=size,
                stack_bb=float(stack), opener_stack_bb=float(other) if other is not None else None,
                effective_stack_bb=float(stack if other is None else min(stack, other)),
                can_raise=answer.has(P_RAISE), played_at=played.isoformat(),
            )


_PAGES = ResultCache("study.practice", capacity=1)


def practice_page(db, request: PracticeRequest, ids: list[str] | None = None):
    version = revision(db)
    if request.queue is not None:
        ids = [d.hand_id for d in request.queue]
    if ids is not None:
        found = list(_candidates(db, request, ids))
        if request.queue is not None:
            keys = {(d.hand_id, d.action_index): d.fingerprint for d in request.queue}
            found = [d for d in found if (d.hand_id, d.action_index) in keys
                     and keys[d.hand_id, d.action_index] in (None, d.fingerprint)]
        total = len(found)
    else:
        # Legacy pagination. Cache only a bounded selection. Interactive
        # training uses a single streaming draw and reopens at most 30 hands.
        def compute():
            records = []
            n = 0
            for n, d in enumerate(_candidates(db, request), 1):
                if n <= 50_000:
                    records.append(d)
            return n, records
        key = version, request.model_dump_json(exclude={"limit", "offset"})
        total, found = _PAGES.get_or_compute(db, key, compute)
    first = min(total, request.offset)
    end = min(total, first + request.limit)
    page = found[first:end] if end <= len(found) else list(islice(_candidates(db, request), first, end))
    return PracticePage(revision=version, total=total, decisions=page)


@router.post("/draw")
def draw(request: DrawRequest) -> DrawResult:
    """Count the whole eligible population once. Reservoir sampling keeps equal inclusion odds."""
    with study_snapshot() as db:
        version = revision(db)
        sample = []
        reasons = Counter()
        total = eligible = 0
        for d in _candidates(db, request):
            total += 1
            reason = exclusion(d, request, request.chart)
            if reason:
                reasons[reason] += 1
                continue
            eligible += 1
            if eligible <= 30:
                sample.append(d)
            else:
                index = randrange(eligible)
                if index < 30:
                    sample[index] = d
        return DrawResult(revision=version, total=total, eligible=eligible, decisions=sample, reasons=reasons)


@router.post("/practice")
def practice(request: PracticeRequest) -> PracticePage:
    """Page through comparable decisions with known hero cards, including folds."""
    with study_snapshot() as db:
        return practice_page(db, request)
