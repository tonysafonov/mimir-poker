/**
 * "Export As Json…" of the Stats tab (Hand2Note's statistic page header menu): what the grid or a
 * stat detail saves. Pure, except `downloadJson` (a browser download).
 */
import type { CellDetail } from '../api-general';
import { GENERAL_CELLS } from '../h2n-layout';
import { resolvePresets, stripUiFields } from '../reports/steps';
import type { Step } from '../reports/types';

type DateStep = Extract<Step, { k: 'date' }>;

/** The date range a list of steps means right now (its date step, presets re-derived); nulls = unbounded. */
export function dateRangeOfSteps(steps: readonly Step[], now: Date = new Date()): { from: string | null; to: string | null } {
  const d = resolvePresets(steps, now).find((s) => s.k === 'date') as DateStep | undefined;
  return { from: d?.from ?? null, to: d?.to ?? null };
}

/** Characters not allowed in file names on Windows / macOS, and control characters. */
// eslint-disable-next-line no-control-regex
const ILLEGAL_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/** "<dashboard name>, <player>.json" with illegal characters removed. */
export function exportFileName(dashboardName: string, player: string | null | undefined): string {
  const base = player ? `${dashboardName}, ${player}` : dashboardName;
  const clean = base.replace(ILLEGAL_FILE_CHARS, '').trim();
  return `${clean || 'dashboard'}.json`;
}

/** Whose numbers and which scope an export carries. */
export interface ExportScope {
  /** The screen's name; the file name starts with it. */
  name: string;
  player: { id: number | null; name: string | null; site: string | null; alias_id?: number };
  /** The scope steps (date, stakes, mode, ...); presets are resolved for `date_range`. */
  filters: readonly Step[];
}

/** The scope fields every Statistics export starts with. */
export function exportScopeFields(scope: ExportScope, now: Date = new Date()) {
  return {
    dashboard: scope.name,
    player: scope.player,
    date_range: dateRangeOfSteps(scope.filters, now),
    filters: stripUiFields([...scope.filters], false),
  };
}

/** One stat's export: the scope plus the stat detail (value, categories, bet sizes, next actions). */
export function statExportPayload(scope: ExportScope, cellId: string, stat: CellDetail, now: Date = new Date()) {
  return { ...exportScopeFields(scope, now), cell_id: cellId, stat };
}

/** "<name>, <stat>, <player>.json". */
export function statExportFileName(scope: ExportScope, cellId: string): string {
  return exportFileName(`${scope.name}, ${GENERAL_CELLS[cellId]?.stat ?? cellId}`, scope.player.name);
}

export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
