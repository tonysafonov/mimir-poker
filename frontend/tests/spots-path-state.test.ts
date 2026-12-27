/**
 * The Spots path as state (lib/spots/spot-path-state.ts) and the spot pill of the global filter
 * (lib/modern/filter.ts `ModernFilter.spot`): the path lives in `?spot=` and per workspace, a click
 * pushes and an arrow replaces, Back / Forward bring it back with the URL, a hand-off splits a
 * chain into the path and the steps that stay global, "Use in other tabs" is one pill the Spots tab doesn't read. Our own rules, not
 * checked against Hand2Note.
 * Run: cd frontend && npx tsx --test tests/spots-path-state.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMPTY_FILTER, applySpot, clearSpot, parseFilter, pushSteps, serializeFilter, setSpotPill, toQuery, withSessionType, withoutSpotPill, type ModernFilter,
} from '../src/lib/modern/filter';
import { EMPTY_NAV, arrive, mount, type NavEntry } from '../src/lib/modern/nav-history';
import type { Step } from '../src/lib/reports/types';
import { FLOP_POTS_STEP, ROOT_PATH, type SpotPath } from '../src/lib/spots/columns';
import { spotPillView } from '../src/lib/spots/path';
import {
  SPOT_PARAM, arrivalPath, parsePath, pathFromSearch, pathNav, readSpotParam, samePath, searchWithPath, serializePath, takeSpotPath,
} from '../src/lib/spots/spot-path-state';

const DATE: Step = { k: 'date', from: '2026-01-01' };
const POT: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] };
const BTN: Step = { k: 'pos', v: ['BTN'] };
const FLOP: Step = { k: 'sline', street: 'flop', v: ['xB*'] };
const ROW: Step = { k: 'row', key: 'cbet_flop', label: 'Flop CBet' } as Step;
const NODE: SpotPath = { branch: 'pot', steps: [POT, BTN, FLOP] };

test('a path round-trips through ?spot=, labels kept, other parameters left alone (the gone ?tab= leaves)', () => {
  const search = searchWithPath('?f=x&tab=range', NODE);
  const params = new URLSearchParams(search);
  assert.equal(params.get('f'), 'x');
  assert.equal(params.get('tab'), null);
  assert.ok(params.get(SPOT_PARAM));
  assert.deepEqual(pathFromSearch(search), NODE);
  const labelled: SpotPath = { branch: null, steps: [ROW] };
  assert.deepEqual(parsePath(serializePath(labelled)), labelled);
  // the root is written too: "All hands" chosen is not "no parameter"
  const root = searchWithPath(search, ROOT_PATH);
  assert.deepEqual(pathFromSearch(root), ROOT_PATH);
  assert.equal(pathFromSearch('?f=x'), null);
});

test('a path names its workspace: another workspace ignores it, a link without one opens anywhere', () => {
  const search = searchWithPath('', NODE, 1);
  assert.deepEqual(readSpotParam(search, 1), { path: NODE, foreign: false });
  assert.deepEqual(readSpotParam(search, 2), { path: null, foreign: true });
  assert.deepEqual(readSpotParam(searchWithPath('', NODE), 2), { path: NODE, foreign: false });
  assert.deepEqual(readSpotParam('', 2), { path: null, foreign: false });
  // workspace B arriving on A's URL: B's own stored path, written over A's
  const storedB: SpotPath = { branch: 'pot', steps: [POT] };
  assert.deepEqual(arrivalPath({ url: null, foreign: true, stored: storedB }), { path: storedB, source: 'stored', write: true });
  // B has none: the root, still written over A's
  assert.deepEqual(arrivalPath({ url: null, foreign: true, stored: null }), { path: ROOT_PATH, source: 'root', write: true });
});

test('an opened branch with nothing chosen keeps its branch; steps say theirs', () => {
  const start: SpotPath = { branch: 'start', steps: [] };
  assert.deepEqual(parsePath(serializePath(start)), start);
  assert.deepEqual(parsePath(serializePath({ branch: 'pot', steps: [FLOP_POTS_STEP] })), { branch: 'pot', steps: [FLOP_POTS_STEP] });
  // a wrong branch beside steps that say the other one: the steps win
  assert.equal(parsePath(JSON.stringify({ b: 'start', s: [POT, BTN] }))?.branch, 'pot');
});

test('read leniently: a bare list, scope steps out, lines settled, junk is no path', () => {
  assert.deepEqual(parsePath(JSON.stringify([DATE, POT, BTN])), { branch: 'pot', steps: [POT, BTN] });
  // a turn line without a flop line can't stand
  const turn: Step = { k: 'sline', street: 'turn', v: ['xB*'] };
  assert.deepEqual(parsePath(JSON.stringify([POT, BTN, turn]))?.steps, [POT, BTN]);
  assert.equal(parsePath('not json'), null);
  assert.equal(parsePath('{"x":1}'), null);
  assert.equal(parsePath(null), null);
  assert.deepEqual(parsePath(JSON.stringify([1, null, { k: 'pos', v: ['CO'] }]))?.steps, [{ k: 'pos', v: ['CO'] }]);
});

test('a click pushes a history entry, an arrow key replaces it, the same path does nothing', () => {
  const next: SpotPath = { branch: 'pot', steps: [POT, BTN] };
  assert.equal(pathNav(NODE, next, 'click'), 'push');
  assert.equal(pathNav(NODE, next, 'move'), 'replace');
  assert.equal(pathNav(NODE, { ...NODE, steps: NODE.steps.map((s) => ({ ...s })) }, 'click'), 'none');
  assert.equal(samePath(NODE, { ...NODE, branch: 'start' }), false);
});

test('Back / Forward: each entry keeps its URL, so its path comes back with it', () => {
  const at = (key: string, path: SpotPath): NavEntry => ({ key, path: `/explore/spots${searchWithPath('', path)}`, workspace: 1, filter: EMPTY_FILTER });
  const a = at('a', { branch: 'pot', steps: [POT, BTN] });
  const b = at('b', NODE);
  let h = mount(EMPTY_NAV, a);
  h = arrive(h, 'PUSH', b).history;
  const back = arrive(h, 'POP', a);
  assert.equal(back.history.index, 0);
  const entry = back.history.entries[back.history.index];
  assert.deepEqual(pathFromSearch(entry.path.slice(entry.path.indexOf('?'))), { branch: 'pot', steps: [POT, BTN] });
  const forward = arrive(back.history, 'POP', b);
  const again = forward.history.entries[forward.history.index];
  assert.deepEqual(pathFromSearch(again.path.slice(again.path.indexOf('?'))), NODE);
});

// ── a hand-off splits a chain (a Stats link, a saved spot opened on Spots, the note's button) ──

test('a hand-off: the spot steps become the path; the scope stays global', () => {
  const taken = takeSpotPath([DATE, POT, BTN, FLOP]);
  assert.deepEqual(taken, { moved: NODE, kept: [DATE] });
  assert.equal(takeSpotPath([DATE, BTN]), null);
});

test('a Stats link: the seat picked before stays global, the stat\'s row moves in', () => {
  const taken = takeSpotPath([DATE, BTN, ROW]);
  assert.deepEqual(taken?.moved, { branch: null, steps: [ROW] });
  assert.deepEqual(taken?.kept, [DATE, BTN]);
});

test('arrival: the URL first (the root too), then the stored one, else the root', () => {
  const stored: SpotPath = { branch: 'pot', steps: [POT, BTN] };
  assert.deepEqual(arrivalPath({ url: NODE, stored }), { path: NODE, source: 'url', write: false });
  // the rail (no ?spot=): the stored path, written into the URL
  assert.deepEqual(arrivalPath({ url: null, stored }), { path: stored, source: 'stored', write: true });
  assert.deepEqual(arrivalPath({ url: null, stored: ROOT_PATH }), { path: ROOT_PATH, source: 'root', write: false });
});

test('the root stays chosen once a path was stored: the URL says root, so the stored path never comes back', () => {
  const stored: SpotPath = { branch: 'pot', steps: [POT, BTN] };
  // "Back to all hands", ⌫ on the first column, the path line's "All hands": the URL now holds the root
  const url = pathFromSearch(searchWithPath(searchWithPath('', stored, 1), ROOT_PATH, 1), 1);
  assert.deepEqual(arrivalPath({ url, stored }), { path: ROOT_PATH, source: 'url', write: false });
});

// ── "Use in other tabs" ───────────────────────────────────────────────────────────────────────

const base: ModernFilter = { ...EMPTY_FILTER, steps: [DATE] };

test('the spot pill applies on the other tabs, after the user\'s own steps; the Spots tab reads without it', () => {
  const f = setSpotPill(pushSteps(base, [{ k: 'cells', v: ['AA'] } as Step]), [DATE, POT, BTN, FLOP]);
  assert.deepEqual(f.spot, { steps: [POT, BTN, FLOP] });
  assert.deepEqual(f.steps, [DATE, { k: 'cells', v: ['AA'] }]);
  const chain = toQuery(f, 1).chain;
  assert.deepEqual(chain.slice(-3), [POT, BTN, FLOP]);
  assert.equal(toQuery(withoutSpotPill(f), 1).chain.length, 2);
  // never moved back into the Spots path: it isn't among the global steps
  assert.equal(takeSpotPath(f.steps), null);
});

test('the pill keeps its lines next to a hand-start faced step of the user\'s: every query applies what the pill shows', () => {
  const faced: Step = { k: 'faced', street: 'preflop', a: 'open_raise' };
  const turn: Step = { k: 'sline', street: 'turn', v: ['Xx'] };
  const f = setSpotPill(pushSteps(base, [faced]), [POT, BTN, FLOP, turn]);
  assert.deepEqual(f.spot, { steps: [POT, BTN, FLOP, turn] });
  // the faced step anchors the user's preflop line only; the pill's flop and turn lines read under its pot step
  const chain = toQuery(f, 1).chain;
  assert.deepEqual(chain.slice(-4), [POT, BTN, FLOP, turn]);
  assert.ok(chain.some((s) => s.k === 'faced'));
  assert.deepEqual(spotPillView(f.spot!.steps).label, spotPillView(chain.slice(-4)).label);
});

test('a line on the bar and the pill\'s line of the same street both apply, each under its own anchor', () => {
  const barPot: Step = { k: 'pot', v: ['three_bet'], role: 'caller', place: 'oop', players: 'heads_up', opp: ['CO'] };
  const barFlop: Step = { k: 'sline', street: 'flop', v: ['Xx'] };
  const f = setSpotPill({ ...base, steps: [DATE, barPot, barFlop] }, [POT, BTN, FLOP]);
  const chain = toQuery(f, 1).chain;
  assert.deepEqual(chain.slice(-5), [barPot, barFlop, POT, BTN, FLOP]);
});

test('the pill is one pill: replaced whole, cleared with no steps, gone with Clear, a spot opened or a session type', () => {
  const f = setSpotPill(base, [POT, BTN]);
  assert.deepEqual(setSpotPill(f, [POT]).spot, { steps: [POT] });
  assert.equal(setSpotPill(f, []).spot, undefined);
  assert.equal(setSpotPill(f, [DATE]).spot, undefined);
  assert.equal(clearSpot(f).spot, undefined);
  assert.equal(applySpot(f, { steps: [ROW] }).spot, undefined);
  assert.equal(withSessionType(f, 'tournament').spot, undefined);
  assert.equal(withoutSpotPill(base), base);
});

test('the pill is stored with the filter; a broken one is dropped', () => {
  const f = setSpotPill(base, [POT, BTN]);
  assert.deepEqual(parseFilter(serializeFilter(f)).spot, { steps: [POT, BTN] });
  assert.equal(parseFilter(JSON.stringify({ ...f, spot: { steps: 'x' } })).spot, undefined);
  assert.equal(parseFilter(JSON.stringify({ ...f, spot: { steps: [DATE] } })).spot, undefined);
});

test('the pill reads as the whole path, its words in the tooltip', () => {
  const view = spotPillView([POT, BTN, { k: 'sline', street: 'flop', v: ['xB'] }]);
  assert.equal(view.label, 'Spot: SRP · Raiser · IP · BTN vs BB › Flop x·B');
  assert.match(view.title, /the button against the big blind › /);
});
