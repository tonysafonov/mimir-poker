/**
 * "How you do against them", pure: the filter's hands by who was at the table (a fish, only regs,
 * heads-up), each with its share of hands and EV bb/100 with an interval, and the clean view a row
 * sets. Spec: docs/specs/FIELD.md §10. Tests: tests/opponents-field.test.ts.
 *
 * Every number is a spot tree's total (POST /api/reports/spot-tree, `dims: []`, no field): the
 * filter's plain steps with the cash clean view left out (the rows are how a clean view is picked),
 * plus the row's own step. Fish and regs are the `vs` step, which reads each opponent's class as
 * the Field does (app/player_markers.py: a mark set by hand, else your Fish / Reg rules, else the reg
 * rule in Settings › Regular; a name with too few hands for the reg rule is No type); a
 * heads-up hand is one where the player sat in a heads-up blind (`pos` SBHU / BBHU, the rule of the
 * `nohu` step the clean view uses). Cash only: the classification reads cash hands.
 * Not checked against Hand2Note: chosen (Mimir Poker's own view).
 */
import type { SpotTreeQuery, SpotTreeResponse } from '@/lib/focus/types';
import { plainChain } from '@/lib/modern/compare';
import { setCleanField, type CashClean, type ModernFilter } from '@/lib/modern/filter';
import type { SpotRowData } from '@/lib/spots/row';
import type { ReportQuery, Step, VsKind } from '@/lib/reports/types';
import { grouped } from '@/lib/format';
import { t } from '@/lib/i18n';

export type TableKind = 'fish' | 'regs' | 'heads_up';

export const TABLE_KINDS: readonly TableKind[] = ['fish', 'regs', 'heads_up'];

/** The step that keeps a row's hands. */
export const TABLE_STEPS: Readonly<Record<TableKind, Step>> = {
  fish: { k: 'vs', v: 'fish' },
  regs: { k: 'vs', v: 'regs' },
  heads_up: { k: 'pos', v: ['SBHU', 'BBHU'] },
};

export const TABLE_WORDS: Readonly<Record<TableKind, { name: string; plain: string }>> = {
  fish: { name: t('Tables with a Fish'), plain: t('at least one opponent is Fish') },
  regs: { name: t('Only regs'), plain: t('every opponent is a reg') },
  heads_up: { name: t('Heads-up'), plain: t('two players dealt in') },
};

/**
 * A row's tooltip (§10): the `vs` step's Fish and Reg are the Field's classes (a mark set by hand,
 * your Fish / Reg rules, then the reg rule), so a name with too few hands for the reg rule is No
 * type: it is no fish, and it keeps a table out of "Only regs". `minHands`: the reg rule's
 * min_hands (null while unknown).
 */
export function tableHint(kind: TableKind, minHands: number | null): string {
  if (kind === 'fish') {
    return minHands === null
      ? t('At least one opponent is Fish, as on the Field: set as Fish by you, matched by your Fish rule, or called a fish by your reg rule. Names with too few hands for it are No type.')
      : t('At least one opponent is Fish, as on the Field: set as Fish by you, matched by your Fish rule, or called a fish by your reg rule with at least {n} hands. Names with fewer hands are No type.', { n: grouped(minHands) });
  }
  if (kind === 'regs') return t('Every opponent is Reg, as on the Field: set as Reg by you, matched by your Reg rule, or called a reg by your reg rule (Settings › Regular). A No type opponent leaves the hand out.');
  return t('Two players dealt in: the heads-up blinds.');
}

/** The filter without the cash clean view: the rows are where it is picked, so they read past it. */
export function withoutCashClean(f: ModernFilter): ModernFilter {
  return setCleanField(setCleanField(f, 'vs', null), 'no_hu', null);
}

/** A row's tree request (`kind` null: all the hands, the share's base). Spot steps are left out: a tree reads whole hands. */
export function tableTreeQuery(base: ReportQuery, kind: TableKind | null): SpotTreeQuery {
  const chain = plainChain(base.chain);
  return { ...base, chain: kind ? [...chain, TABLE_STEPS[kind]] : chain, dims: [], field: false };
}

/** The clean view a row sets (`value` null clears the field), and whether it is the row's own now. */
export type TableClean =
  | { field: 'vs'; value: VsKind | null; active: boolean }
  | { field: 'no_hu'; value: true | null; active: boolean };

/**
 * Fish and regs: "only these hands" (the `vs` clean view), a second click clears it. Heads-up: the
 * clean view leaves those hands out (`no_hu`), a second click brings them back.
 */
export function tableClean(kind: TableKind, clean: CashClean): TableClean {
  if (kind === 'heads_up') {
    const active = clean.no_hu === true;
    return { field: 'no_hu', value: active ? null : true, active };
  }
  const active = clean.vs === kind;
  return { field: 'vs', value: active ? null : kind, active };
}

export const TABLE_ACTION_WORDS: Readonly<Record<TableKind, { set: string; clear: string; on: string }>> = {
  fish: { set: t('Only these'), clear: t('Show all'), on: t('The clean view keeps only these hands.') },
  regs: { set: t('Only these'), clear: t('Show all'), on: t('The clean view keeps only these hands.') },
  heads_up: { set: t('Leave out'), clear: t('Bring back'), on: t('The clean view leaves these hands out.') },
};

/** A row as a spot row: share of the base's hands, EV with its interval, share x EV as its contribution. */
export function tableRow(kind: TableKind, tree: SpotTreeResponse, baseHands: number | null): SpotRowData {
  const share = baseHands && baseHands > 0 ? tree.total_hands / baseHands : null;
  const scale = (x: number | null) => (x === null || share === null ? null : share * x);
  return {
    id: kind,
    name: TABLE_WORDS[kind].name,
    plain: TABLE_WORDS[kind].plain,
    hands: tree.total_hands,
    share,
    ev_bb100: tree.ev_bb100,
    ev_ci: tree.ev_ci,
    contribution_bb100: scale(tree.ev_bb100),
    contribution_ci: tree.ev_ci && share !== null ? [share * tree.ev_ci[0], share * tree.ev_ci[1]] : null,
  };
}

/** Hands with neither a Fish nor only regs: a No type opponent at the table, and no Fish. */
export function untypedHands(base: number, fish: number, regs: number): number {
  return Math.max(0, base - fish - regs);
}
