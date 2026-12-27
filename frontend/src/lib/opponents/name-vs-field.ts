/**
 * "Next to the field" in the Names panel, pure (spec docs/specs/FIELD.md §14.7; tests in
 * tests/name-vs-field.test.ts): a name's own General numbers next to the same numbers against you,
 * his type cohort's and all opponents', each with its 95% interval and sample. The component is
 * components/opponents/NameVsField.tsx.
 *
 * Columns:
 * - **Him**: GET /api/general with `player_id` = the name and the filter's scope steps only (date,
 *   stakes, game, mode, room): the hero's own `pos` / `stack` / `with` / `vs` steps say nothing
 *   about him. Through the Stats tab's general query, so it shares its cache.
 * - **Against you**: that cell's `vs_user` (counted against the active hero); absent for a hero
 *   account and when the backend sends none.
 * - **His cohort** / **All opponents**: GET /api/opponents/field with the same scope-only chain and
 *   the hero as target: the group of `NameCard.cohort`, and `all`.
 *
 * No colour: a difference is marked only where Him's interval and the column's don't overlap
 * (`intervalsApart`), neutral, as "worth a look". Every rule here is Mimir Poker's own: not checked
 * against Hand2Note: chosen.
 */
import type { GeneralCell, GeneralFilterParams } from '@/lib/api-general';
import { intervalsApart } from '@/lib/focus/rank';
import type { SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import { groupOf } from './cohort';
import { FIELD_ROWS, fieldFigure, type FieldFigure } from './field';
import type { FieldParams, FieldResponse, TypeCohort } from './types';
import { t } from '@/lib/i18n';

/**
 * The panel's rows (§14.7, §16.1), every id in the backend's FIELD_CELLS (so the field response
 * has them): VPIP, PFR, 3-Bet, Fold to 3-Bet, Steal, Fold to Steal BB, the c-bet funnel (flop, turn,
 * river), Fold to C-Bet Flop, AFq Flop, WTSD, W$SD. Not checked against Hand2Note: chosen, what a
 * player reads a name by.
 */
export const NAME_VS_FIELD_CELLS: readonly string[] = [
  'summary.vpip.Total',
  'summary.pfr.Total',
  'preflop.three_bet.Total',
  'preflop.fold_to_3bet.Total',
  'steal.steal.Total',
  'steal.vs_steal_fold.BB',
  'postflop.cbet.Flop',
  'postflop.cbet.Turn',
  'postflop.cbet.River',
  'postflop.fold_to_cbet.Flop',
  'postflop.afq.Flop',
  'postflop.wtsd.Total',
  'postflop.wsd.Total',
];

/** The step kinds that only say which hands are in scope, never how the hero played them (§14.7). */
export const SCOPE_ONLY_KINDS: readonly Step['k'][] = ['date', 'stakes', 'game', 'mode', 'room'];

/** The chain's scope steps only (date, stakes, game, mode, room), in their order. */
export function scopeOnlyChain(chain: readonly Step[] | undefined): Step[] {
  return (chain ?? []).filter((s) => SCOPE_ONLY_KINDS.includes(s.k));
}

/** The workspace and session type of a request, with a chain only when it has steps. */
function scoped(workspaceId: number | undefined, session: SessionType | undefined, chain: Step[]): GeneralFilterParams {
  const p: GeneralFilterParams = {};
  if (workspaceId !== undefined) p.workspace_id = workspaceId;
  if (session === 'tournament') p.session_type = session;
  if (chain.length > 0) p.chain = chain;
  return p;
}

/** Him (§14.7): the Stats tab's request for the name over the filter's scope steps. */
export function himParams(fieldParams: FieldParams, playerId: number): GeneralFilterParams {
  // The same fields the Stats tab sends for a player target, so an equal request shares its cache entry
  return { ...scoped(fieldParams.workspace_id, fieldParams.session_type, scopeOnlyChain(fieldParams.chain)), player_id: playerId };
}

/** His cohort / All opponents (§14.7): the field of the hero (no target: the backend's active hero) over the same scope. */
export function heroFieldParams(fieldParams: FieldParams): FieldParams {
  return scoped(fieldParams.workspace_id, fieldParams.session_type, scopeOnlyChain(fieldParams.chain));
}

/** A cell's `vs_user` as a figure (an action cell: cases / opps; an expression: value and sample); null without one. */
export function vsUserFigure(cell: GeneralCell | undefined): FieldFigure | null {
  const vs = cell?.vs_user;
  if (!vs) return null;
  if (typeof vs.cases === 'number' && typeof vs.opps === 'number') {
    return fieldFigure({ cases: vs.cases, opps: vs.opps, sample: vs.opps, value: vs.opps > 0 ? (vs.cases / vs.opps) * 100 : null });
  }
  return fieldFigure({ value: vs.value ?? null, sample: vs.sample });
}

export type NameVsColumn = 'him' | 'vs_you' | 'cohort' | 'all';

export interface NameVsRow {
  id: string;
  /** Stat names stay English (lib/i18n/README.md). */
  label: string;
  him: FieldFigure | null;
  /** Null: no against-you number for this cell (hero account, none sent). */
  vsYou: FieldFigure | null;
  cohort: FieldFigure | null;
  all: FieldFigure | null;
  /** The field columns whose interval does not overlap Him's: "worth a look", no colour. */
  apart: { cohort: boolean; all: boolean };
}

export interface NameVsInput {
  /** His General cells; undefined while loading. */
  him: Record<string, GeneralCell> | undefined;
  /** The hero's field over the same scope; undefined while loading. */
  field: FieldResponse | undefined;
  /** `NameCard.cohort`. */
  cohort: TypeCohort;
  /** `NameCard.is_hero`: no against-you numbers for a hero account. */
  isHero: boolean;
}

const LABELS: ReadonlyMap<string, string> = new Map(FIELD_ROWS.map((r) => [r.id, r.label]));

/** Fold to Steal from the BB is "Fold to Steal, BB" on the field table; the panel says it as the spec names it. */
const LABEL_OVERRIDES: Readonly<Record<string, string>> = { 'steal.vs_steal_fold.BB': 'Fold to Steal BB' };

function labelOf(id: string): string {
  return LABEL_OVERRIDES[id] ?? LABELS.get(id) ?? id;
}

/** Him's interval and a column's, apart. Both need a sample. */
function apart(him: FieldFigure | null, other: FieldFigure | null): boolean {
  return !!him && !!other && intervalsApart(him.band, other.band);
}

/** The panel's rows, in `NAME_VS_FIELD_CELLS` order. */
export function nameVsRows({ him, field, cohort, isHero }: NameVsInput): NameVsRow[] {
  const all = field ? groupOf(field, 'all') : null;
  const own = field ? groupOf(field, cohort) : null;
  return NAME_VS_FIELD_CELLS.map((id) => {
    const himFig = him ? fieldFigure(him[id]) : null;
    const cohortFig = own ? fieldFigure(own.cells[id]) : null;
    const allFig = all ? fieldFigure(all.cells[id]) : null;
    return {
      id,
      label: labelOf(id),
      him: himFig,
      vsYou: !isHero && him ? vsUserFigure(him[id]) : null,
      cohort: cohortFig,
      all: allFig,
      apart: { cohort: apart(himFig, cohortFig), all: apart(himFig, allFig) },
    };
  });
}

/** Whether the Against you column is shown: not for a hero account, and only when some cell has a vs_user. */
export function showsVsYou(rows: readonly NameVsRow[], isHero: boolean): boolean {
  return !isHero && rows.some((r) => r.vsYou !== null);
}

/** The words of "worth a look" on a cell whose interval is apart from Him's. */
export function worthALookHint(column: string): string {
  return t("Worth a look: the 95% intervals of his number and of {column} do not overlap.", { column });
}

/** The panel's line in tournaments (§14.7, §3.3). */
export const NAME_VS_TOURNAMENT_LINE = t('Tournament hands: Him and Against you count his tournament hands; the field is not split by type here, because your reg rule reads cash hands.');

/**
 * The cohort "His cohort" reads (§14.7, §3.3): his type in cash; in tournaments always No type
 * (`untyped`), because the reg rule reads cash hands and the tournament field is not split by
 * type, as `NAME_VS_TOURNAMENT_LINE` says.
 */
export function nameVsCohort(cohort: TypeCohort, session: SessionType): TypeCohort {
  return session === 'tournament' ? 'untyped' : cohort;
}

/** The line under the table: what Him counts and what the field columns are. */
export const NAME_VS_SCOPE_LINE = t("His hands under the filter's date, stakes, game, mode and room only: the situation steps describe your play, not his. The field columns are every opponent at your tables over the same scope.");
