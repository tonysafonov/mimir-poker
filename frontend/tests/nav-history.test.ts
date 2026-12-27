/**
 * Tests for Back / Forward over the app's steps (lib/modern/nav-history.ts).
 * Run: cd frontend && npx tsx --test tests/nav-history.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_FILTER, pushStep, truncateTo, type ModernFilter } from '../src/lib/modern/filter';
import {
  EMPTY_NAV, FRESH_KEY, NAV_HISTORY_CAP, afterFilterChange, arrive, canGoBack, canGoForward, current, filterChangeKind, mount, navCommand, navShortcut, parseNav, record, rememberScroll, routerTakesClick, sameFilter, scrollReached, serializeNav,
  type NavEntry, type NavHistory,
} from '../src/lib/modern/nav-history';

const ws = 1;
const allHands = EMPTY_FILTER;
const srp = pushStep(allHands, { k: 'pos', v: ['BTN'] });
const srpLine = pushStep(srp, { k: 'vs_pos', v: ['BB'] });

const entry = (key: string, filter: ModernFilter, path = '/explore/spots', workspace = ws): NavEntry => ({ key, path, workspace, filter });

/** The spots walk from the owner's report: open a map row, a line, cut back with a crumb. */
function walk(): NavHistory {
  let h = mount(EMPTY_NAV, entry('a', allHands));
  h = arrive(h, 'PUSH', entry('b', srp)).history;
  h = arrive(h, 'PUSH', entry('c', srpLine)).history;
  h = arrive(h, 'PUSH', entry('d', truncateTo(srpLine, 0))).history;
  return h;
}

test('a mount on an unknown location starts one entry, nothing to go to', () => {
  const h = mount(EMPTY_NAV, entry('a', allHands));
  assert.equal(h.index, 0);
  assert.equal(canGoBack(h), false);
  assert.equal(canGoForward(h), false);
});

test('a push adds an entry after the current one, Back becomes possible', () => {
  const h = walk();
  assert.equal(h.entries.length, 4);
  assert.equal(h.index, 3);
  assert.equal(canGoBack(h), true);
  assert.equal(canGoForward(h), false);
});

test('a POP to a known entry restores its filter, then Forward to the next one', () => {
  const back = arrive(walk(), 'POP', entry('c', truncateTo(srpLine, 0)));
  assert.deepEqual(back.restore, srpLine);
  assert.equal(back.history.index, 2);
  assert.equal(canGoForward(back.history), true);
  const forward = arrive(back.history, 'POP', entry('d', srpLine));
  assert.deepEqual(forward.restore, truncateTo(srpLine, 0));
  assert.equal(forward.history.index, 3);
});

test('a push after Back drops the forward entries', () => {
  const back = arrive(walk(), 'POP', entry('b', srpLine)).history;
  const h = arrive(back, 'PUSH', entry('e', allHands, '/explore/stats')).history;
  assert.deepEqual(h.entries.map((e) => e.key), ['a', 'b', 'e']);
  assert.equal(canGoForward(h), false);
});

test('a router REPLACE takes the current entry under its new key, with the filter it arrived with', () => {
  const { history, restore } = arrive(walk(), 'REPLACE', entry('d2', srp, '/explore/spots?tab=ranges'));
  assert.equal(restore, null);
  assert.equal(history.entries.length, 4);
  assert.deepEqual(current(history), entry('d2', srp, '/explore/spots?tab=ranges'));
});

test('a REPLACE on an empty history starts it', () => {
  const { history } = arrive(EMPTY_NAV, 'REPLACE', entry('x', srp));
  assert.equal(history.index, 0);
});

test('a POP to an entry of another workspace moves there without its filter', () => {
  const h = walk();
  const { history, restore } = arrive(h, 'POP', entry('b', allHands, '/explore/spots', 2));
  assert.equal(restore, null);
  assert.equal(history.index, 1);
  assert.equal(current(history)?.workspace, 2);
  assert.deepEqual(current(history)?.filter, allHands);
});

test('a POP with a ?f= link does not restore: the link wins', () => {
  const { restore, history } = arrive(walk(), 'POP', entry('b', srpLine), false);
  assert.equal(restore, null);
  assert.deepEqual(current(history)?.filter, srpLine);
});

test('a POP to an unknown entry (one the cap dropped) goes in front: the known entries stay for Forward', () => {
  const { history, restore } = arrive(walk(), 'POP', entry('zz', srp));
  assert.equal(restore, null);
  assert.deepEqual(history.entries.map((e) => e.key), ['zz', 'a', 'b', 'c', 'd']);
  assert.equal(history.index, 0);
  assert.equal(canGoForward(history), true);
  // Forward lands on the next known entry and brings its filter back
  const forward = arrive(history, 'POP', entry('a', srpLine));
  assert.deepEqual(forward.restore, allHands);
  assert.equal(forward.history.index, 1);
});

test('a Back past the cap, then Forward: every later entry keeps its own filter', () => {
  let h = mount(EMPTY_NAV, entry('k0', allHands));
  for (let i = 1; i <= NAV_HISTORY_CAP + 2; i++) h = arrive(h, 'PUSH', entry(`k${i}`, i % 2 ? srp : allHands)).history;
  // the window walks back by its own history to k3, then k2 (the cap dropped k0 to k2)
  for (let i = NAV_HISTORY_CAP + 1; i >= 3; i--) h = arrive(h, 'POP', entry(`k${i}`, allHands)).history;
  h = arrive(h, 'POP', entry('k2', allHands)).history;
  assert.equal(h.entries.length, NAV_HISTORY_CAP);
  assert.equal(h.index, 0);
  const forward = arrive(h, 'POP', entry('k3', allHands));
  assert.deepEqual(forward.restore, srp);
  assert.equal(canGoForward(forward.history), true);
});

test('a mount on a known location (reload, workspace switch) keeps the entries and takes the new filter', () => {
  const back = arrive(walk(), 'POP', entry('b', allHands)).history;
  const h = mount(back, entry('b', allHands));
  assert.equal(h.index, 1);
  assert.equal(h.entries.length, 4);
  assert.deepEqual(current(h)?.filter, allHands);
  assert.equal(canGoForward(h), true);
});

test('a mount matches the path too: a typed URL with the same key is a new start', () => {
  const h = mount(walk(), entry('d', allHands, '/explore/hands'));
  assert.equal(h.entries.length, 1);
});

test('a fresh load of the same path (key "default") has no forward entries', () => {
  let h = mount(EMPTY_NAV, entry(FRESH_KEY, allHands));
  h = arrive(h, 'PUSH', entry('b', srp)).history;
  h = arrive(h, 'PUSH', entry('c', srpLine)).history;
  // the URL typed again: the router calls it "default" too
  const again = mount(h, entry(FRESH_KEY, srp), true);
  assert.equal(again.entries.length, 1);
  assert.equal(canGoForward(again), false);
  assert.deepEqual(current(again)?.filter, srp);
});

/** An entry with the router's position in the window's history. */
const at = (key: string, idx: number, filter: ModernFilter = allHands): NavEntry => ({ ...entry(key, filter), idx });

test('a reload of the first entry (key "default") keeps the forward entries the window keeps', () => {
  let h = mount(EMPTY_NAV, at(FRESH_KEY, 0), true);
  h = arrive(h, 'PUSH', at('b', 1, srp)).history;
  h = arrive(h, 'PUSH', at('c', 2, srpLine)).history;
  h = arrive(h, 'POP', at(FRESH_KEY, 0)).history;
  h = arrive(h, 'POP', at(FRESH_KEY, 0)).history;
  // the reload: same key, not a fresh load
  const reloaded = mount(h, at(FRESH_KEY, 0, srp));
  assert.deepEqual(reloaded.entries.map((e) => e.key), [FRESH_KEY, 'b', 'c']);
  assert.equal(reloaded.index, 0);
  assert.equal(canGoBack(reloaded), false);
  assert.equal(canGoForward(reloaded), true);
  // Forward brings b back with its filter
  const forward = arrive(reloaded, 'POP', at('b', 1, allHands));
  assert.deepEqual(forward.restore, srp);
  assert.equal(forward.history.index, 1);
  assert.equal(canGoBack(forward.history), true);
});

test('a Forward POP to an entry the history lost lands after the current one: Back stays, Forward goes', () => {
  // the history knows only the first entry (lost the rest), the window still has b and c after it
  const h = mount(EMPTY_NAV, at(FRESH_KEY, 0));
  const { history, restore } = arrive(h, 'POP', at('b', 1, srp));
  assert.equal(restore, null);
  assert.deepEqual(history.entries.map((e) => e.key), [FRESH_KEY, 'b']);
  assert.equal(history.index, 1);
  assert.equal(canGoBack(history), true);
  assert.equal(canGoForward(history), false);
});

test('an unknown POP goes between the known entries by its place in the window\'s history', () => {
  let h = mount(EMPTY_NAV, at('a', 3));
  h = arrive(h, 'PUSH', at('e', 7)).history;
  h = arrive(h, 'PUSH', at('f', 8)).history;
  const { history } = arrive(h, 'POP', at('c', 5, srp));
  assert.deepEqual(history.entries.map((e) => e.key), ['a', 'c', 'e', 'f']);
  assert.equal(history.index, 1);
  assert.equal(canGoBack(history), true);
  assert.equal(canGoForward(history), true);
  // an earlier one goes in front
  const earlier = arrive(h, 'POP', at('z', 1)).history;
  assert.deepEqual(earlier.entries.map((e) => e.key), ['z', 'a', 'e', 'f']);
  assert.equal(earlier.index, 0);
});

test('an unknown POP after the known entries at the cap drops the oldest, in front it drops the newest', () => {
  // the window's entries 10 to 109 known, the current one second to last
  let h = mount(EMPTY_NAV, at('k0', 10));
  for (let i = 1; i < NAV_HISTORY_CAP; i++) h = arrive(h, 'PUSH', at(`k${i}`, i + 10)).history;
  h = arrive(h, 'POP', at(`k${NAV_HISTORY_CAP - 2}`, NAV_HISTORY_CAP + 8)).history;
  const after = arrive(h, 'POP', at('next', NAV_HISTORY_CAP + 20)).history;
  assert.equal(after.entries.length, NAV_HISTORY_CAP);
  assert.equal(after.entries[0].key, 'k1');
  assert.equal(current(after)?.key, 'next');
  const before = arrive(h, 'POP', at('older', 2)).history;
  assert.equal(before.entries.length, NAV_HISTORY_CAP);
  assert.equal(before.entries[0].key, 'older');
  assert.equal(before.entries[NAV_HISTORY_CAP - 1].key, `k${NAV_HISTORY_CAP - 2}`);
  assert.equal(before.index, 0);
});

test('restoring an entry and then correcting its filter (a dead comparison) keeps the entries and Forward', () => {
  const back = arrive(walk(), 'POP', entry('b', allHands)).history;
  // an automatic correction is a `replace`, recorded on the current entry
  assert.equal(filterChangeKind(current(back)!.filter, allHands, false), 'replace');
  const fixed = record(back, allHands);
  assert.equal(fixed.entries.length, back.entries.length);
  assert.equal(fixed.index, back.index);
  assert.equal(canGoForward(fixed), true);
  assert.deepEqual(current(fixed)?.filter, allHands);
});

test('the pane\'s scroll per entry: the newest kept, a restore done within a pixel', () => {
  const m = new Map<string, number>();
  rememberScroll(m, 'a', 10, 2);
  rememberScroll(m, 'b', 20, 2);
  rememberScroll(m, 'a', 30, 2);
  rememberScroll(m, 'c', 40, 2);
  assert.deepEqual([...m.entries()], [['a', 30], ['c', 40]]);
  assert.equal(scrollReached(435.5, 436), true);
  assert.equal(scrollReached(0, 436), false);
});

test('the cap keeps the newest entries', () => {
  let h = mount(EMPTY_NAV, entry('k0', allHands));
  for (let i = 1; i <= NAV_HISTORY_CAP + 5; i++) h = arrive(h, 'PUSH', entry(`k${i}`, allHands)).history;
  assert.equal(h.entries.length, NAV_HISTORY_CAP);
  assert.equal(h.index, NAV_HISTORY_CAP - 1);
  assert.equal(h.entries[0].key, 'k6');
  assert.equal(current(h)?.key, `k${NAV_HISTORY_CAP + 5}`);
});

test('record: a change nobody asked for updates the current entry, no new one', () => {
  const h = walk();
  const moved = record(h, srp);
  assert.equal(moved.entries.length, 4);
  assert.deepEqual(current(moved)?.filter, srp);
  assert.equal(record(moved, current(moved)!.filter), moved);
  assert.equal(record(EMPTY_NAV, srp), EMPTY_NAV);
});

test('filterChangeKind: the user\'s step pushes, an automatic change replaces, an equal filter does nothing', () => {
  assert.equal(filterChangeKind(allHands, srp, true), 'push');
  assert.equal(filterChangeKind(allHands, srp, false), 'replace');
  assert.equal(filterChangeKind(srp, JSON.parse(JSON.stringify(srp)) as ModernFilter, true), 'none');
  assert.equal(sameFilter(srp, srpLine), false);
});

// ── A filter step and a navigation in one click (a Stats link to Spots, Open in Hands) ──────────

/**
 * As a memory router (the landing demo) and the browser router both apply it: the click's filter
 * step renders first, still on the old location; the new location renders after, in a transition.
 */
test('a hand-off: the filter step waits for the navigation the same click started, which takes it', () => {
  const stats = allHands;
  const spotsFilter = srp;
  let h = mount(EMPTY_NAV, entry('a', stats, '/explore/stats'));
  // the filter renders first, the location is still the one being left
  assert.equal(afterFilterChange(h, spotsFilter, true, { key: 'a', handOff: 'a' }), 'wait');
  // the old rule pushed an entry of the old URL here: the click landed back on Stats
  assert.equal(afterFilterChange(h, spotsFilter, true, { key: 'a', handOff: null }), 'push');
  // nothing nobody asked for is recorded on the entry being left meanwhile either
  assert.equal(afterFilterChange(h, spotsFilter, false, { key: 'a', handOff: 'a' }), 'wait');
  // the new location arrives with the filter: one new entry, nothing left to do
  h = arrive(h, 'PUSH', entry('b', spotsFilter, '/explore/spots')).history;
  assert.equal(afterFilterChange(h, spotsFilter, false, { key: 'b', handOff: 'a' }), 'none');
  assert.equal(h.entries.length, 2);
  assert.equal(current(h)?.path, '/explore/spots');
  // Back: Stats with the filter it showed
  const back = arrive(h, 'POP', entry('a', spotsFilter, '/explore/stats'));
  assert.equal(back.restore, stats);
});

test('a hand-off with a URL replace (Report on this player): the replacing entry takes the step, no extra entry', () => {
  const names = '/opponents?view=names&player=7';
  const target = { ...allHands, player: { kind: 'player' as const, id: 7, username: 'villain', site: 'GGPoker' } };
  let h = mount(EMPTY_NAV, entry('a', allHands, '/opponents'));
  h = arrive(h, 'PUSH', entry('b', allHands, names)).history;
  // the target renders first, the panel's URL still on screen: the old rule pushed that URL back
  assert.equal(afterFilterChange(h, target, true, { key: 'b', handOff: null }), 'push');
  assert.equal(afterFilterChange(h, target, true, { key: 'b', handOff: 'b' }), 'wait');
  // the replace arrives with the new target: the entry it replaces takes it, under the new key
  h = arrive(h, 'REPLACE', entry('c', target, '/opponents?view=names')).history;
  assert.equal(afterFilterChange(h, target, false, { key: 'c', handOff: 'b' }), 'none');
  assert.equal(h.entries.length, 2);
  assert.deepEqual(current(h), entry('c', target, '/opponents?view=names'));
  // Back: the list before the panel, with its filter
  const back = arrive(h, 'POP', entry('a', target, '/opponents'));
  assert.equal(back.restore, allHands);
});

const click = (over: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }> = {}) =>
  ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...over });

test('a link click is a hand-off only when the router opens it in this window', () => {
  assert.equal(routerTakesClick(click()), true);
  assert.equal(routerTakesClick(click(), '_self'), true);
  // a new tab or window (refused by the desktop app): the location never changes, so no wait
  assert.equal(routerTakesClick(click({ metaKey: true })), false);
  assert.equal(routerTakesClick(click({ ctrlKey: true })), false);
  assert.equal(routerTakesClick(click({ shiftKey: true })), false);
  assert.equal(routerTakesClick(click({ altKey: true })), false);
  assert.equal(routerTakesClick(click({ button: 1 })), false);
  assert.equal(routerTakesClick(click({ defaultPrevented: true })), false);
  assert.equal(routerTakesClick(click(), '_blank'), false);
});

test('a filter step without a navigation is an entry of its own; a hand-off from another location is spent', () => {
  const h = mount(EMPTY_NAV, entry('b', allHands));
  assert.equal(afterFilterChange(h, srp, true, { key: 'b', handOff: null }), 'push');
  assert.equal(afterFilterChange(h, srp, true, { key: 'b', handOff: 'a' }), 'push');
  assert.equal(afterFilterChange(h, srp, false, { key: 'b', handOff: null }), 'record');
  assert.equal(afterFilterChange(h, allHands, true, { key: 'b', handOff: 'b' }), 'none');
  assert.equal(afterFilterChange(EMPTY_NAV, srp, true, { key: 'b', handOff: null }), 'none');
});

test('sessionStorage round trip, malformed input is the empty history', () => {
  const h = arrive(walk(), 'POP', entry('b', srp)).history;
  assert.deepEqual(parseNav(serializeNav(h)), h);
  const placed = arrive(mount(EMPTY_NAV, { ...entry('a', srp), idx: 0 }), 'PUSH', { ...entry('b', allHands), idx: 1 }).history;
  assert.deepEqual(parseNav(serializeNav(placed)), placed);
  assert.deepEqual(parseNav(JSON.stringify({ entries: [{ ...JSON.parse(serializeNav(placed)).entries[0], idx: 'x' }], index: 0 })), EMPTY_NAV);
  assert.deepEqual(parseNav(null), EMPTY_NAV);
  assert.deepEqual(parseNav('not json'), EMPTY_NAV);
  assert.deepEqual(parseNav('{"entries":[{"key":1}],"index":0}'), EMPTY_NAV);
  assert.deepEqual(parseNav(JSON.stringify({ entries: [], index: 0 })), EMPTY_NAV);
  assert.deepEqual(parseNav(JSON.stringify({ ...JSON.parse(serializeNav(h)), index: 9 })), EMPTY_NAV);
});

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code: string }> = {}) =>
  ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

test('shortcuts: ⌘[ / ⌘] on a Mac, Ctrl elsewhere, Alt+arrows on both', () => {
  assert.equal(navCommand(key('[', { metaKey: true }), true, false), -1);
  assert.equal(navCommand(key(']', { metaKey: true }), true, false), 1);
  assert.equal(navCommand(key('[', { ctrlKey: true }), true, false), null);
  assert.equal(navCommand(key('[', { ctrlKey: true }), false, false), -1);
  assert.equal(navCommand(key(']', { ctrlKey: true }), false, false), 1);
  assert.equal(navCommand(key('[', { metaKey: true }), false, false), null);
  assert.equal(navCommand(key('ArrowLeft', { altKey: true }), true, false), -1);
  assert.equal(navCommand(key('ArrowRight', { altKey: true }), false, false), 1);
  // A Russian layout types х there: the physical key counts
  assert.equal(navCommand(key('х', { metaKey: true, code: 'BracketLeft' }), true, false), -1);
});

test('shortcuts never fire while typing, with Shift, or without the modifier', () => {
  assert.equal(navCommand(key('[', { metaKey: true }), true, true), null);
  assert.equal(navCommand(key('ArrowLeft', { altKey: true }), true, true), null);
  assert.equal(navCommand(key('[', { metaKey: true, shiftKey: true }), true, false), null);
  assert.equal(navCommand(key('['), true, false), null);
  assert.equal(navCommand(key('ArrowLeft'), true, false), null);
  assert.equal(navCommand(key('ArrowLeft', { altKey: true, metaKey: true }), true, false), null);
});

test('shortcut labels', () => {
  assert.equal(navShortcut(-1, true), '⌘[');
  assert.equal(navShortcut(1, false), 'Ctrl+]');
});
