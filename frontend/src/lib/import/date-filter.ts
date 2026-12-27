/**
 * Pure helpers for the Import dialog's "Hands from" date filter (no React, unit-tested).
 * The dialog always opens on All Time: a remembered narrower range would quietly skip hands on later imports.
 */
import { sessionPresets, type DatePresetDef } from '@/lib/reports/steps';
import type { ImportDateFilter } from './types';

/** Query params every import endpoint takes. */
export interface ImportRange {
  date_from?: string;
  date_to?: string;
}

/** "All Time" plus the presets of the other date filters, without "Last Session" (never offered; none exists in sessionPresets). */
export function importPresets(now: Date = new Date(), dayStartHour?: number): DatePresetDef[] {
  const all = dayStartHour === undefined ? sessionPresets(now) : sessionPresets(now, dayStartHour);
  return all.filter((p) => p.id !== 'all' && p.id !== 'last-session' && p.id !== 'lastsession');
}

/** The range to send: presets are re-derived from `now`, so "Today" stays today. */
export function resolveFilter(filter: ImportDateFilter, now: Date = new Date(), dayStartHour?: number): ImportRange {
  let from = filter.from;
  let to = filter.to;
  if (filter.preset) {
    const p = importPresets(now, dayStartHour).find((x) => x.id === filter.preset);
    if (p) {
      from = p.from;
      to = p.to;
    }
  }
  const out: ImportRange = {};
  if (from) out.date_from = from;
  if (to) out.date_to = to;
  return out;
}

/** A custom range with both ends set must not run backwards. */
export function isValidFilter(filter: ImportDateFilter): boolean {
  return !(filter.from && filter.to && filter.from > filter.to);
}

/** Value of the filter Select: 'all', 'custom' or a preset id. */
export function filterMode(filter: ImportDateFilter): string {
  return filter.preset ?? (filter.from || filter.to ? 'custom' : 'all');
}
