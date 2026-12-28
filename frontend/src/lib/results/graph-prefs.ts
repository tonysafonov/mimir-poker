/**
 * Winnings graph settings of the Reports Graph tab and the Sessions page graph (Hand2Note's
 * graph gear, one global setting): the Y units and which lines are
 * drawn, points of interest included. One global setting: a change reaches every graph.
 * Units are remembered per graph type, as Hand2Note keeps the cash and the tournament hand graph units apart:
 * a cash graph offers Big Blinds / Money, a tournament hand graph Big Blinds / Chips, defaulting to Chips.
 */
import { cashSymbol, fixed, formatMoney, formatHands } from '@/lib/format';

/** The unit of a cash graph. */
export type GraphUnit = 'bb' | 'usd';
/** The unit of a tournament hand graph. */
export type TournamentGraphUnit = 'bb' | 'chips';
/** The unit a chart draws in: chips are the money series of tournament rows, without a currency. */
export type CashUnit = GraphUnit | 'eur' | 'gbp';
export type ChartUnit = CashUnit | 'chips';

/** 'usd' is the saved Money option. Resolve it for this sample without changing the preference. */
export function cashUnit(preference: CashUnit, currency: string | null = 'USD'): CashUnit {
  if (preference === 'bb' || currency === null) return 'bb';
  return currency === 'EUR' ? 'eur' : currency === 'GBP' ? 'gbp' : 'usd';
}

export function isMoney(unit: ChartUnit): boolean {
  return unit !== 'bb' && unit !== 'chips';
}

export interface GraphPrefs {
  unit: GraphUnit;
  /** The Y unit of tournament hand graphs (stored apart from the cash one). */
  tournamentUnit: TournamentGraphUnit;
  /** The all-in EV line. */
  ev: boolean;
  /** The won at showdown line. */
  showdown: boolean;
  /** The won without showdown line. */
  nonShowdown: boolean;
  /**
   * The won with rakeback and bonuses line (Hand2Note's, unchecked by default):
   * Won + Rake Paid x the account's Configuration > Rakeback percent + the Configuration > Bonuses
   * dated within the graphed days (backend api/reports.graph_series). Cash graphs only.
   */
  rakeback: boolean;
  /** Call-outs on the highest and lowest point of the Won line. */
  poi: boolean;
}

/**
 * Hand2Note's graph defaults: a cash graph starts in money (the main currency when no unit is
 * set), a tournament hand graph in chips;
 * All-in EV, both showdown lines and points of interest on, the rakeback line off.
 * No currency conversion. Mixed cash samples use bb even when Money is selected.
 */
export const DEFAULT_GRAPH_PREFS: GraphPrefs = {
  unit: 'usd', tournamentUnit: 'chips', ev: true, showdown: true, nonShowdown: true, rakeback: false, poi: true,
};

export const GRAPH_PREFS_KEY = 'ohm.graphPrefs';

/** Stored JSON -> settings; anything unreadable falls back to the defaults field by field. */
export function parseGraphPrefs(raw: string | null): GraphPrefs {
  if (!raw) return DEFAULT_GRAPH_PREFS;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof GraphPrefs, unknown>> | null;
    const flag = (k: 'ev' | 'showdown' | 'rakeback' | 'poi') => (typeof v?.[k] === 'boolean' ? (v[k] as boolean) : DEFAULT_GRAPH_PREFS[k]);
    const showdown = flag('showdown');
    return {
      unit: v?.unit === 'bb' ? 'bb' : 'usd',
      tournamentUnit: v?.tournamentUnit === 'bb' ? 'bb' : 'chips',
      ev: flag('ev'),
      showdown,
      // settings stored before the two lines were split: one switch drove both
      nonShowdown: typeof v?.nonShowdown === 'boolean' ? v.nonShowdown : showdown,
      rakeback: flag('rakeback'),
      poi: flag('poi'),
    };
  } catch {
    return DEFAULT_GRAPH_PREFS;
  }
}

/** `null` for the defaults (nothing stored). */
export function serializeGraphPrefs(p: GraphPrefs): string | null {
  const same = (Object.keys(DEFAULT_GRAPH_PREFS) as (keyof GraphPrefs)[]).every((k) => p[k] === DEFAULT_GRAPH_PREFS[k]);
  return same ? null : JSON.stringify(p);
}

/** The chart's unit for a graph of `tournament` hands (each graph type keeps its own). */
export function graphUnit(p: GraphPrefs, tournament: boolean): ChartUnit {
  return tournament ? p.tournamentUnit : p.unit;
}

/** The settings change of picking `unit` in the gear of a cash or a tournament graph. */
export function unitPatch(unit: string, tournament: boolean): Partial<GraphPrefs> {
  if (tournament) return { tournamentUnit: unit === 'bb' ? 'bb' : 'chips' };
  return { unit: unit === 'usd' ? 'usd' : 'bb' };
}

export type GraphLine = 'ev' | 'showdown' | 'nonshowdown' | 'rakeback' | 'poi';

/**
 * The chart's line toggles (ResultsChart LineToggle values). A tournament hand graph has no
 * rakeback line: its rows pay no rake and a bonus in money has no place on a chips graph.
 */
export function graphLines(p: GraphPrefs, tournament = false): Set<GraphLine> {
  const lines = new Set<GraphLine>();
  if (p.ev) lines.add('ev');
  if (p.showdown) lines.add('showdown');
  if (p.nonShowdown) lines.add('nonshowdown');
  if (p.rakeback && !tournament) lines.add('rakeback');
  if (p.poi) lines.add('poi');
  return lines;
}

/**
 * An amount in the chart's unit (points of interest, tooltip): money with its symbol, chips (a
 * tournament hand graph's money series) and big blinds without one.
 */
export function chartAmount(value: number, unit: ChartUnit, digits: number): string {
  return isMoney(unit) ? `${cashSymbol(unit.toUpperCase())}${fixed(value, digits)}` : fixed(value, digits);
}

/**
 * Call-out / end-of-line amount as Hand2Note draws it: money with its stat rules ("$-354.5", no
 * trailing zeros) and an explicit plus on positives ("+$86.67"); bb and chips keep chartAmount.
 */
export function graphAmount(value: number, unit: ChartUnit, plus: boolean): string {
  if (!isMoney(unit)) return (plus && value > 0 ? '+' : '') + chartAmount(value, unit, unit === 'bb' ? 1 : 0);
  return (plus && value > 0 ? '+' : '') + formatMoney(value).replace('$', cashSymbol(unit.toUpperCase()));
}

/** X axis end label: Hand2Note's count format ("103k"). */
export function graphEndTick(value: number): string {
  return formatHands(value);
}
