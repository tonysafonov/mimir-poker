"""Worth a look: four groups of the target's own hands, each with numbers and never a verdict
(docs/specs/FIELD.md §11; contract frontend/src/lib/opponents/types.ts `AuditKey`, `AUDIT_KEYS`,
`AuditRow`, `AuditCard`, `AuditsResponse`, `Frequency`, `Band`).

    GET /api/field/audits             -> AuditsResponse   (app/api/field_more.py)
    GET /api/field/audits/checkback   -> AuditCard        (app/api/field_more.py)

Every card reads the target's hands of the filter: the hands the Stats tab's General screen
counts for the same request (`field_cohorts.target_hands_sql`'s WHERE), H2N-valid rows of the
target's session type (`Target.hp_scope`).

GET /api/field/audits returns three cards in `AUDIT_KEYS` order without the check-back card, each
one SQL pass over stored columns (no decode, no heavy slot):

- `river_nothing_bets_vs_fish` (cash only): the target's river bets (`hp_bets` street 3, kind 1)
  whose row's `hvm_river` has a bit of the four river "nothing" categories (any board, the test
  the `hv` step makes) where at least one of the players still to answer the bet (its responders
  and those who answer a later raise of the street, `field_cohorts.to_answer_sql`) is in the
  `fish` cohort (app/field_cohorts.py: the player's class, app/player_markers.py; players left out of
  the field, such as a second hero account, never count). Rows per size bucket
  (`POST_SIZE_BUCKETS`); share = the bet won the pot at once (`outcome = 0`) over the bets
  without `allin_behind` (a bet with another player all-in never wins it at once: neither a hit
  nor an opportunity, card totals included; its hands and won bb still count); `required` = the
  10th-90th percentile band of `required` x 100 over the same bets (null on `no_room`, which mixes short bets of every size). `open_hands`
  (card and rows with steps): every such river bet, whoever was still to answer it, which is what
  the steps open (one river bet a hand, so bets are hands). In tournaments: `available = false`,
  `reason = 'tournament'` (the classification reads cash hands only, §3.3).
- `river_calls_by_size`: the target's calls of river bets (`hp_bet_answers` of the target, street
  3, `answer = 1`, the bet's `kind` 1), by the faced class of the bet's stored `ratio` (the Bet
  Sizing call classes); share = won at
  showdown; `required` = the band of ratio / (1 + 2 x ratio) x 100 (the share of showdowns a call
  of that size needs to break even).
- `folds_to_delayed`: rows N02 (in position) and N04 (out of position) of the target's stored
  General bits (`app.h2n.rows.sql_opp` / `sql_case`): hands = opportunities, share = folds. The
  named opportunity step opens all replies to that same aggressor.

GET /api/field/audits/checkback returns `river_checkback_top_pair` on its own (§11.3): the
Reports chain [the filter's matrix steps, an `hv` step on the river's top pair or better, the line
`river: V:X > H:X[ipl]`] resolved for the target with the code POST /api/reports/spot uses
(`app.reports.chain.resolve`). Its line step decodes sequences: the chain code takes the heavy
slot where it decodes, so the resolve is never wrapped here. Share = won at showdown
(`is_winner` over the case rows that went to showdown).

Every row: `hands` (the target's decisions, one per hand), `won_bb` (his summed won bb over those
hands), `bb_per_hand` and its interval (1.96 x sample SD / sqrt(n), from 2 hands), the share with
its Wilson 95% interval (`spot_tree.frequency`). `unstored` (§7): the target's valid rows of the
filter whose bet facts are not filled in yet (`h2n_bets IS NULL`), not counted by the bet cards.

Every card carries its totals (`share`, `won_bb`, `bb_per_hand`, `bb_per_hand_ci`) pooled per
hand over all its rows in the same SQL pass (a grouping set; for the delayed card the hands in
either row), never averaged from the rows; the rows hold disjoint hands, so the card's `hands`
is their sample.

Open counts (`open_hands`, card and rows with steps; null without steps): the target's hands the
steps open in Hands / Results. Where the steps open exactly the counted hands it is the count
(`folds_to_delayed`, the check-back card); the fish card's are its every-bet counts above; the
calls card's resolve the steps (`chain_hands`, the filter's matrix steps + the card's or row's
steps, as POST /api/reports/spot), since a stored ratio near a boundary can round differently
from replay (§11.1). That resolve decodes: the chain code takes the heavy slot itself.

Step labels (`Step.label`): every `hv` and `line` step carries plain words (`hv_step`,
`LINE_LABELS`), so the filter pills never show notation or keys (§2.6).

Hand2Note has no such cards. Not checked against Hand2Note: chosen: the four cards' definitions,
the river "nothing" categories, the fish cohort of a bet (at least one player still to answer
it), a call's needed share ratio / (1 + 2 x ratio), and a call's or a check-back's result as won
at showdown (FIELD.md §16.2). The faced classes are the Bet Sizing call buckets
(`popup_records._BUCKETS`), N02 / N04 count what the General rows count.
"""

from __future__ import annotations

import json
import math
import threading
from collections import OrderedDict
from typing import Literal

from pydantic import BaseModel

from app import data_generation
from app.bet_facts import NO_ROOM, bucket_id
from app.player_markers import ClassRules, get_rules, marker_counter, rules_hash
from app.field_bets import betsize_step, showdown_line_step
from app.field_cohorts import (
    cohort_sql,
    excluded_ids,
    hero_ids,
    ids_sql,
    target_hands_sql,
    to_answer_sql,
)
from app.h2n.rows import sql_case, sql_opp
from app.hand_value import STREET_CATEGORIES, category_bit
from app.popup_records import CALL, _BUCKET_BY_ID, buckets_for
from app.reports.chain import case_row_filter, hv_index, parse_chain, resolve
from app.reports.spot_tree import frequency
from app.targets import Target

AuditKey = Literal["river_nothing_bets_vs_fish", "river_checkback_top_pair",
                   "river_calls_by_size", "folds_to_delayed"]
# Display order of the four cards (types.ts AUDIT_KEYS)
AUDIT_KEYS: tuple[str, ...] = ("river_nothing_bets_vs_fish", "river_checkback_top_pair",
                               "river_calls_by_size", "folds_to_delayed")
# The cards GET /api/field/audits returns: AUDIT_KEYS without the check-back card (§11.3)
SQL_CARDS: tuple[str, ...] = tuple(k for k in AUDIT_KEYS if k != "river_checkback_top_pair")

# Percentiles of a needed band (FIELD.md §16.1 `REQUIRED_BAND`, the same pair the response grid's
# needed fold share uses). Not checked against Hand2Note: chosen.
REQUIRED_BAND: tuple[float, float] = (0.10, 0.90)
# 95% normal interval of a mean per hand (§16.1)
_Z = 1.96

# Select the same groups the Field shows for that street.
NOTHING_RIVER = tuple(c.key for c in STREET_CATEGORIES["river"] if c.group == "nothing")
TOP_PAIR_PLUS_RIVER = tuple(c.key for c in STREET_CATEGORIES["river"]
                            if c.group in ("top_pair", "two_pair_plus"))


def hv_bits(street: str, cats) -> int:
    """The `hvm_<street>` bits of hand-value category keys: the mask the `hv` step tests
    (app.reports.chain: `category_bit(hv_index(street, key))`)."""
    mask = 0
    for c in cats:
        mask |= category_bit(hv_index(street, c))
    return mask


NOTHING_MASK = hv_bits("river", NOTHING_RIVER)

# Postflop bet buckets in the contract's order (types.ts POST_SIZE_BUCKETS): stored bucket codes
# (popup_records._BUCKETS bits 0-5, then no_room)
POST_BUCKET_CODES: tuple[int, ...] = (5, 4, 3, 2, 1, 0, NO_ROOM)

# The faced-bet classes of the Bet Sizing call buckets (popup_records._BUCKETS), smallest first
CALL_CLASSES = tuple(b.id for b in buckets_for(False, (CALL,)))


def hv_step(street: str, cats) -> dict:
    """An `hv` step labelled with the categories' names, joined as the Reports' hand-value split
    labels its rows ("Missed draw, Ace high"): the filter pill never shows the keys (§2.6)."""
    names = [STREET_CATEGORIES[street][hv_index(street, c)].label for c in cats]
    return {"k": "hv", "street": street, "cats": list(cats), "label": ", ".join(names)}


# Chip labels of the cards' line steps (contract `Step.label`, §2.6 "Pill labels"): plain words for
# what the line selects, never its notation. Not checked against Hand2Note: chosen.
LINE_LABELS: dict[str, str] = {
    "river: H:B": "River bet",
    "river: V:X > H:X[ipl]": "River checked behind",
}


def line_step(dsl: str, label: str | None = None) -> dict:
    return {"k": "line", "dsl": dsl, "label": label or LINE_LABELS[dsl]}


# Steps of the cards (§11.1)
NOTHING_STEPS: list[dict] = [hv_step("river", NOTHING_RIVER), line_step("river: H:B")]
# As in the showdown table, earlier callers can intervene but a raise changes the price.
CALLS_STEPS: list[dict] = [showdown_line_step("river", "b")]
CHECKBACK_STEPS: list[dict] = [hv_step("river", TOP_PAIR_PLUS_RIVER),
                               line_step("river: V:X > H:X[ipl]")]


def faced_line(row: str) -> str:
    """Ask the replay engine for all responses, including calls and raises."""
    if row not in ("N02", "N04"):
        raise ValueError(f"not a delayed bet row: {row}")
    return f"opportunity:{row}"


DELAYED_ROWS = (
    ("ip", "N02", [line_step(faced_line("N02"), "Faced a delayed c-bet on the turn, in position")]),
    ("oop", "N04", [line_step(faced_line("N04"), "Faced a delayed c-bet on the turn")]),
)

# The lines the cards' steps carry must be lines the matcher reads (a 422 later otherwise)
parse_chain(json.dumps(NOTHING_STEPS + CALLS_STEPS + CHECKBACK_STEPS
                       + [st for row in DELAYED_ROWS for st in row[2]]))


# ── models (types.ts) ───────────────────────────────────────────────────────────────────────


class Frequency(BaseModel):
    hits: int
    opps: int
    pct: float | None
    ci: tuple[float, float] | None


class AuditRow(BaseModel):
    key: str
    hands: int
    share: Frequency | None
    won_bb: float | None
    bb_per_hand: float | None
    bb_per_hand_ci: tuple[float, float] | None
    required: tuple[float, float] | None
    steps: list[dict] | None
    # The target's hands the row's steps open (the click-through's count, §11.1 "Open counts");
    # None when `steps` is None
    open_hands: int | None = None


class AuditCard(BaseModel):
    key: AuditKey
    available: bool
    reason: Literal["tournament"] | None
    # The card's hands: the rows' hands added up. The rows hold disjoint hands (each hand in at
    # most one row), so this is also the sample of the totals below
    hands: int
    rows: list[AuditRow]
    steps: list[dict] | None
    # As AuditRow.open_hands, for the card's steps; None when `steps` is None
    open_hands: int | None = None
    # Card totals over every row's hands (§11.1 "Card totals"): the share, won bb, bb per hand
    # and its 95% interval, pooled per hand (not averaged over rows); None without hands
    share: Frequency | None = None
    won_bb: float | None = None
    bb_per_hand: float | None = None
    bb_per_hand_ci: tuple[float, float] | None = None


class AuditsResponse(BaseModel):
    session_type: str
    hands: int
    cards: list[AuditCard]
    unstored: int


# ── pieces ──────────────────────────────────────────────────────────────────────────────────


def freq(hits, opps) -> Frequency | None:
    """A frequency with its Wilson 95% interval in percent; None without opportunities."""
    opps = int(opps or 0)
    if opps <= 0:
        return None
    return Frequency(**frequency(int(hits or 0), opps))


def _band(qs) -> tuple[float, float] | None:
    """A [lo, hi] percentile pair (0-1 shares) as a percent band; None when absent."""
    if qs is None or len(qs) != 2 or qs[0] is None or qs[1] is None:
        return None
    return (round(float(qs[0]) * 100.0, 2), round(float(qs[1]) * 100.0, 2))


def money(n: int, won, sd) -> tuple[float | None, float | None, tuple[float, float] | None]:
    """(won_bb, bb_per_hand, its 95% interval) of `n` hands: the interval is 1.96 x the sample SD
    of won bb per hand / sqrt(n), from 2 hands."""
    if n <= 0:
        return None, None, None
    won = float(won or 0.0)
    mean = won / n
    ci = None
    if n >= 2 and sd is not None and not math.isnan(float(sd)):
        half = _Z * float(sd) / math.sqrt(n)
        ci = (round(mean - half, 4), round(mean + half, 4))
    return round(won, 4), round(mean, 4), ci


def audit_row(key: str, n, hits, opps, won, sd, required, steps,
              open_hands: int | None = None) -> AuditRow:
    n = int(n or 0)
    won_bb, per_hand, ci = money(n, won, sd)
    return AuditRow(key=key, hands=n, share=freq(hits, opps), won_bb=won_bb,
                    bb_per_hand=per_hand, bb_per_hand_ci=ci,
                    required=required if n else None, steps=steps,
                    open_hands=None if steps is None else open_hands)


def audit_card(key: str, rows: list[AuditRow], steps: list[dict] | None, n, hits, won, sd,
               open_hands: int | None = None, opps=None) -> AuditCard:
    """An available card with its totals: `n` hands pooled over every row, `hits` of the share's
    `opps` opportunities (default: every one of the `n` hands), their summed won bb and its
    sample SD per hand. The rows hold disjoint hands, so `n` is the rows' hands added up (the
    card's `hands`)."""
    n = int(n or 0)
    won_bb, per_hand, ci = money(n, won, sd)
    return AuditCard(key=key, available=True, reason=None, hands=sum(r.hands for r in rows),
                     rows=rows, steps=steps, open_hands=None if steps is None else open_hands,
                     share=freq(hits, n if opps is None else opps), won_bb=won_bb,
                     bb_per_hand=per_hand, bb_per_hand_ci=ci)


def chain_hands(db, target: Target, workspace_id: int, filter_steps: list[dict] | None,
                steps: list[dict]) -> int:
    """The target's hands the Reports chain [the filter's matrix steps, `steps`] opens: what
    POST /api/reports/spot counts and the Hands tab lists for the same chain (`resolve`, which
    takes the heavy slot itself where it decodes; never wrapped here)."""
    chain = parse_chain(json.dumps([*(filter_steps or []), *steps]))
    return int(resolve(db, workspace_id, target, chain, session=target.session).n_cases)


def target_rows_sql(target: Target, workspace_id: int, fsql: str, fparams: list,
                    cols: str) -> tuple[str, list]:
    """(SQL, params) selecting `cols` over the target's rows of the filter (alias `hp`): the WHERE of `field_cohorts.target_hands_sql` (General's for the target: H2N-valid rows of
    the session type) with another select list. `hp` is the target's row; `hands h` is joined
    when the filter reads it."""
    sql, params = target_hands_sql(target, workspace_id, fsql, fparams)
    head = "SELECT hp.hand_id "
    if not sql.startswith(head):     # pragma: no cover - field_cohorts changed its SQL
        raise RuntimeError("field_cohorts.target_hands_sql no longer starts with " + head)
    return f"SELECT {cols} " + sql[len(head):], params


def faced_class_sql(ratio: str) -> str:
    """SQL CASE: the Bet Sizing call class (`CALL_CLASSES`) of a faced bet's size in pots, by the
    same ranges as Bet Sizing. NULL without a ratio."""
    arms = []
    for key in CALL_CLASSES:
        b = _BUCKET_BY_ID[key]
        arms.append(f"WHEN {b.stored_range.sql(ratio)} THEN '{key}'")
    return f"(CASE WHEN {ratio} IS NULL THEN NULL {' '.join(arms)} ELSE NULL END)"


def _quantiles(expr: str) -> str:
    lo, hi = REQUIRED_BAND
    return f"quantile_cont({expr}, [{lo!r}, {hi!r}])"


# ── the three SQL cards ─────────────────────────────────────────────────────────────────────


def _counts(db, target: Target, workspace_id: int, fsql: str, fparams: list) -> dict:
    """One pass over the target's rows: hands, unstored bet facts, the delayed c-bet rows and
    their pooled totals (a hand in either row once)."""
    cols = ["COUNT(*)", "COUNT(*) FILTER (WHERE hp.h2n_bets IS NULL)"]
    won = "CAST(hp.won_bb AS DOUBLE)"
    opps, cases = [], []
    for _key, row, _steps in DELAYED_ROWS:
        opp = f"(CASE WHEN {sql_opp(row)} = 1 THEN 1 ELSE 0 END)"
        case = sql_case(row)
        opps.append(opp)
        cases.append(f"({opp} * {case})")
        cols += [f"COALESCE(SUM({opp}), 0)", f"COALESCE(SUM({opp} * {case}), 0)",
                 f"SUM({won}) FILTER (WHERE {opp} = 1)",
                 f"stddev_samp({won}) FILTER (WHERE {opp} = 1)"]
    anyopp = "(" + " OR ".join(f"{o} = 1" for o in opps) + ")"
    anycase = "(" + " OR ".join(f"{c} = 1" for c in cases) + ")"
    cols += [f"COUNT(*) FILTER (WHERE {anyopp})", f"COUNT(*) FILTER (WHERE {anycase})",
             f"SUM({won}) FILTER (WHERE {anyopp})", f"stddev_samp({won}) FILTER (WHERE {anyopp})"]
    sql, params = target_rows_sql(target, workspace_id, fsql, fparams, ", ".join(cols))
    r = db.execute(sql, params).fetchone()
    out = {"hands": int(r[0]), "unstored": int(r[1]), "delayed": {}}
    for i, (key, *_rest) in enumerate(DELAYED_ROWS):
        out["delayed"][key] = r[2 + 4 * i: 6 + 4 * i]
    out["delayed_total"] = r[2 + 4 * len(DELAYED_ROWS):]
    return out


def _nothing_card(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                  rules: ClassRules) -> AuditCard:
    key = "river_nothing_bets_vs_fish"
    if target.is_tournament:
        # the fish cohort reads the classification, which reads cash hands only (§3.3)
        return AuditCard(key=key, available=False, reason="tournament", hands=0, rows=[],
                         steps=None)
    ws = int(workspace_id)
    excl = ids_sql(excluded_ids(db, ws, target))
    # Not checked against Hand2Note: chosen: a bet is "answered by a fish" when at least one of
    # the players still to answer it (its responders and those who answer a later raise of the
    # street, `to_answer_sql`: the same set however the bet was answered) is in the fish cohort
    # (§11.1). A bet made with another player all-in
    # (`allin_behind`) never won the pot at once: neither a hit nor an opportunity of the share,
    # nor in the needed band (its pot includes what the all-in player contests); its hand and
    # won bb still count. Not checked against Hand2Note: chosen.
    fish = cohort_sql("fish", "ar.player_id", ws, rules)
    fish_to_answer = to_answer_sql(ws, "tr.hand_id", "b.hp_id", "b.street", "b.idx",
                                   f"ar.player_id NOT IN ({excl}) AND {fish}")
    tr, params = target_rows_sql(target, workspace_id, fsql, fparams,
                                 "hp.id, hp.hand_id, CAST(hp.won_bb AS DOUBLE) AS won, "
                                 "hp.hvm_river")
    need = "CASE WHEN fish AND NOT allin_behind THEN CAST(required AS DOUBLE) END"
    # Every river nothing bet is read once: the counted ones (a fish still to answer) for the
    # figures, all of them for `open_hands`, which is what the card's and rows' steps open
    # (§11.1). A player makes at most one river bet (`kind` 1) a hand, so bets are hands. The
    # empty grouping set is the card's totals.
    sql = f"""
        WITH tr AS ({tr}),
        nb AS (
            SELECT b.bucket, b.outcome, b.allin_behind, b.required, tr.won,
                   {fish_to_answer} AS fish
            FROM tr JOIN hp_bets b ON b.workspace_id = {ws} AND b.hp_id = tr.id
            WHERE b.street = 3 AND b.kind = 1
              AND (COALESCE(tr.hvm_river, 0) & {NOTHING_MASK}) <> 0)
        SELECT bucket, COUNT(*) FILTER (WHERE fish),
               COUNT(*) FILTER (WHERE fish AND outcome = 0 AND NOT allin_behind),
               SUM(won) FILTER (WHERE fish), stddev_samp(won) FILTER (WHERE fish),
               {_quantiles(need)}, COUNT(*), GROUPING(bucket),
               COUNT(*) FILTER (WHERE fish AND NOT allin_behind)
        FROM nb GROUP BY GROUPING SETS ((bucket), ())"""
    by: dict = {}
    total = None
    for r in db.execute(sql, params).fetchall():
        if r[7]:
            total = r
        else:
            by[int(r[0])] = r
    rows = []
    for code in POST_BUCKET_CODES:
        bid = bucket_id(code)
        r = by.get(code)
        # No step selects no_room's bets (FIELD.md §6.2, §11.1)
        steps = (None if code == NO_ROOM
                 else [*NOTHING_STEPS, betsize_step(bid)])
        if r is None:
            rows.append(audit_row(bid, 0, 0, 0, None, None, None, steps, open_hands=0))
            continue
        required = None if code == NO_ROOM else _band(r[5])
        # the share's opportunities are the bets without an all-in player behind (r[8])
        rows.append(audit_row(bid, r[1], r[2], r[8], r[3], r[4], required, steps,
                              open_hands=int(r[6])))
    t = total if total is not None and int(total[6] or 0) > 0 else (None, 0, 0, None, None,
                                                                     None, 0, 1, 0)
    return audit_card(key, rows, list(NOTHING_STEPS), t[1], t[2], t[3], t[4],
                      open_hands=int(t[6] or 0), opps=t[8])


def _calls_card(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                filter_steps: list[dict] | None) -> AuditCard:
    ws = int(workspace_id)
    tr, params = target_rows_sql(
        target, workspace_id, fsql, fparams,
        "hp.id, CAST(hp.won_bb AS DOUBLE) AS won, "
        "COALESCE(hp.is_winner, FALSE) AND COALESCE(hp.went_to_showdown, FALSE) AS won_sd")
    # Not checked against Hand2Note: chosen: a call's result is won at showdown (`is_winner` with
    # `went_to_showdown`), over every call of the row; its needed share is ratio / (1 + 2 x ratio)
    # of the showdowns (the caller risks `ratio` pots to win 1 + ratio). The empty grouping set
    # is the card's totals.
    ratio = "CAST(a.ratio AS DOUBLE)"
    cls = faced_class_sql(ratio)
    sql = f"""
        WITH tr AS ({tr}),
        c AS (
            SELECT {cls} AS cls, tr.won, tr.won_sd, {ratio} / (1 + 2 * {ratio}) AS need
            FROM tr
            JOIN hp_bet_answers a ON a.workspace_id = {ws} AND a.hp_id = tr.id
            JOIN hp_bets b ON b.workspace_id = {ws} AND b.hp_id = a.bet_hp_id
                AND b.street = a.street AND b.idx = a.idx
            WHERE a.street = 3 AND a.answer = 1 AND b.kind = 1)
        SELECT cls, COUNT(*), COUNT(*) FILTER (WHERE won_sd), SUM(won), stddev_samp(won),
               {_quantiles('need')}, GROUPING(cls)
        FROM c WHERE cls IS NOT NULL GROUP BY GROUPING SETS ((cls), ())"""
    by: dict = {}
    total = (None, 0, 0, None, None, None, 1)
    for r in db.execute(sql, params).fetchall():
        if r[6]:
            total = r
        else:
            by[r[0]] = r

    # The card uses stored ratios. Resolve the exact amounts for the opened hands (§11.1).
    def opens(steps: list[dict]) -> int:
        return chain_hands(db, target, workspace_id, filter_steps, steps)

    rows = []
    for key in CALL_CLASSES:
        steps = [*CALLS_STEPS, betsize_step(key)]
        r = by.get(key)
        n_open = opens(steps)
        if r is None:
            rows.append(audit_row(key, 0, 0, 0, None, None, None, steps, open_hands=n_open))
        else:
            rows.append(audit_row(key, r[1], r[2], r[1], r[3], r[4], _band(r[5]), steps,
                                  open_hands=n_open))
    card_steps = list(CALLS_STEPS)
    return audit_card("river_calls_by_size", rows, card_steps, total[1], total[2], total[3],
                      total[4], open_hands=opens(card_steps))


def _delayed_card(counts: dict) -> AuditCard:
    rows = []
    for key, _row, steps in DELAYED_ROWS:
        opps, folds, won, sd = counts["delayed"][key]
        # The widened lines open the opportunities the stored rows count (§11.1; the 20k
        # fixture and the owner's database agree hand for hand), so the open count is `opps`
        rows.append(audit_row(key, opps, folds, opps, won, sd, None, [dict(st) for st in steps],
                              open_hands=int(opps or 0)))
    n, folds, won, sd = counts["delayed_total"]
    return audit_card("folds_to_delayed", rows, None, n, folds, won, sd)


def compute_audits(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                   rules: ClassRules | None = None,
                   steps: list[dict] | None = None) -> AuditsResponse:
    """The three SQL cards (AUDIT_KEYS order without the check-back card) of the target's hands
    of the filter. `steps`: the filter's matrix steps (`general_filters.resolve_filters`), which
    the calls card's open counts resolve with its own steps (the chain code takes the heavy slot
    where it decodes); everything else is SQL with no slot."""
    if rules is None:
        rules = get_rules(db)
    fish = _nothing_card(db, target, workspace_id, fsql, fparams, rules)
    return _assemble(target, _classless_part(db, target, workspace_id, fsql, fparams, steps),
                     fish)


class _Classless(BaseModel):
    """The part of GET /api/field/audits that reads no player class: the target's hand counts,
    the calls card and the delayed card (cached without the class extras, §17.2)."""
    hands: int
    unstored: int
    calls: AuditCard
    delayed: AuditCard


def _classless_part(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                    steps: list[dict] | None) -> _Classless:
    counts = _counts(db, target, workspace_id, fsql, fparams)
    return _Classless(hands=counts["hands"], unstored=counts["unstored"],
                      calls=_calls_card(db, target, workspace_id, fsql, fparams, steps),
                      delayed=_delayed_card(counts))


def _assemble(target: Target, part: _Classless, fish: AuditCard) -> AuditsResponse:
    cards = {"river_nothing_bets_vs_fish": fish, "river_calls_by_size": part.calls,
             "folds_to_delayed": part.delayed}
    return AuditsResponse(session_type=target.session, hands=part.hands,
                          cards=[cards[k] for k in SQL_CARDS], unstored=part.unstored)


def empty_audits(session: str) -> AuditsResponse:
    """No target (no hero yet, an alias without players here): every card with no hands."""
    tournament = session != "cash"
    cards = []
    for key in SQL_CARDS:
        if key == "river_nothing_bets_vs_fish" and tournament:
            cards.append(AuditCard(key=key, available=False, reason="tournament", hands=0,
                                   rows=[], steps=None))
        else:
            cards.append(AuditCard(key=key, available=True, reason=None, hands=0, rows=[],
                                   steps=None))
    return AuditsResponse(session_type=session, hands=0, cards=cards, unstored=0)


# ── the check-back card (§11.3) ─────────────────────────────────────────────────────────────


def checkback_chain(steps: list[dict]) -> list:
    """The card's Reports chain: the filter's matrix steps, then the hv and line steps."""
    return parse_chain(json.dumps([*steps, *CHECKBACK_STEPS]))


def compute_checkback(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                      steps: list[dict] | None = None) -> AuditCard:
    """`river_checkback_top_pair`: the hands of `checkback_chain(steps)` resolved for the target
    as POST /api/reports/spot resolves them (`steps`: the filter's matrix steps, as
    `general_filters.resolve_filters` returns them). The resolve takes the heavy slot itself where
    it decodes; this function takes none. `fsql` / `fparams` are not read: the chain carries the
    filter (they only key the cache)."""
    chain = checkback_chain(list(steps or []))
    res = resolve(db, workspace_id, target, chain, session=target.session)
    card_steps = list(CHECKBACK_STEPS)
    if not res.n_cases:
        row = audit_row("all", 0, 0, 0, None, None, None, card_steps, open_hands=0)
        return audit_card("river_checkback_top_pair", [row], card_steps, 0, 0, None, None,
                          open_hands=0)
    pred, pparams = case_row_filter(db, res, "hp.hand_id")
    won = "CAST(hp.won_bb AS DOUBLE)"
    sd = "COALESCE(hp.went_to_showdown, FALSE)"
    sql = (f"SELECT COUNT(*), COUNT(*) FILTER (WHERE {sd}), "
           f"COUNT(*) FILTER (WHERE {sd} AND COALESCE(hp.is_winner, FALSE)), "
           f"SUM({won}), stddev_samp({won}) "
           f"FROM hand_players hp WHERE hp.workspace_id = ? AND {target.pred('hp.player_id')} "
           f"AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE) AND {pred}")
    n, opps, hits, won_sum, won_sd = db.execute(
        sql, [int(workspace_id), target.param, *pparams]).fetchone()
    # Not checked against Hand2Note: chosen: the share is won at showdown over the hands that
    # went to showdown (a check-behind on the river is the last action: they all should)
    # The card's steps are the chain: they open exactly its hands (`n_cases`). One row: the
    # card's totals are the row's, the share over the showdowns as the row's.
    row = audit_row("all", n, hits, opps, won_sum, won_sd, None, card_steps,
                    open_hands=int(res.n_cases))
    card = audit_card("river_checkback_top_pair", [row], card_steps, n, hits, won_sum, won_sd,
                      open_hands=int(res.n_cases))
    card.share = row.share
    return card


def empty_checkback() -> AuditCard:
    steps = list(CHECKBACK_STEPS)
    return audit_card("river_checkback_top_pair",
                      [audit_row("all", 0, 0, 0, None, None, None, steps, open_hands=0)],
                      steps, 0, 0, None, None, open_hands=0)


# ── caches (§17.2) ──────────────────────────────────────────────────────────────────────────

# Finished parts per (workspace, target, session, filter SQL + params, filter steps, day start
# hour, hero ids): a few KB each, so a count bound is enough; cleared on every data change (a
# classification pass and the bet facts fill included), not stored when the data moved
# meanwhile. Only the fish card reads player classes, so only its key adds the class rules'
# hash and the manual class counter (`field_cohorts.cache_extras`): a Fish / Reg edit, which
# bumps no data generation, recomputes it alone, not the calls card's and the check-back card's
# chain resolves.
_CACHE_SIZE = 32
_CHECKBACK_CACHE_SIZE = 16
_cache: OrderedDict[tuple, _Classless] = OrderedDict()
_fish_cache: OrderedDict[tuple, AuditCard] = OrderedDict()
_checkback_cache: OrderedDict[tuple, AuditCard] = OrderedDict()
_lock = threading.Lock()


@data_generation.on_bump
def clear_cache() -> None:
    with _lock:
        _cache.clear()
        _fish_cache.clear()
        _checkback_cache.clear()


def param_key(fparams: list) -> tuple:
    """Filter params as part of a cache key (a list param as a tuple)."""
    return tuple(tuple(p) if isinstance(p, list) else p for p in fparams)


def _cached(cache: OrderedDict, size: int, key: tuple, compute):
    with _lock:
        hit = cache.get(key)
        if hit is not None:
            cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out = compute()
    with _lock:
        if data_generation.current() == gen:     # no data change while computing
            cache[key] = out
            cache.move_to_end(key)
            while len(cache) > size:
                cache.popitem(last=False)
    return out


def _request_key(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                 steps: list[dict] | None) -> tuple:
    """The class-free cache key of a request (see the caches' comment above)."""
    from app.app_settings import get_app_settings
    day_start = int(get_app_settings(db)["day_start_hour"])
    return (workspace_id, target.ids, target.session, fsql, param_key(fparams),
            json.dumps(steps or [], sort_keys=True, default=str), day_start,
            hero_ids(db, workspace_id))


def cached_audits(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                  steps: list[dict] | None = None) -> AuditsResponse:
    """`steps`: the filter's matrix steps (the calls card's open counts resolve them)."""
    base = _request_key(db, target, workspace_id, fsql, fparams, steps)
    rules = get_rules(db)
    fish = _cached(_fish_cache, _CACHE_SIZE,
                   (*base, rules_hash(rules), marker_counter()),
                   lambda: _nothing_card(db, target, workspace_id, fsql, fparams, rules))
    part = _cached(_cache, _CACHE_SIZE, base,
                   lambda: _classless_part(db, target, workspace_id, fsql, fparams, steps))
    return _assemble(target, part, fish)


def cached_checkback(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                     steps: list[dict] | None) -> AuditCard:
    """The check-back card reads no class: keyed without the class extras."""
    key = _request_key(db, target, workspace_id, fsql, fparams, steps)
    return _cached(_checkback_cache, _CHECKBACK_CACHE_SIZE, key,
                   lambda: compute_checkback(db, target, workspace_id, fsql, fparams, steps))


__all__ = [
    "AUDIT_KEYS", "SQL_CARDS", "REQUIRED_BAND", "NOTHING_RIVER", "TOP_PAIR_PLUS_RIVER",
    "NOTHING_MASK", "POST_BUCKET_CODES", "CALL_CLASSES", "NOTHING_STEPS", "CALLS_STEPS",
    "CHECKBACK_STEPS", "DELAYED_ROWS", "Frequency", "AuditRow", "AuditCard", "AuditsResponse",
    "freq", "money", "hv_bits", "hv_step", "line_step", "LINE_LABELS", "audit_card",
    "chain_hands", "faced_class_sql", "target_rows_sql", "compute_audits",
    "empty_audits", "checkback_chain", "compute_checkback", "empty_checkback", "cached_audits",
    "cached_checkback", "clear_cache",
]
