"""Which Reports chains read the stored per-hand facts instead of decoding (PLAN 3.3, 3.5).

`hp_row_facts` (app/h2n/CONTRACT.md "Stored facts") holds, per known-cards player and popup
row, the matcher's code and hit at that row, and the Next / Faced codes after the hit (`nf`);
row `FIRST_ROW` holds them for the player's first preflop decision, whose family, type and
possible types are `hand_players.h2n_first`.

**Fact-backed chains** (`plan`): exactly one spot step, which is
- a `row` step of a quick-filter row (`spots.ROW_SPOTS`: the rows whose hit facts are stored), or
- a hand-start `next preflop <key>` step (a key of the first decision's groups),
plus any plain steps. Their opportunity and case hands are rows of `hand_players` joined to
one stored row (`from_sql`), so `chain._compute` counts them in SQL and the views aggregate
them like plain chains (`split.arrow_groups` in hand order): no per-hand records, no blobs.
`chain._compute` checks first that every candidate row has its facts (`counts`); a chain over
a player without them (opponents, hands whose facts failed) decodes as before.

**Depth-2 prefilter** (`decode_prefilter`): a chain whose first spot step is one of the above
and whose second is a `next` / `faced` step still decodes (the stored facts stop at the first
hit), but only the hands whose stored code of that second step lets the chain match.

**Hand-start `faced` prefilter** (`decode_prefilter`): a chain whose first spot step is `faced
preflop <hand-start key>` still decodes, but only the hands of that row: each hand is in at most
one, stored in `hand_players.h2n_start` for every player.

Pure SQL text: no DuckDB access here.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.h2n.first import start_code_sql
from app.h2n.spot_facts import START_FACED_CODE, START_FACED_SQL
from app.hand_facts import FIRST_ROW, ROW_ID, candidates
from app.reports import spots

# hp_row_facts columns a fact-backed resolution reads, as SQL (alias r).
HIT_HERO = "((r.hit_eh >> 3) = 1)"
HIT_EFF = "(r.hit_eh & 7)"
HIT_STREET = "(r.hit >> 8)"


@dataclass(frozen=True)
class FactPlan:
    """How a fact-backed chain's spot step reads the stored facts.

    `row_id`: the hp_row_facts row joined (alias r). `code`: SQL of the step's OPP | CASE code
    per row (NULL when the facts can't tell: such a chain decodes). `ctx`: the static context
    the stored `nf` codes were computed with (same side and street as the chain's)."""

    kind: str           # "row" | "first"
    key: str            # row key / next key
    row_id: int
    code: str
    ctx: spots.SpotCtx

    @property
    def join(self) -> str:
        return f" JOIN hp_row_facts r ON r.hp_id = hp.id AND r.row_id = {self.row_id}"

    @property
    def opp(self) -> str:
        """Opportunity rows of the step (what `chain.evaluate_spot` keeps)."""
        return f"({self.code}) <> 0 AND r.hit IS NOT NULL"

    @property
    def case(self) -> str:
        return f"(({self.code}) & 2) = 2 AND r.hit IS NOT NULL"


def _first_code(key: str) -> str | None:
    """OPP | CASE code of hand-start Next row `key` from `hand_players.h2n_first`
    (`spots.eval_next` at the hand start = `first.start_code`)."""
    return start_code_sql(key)


def _step_plan(st, first: bool) -> FactPlan | None:
    """The plan of one spot step as the chain's first spot step (None: not fact-backed)."""
    if st.k == "row":
        if st.key not in spots.ROW_SPOTS or st.key not in ROW_ID:
            return None
        return FactPlan("row", st.key, ROW_ID[st.key], "r.code", spots.row_ctx(st.key))
    if st.k == "next" and first and st.street == "preflop":
        code = _first_code(st.a)
        if code is None:
            return None
        return FactPlan("first", st.a, FIRST_ROW, code, spots.next_spot(spots.START, 0, st.a))
    return None


def plan(chain) -> FactPlan | None:
    """The fact plan of a chain with exactly one spot step that has stored facts (module
    docstring), else None."""
    steps = [s for s in chain if s.k in ("row", "line", "next", "faced", "betsize")]
    if len(steps) != 1:
        return None
    return _step_plan(steps[0], True)


def counts_sql(p: FactPlan, from_: str, where: str) -> str:
    """One row (missing, opps, cases) over the player's rows passing `where`: rows that need
    a fact the store doesn't have (no hp_row_facts row where one is needed, no first decision,
    or a fact a view reads is NULL), opportunity rows, case rows."""
    if p.kind == "row":
        missing = "r.hp_id IS NULL"
    else:
        missing = f"hp.h2n_first IS NULL OR (({p.code}) <> 0 AND r.hp_id IS NULL)"
    bad = (f"({p.opp} AND (r.hit_eh IS NULL OR r.size_case IS NULL OR r.size_opp IS NULL)) "
           f"OR ({p.case} AND r.nf IS NULL)")
    return (f"SELECT COUNT(*) FILTER (WHERE {missing} OR {bad}), "
            f"COUNT(*) FILTER (WHERE {p.opp}), COUNT(*) FILTER (WHERE {p.case}) "
            f"{from_} LEFT{p.join} WHERE {where}")


def nf_code(i: int | str) -> str:
    """SQL: the 2-bit stored code of Next / Faced candidate `i` (an int or a column)."""
    return f"((r.nf >> CAST(2 * {i} AS UBIGINT)) & 3)"


def nf_index(ctx: spots.SpotCtx, which: str, street: int, key: str) -> int | None:
    """Index of candidate (street, key) in the `nf` codes stored with context `ctx`."""
    ncand, fcand = candidates(ctx)
    try:
        if which == "next":
            return ncand.index((street, key))
        return len(ncand) + fcand.index((street, key))
    except ValueError:
        return None


def decode_prefilter(chain) -> str:
    """PLAN 3.5: SQL condition (leading " AND ", or "") keeping only the rows where a chain
    [fact-backed first step, next / faced step, ...] can match, from the first step's stored
    facts: its case, and a non-zero (a case, when a later step needs one) stored code of the
    second step. Rows without facts are kept (they decode as before). A chain starting with a
    hand-start `faced` step: the rows of its Faced Next row (module docstring), rows without a
    stored value kept."""
    steps = [s for s in chain if s.k in ("row", "line", "next", "faced", "betsize")]
    if steps and steps[0].k == "faced" and steps[0].street == "preflop" \
            and steps[0].a in START_FACED_CODE:
        return (f" AND (hp.h2n_start IS NULL OR "
                f"{START_FACED_SQL} = {START_FACED_CODE[steps[0].a]})")
    if len(steps) < 2 or steps[1].k not in ("next", "faced"):
        return ""
    p = _step_plan(steps[0], True)
    if p is None:
        return ""
    s2 = steps[1]
    i = nf_index(p.ctx, s2.k, spots.STREET_INDEX[s2.street], s2.a)
    if i is None:
        return ""
    # evaluate_spot: a step must be a case when a later step other than betsize follows it
    need = 2 if any(st.k != "betsize" for st in steps[2:]) else 3
    out = ""
    if p.kind == "first":
        out += f" AND (hp.h2n_first IS NULL OR (({p.code}) & 2) = 2)"
        no_case = ""
    else:
        no_case = "(r.code & 2) = 0 OR r.hit IS NULL OR "
    out += (f" AND hp.id NOT IN (SELECT r.hp_id FROM hp_row_facts r WHERE r.row_id = {p.row_id} "
            f"AND ({no_case}({nf_code(i)} & {need}) = 0))")
    return out


__all__ = ["FactPlan", "plan", "counts_sql", "nf_code", "nf_index", "decode_prefilter",
           "HIT_HERO", "HIT_EFF", "HIT_STREET"]
