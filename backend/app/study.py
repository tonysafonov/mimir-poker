"""One local BB response resolver for the desktop, script and MCP reports.

The stored P26 bits select opportunities, not just hits. Re-evaluate the direct
reply from the annotated sequence to recover its opener and exact decision
index, including for unknown cards. Never return a partial match as evidence.
This uses Mimir's counting rules, not checked against Hand2Note's output.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime
from fractions import Fraction
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app import data_version, study_sample
from app.app_settings import get_app_settings
from app.date_filters import bound_datetime, calendar_sql
from app.db import STAT_VERSION
from app.h2n import steal
from app.h2n.replay import replay
from app.h2n.rows import sql_case, sql_opp
from app.h2n.seqcodec import decode_sequence
from app.h2n.sequence import FOLD, CALL, RAISE, P_RAISE
from app.reports.spot_tree import frequency
from app.session_scope import H_CASH, HP_CASH, hp_cash
from app.stats_engine import ResultCache

Metric = Literal["bb_vs_steal.fold", "bb_vs_steal.call", "bb_vs_steal.reraise"]
Group = Literal["BTN", "SB", "all"]
Period = Literal["A", "B"]
Action = Literal["fold", "call", "reraise"]
_ACTIONS = {FOLD: "fold", CALL: "call", RAISE: "reraise"}
_GROUPS = ("BTN", "SB", "all")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Window(StrictModel):
    date_from: str
    date_to: str

    @field_validator("date_from", "date_to")
    @classmethod
    def calendar_date(cls, value: str) -> str:
        day = date.fromisoformat(value)
        if day.isoformat() != value or day == date.max:
            raise ValueError("Expected YYYY-MM-DD")
        return value

    @model_validator(mode="after")
    def ordered(self):
        if self.date_from > self.date_to:
            raise ValueError("Period start must precede its end")
        return self


class StudyScope(StrictModel):
    workspace_id: int = Field(gt=0, le=2**31 - 1)
    player_id: int = Field(gt=0, le=2**31 - 1)
    site_id: int = Field(gt=0, le=2**31 - 1)
    stakes: str = Field(min_length=1, max_length=100)
    A: Window
    B: Window

    @model_validator(mode="after")
    def ordered(self):
        if self.A.date_to >= self.B.date_from:
            raise ValueError("A and B must be ordered and non-overlapping")
        return self


class CompareRequest(StrictModel):
    scope: StudyScope
    metric: Metric


class DecisionRequest(CompareRequest):
    revision: str = Field(min_length=1, max_length=128)
    key: Group
    period: Period
    sample: Literal["hits", "opps"]
    offset: int = Field(ge=0, default=0)
    limit: int = Field(ge=1, le=500, default=100)


class Decision(StrictModel):
    hand_id: str
    action_index: int
    opener: Literal["BTN", "SB"]
    action: Action
    cards: tuple[str, str] | None
    open_bb: float
    stack_bb: float
    opener_stack_bb: float
    effective_stack_bb: float
    can_raise: bool
    played_at: str


class DecisionPage(StrictModel):
    revision: str
    total: int
    decisions: list[Decision]


class Rate(StrictModel):
    hits: int
    opps: int
    pct: float | None
    ci: list[float] | None
    share_pct: float | None


class Row(StrictModel):
    key: Group
    A: Rate
    B: Rate
    delta_pp: float | None


class Comparison(CompareRequest):
    revision: str
    stat_version: int
    rows: list[Row]
    mix_explains_gap: bool
    predicted_hits: float | None
    warnings: list[str]


class StudyOption(Window):
    player_id: int
    site_id: int
    stakes: str
    username: str
    site_name: str


class Options(StrictModel):
    options: list[StudyOption]
    sample_scope: StudyScope | None


class SampleResult(StrictModel):
    scope: StudyScope
    imported: int


# Require an enabled account, never infer permission from a busy opponent
# (the normal screen can fall back to the most frequent player).
_HERO = """
    EXISTS (
        SELECT 1 FROM hero_accounts a JOIN workspaces w ON w.id = a.workspace_id
        WHERE a.workspace_id = hp.workspace_id AND a.site_id = h.site_id
          AND a.username = p.username AND (a.source = 'manual' OR w.hero_auto_detect)
    )
"""
_HANDS = """
    FROM hands h
    JOIN hand_players hp ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id
    JOIN players p ON p.id = hp.player_id AND p.site_id = h.site_id
"""


def _day_start(db) -> int:
    return int(get_app_settings(db)["day_start_hour"])


def study_options(db, workspace_id: int) -> list[dict]:
    """Eligible hero/stake choices. The date limits describe available data, not a grant."""
    cal = calendar_sql(_day_start(db))
    rows = db.execute(f"""
        SELECT p.id, h.site_id, h.stakes, p.username, s.name,
               CAST(MIN({cal}) AS DATE), CAST(MAX({cal}) AS DATE)
        {_HANDS} JOIN sites s ON s.id = h.site_id
        WHERE h.workspace_id = ? AND {H_CASH} AND {HP_CASH}
          AND h.table_size = 6 AND {_HERO}
        GROUP BY p.id, h.site_id, h.stakes, p.username, s.name
        ORDER BY COUNT(*) DESC, p.id, h.stakes
    """, [workspace_id]).fetchall()
    return [dict(player_id=pid, site_id=site, stakes=stakes, username=name, site_name=room,
                 date_from=first.isoformat(), date_to=last.isoformat())
            for pid, site, stakes, name, room, first, last in rows]


def _bounds(window: Window, hour: int):
    return (bound_datetime("from", window.date_from, hour)[0],
            bound_datetime("to", window.date_to, hour)[0])


def scope_sql(db, scope: StudyScope, period: Period | None = None) -> tuple[str, list]:
    """Bounded cash filter for hands h joined to the hero's hand_players hp.

    A single period never broadens into both. Callers must still check provenance
    for the combined report before restricting a query to any subgroup.
    """
    if period not in (None, "A", "B"):
        raise ValueError("Unknown study period")
    hour = _day_start(db)
    if _bounds(scope.B, hour)[1] > datetime.now():
        raise HTTPException(422, "incomplete_period")
    base = f"""h.workspace_id = ? AND hp.workspace_id = ? AND hp.player_id = ?
               AND h.site_id = ? AND h.stakes = ? AND h.table_size = 6
               AND {H_CASH} AND {HP_CASH}"""
    args = [scope.workspace_id, scope.workspace_id, scope.player_id, scope.site_id, scope.stakes]
    if not db.execute(f"SELECT 1 {_HANDS} WHERE {base} AND {_HERO} LIMIT 1", args).fetchone():
        raise HTTPException(422, "unsupported_scope")
    windows = [getattr(scope, period)] if period else [scope.A, scope.B]
    for window in windows:
        args.extend(_bounds(window, hour))
    dates = " OR ".join("(h.played_at >= ? AND h.played_at < ?)" for _ in windows)
    return f"{base} AND ({dates})", args


def study_sources(db, scope: StudyScope) -> set[str]:
    """Check the *whole* two-window sample, including non-BB and refused hands.

    The only trusted demo is generated in the app. Verify both the ingestion
    path and the exact content, including the hero. Never trust a user-supplied
    room label, hand ID prefix, file name or a restored provenance claim.
    """
    where, params = scope_sql(db, scope)
    sources = {s or "unknown" for s, in db.execute(
        f"SELECT DISTINCT h.import_source {_HANDS} WHERE {where}", params
    ).fetchall()}
    if sources != {"study_sample"}:
        return sources
    if scope.site_id != study_sample.SITE_ID or scope.stakes != study_sample.STAKES:
        return {"unknown"}
    expected = dict(study_sample.sample_hands())
    rows = db.execute(f"""
        SELECT h.id, p.username, h.raw_text {_HANDS} WHERE {where}
        LIMIT {len(expected) + 1}
    """, params).fetchall()
    if (not rows or len(rows) > len(expected)
            or any(name != study_sample.HERO or hid not in expected or expected[hid] != text
                   for hid, name, text in rows)):
        return {"unknown"}
    return sources


def sample_scope(db, workspace_id: int, options: list[dict] | None = None) -> StudyScope | None:
    """Find the built-in example after restarting, without trusting a file label."""
    if options is None:
        options = study_options(db, workspace_id)
    for option in options:
        if (option["site_id"] == study_sample.SITE_ID and option["username"] == study_sample.HERO
                and option["stakes"] == study_sample.STAKES):
            scope = StudyScope(workspace_id=workspace_id, player_id=option["player_id"],
                               site_id=option["site_id"], stakes=option["stakes"],
                               **study_sample.PERIODS)
            if study_sources(db, scope) == {"study_sample"}:
                return scope
    return None


def revision(db) -> str:
    fp = data_version.fingerprint(db)
    if not fp or fp["stat_version"] != f"{STAT_VERSION}/{STAT_VERSION}":
        raise HTTPException(409, "study_changed")
    return fp["version"]


def decision_sequence(blob, raw, site):
    """Old or absent sequence caches can still have a valid original history."""
    try:
        seq = decode_sequence(blob) if blob else None
    except (ValueError, IndexError):
        seq = None
    return seq if seq is not None else replay(raw, site)


def _response(blob, raw, site, name, cases):
    try:
        seq = decision_sequence(blob, raw, site)
        actor = seq.index[name]
        _, hit = steal.evaluate("P26F", seq, actor)
        if hit is None or seq.pos[actor] != "BB":
            raise ValueError("No BB reply")
        acts = seq.streets[0]
        opener, answer = acts[seq.open_idx[0]], acts[hit[1]]
        if tuple(int(answer.eff == a) for a in _ACTIONS) != cases:
            raise ValueError("Stored counts do not match the decision")
        return opener, answer
    except (ValueError, IndexError, KeyError, TypeError, AttributeError, ArithmeticError) as exc:
        raise HTTPException(409, "evidence_unavailable") from exc


def _opportunities(db, scope, period=None):
    where, params = scope_sql(db, scope, period)
    boundary = _bounds(scope.B, _day_start(db))[0]
    # A stored sequence lives on just one seat, not necessarily the hero.
    # Only the selected opportunities need decoding. Missing packed detail
    # records (e.g. folded hands without known cards) do not change this set.
    rows = db.execute(f"""
        SELECT h.id, h.played_at, p.username, hp.card1, hp.card2, hp.stack_bb,
               btn.stack_bb, sb.stack_bb, sq.h2n_seq, h.raw_text,
               {sql_case('P26F')}, {sql_case('P26C')}, {sql_case('P26R')}
        {_HANDS}
        LEFT JOIN hand_players sq ON sq.workspace_id = h.workspace_id AND sq.hand_id = h.id
            AND sq.h2n_seq IS NOT NULL AND {hp_cash('sq')}
        LEFT JOIN hand_players btn ON btn.workspace_id = h.workspace_id AND btn.hand_id = h.id
            AND btn.h2n_pos = 'BTN' AND {hp_cash('btn')}
        LEFT JOIN hand_players sb ON sb.workspace_id = h.workspace_id AND sb.hand_id = h.id
            AND sb.h2n_pos = 'SB' AND {hp_cash('sb')}
        WHERE {where} AND COALESCE(hp.h2n_valid, TRUE) AND hp.h2n_pos = 'BB'
            AND {sql_opp('P26F')} = 1
        ORDER BY h.played_at DESC, h.id
    """, params)
    previous = None
    while batch := rows.fetchmany(512):
        for hid, played, name, c1, c2, stack, btn, sb, blob, text, *cases in batch:
            if previous == hid:
                raise HTTPException(409, "evidence_unavailable")
            previous = hid
            opener, answer = _response(blob, text, scope.site_id, name, tuple(cases))
            other = btn if opener.pos == "BTN" else sb
            if stack is None or other is None:
                raise HTTPException(409, "evidence_unavailable")
            yield ("B" if played >= boundary else "A"), Decision(
                hand_id=hid, action_index=answer.idx, opener=opener.pos,
                action=_ACTIONS[answer.eff], cards=(c1, c2) if c1 and c2 else None,
                open_bb=opener.to_bb, stack_bb=float(stack), opener_stack_bb=float(other),
                effective_stack_bb=float(min(stack, other)), can_raise=answer.has(P_RAISE),
                played_at=played.isoformat(),
            )


# All three action frequencies share all four partitions. Retain only one
# bounded, revision-keyed index in memory. Never cache raw histories or grants.
_INDEX = ResultCache("study.bb", capacity=1)
_MAX_INDEX = 50_000


def _index(db, scope, version):
    def compute():
        counts = Counter()
        by_group = {}
        for n, (period, d) in enumerate(_opportunities(db, scope)):
            if n == _MAX_INDEX:
                by_group = None  # Large studies retain counts only.
            for group in ("all", d.opener):
                for action in ("opps", d.action):
                    key = period, group, action
                    counts[key] += 1
                    if by_group is not None:
                        by_group.setdefault(key, []).append(d)
        if revision(db) != version:
            raise HTTPException(409, "study_changed")
        return counts, by_group
    return _INDEX.get_or_compute(db, (version, scope.model_dump_json()), compute)


def study_counts(db, scope: StudyScope) -> Counter:
    """Read-only counts for a single validated scope and revision."""
    return _index(db, scope, revision(db))[0].copy()


def compare_study(db, scope: StudyScope, metric: Metric) -> dict:
    """Use a single read cursor. The caller owns the transaction and any grant."""
    version = revision(db)
    action = CompareRequest(scope=scope, metric=metric).metric.split(".")[1]
    counts, _ = _index(db, scope, version)

    def cell(period, key):
        n = counts[period, key, "opps"]
        total = counts[period, "all", "opps"]
        return {**frequency(counts[period, key, action], n),
                "share_pct": round(100 * n / total, 4) if total else None}

    rows = []
    for key in _GROUPS:
        a, b = cell("A", key), cell("B", key)
        delta = None
        if a["opps"] and b["opps"]:
            delta = round(100 * (b["hits"] / b["opps"] - a["hits"] / a["opps"]), 4)
        rows.append(dict(key=key, A=a, B=b, delta_pp=delta))

    predicted = None
    explains = False
    warnings = []
    if all(row[p]["opps"] for row in rows[:2] for p in ("A", "B")):
        btn, _, total = rows
        mix_changed = (btn["A"]["opps"] * total["B"]["opps"]
                       != btn["B"]["opps"] * total["A"]["opps"])
        if mix_changed:
            warnings.append("check_opener_mix")
        expected = sum(Fraction(r["A"]["hits"], r["A"]["opps"]) * r["B"]["opps"]
                       for r in rows[:2])
        predicted = round(float(expected), 4)
        unchanged = all(r["A"]["hits"] * r["B"]["opps"] == r["B"]["hits"] * r["A"]["opps"]
                        for r in rows[:2])
        gap = total["A"]["hits"] * total["B"]["opps"] != total["B"]["hits"] * total["A"]["opps"]
        explains = gap and unchanged and expected == total["B"]["hits"]
    if version != revision(db):
        raise HTTPException(409, "study_changed")
    return dict(scope=scope.model_dump(), revision=version, stat_version=STAT_VERSION,
                metric=metric, rows=rows, mix_explains_gap=explains, predicted_hits=predicted,
                warnings=warnings)


def study_decisions(db, request: DecisionRequest) -> DecisionPage:
    if request.revision != revision(db):
        raise HTTPException(409, "study_changed")
    action = request.metric.split(".")[1]
    counts, index = _index(db, request.scope, request.revision)
    key = request.period, request.key, action if request.sample == "hits" else "opps"
    total = counts[key]
    if index is not None:
        page = index.get(key, [])[request.offset:request.offset + request.limit]
    else:
        from itertools import islice
        matches = (d for _, d in _opportunities(db, request.scope, request.period)
                   if request.key in ("all", d.opener)
                   and (request.sample == "opps" or d.action == action))
        page = list(islice(matches, min(total, request.offset), min(total, request.offset + request.limit)))
    if request.revision != revision(db):
        raise HTTPException(409, "study_changed")
    return DecisionPage(revision=request.revision, total=total, decisions=page)
