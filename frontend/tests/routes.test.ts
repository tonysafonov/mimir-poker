/**
 * Tests for the route helpers: old URL redirects and the remembered start screen.
 * Run: cd frontend && npx tsx --test tests/routes.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAST_ROUTE_KEY,
  LEGACY_PATHS,
  RAIL_PATHS,
  isLegacyRail,
  legacyRedirect,
  railPathFor,
} from '../src/lib/routes';
import { MODERN_HOME, MODERN_TABS, OLD_SCREEN_REDIRECTS, modernTabFor, resolveModernRoute } from '../src/lib/screens';

test('legacyRedirect: every old top-level URL maps to its new home', () => {
  const expected: Record<string, string> = {
    '/graph': '/explore/results',
    '/range': '/explore/spots',
    '/hands': '/explore/hands',
    '/general': '/explore/stats',
    '/stats': '/extras/stats',
    '/cash-drop': '/extras/cash-drop',
    '/compare': '/extras/compare',
    '/population': '/extras/population',
    '/players': '/extras/players',
    '/settings': '/databases',
    '/settings/workspaces': '/databases',
  };
  for (const [from, to] of Object.entries(expected)) {
    assert.equal(legacyRedirect(from as (typeof LEGACY_PATHS)[number], {}), to, from);
  }
});

test('legacyRedirect: route params carry over', () => {
  assert.equal(legacyRedirect('/stats/:statKey', { statKey: 'vpip' }), '/extras/stats/vpip');
  assert.equal(legacyRedirect('/players/:playerId', { playerId: '42' }), '/extras/players/42');
  assert.equal(
    legacyRedirect('/players/identity/:identityId', { identityId: '7' }),
    '/extras/players/identity/7',
  );
});

test('legacyRedirect: params are re-encoded', () => {
  assert.equal(legacyRedirect('/stats/:statKey', { statKey: 'a b/c' }), '/extras/stats/a%20b%2Fc');
});

test('legacyRedirect: query string (as the router gives it, with its "?") is preserved', () => {
  assert.equal(
    legacyRedirect('/stats/:statKey', { statKey: 'pfr' }, '?pos=BTN&stakes=0.25'),
    '/extras/stats/pfr?pos=BTN&stakes=0.25',
  );
  assert.equal(legacyRedirect('/general', {}, '?x=1'), '/explore/stats?x=1');
  assert.equal(legacyRedirect('/players', {}, ''), '/extras/players');
});

test('legacyRedirect: hash is kept', () => {
  assert.equal(legacyRedirect('/compare', {}, '?a=1', '#top'), '/extras/compare?a=1#top');
});

test('legacyRedirect: every legacy path lands on a page or a tab', () => {
  for (const from of LEGACY_PATHS) {
    const to = legacyRedirect(from, { statKey: 'k', playerId: '1', identityId: '2' }).split('?')[0];
    assert.ok(railPathFor(to) || MODERN_TABS.some((t) => t.path === to), `${from} -> ${to}`);
  }
});

test('old screen URLs belong to their tab', () => {
  assert.equal(modernTabFor('/reports')?.id, 'spots');
  assert.equal(modernTabFor('/statistics')?.id, 'stats');
  assert.equal(modernTabFor('/sessions')?.id, 'review');
  assert.equal(modernTabFor('/sessions/3')?.id, 'review');
  assert.equal(modernTabFor('/marked')?.id, 'hands');
  assert.equal(modernTabFor('/opponents')?.id, 'opponents');
  assert.equal(modernTabFor('/field')?.id, 'opponents');
  for (const to of Object.values(OLD_SCREEN_REDIRECTS)) {
    assert.ok(MODERN_TABS.some((t) => t.path === to.split('?')[0]), to);
  }
});

test('railPathFor: sub-pages belong to their page', () => {
  assert.equal(railPathFor('/extras/stats/vpip'), '/extras/stats');
  assert.equal(railPathFor('/extras/players/identity/2'), '/extras/players');
  assert.equal(railPathFor('/configuration/updates'), '/configuration');
  assert.equal(railPathFor('/databases/'), '/databases');
});

test('railPathFor: tabs, non-pages and look-alikes are not matched', () => {
  assert.equal(railPathFor('/'), null);
  assert.equal(railPathFor('/home'), null);
  assert.equal(railPathFor('/reports'), null);
  assert.equal(railPathFor('/design'), null);
  assert.equal(railPathFor('/databasesx'), null);
  assert.equal(railPathFor('/extras'), null);
  assert.equal(railPathFor('/stats'), null);
});

test('isLegacyRail: the Extras screens and nothing else', () => {
  for (const p of RAIL_PATHS) assert.equal(isLegacyRail(p), p.startsWith('/extras/'), p);
  assert.equal(isLegacyRail(null), false);
});

test('resolveModernRoute: a stored tab is kept', () => {
  for (const t of MODERN_TABS) assert.equal(resolveModernRoute(t.path), t.path);
});

test('resolveModernRoute: the Opponents tab stored before the rename opens the Field', () => {
  assert.equal(resolveModernRoute('/opponents'), '/field');
  assert.equal(resolveModernRoute('/field'), '/field');
});

test('resolveModernRoute: the Ranges tab stored before it moved into the spot opens Spots', () => {
  assert.equal(resolveModernRoute('/explore/ranges'), '/explore/spots');
});

test('resolveModernRoute: anything else opens Home, including off-rail study screens', () => {
  for (const bad of [null, undefined, '', '/', '/reports', '/databases', '/explore', '/training/practice', '/training/spot', '/focus/x', '//evil.example']) {
    assert.equal(resolveModernRoute(bad), MODERN_HOME, String(bad));
  }
});

test('the start screen is remembered under the key the tabs used before the single layout', () => {
  assert.equal(LAST_ROUTE_KEY, 'ohm.modern.lastRoute');
});
