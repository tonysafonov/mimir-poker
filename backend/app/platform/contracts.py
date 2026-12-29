"""v1 wire types. Regenerate the helper's manifest with python -m app.platform.contracts."""
import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Handle = Annotated[str, Field(pattern=r'^[a-zA-Z0-9_-]{12,40}$')]
Metric = Annotated[str, Field(pattern=r'^[a-z][a-z0-9_.]{1,47}$')]
Group = Literal['all', 'opener', 'formation']
Count = Annotated[int, Field(ge=1, le=30)]


class Model(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Study(Model):
    study: Handle


class Describe(Model):
    study: Handle = Field(default='', validate_default=False)


class Compare(Study):
    metric: Metric
    group_by: Group


class Cell(Study):
    ref: Handle


class Batch(Model):
    studies: list[Handle] = Field(min_length=1, max_length=4)


class Exercise(Cell):
    count: Count


class Scope(Model):
    format: Literal['cash_6max']
    seat: Literal['BB', 'raiser']
    periods: list[Literal['A', 'B']]


class Definition(Model):
    metric: Metric
    version: Literal[1]
    definition: str
    exclusions: str
    unit: Literal['percent']


class Description(Study):
    scope: Scope
    revision: Handle
    stat_version: int
    metrics: list[Metric]
    definitions: list[Definition]
    group_by: list[Group]
    expires_at: int
    demo: bool


class Studies(Model):
    studies: list[Description]


class Rate(Model):
    hits: int
    opps: int
    pct: float | None
    ci: list[float] | None
    share_pct: float | None
    eligible: int
    missing: int


class Row(Model):
    key: Literal['BTN', 'SB', 'IP', 'OOP', 'all']
    ref: Handle
    A: Rate
    B: Rate
    delta_pp: float | None


class Report(Compare):
    scope: Scope
    revision: Handle
    stat_version: int
    definition: str
    interval: Literal['wilson_95_pct']
    rows: list[Row]
    warnings: list[Literal['check_opener_mix', 'mix_explains_gap', 'small_sample']]


class Reports(Model):
    reports: list[Report]


class Explanation(Cell):
    definition: Definition
    row: Row
    interval: Literal['wilson_95_pct']


class Assignment(Model):
    kind: Literal['mimir-assignment']
    version: Literal[1]
    spot: Literal['vs_open']
    position: Literal['BB']
    opener: Literal['BTN', 'SB']
    count: Count
    question: str


class Draft(Cell):
    assignment: Assignment


class Session(Model):
    period: Literal['A', 'B']
    number: int
    hands: int


class Sessions(Study):
    sessions: list[Session]


class Spot(Model):
    saved: bool | None
    metric: Metric
    key: str
    ref: Handle


class Spots(Study):
    spots: list[Spot]


TOOLS = {
    'describe_study': (Describe, Description, 'Describe an approved study. Defaults to the first one.'),
    'list_studies': (Model, Studies, 'List only the studies previewed and approved on this connection.'),
    'compare_stat': (Compare, Report, 'Compare opportunities and cases for two closed periods. Rates are percentages.'),
    'explain_cell': (Cell, Explanation, 'Explain a row and its uncertainty. The reference opens only inside Mimir.'),
    'compare_breakdowns': (Batch, Reports, 'Read the complete approved breakdowns for up to four studies.'),
    'list_sessions': (Study, Sessions, 'List closed demo sessions by period and ordinal. Personal studies have no session breakdown.'),
    'list_spots': (Study, Spots, 'List approved spots, local references and optionally matching saved definitions.'),
    'prepare_exercise': (Exercise, Draft, 'Draft a BB exercise for a BTN or SB row. Only the player can save it.'),
}


def schema(model):
    result = model.model_json_schema()
    if model is Describe:
        # Absence selects the first study. The empty string is not a public handle.
        result['properties']['study'].pop('default')
    return result


def manifest():
    return [
        dict(name=name, description=description, inputSchema=schema(params),
             outputSchema=schema(result), annotations={'readOnlyHint': True, 'openWorldHint': False})
        for name, (params, result, description) in TOOLS.items()
    ]


if __name__ == '__main__':
    Path(__file__).with_name('tools.json').write_text(json.dumps(manifest(), indent=2) + '\n')
