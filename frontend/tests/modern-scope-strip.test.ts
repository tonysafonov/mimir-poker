/**
 * Tests for the scope strip: which screens have one, what narrows the hands, what a screen does not
 * apply, and the count line.
 * Run: cd frontend && npx tsx --test tests/modern-scope-strip.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EMPTY_FILTER, type ModernFilter } from '../src/lib/modern/filter';
import { appliedChain, narrowingParts, notAppliedPart, showingText, stripScreen } from '../src/lib/modern/scope-strip';
import type { ReportQuery, Step } from '../src/lib/reports/types';
import { MODERN_TABS, SPOT_REVIEW_PATH } from '../src/lib/screens';

const date: Step = { k: 'date', from: '2026-10-01', to: '2026-10-28' };
const stakes: Step = { k: 'stakes', v: ['$0.02/$0.05'] };
const mode = { k: 'mode', v: ['zoom'] } as unknown as Step;
const session: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10' };
const tsize: Step = { k: 'tsize', v: [6] } as unknown as Step;
const btn: Step = { k: 'pos', v: ['BTN'] };
const rfi: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };
const faced: Step = { k: 'faced', street: 'preflop', a: 'open_raise' };

const filter = (...steps: Step[]): ModernFilter => ({ player: null, steps });
const query = (...chain: Step[]): ReportQuery => ({ workspace_id: 1, chain });

// ── which screens ──────────────────────────────────────────────────────────────────────────

test('stripScreen: Home is the whole career, so the strip has nothing to say there', () => {
  assert.equal(stripScreen('/home'), null);
  // Money reads no filter: the hero's money, its own header
  assert.equal(stripScreen('/money'), null);
});

test('stripScreen: every other tab is its own screen', () => {
  for (const tab of MODERN_TABS.filter((t) => t.id !== 'home' && t.id !== 'money' && t.id !== 'opponents')) assert.equal(stripScreen(tab.path), tab.id, tab.path);
});

test('stripScreen: the Field tab is its Field part, or its Names part by the URL', () => {
  assert.equal(stripScreen('/field'), 'field');
  assert.equal(stripScreen('/field', '?view=names'), 'names');
  assert.equal(stripScreen('/field', '?player=42'), 'names');
  assert.equal(stripScreen('/field', '?view=names&player=42&note=add'), 'names');
  assert.equal(stripScreen('/field', '?view=other'), 'field');
  // A player that is not a whole number opens no panel: the screen shows the Field part (fieldUrlPart)
  assert.equal(stripScreen('/field', '?player=abc'), 'field');
  assert.equal(stripScreen('/field', '?player='), 'field');
  assert.equal(stripScreen('/field', '?player=abc&view=names'), 'names');
  assert.equal(stripScreen('/opponents'), 'field');
  assert.equal(stripScreen('/opponents', '?view=names'), 'names');
});

test('stripScreen: Spot Review reads the filter too, under its own name', () => {
  assert.equal(stripScreen(SPOT_REVIEW_PATH), 'spot-review');
});

test('stripScreen: an old screen URL counts as the tab it redirects to', () => {
  assert.equal(stripScreen('/reports'), 'spots');
  assert.equal(stripScreen('/statistics'), 'stats');
  assert.equal(stripScreen('/sessions'), 'review');
  assert.equal(stripScreen('/sessions/3'), 'review');
  assert.equal(stripScreen('/marked'), 'hands');
});

test('stripScreen: no strip where the filter means nothing', () => {
  for (const path of ['/databases', '/configuration', '/extras/stats', '/extras/players', '/training', '/training/practice', '/design']) {
    assert.equal(stripScreen(path), null, path);
  }
});

// ── what narrows ───────────────────────────────────────────────────────────────────────────

test('narrowingParts: nothing narrows, no strip', () => {
  assert.deepEqual(narrowingParts(EMPTY_FILTER, 0), []);
});

test('narrowingParts: the player and the session type do not narrow', () => {
  const player = { kind: 'player', id: 3, username: 'u', site: 'PS' } as const;
  assert.deepEqual(narrowingParts({ player, session_type: 'tournament', steps: [] }, 0), []);
});

test('narrowingParts: the bar\'s order, whatever the order of the steps', () => {
  assert.deepEqual(narrowingParts(filter(btn, mode, stakes, date, session), 0), ['1 session', 'date', 'stakes', 'format', '1 filter']);
});

test('narrowingParts: each scope alone', () => {
  assert.deepEqual(narrowingParts(filter(session), 0), ['1 session']);
  assert.deepEqual(narrowingParts(filter(date), 0), ['date']);
  assert.deepEqual(narrowingParts(filter(stakes), 0), ['stakes']);
  assert.deepEqual(narrowingParts(filter(mode), 0), ['format']);
});

test('narrowingParts: filters are counted, a clean view with them', () => {
  assert.deepEqual(narrowingParts(filter(btn), 0), ['1 filter']);
  assert.deepEqual(narrowingParts(filter(btn, rfi), 0), ['2 filters']);
  assert.deepEqual(narrowingParts(filter(btn), 2), ['3 filters']);
  assert.deepEqual(narrowingParts(EMPTY_FILTER, 1), ['1 filter']);
});

// ── the hands a screen follows ─────────────────────────────────────────────────────────────

test('appliedChain: Focus reads plain steps only', () => {
  assert.deepEqual(appliedChain('focus', [date, btn, rfi, faced]), [date, btn]);
});

test('appliedChain: Stats reads what the matrix takes', () => {
  assert.deepEqual(appliedChain('stats', [date, session, btn, rfi, faced]), [date, session, btn]);
});

test('appliedChain: the Field part reads what the matrix takes, as Stats', () => {
  assert.deepEqual(appliedChain('field', [date, session, btn, rfi, faced]), [date, session, btn]);
});

test('appliedChain: any other screen follows the whole chain, as a copy', () => {
  const chain = [date, btn, rfi];
  for (const screen of ['review', 'spots', 'hands', 'results', 'names', 'spot-review'] as const) {
    const applied = appliedChain(screen, chain);
    assert.deepEqual(applied, chain, screen);
    assert.notEqual(applied, chain, screen);
  }
});

// ── what a screen leaves out ───────────────────────────────────────────────────────────────

test('notAppliedPart: Focus leaves out a spot step, nothing else', () => {
  assert.equal(notAppliedPart('focus', filter(rfi), query(rfi), 'cash', 0), 'Situation not applied here');
  assert.equal(notAppliedPart('focus', filter(date, btn), query(date, btn), 'cash', 0), null);
  assert.equal(notAppliedPart('focus', EMPTY_FILTER, query(), 'cash', 0), null);
});

test('notAppliedPart: Stats leaves out what the matrix can\'t take', () => {
  assert.equal(notAppliedPart('stats', filter(date, rfi), query(date, rfi), 'cash', 0), 'Situation not applied here');
  assert.equal(notAppliedPart('stats', filter(date, btn), query(date, btn), 'cash', 0), null);
  // a spot whose seat the matrix takes: the part that applies is named, not "not applied"
  const pot: Step = { k: 'pot', v: ['single_raised'], role: 'raiser' };
  assert.equal(notAppliedPart('stats', filter(date, pot, { ...btn, label: 'Button' }), query(date, pot, btn), 'cash', 0), 'Only Button applied here');
});

test('notAppliedPart: the Field part leaves out the situation, as Stats', () => {
  assert.equal(notAppliedPart('field', filter(date, rfi), query(date, rfi), 'cash', 0), 'Situation not applied here');
  assert.equal(notAppliedPart('field', filter(date, btn), query(date, btn), 'cash', 0), null);
});

test('notAppliedPart: Stats applies a clean view', () => {
  const clean: ModernFilter = { ...EMPTY_FILTER, clean: { cash: { vs: 'regs', no_hu: true } } };
  assert.equal(notAppliedPart('stats', clean, query(), 'cash', 2), null);
});

test('notAppliedPart: Review names what its list can\'t apply', () => {
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(stakes), 'cash', 0), 'Stakes not applied here');
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(stakes, mode), 'cash', 0), 'Stakes and format not applied here');
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(stakes, mode, tsize), 'cash', 0), 'Stakes, format and table size not applied here');
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(), 'cash', 1), 'Clean view not applied here');
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(stakes), 'cash', 1), 'Stakes and clean view not applied here');
});

test('notAppliedPart: Review applies a date, a session and a position', () => {
  assert.equal(notAppliedPart('review', EMPTY_FILTER, query(date, session, btn), 'cash', 0), null);
});

test('notAppliedPart: the other screens apply everything', () => {
  for (const screen of ['spots', 'hands', 'results', 'names', 'spot-review'] as const) {
    assert.equal(notAppliedPart(screen, filter(stakes, rfi), query(stakes, rfi), 'cash', 1), null, screen);
  }
});

// ── the count ──────────────────────────────────────────────────────────────────────────────

test('showingText: the shown hands of the total', () => {
  assert.equal(showingText(1369, 102_509), 'Showing 1,369 of 102,509 hands');
  assert.equal(showingText(0, 102_509), 'Showing 0 of 102,509 hands');
});

test('showingText: a count on its way', () => {
  assert.equal(showingText(null, 102_509), 'Showing … of 102,509 hands');
  assert.equal(showingText(1369, null), 'Showing 1,369 hands');
  assert.equal(showingText(1, null), 'Showing 1 hand');
  assert.equal(showingText(null, null), 'Showing …');
});
