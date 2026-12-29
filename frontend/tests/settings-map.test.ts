/**
 * The Settings page's map (docs/specs/MODERN-UI.md "Settings"): its rows, where old links lead,
 * the one-line summaries of the regular rule and the room clocks.
 * Run: cd frontend && npx tsx --test tests/settings-map.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_ROWS, clocksSummary, regularSummary, settingsRedirect } from '../src/lib/config/settings-map.ts';

test('the page is one short list of rows', () => {
  assert.deepEqual([...SETTINGS_ROWS], ['language', 'scale', 'sessions', 'regulars', 'room-clocks', 'connections', 'updates', 'about']);
});

test('old links lead to their new place', () => {
  assert.equal(settingsRedirect(undefined, ''), null);
  // rows of this page
  for (const [id, to] of [
    ['display', '/configuration'], ['numbers', '/configuration'], ['stat-appearance', '/configuration'],
    ['language', '/configuration#language'], ['scale', '/configuration#scale'],
    ['sessions-dates', '/configuration#sessions'], ['other', '/configuration#sessions'],
    ['players', '/configuration#regulars'], ['regulars', '/configuration#regulars'], ['game-types', '/configuration#regulars'],
    ['color-markers', '/configuration#regulars'],
    ['clocks', '/configuration#room-clocks'], ['room-clocks', '/configuration#room-clocks'], ['poker-sites', '/configuration#room-clocks'],
    ['app', '/configuration#updates'], ['updates', '/configuration#updates'], ['about', '/configuration#about'],
  ]) assert.equal(settingsRedirect(id, ''), to, id);
  // elsewhere
  assert.equal(settingsRedirect('you', ''), '/databases#you');
  assert.equal(settingsRedirect('hero', ''), '/databases#you');
  assert.equal(settingsRedirect('aliases', ''), '/databases#aliases');
  assert.equal(settingsRedirect('import', ''), '/databases#import');
  assert.equal(settingsRedirect('auto-import', ''), '/databases#import');
  assert.equal(settingsRedirect('tags', ''), '/explore/hands#manage-tags');
  assert.equal(settingsRedirect('money', ''), '/money');
  assert.equal(settingsRedirect('rakeback', ''), '/money');
  // a hash naming an old section wins over its group
  assert.equal(settingsRedirect('import', '#room-clocks'), '/configuration#room-clocks');
  assert.equal(settingsRedirect('you', '#aliases'), '/databases#aliases');
  assert.equal(settingsRedirect('players', '#tags'), '/explore/hands#manage-tags');
  assert.equal(settingsRedirect('display', '#stat-appearance'), '/configuration');
  // unknown
  assert.equal(settingsRedirect('nope', ''), '/configuration');
});

test('the regular rule in one line', () => {
  const rule = { min_hands: 10, vpip: [0, 35], pfr: [0, 30], vpip_minus_pfr: [0, 10], limp: [0, 20], auto_reg_hands: 20000 } as const;
  assert.equal(regularSummary({ ...rule, six_max_profile: true, vpip: [0, 35], pfr: [0, 30], vpip_minus_pfr: [0, 10], limp: [0, 20] }),
    '6-max cash · Fish from 10 hands, Reg from 20');
  assert.equal(regularSummary({ ...rule, vpip: [0, 35], pfr: [0, 30], vpip_minus_pfr: [0, 10], limp: [0, 20] }),
    '10+ hands · VPIP ≤ 35 · PFR ≤ 30 · VPIP−PFR ≤ 10 · Limp ≤ 20 · or 20,000+ hands');
  // a lower bound shows as a range; 0 turns the hands override off
  assert.equal(regularSummary({ ...rule, vpip: [12, 35], pfr: [0, 30], vpip_minus_pfr: [0, 10], limp: [0, 20], auto_reg_hands: 0 }),
    '10+ hands · VPIP 12–35 · PFR ≤ 30 · VPIP−PFR ≤ 10 · Limp ≤ 20');
});

test('room clocks in one line: unshifted, or the shifted rooms in the sites order', () => {
  const sites = [{ code: 'GG', name: 'GG Network' }, { code: 'PS', name: 'PokerStars' }, { code: '888', name: '888poker' }];
  assert.equal(clocksSummary({ time_zone_shift: {} }, sites), 'as written in the histories');
  const s = clocksSummary({ time_zone_shift: { PS: -1, GG: 2 } }, sites);
  assert.match(s, /^GG Network \+2 h, PokerStars .1 h$/);
});
