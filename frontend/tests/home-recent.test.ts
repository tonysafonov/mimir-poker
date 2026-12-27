import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RECENT_DAYS, lastSession, recentQuery, recentStep, reviewChanges, sessionQuery } from '../src/lib/home/recent';
import type { ReportQuery } from '../src/lib/reports/types';
import type { SessionRow } from '../src/lib/sessions/types';

const row = (start: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id: 1, number: 1, start, last_hand_at: start, end: start, duration_s: 600, is_live: false, hands: 10, won: 0, won_ev: 0, won_bb: 0, won_ev_bb: 0,
  tournaments: null, chipev_t: null, filter: { k: 'session', start, end: start }, ...over,
});

test('last session: the newest of the list, whatever its order', () => {
  assert.equal(lastSession(undefined), null);
  assert.equal(lastSession([]), null);
  const rows = [row('2026-11-01T10:00:00'), row('2026-11-07T21:00:00'), row('2026-10-01T09:00:00')];
  assert.equal(lastSession(rows)?.start, '2026-11-07T21:00:00');
});

const base: ReportQuery = { workspace_id: 1, chain: [], player_id: 7 };

test('last session: its curve is the career narrowed to the session step', () => {
  const q = sessionQuery(base, row('2026-11-07T21:00:00'));
  assert.deepEqual(q?.chain, [{ k: 'session', start: '2026-11-07T21:00:00', end: '2026-11-07T21:00:00' }]);
  assert.equal(q?.player_id, 7);
  assert.equal(sessionQuery(base, row('x', { filter: { k: 'pos', v: ['BTN'] } })), null);
});

test('review: the bar takes the session type only when it shows the other one', () => {
  const r = row('2026-11-07T21:00:00');
  assert.deepEqual(reviewChanges('cash', 'cash', r), { sessionType: null, step: r.filter });
  assert.deepEqual(reviewChanges('cash', 'tournament', r), { sessionType: 'tournament', step: r.filter });
  assert.deepEqual(reviewChanges('tournament', 'cash', r), { sessionType: 'cash', step: r.filter });
  assert.equal(reviewChanges('cash', 'cash', row('x', { filter: { k: 'pos', v: ['BTN'] } })), null);
});

test('recent: the last 30 days up to now, added to the career query', () => {
  assert.equal(RECENT_DAYS, 30);
  const now = new Date('2026-11-12T12:00:00Z');
  const step = recentStep(now);
  assert.ok(step && step.k === 'date' && step.from && !step.to);
  if (step?.k !== 'date' || !step.from) return;
  // A local minute on the computer's clock: 30 days before now, give or take the zone
  const days = (now.getTime() - Date.parse(step.from)) / 86_400_000;
  assert.ok(Math.abs(days - RECENT_DAYS) < 1.01, `window of ${days} days`);
  const q = recentQuery({ ...base, session_type: 'tournament' }, now);
  assert.deepEqual(q?.chain, [step]);
  assert.equal(q?.session_type, 'tournament');
  // The career query itself is left alone
  assert.deepEqual(base.chain, []);
});
