/**
 * The Import dialog's model (docs/specs/MODERN-UI.md "Import"): its sources, what the start button
 * says and whether it can start, the picked files, the result rows, and the memory of earlier
 * database imports that drives the "imported before" line. Pure: no React, no DOM, no requests.
 * The import itself (endpoints, streaming, cancel) is handled by ImportContext.
 */
import { grouped, plural } from '@/lib/format/number';
import { t } from '@/lib/i18n';
import { allDuplicates, int, tournamentHandsNote } from '@/lib/import-ui';
import type { ImportResult } from '@/lib/api';
import { isImportFile } from './files';

/** The dialog's sources, in tab order. */
export type ImportTab = 'files' | 'folder' | 'h2n';

export const IMPORT_TABS: readonly { id: ImportTab; label: string }[] = [
  { id: 'files', label: t('Files') },
  { id: 'folder', label: t('Folder') },
  { id: 'h2n', label: 'Hand2Note 4' },
];

export function isImportTab(v: string): v is ImportTab {
  return IMPORT_TABS.some((x) => x.id === v);
}

// ── Picked files ────────────────────────────────────────────────────────────────────────────

/** The part of a File the model reads (tests pass plain objects). */
export interface FileLike {
  name: string;
  size: number;
  /** "Downloads/GG/hands.txt" for a file picked with a folder, "" otherwise. */
  webkitRelativePath?: string;
}

export interface PickedFiles<F extends FileLike = File> {
  /** The files an upload sends (.txt, .zip). */
  files: F[];
  /** Files left out: not .txt or .zip. */
  skipped: number;
  bytes: number;
  /** The picked folder's name, null when files were picked one by one or dropped. */
  folder: string | null;
}

/** Splits a pick or a drop into what is sent and what is left out. */
export function pickFiles<F extends FileLike>(list: readonly F[]): PickedFiles<F> {
  const files = list.filter((f) => isImportFile(f.name));
  const root = list.map((f) => f.webkitRelativePath?.split('/')[0] ?? '').find((s) => s !== '');
  return {
    files,
    skipped: list.length - files.length,
    bytes: files.reduce((sum, f) => sum + f.size, 0),
    folder: root ?? null,
  };
}

// ── Start button ────────────────────────────────────────────────────────────────────────────

/** What the dialog would import right now; null = nothing picked on the open tab yet. */
export type ImportChoice =
  | { kind: 'files'; picked: PickedFiles<FileLike> }
  | { kind: 'h2n'; path: string; name: string; hands: number | null };

export interface StartButton {
  label: string;
  disabled: boolean;
  /** Why it is disabled (the button's title), null when it can start. */
  reason: string | null;
}

/** "Import 3 files", "Import 12 files from Downloads", "Import Mimir (102,535 hands)". */
export function startLabel(choice: ImportChoice | null): string {
  if (!choice) return t('Import');
  if (choice.kind === 'files') {
    const n = choice.picked.files.length;
    const files = `${int(n)} ${plural(n, 'file')}`;
    return choice.picked.folder ? t('Import {files} from {folder}', { files, folder: choice.picked.folder }) : t('Import {files}', { files });
  }
  const { name } = choice;
  return choice.hands != null && choice.hands > 0
    ? t('Import {name} ({hands})', { name, hands: `${grouped(choice.hands)} ${plural(choice.hands, 'hand')}` })
    : t('Import {name}', { name });
}

/** What each tab waits for before it can start. */
export function emptyReason(tab: ImportTab): string {
  if (tab === 'files') return t('Choose or drop files first');
  if (tab === 'folder') return t('Choose a folder first');
  return t('Pick a database first');
}

/**
 * The start button. In order: an import or rebuild running, nothing picked (or a folder with no
 * hand history files), an invalid date range, else it starts.
 */
export function startButton(args: {
  tab: ImportTab;
  choice: ImportChoice | null;
  busy: boolean;
  busyReason: string;
  validRange: boolean;
}): StartButton {
  const { tab, choice, busy, busyReason, validRange } = args;
  const label = startLabel(choice);
  if (busy) return { label, disabled: true, reason: busyReason };
  if (!choice) return { label, disabled: true, reason: emptyReason(tab) };
  if (choice.kind === 'files' && choice.picked.files.length === 0) {
    return { label, disabled: true, reason: t('No .txt or .zip files in what you picked') };
  }
  if (!validRange) return { label, disabled: true, reason: t('The start date is after the end date.') };
  return { label, disabled: false, reason: null };
}

export type ImportSource =
  | { kind: 'files'; files: File[] }
  | { kind: 'h2n'; path: string; name: string };

/** The request the context runs for a choice. */
export function choiceSource(choice: ImportChoice): ImportSource {
  if (choice.kind === 'files') return { kind: 'files', files: choice.picked.files as File[] };
  return { kind: 'h2n', path: choice.path, name: choice.name };
}

/** The last part of a typed folder path: its name in the button and the "imported before" line. */
export function folderNameOf(path: string): string {
  const p = path.trim();
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

// ── Result ──────────────────────────────────────────────────────────────────────────────────

export type ResultTone = 'success' | 'info' | 'error';

export interface ResultView {
  tone: ResultTone;
  title: string;
  /** Count rows: always new hands and duplicates; the others only when not zero. */
  rows: { label: string; value: string }[];
  /** Sentences under the rows (tournament hands, the error). */
  notes: string[];
}

/** What the dialog shows when the import it started ends (the toast says the same when it is closed). */
export function resultView(result: ImportResult | null, error: string | null): ResultView {
  if (!result) {
    return { tone: 'error', title: t('Import failed'), rows: [], notes: [error || t('Unknown error')] };
  }
  const rows: { label: string; value: string }[] = [
    { label: t('New hands'), value: int(result.imported) },
    { label: t('Duplicates'), value: int(allDuplicates(result)) },
  ];
  const optional: [string, number | undefined][] = [
    [t('Errors'), result.errors],
    [t('Tournament summaries'), result.summaries],
    [t('Damaged hands replaced by a clean copy'), result.replaced],
    [t('Outside the date range'), result.out_of_range],
  ];
  for (const [label, n] of optional) if ((n ?? 0) > 0) rows.push({ label, value: int(n ?? 0) });
  const notes: string[] = [];
  if ((result.tournament_hands ?? 0) > 0) notes.push(tournamentHandsNote(result.tournament_hands ?? 0));
  if (result.cancelled) return { tone: 'info', title: t('Import cancelled'), rows, notes: [t('Hands imported before the stop stay.'), ...notes] };
  if (result.imported === 0 && (result.summaries ?? 0) === 0 && (result.replaced ?? 0) === 0) {
    return { tone: 'info', title: t('No new hands'), rows, notes };
  }
  return { tone: 'success', title: t('Import completed'), rows, notes };
}

// ── Earlier database imports ────────────────────────────────────────────────────────────────

/**
 * One finished database import, remembered on this computer (localStorage) so the dialog can say
 * "imported before" without asking the backend. Only database sources: re-dropping files is cheap
 * and the duplicates count says it; a database import is large and slow.
 */
export interface PastImport {
  key: string;
  workspaceId: number;
  /** ISO date-time the import ended */
  at: string;
  imported: number;
}

export const PAST_IMPORTS_KEY = 'ohm.import.past';
export const PAST_IMPORTS_MAX = 50;

/** Key of a database source; null for files (not remembered). */
export function sourceKey(source: ImportSource): string | null {
  if (source.kind === 'h2n') return `h2n:${source.path.trim()}`;
  return null;
}

/** The list with this import first; one entry per source and workspace, newest first, capped. */
export function recordPastImport(list: readonly PastImport[], entry: PastImport): PastImport[] {
  const rest = list.filter((x) => !(x.key === entry.key && x.workspaceId === entry.workspaceId));
  return [entry, ...rest].slice(0, PAST_IMPORTS_MAX);
}

/**
 * The last import of this source into this workspace. An empty workspace has nothing from it any
 * more (cleared, or a restored backup), so nothing is said then.
 */
export function findPastImport(list: readonly PastImport[], key: string | null, workspaceId: number | null, workspaceHands: number): PastImport | null {
  if (key == null || workspaceId == null || workspaceHands <= 0) return null;
  return list.find((x) => x.key === key && x.workspaceId === workspaceId) ?? null;
}

/** The line above the start button: when, and how many hands it brought in then (said only when some). */
export function pastImportNote(past: PastImport, workspace: string, date: string): string {
  return past.imported > 0
    ? t('Imported into {workspace} on {date}: {n} new {hands}. Hands already stored are skipped as duplicates.', {
      workspace, date, n: int(past.imported), hands: plural(past.imported, 'hand'),
    })
    : t('Imported into {workspace} on {date}. Hands already stored are skipped as duplicates.', { workspace, date });
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function loadPastImports(storage: StorageLike | null): PastImport[] {
  if (!storage) return [];
  try {
    const raw: unknown = JSON.parse(storage.getItem(PAST_IMPORTS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (x): x is PastImport =>
        x != null && typeof x.key === 'string' && typeof x.workspaceId === 'number' && typeof x.at === 'string' && typeof x.imported === 'number',
    );
  } catch {
    return [];
  }
}

export function savePastImports(storage: StorageLike | null, list: readonly PastImport[]): void {
  if (!storage) return;
  try {
    storage.setItem(PAST_IMPORTS_KEY, JSON.stringify(list));
  } catch {
    // not remembered
  }
}
