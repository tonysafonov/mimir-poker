/** Typed client for the Reports endpoints (contract in ./types.ts). */
import { stripUiFields } from './steps';
import type {
  HandStrengthResponse,
  PreflopRangeResponse,
  QuickFilter,
  ReportQuery,
  SplitQuery,
  SplitResponse,
  SpotQuery,
  SpotResponse,
  Step,
} from './types';

const BASE = '/api/reports';

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body, (k, v) => (k === 'chain' && Array.isArray(v) ? stripUiFields(v) : v)),
    signal,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      if (j?.detail) detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    } catch {
      // not JSON
    }
    throw new Error(`Reports ${path} failed: ${detail}`);
  }
  return res.json();
}

export function getSplit(q: SplitQuery, signal?: AbortSignal): Promise<SplitResponse> {
  return post('/split', q, signal);
}

export function getSpot(q: SpotQuery, signal?: AbortSignal): Promise<SpotResponse> {
  return post('/spot', q, signal);
}

export function getPreflopRange(q: ReportQuery, signal?: AbortSignal): Promise<PreflopRangeResponse> {
  return post('/preflop-range', q, signal);
}

/** Every postflop street at once. */
export function getHandStrength(q: ReportQuery, signal?: AbortSignal): Promise<HandStrengthResponse> {
  return post('/hand-strength', q, signal);
}

export async function getQuickFilters(): Promise<QuickFilter[]> {
  const res = await fetch(`${BASE}/quick-filters`);
  if (!res.ok) throw new Error(`Quick filters failed: ${res.statusText}`);
  return res.json();
}

/** Query-string value for GET endpoints that accept the chain (`/api/hands`, `/api/reports/graph`). */
export function chainParam(chain: Step[]): string {
  return JSON.stringify(stripUiFields(chain, false));
}

/** The target part of a report query key (shared with the page-0 hand count's placeholder). */
export function reportTargetKey(q: Pick<ReportQuery, 'player_id' | 'alias_id' | 'player_ids'>): number | string | null {
  if (q.alias_id != null) return `a:${q.alias_id}`;
  if (q.player_ids != null && q.player_ids.length > 0) return `m:${q.player_ids.join('-')}`;
  return q.player_id ?? null;
}

/** Stable react-query key part for a query (labels don't change results). */
export function queryKeyOf(q: ReportQuery): string {
  // The target part: the player id (null = the hero), 'a:<id>' for an alias, 'm:<ids>' for a
  // multi-select
  const target = reportTargetKey(q);
  // a tournament query keys apart; a cash key is what it was before session types
  if (q.session_type === 'tournament') return JSON.stringify([q.workspace_id, target, chainParam(q.chain), 'tournament']);
  return JSON.stringify([q.workspace_id, target, chainParam(q.chain)]);
}
