"""Closed expressions over the three mutually exclusive P26 answers.

No identifiers, labels or free text supplied by an extension reach the public
surface. Each valid set of actions has exactly one canonical name.
"""
from dataclasses import dataclass
from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from .contracts import Model

Count = Annotated[int, Field(ge=1, le=30)]
Group = Literal['all', 'opener', 'formation']


@dataclass(frozen=True)
class MetricSpec:
    name: str
    actions: tuple[str, ...]
    group: Group
    definition: str
    exclusions: str

    def public(self) -> dict:
        return dict(metric=self.name, definition=self.definition,
                    exclusions=self.exclusions, unit='percent', version=1)


P26 = 'bb_vs_steal.'
FLOP = 'flop.cbet'
FIELD = 'field.bb_vs_steal.fold'
MOVES = ('fold', 'call', 'reraise')
DENOMINATOR = 'direct BB replies to BTN or SB opens'
EXCLUSIONS = 'Intervening calls or raises end the spot. Covering shoves stay in the denominator.'


def replies(actions: tuple[str, ...]) -> MetricSpec:
    return MetricSpec(P26 + '_or_'.join(actions), actions, 'opener',
                      ' or '.join(actions).capitalize() + ' among ' + DENOMINATOR, EXCLUSIONS)


BUILTINS = {P26 + move: replies((move,)) for move in MOVES}
BUILTINS[FLOP] = MetricSpec(
    FLOP, (), 'formation', 'Flop bets among first opportunities to bet as the single preflop raiser (C01)',
    'Excludes reraised pots, prior flop bets and players without betting rights.')
BUILTINS[FIELD] = MetricSpec(
    FIELD, (), 'all', 'Other players’ folds among ' + DENOMINATOR + ' at the selected tables',
    'Excludes the reporting player as defender. ' + EXCLUSIONS)


class Fixture(Model):
    fold: int = Field(ge=0, le=10000)
    call: int = Field(ge=0, le=10000)
    reraise: int = Field(ge=0, le=10000)
    hits: int = Field(ge=0)
    opps: int = Field(gt=0)


class CustomMetric(Model):
    version: Literal[1]
    numerator: list[Literal['fold', 'call', 'reraise']] = Field(min_length=2, max_length=2)
    denominator: Literal['bb_vs_steal.opportunities']
    unit: Literal['percent']
    fixture: Fixture

    @model_validator(mode='after')
    def verify(self) -> Self:
        counts = self.fixture
        if (len(set(self.numerator)) != 2 or
                counts.hits != sum(getattr(counts, action) for action in self.numerator) or
                counts.opps != counts.fold + counts.call + counts.reraise or
                not 0 < counts.hits < counts.opps):
            raise ValueError('Expected two distinct actions and a nontrivial passing fixture.')
        return self

    def spec(self):
        return replies(tuple(move for move in MOVES if move in self.numerator))


class Drill(Model):
    count: Count
    hide_outcome: Literal[True]
    opener: Literal['BTN', 'SB']


class Template(Model):
    kind: Literal['mimir-study-template']
    version: Literal[1]
    format: Literal['cash_6max']
    metric: Literal['bb_vs_steal.fold', 'bb_vs_steal.call', 'bb_vs_steal.reraise',
                    'flop.cbet', 'field.bb_vs_steal.fold'] | CustomMetric
    group_by: Group
    exercise: Drill | None = None

    def spec(self) -> MetricSpec:
        return BUILTINS[self.metric] if isinstance(self.metric, str) else self.metric.spec()

    @model_validator(mode='after')
    def compatible(self) -> Self:
        if self.group_by != self.spec().group or self.exercise and self.group_by != 'opener':
            raise ValueError('Unsupported breakdown or exercise.')
        return self
