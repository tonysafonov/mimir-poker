/** Pure helpers for the import UX (welcome view, status text, toasts). No React, no DOM. */

import type { ImportProgress, ImportResult } from './api';
import { grouped, plural } from './format/number';
import { t } from '@/lib/i18n';

export type ImportKind = 'files' | 'h2n' | 'sample';
export type ImportPhase = 'idle' | 'uploading' | 'restoring' | 'rebuilding' | 'done' | 'error';
export type WelcomeState = 'welcome' | 'progress' | 'content';

/** Reserve synchronously, including the time before React renders the busy state. */
export function claimImportSlot(slot: { current: boolean }, phase: ImportPhase): boolean {
  if (slot.current || phase !== 'idle') return false;
  slot.current = true;
  return true;
}

/** 1234 -> "1,234" (locale independent). */
export function int(n: number): string {
  return grouped(n);
}

/** Import / rebuild speed: 12400 -> "12,400 hands/s". */
export function handsPerSec(n: number): string {
  return t('{n} hands/s', { n: grouped(n) });
}

/** Below this many hands the average speed is mostly fixed cost (finalize), not worth showing. */
export const SPEED_MIN_HANDS = 1000;

/**
 * What the Reports/Statistics/Sessions screens show.
 * - `progress`: an import that started into the (then empty) active workspace is running
 * - `welcome`: the active workspace has 0 hands
 * - `content`: otherwise (also while the workspace list is still loading: handCount null)
 */
export function welcomeState(args: {
  handCount: number | null;
  phase: ImportPhase;
  importingIntoActive: boolean;
}): WelcomeState {
  if (args.importingIntoActive && args.phase === 'uploading') return 'progress';
  if (args.handCount === 0) return 'welcome';
  return 'content';
}

export function stageLabel(kind: ImportKind): string {
  if (kind === 'h2n') return t('Importing from Hand2Note…');
  if (kind === 'sample') return t('Importing sample data…');
  return t('Importing hand histories…');
}

/**
 * Hand and summary duplicates as one count: Hand2Note counts a duplicate summary in the same
 * duplicates number as a hand.
 */
export function allDuplicates(r: { duplicates?: number | null; summary_duplicates?: number | null }): number {
  return (r.duplicates ?? 0) + (r.summary_duplicates ?? 0);
}

/** The parts of the progress line; those without data are skipped. */
export function progressParts(p: ImportProgress | null): string[] {
  if (!p) return [];
  const parts: string[] = [];
  const processed = p.processed ?? 0;
  if (p.total != null && p.total > 0) parts.push(`${int(processed)} / ${int(p.total)} ${plural(p.total, 'hand')}`);
  else if (p.total_hands != null) parts.push(t('{n} {hands} found', { n: int(p.total_hands), hands: plural(p.total_hands, 'hand') }));
  if ((p.hands_per_sec ?? 0) > 0) parts.push(handsPerSec(p.hands_per_sec ?? 0));
  if (p.duplicates != null || p.summary_duplicates != null) {
    const dup = allDuplicates(p);
    parts.push(`${int(dup)} ${plural(dup, 'duplicate', 'duplicates')}`);
  }
  if (p.errors != null) parts.push(`${int(p.errors)} ${plural(p.errors, 'error', 'errors')}`);
  if ((p.out_of_range ?? 0) > 0) parts.push(t('{n} outside the date range', { n: int(p.out_of_range ?? 0) }));
  if ((p.tournament_hands ?? 0) > 0) parts.push(t('{n} tournament', { n: int(p.tournament_hands ?? 0) }));
  if ((p.summaries ?? 0) > 0) parts.push(summariesText(p.summaries ?? 0));
  if ((p.replaced ?? 0) > 0) parts.push(replacedText(p.replaced ?? 0));
  return parts;
}

/**
 * Cash screens don't count tournament hands (backend app/session_scope.py): the import result says
 * how many came in and where they are, so they don't look lost.
 */
export function tournamentHandsNote(n: number): string {
  return t('{n} tournament {hands} stored. Switch a screen to Tournaments to see them.', { n: int(n), hands: plural(n, 'hand', 'hands') });
}

/** Damaged stored hands replaced by a clean copy from this import (lib/import/types.ts §1). */
export function replacedText(n: number): string {
  return t('{n} damaged {hands} replaced by a clean copy', { n: int(n), hands: plural(n, 'hand', 'hands') });
}

/** "<n> summaries": tournament summary files stored. */
export function summariesText(n: number): string {
  return `${int(n)} ${plural(n, 'summary', 'summaries')}`;
}

/** What a screen with no rows says: no hands at all, or only tournament hands. */
export type NoDataKind = 'no-data' | 'tournaments-only';

export function noDataKind(w: { hand_count: number; tournament_hand_count?: number } | null): NoDataKind {
  const tournament = w?.tournament_hand_count ?? 0;
  return w != null && tournament > 0 && w.hand_count - tournament <= 0 ? 'tournaments-only' : 'no-data';
}

export const NO_HERO_MESSAGE = t('No player picked yet. Choose one in the bar above.');

/** The workspace has hands the screens can read, but no player to read them for: importing is no answer. */
export function noHeroYet(w: { hand_count: number; tournament_hand_count?: number } | null): boolean {
  return w != null && w.hand_count > 0 && noDataKind(w) === 'no-data';
}

/** "1,234 / 5,000 hands · 2,100 hands/s · 12 duplicates · 3 errors" */
export function progressLine(p: ImportProgress | null): string {
  return progressParts(p).join(' · ');
}

/** Progress bar value, 0-100. */
export function progressPct(p: ImportProgress | null): number {
  if (!p || p.total == null || p.total <= 0) return 0;
  return Math.min(100, Math.round(((p.processed ?? 0) / p.total) * 100));
}

export interface ToastMessage {
  kind: 'success' | 'info' | 'error';
  title: string;
  description: string;
}

export function importStartedMessage(kind: ImportKind, fileCount: number, label?: string | null): ToastMessage {
  const description =
    kind === 'h2n' ? (label ?? t('Hand2Note database')) : `${int(fileCount)} ${plural(fileCount, 'file', 'files')}`;
  return { kind: 'info', title: t('Import started'), description };
}

export function importCompletedMessage(
  r: Pick<ImportResult, 'imported' | 'duplicates' | 'errors'> &
    Partial<Pick<ImportResult, 'out_of_range' | 'cancelled' | 'hands_per_sec' | 'tournament_hands' | 'summaries' | 'summary_duplicates' | 'replaced'>>,
): ToastMessage {
  const dup = allDuplicates(r);
  let description = t('{imported} {hands} imported', { imported: int(r.imported), hands: plural(r.imported, 'hand') }) + ` · ${int(dup)} ${plural(dup, 'duplicate', 'duplicates')} · ${int(r.errors)} ${plural(r.errors, 'error', 'errors')}`;
  const summaries = r.summaries ?? 0;
  if (summaries > 0) description += ` · ${summariesText(summaries)}`;
  const replaced = r.replaced ?? 0;
  if (replaced > 0) description += ` · ${replacedText(replaced)}`;
  if ((r.out_of_range ?? 0) > 0) description += ` · ${t('{n} outside the date range', { n: int(r.out_of_range ?? 0) })}`;
  if (r.imported >= SPEED_MIN_HANDS && (r.hands_per_sec ?? 0) > 0) description += ` · ${handsPerSec(r.hands_per_sec ?? 0)}`;
  if ((r.tournament_hands ?? 0) > 0) description += `. ${tournamentHandsNote(r.tournament_hands ?? 0)}`;
  if (r.cancelled) return { kind: 'info', title: t('Import cancelled'), description };
  if (r.imported === 0 && summaries === 0 && replaced === 0) return { kind: 'info', title: t('No new hands'), description };
  return { kind: 'success', title: t('Import completed'), description };
}

export function importFailedMessage(error: string | null | undefined): ToastMessage {
  return { kind: 'error', title: t('Import failed'), description: error || t('Unknown error') };
}

export function rebuildCompletedMessage(hands: number): ToastMessage {
  return { kind: 'success', title: t('Statistics rebuilt'), description: t('{n} {hands} recalculated', { n: int(hands), hands: plural(hands, 'hand', 'hands') }) };
}

export function rebuildFailedMessage(error: string): ToastMessage {
  return { kind: 'error', title: t('Rebuilding stats failed'), description: error };
}

export function storageUpgradedMessage(): ToastMessage {
  return {
    kind: 'success',
    title: t('Database upgraded'),
    description: t('Converted to the new file format. The previous copy is listed under Data › This computer.'),
  };
}

/** Whole-database hand count: sum over every workspace. */
export function totalHands(workspaces: ReadonlyArray<{ hand_count: number }>): number {
  return workspaces.reduce((sum, w) => sum + (w.hand_count || 0), 0);
}

/** True when the bytes start with the zip magic "PK". */
export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

export const BUSY_TITLE = t('An import, restore or rebuild is running');
