/** Run: cd frontend && npx tsx --test tests/player-target.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasRoom, freshTarget, matchesSearch, parseStoredTarget, roomDetail, roomName, targetCaption, targetKey, targetOf, targetParams } from '../src/lib/players/target.ts';
import { QueryClient } from '@tanstack/query-core';
import { invalidateAliasEdits, isAliasTargetQuery } from '../src/lib/query-policy.ts';
import { sessionsQueryKey } from '../src/lib/sessions/api.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

// generalQueryKey's shape (lib/api-general.ts reads import.meta.env, which node lacks)
const generalQueryKey = (params: object) => ['general', 'grid', params] as const;
import { pickerRows, serverSearch, serverSortBy, type PickerPlayer, type PickerSort } from '../src/lib/players/picker.ts';
import type { AliasTarget, PlayerTarget } from '../src/lib/players/types.ts';
import { queryKeyOf } from '../src/lib/reports/api.ts';

const player: PlayerTarget = { kind: 'player', id: 12, username: 'fishy', site: 'GGPoker' };
const alias1: PlayerTarget = { kind: 'alias', id: 3, name: 'Me', player_count: 1, sites: ['GGPoker'] };
const aliasN: PlayerTarget = { kind: 'alias', id: 4, name: 'Me everywhere', player_count: 2, sites: ['GGPoker', 'PokerStars'] };

test('parseStoredTarget: old shape, new player, new alias, junk', () => {
  assert.deepEqual(parseStoredTarget({ id: 12, username: 'fishy', site: 'GGPoker' }), player);
  assert.deepEqual(parseStoredTarget(player), player);
  assert.deepEqual(parseStoredTarget(aliasN), aliasN);
  assert.deepEqual(parseStoredTarget({ kind: 'alias', id: 5, name: 'X' }), { kind: 'alias', id: 5, name: 'X', player_count: 0, sites: [] });
  for (const bad of [null, undefined, 3, 'x', [], {}, { id: '1', username: 'a', site: 'b' }, { id: 1, username: 'a' },
    { kind: 'alias', id: 1 }, { kind: 'team', id: 1, name: 'a' }, { id: -1, username: 'a', site: 'b' }]) {
    assert.equal(parseStoredTarget(bad), null, JSON.stringify(bad));
  }
});

test('targetCaption: player, alias of one player, alias of several', () => {
  // the room as Hand2Note 4.1.261 shows it ("Hero, GG Network", seen side by side); the
  // stored target keeps our site name
  assert.deepEqual(targetCaption(player), { name: 'fishy', detail: ', GG Network' });
  assert.equal(player.kind === 'player' && player.site, 'GGPoker');
  assert.deepEqual(targetCaption(alias1), { name: 'Me', detail: ', GG Network' });
  assert.deepEqual(targetCaption({ kind: 'players', ids: [5], sites: ['GGPoker'] }), { name: 'Alias', detail: ', GG Network' });
  assert.deepEqual(targetCaption({ ...player, site: 'PokerStars' }), { name: 'fishy', detail: ', PokerStars' });
  assert.deepEqual(targetCaption(aliasN), { name: 'Me everywhere', detail: ', (2 players)' });
  assert.deepEqual(targetCaption({ ...aliasN, name: '  ' }), { name: 'Alias', detail: ', (2 players)' });
});

test("search: Hand2Note's search (whole text, or every word longer than 1 character)", () => {
  assert.ok(matchesSearch('BigFish99', 'fish'));
  assert.ok(matchesSearch('BigFish99', 'big 99'));
  assert.ok(!matchesSearch('BigFish99', 'big shark'));
  assert.ok(matchesSearch('anything', '   '));
  // one long word + a one-letter word: only the whole text counts
  assert.ok(!matchesSearch('fishbat', 'fish a'));
  assert.ok(matchesSearch('a fish a', ' fish a '));
  // the endpoint gets the trimmed text and applies the same rule (backend _search_sql)
  assert.equal(serverSearch(' ab  fishy '), 'ab  fishy');
  assert.equal(serverSearch('fish a'), 'fish a');
  assert.equal(serverSearch('  '), undefined);
});

const players: PickerPlayer[] = [
  { id: 1, username: 'hero_gg', site: 'GGPoker', hands: 100, vpip: 25, pfr: 20, last_seen: null, hero: true },
  { id: 2, username: 'villain', site: 'GGPoker', hands: 5000, vpip: 40, pfr: 10, last_seen: null, hero: false },
  { id: 3, username: 'reg', site: 'PokerStars', hands: 300, vpip: 22, pfr: 18, last_seen: null, hero: false },
];
const aliases: AliasTarget[] = [
  { id: 7, name: 'Shark', player_count: 2, sites: ['GGPoker', 'PokerStars'], hands: 1200, vpip: 23, pfr: 19, last_seen: null,
    players: [{ id: 3, username: 'reg', site: 'PokerStars' }, { id: 8, username: 'reg_gg', site: 'GGPoker' }] },
  { id: 9, name: 'Solo', player_count: 1, sites: ['GGPoker'], hands: 0, vpip: null, pfr: null, last_seen: null,
    players: [{ id: 2, username: 'villain', site: 'GGPoker' }] },
];

test('dialog rows: aliases listed with players by hands, nothing pinned (Hand2Note)', () => {
  const rows = pickerRows(players, aliases, '');
  assert.deepEqual(rows.map((r) => r.key), ['p:2', 'a:7', 'p:3', 'p:1', 'a:9']);
  const shark = rows.find((r) => r.key === 'a:7');
  assert.equal(shark?.room, '2 poker sites');
  assert.equal(shark?.playerCount, 2);
  assert.deepEqual(shark?.target, { kind: 'alias', id: 7, name: 'Shark', player_count: 2, sites: ['GGPoker', 'PokerStars'] });
  assert.equal(rows.find((r) => r.key === 'a:9')?.room, 'GG Network');
  assert.equal(rows.find((r) => r.key === 'p:2')?.room, 'GG Network');
  assert.deepEqual(rows.find((r) => r.key === 'p:2')?.target, { kind: 'player', id: 2, username: 'villain', site: 'GGPoker' });
  assert.equal(aliasRoom([]), '');
});

test('room display names: GGPoker as GG Network, idempotent, others unchanged', () => {
  assert.equal(roomName('GGPoker'), 'GG Network');
  assert.equal(roomName('GG Network'), 'GG Network');
  assert.equal(roomName('PokerStars'), 'PokerStars');
  assert.equal(roomDetail('GGPoker'), ', GG Network');
  assert.equal(roomDetail(null), null);
  assert.equal(roomDetail(''), null);
});

test('dialog rows: header sorting (empty cells last, ties by hands)', () => {
  const keys = (id: PickerSort['id'], desc: boolean) => pickerRows(players, aliases, '', { id, desc }).map((r) => r.key);
  assert.deepEqual(keys('hands', false), ['a:9', 'p:1', 'p:3', 'a:7', 'p:2']);
  assert.deepEqual(keys('name', false), ['p:1', 'p:3', 'a:7', 'a:9', 'p:2']);
  assert.deepEqual(keys('vpip', true), ['p:2', 'p:1', 'a:7', 'p:3', 'a:9']);
  assert.deepEqual(keys('room', false), ['a:7', 'p:2', 'p:1', 'a:9', 'p:3']);
  assert.equal(serverSortBy('name'), 'username');
  assert.equal(serverSortBy('room'), 'site');
  assert.equal(serverSortBy('won_from_hero'), 'won_from_hero');
  assert.equal(serverSortBy('pfr'), 'pfr');
});

test('dialog rows: the search matches nicknames and alias names, not alias members', () => {
  assert.deepEqual(pickerRows(players, aliases, 'shark').map((r) => r.key), ['a:7']);
  assert.deepEqual(pickerRows(players, aliases, 'SOLO').map((r) => r.key), ['a:9']);
  // Shark's members 'reg' / 'reg_gg' and Solo's 'villain' do not find the alias (Name = the alias name)
  assert.deepEqual(pickerRows(players, aliases, 'reg').map((r) => r.key), ['p:3']);
  assert.deepEqual(pickerRows(players, aliases, 'reg gg'), []);
  assert.deepEqual(pickerRows(players, aliases, 'VILL').map((r) => r.key), ['p:2']);
  assert.deepEqual(pickerRows(players, aliases, 'nobody'), []);
});

test('freshTarget: an alias takes its current name, player count and sites from the alias list', () => {
  const stored: PlayerTarget = { kind: 'alias', id: 3, name: 'Old', player_count: 1, sites: ['GGPoker'] };
  const list: AliasTarget[] = [{
    id: 3, name: 'Me', player_count: 2, sites: ['GGPoker', 'PokerStars'], hands: 10, vpip: null, pfr: null,
    last_seen: null, players: [],
  }];
  assert.deepEqual(freshTarget(stored, list), { kind: 'alias', id: 3, name: 'Me', player_count: 2, sites: ['GGPoker', 'PokerStars'] });
  assert.deepEqual(targetCaption(freshTarget(stored, list)), { name: 'Me', detail: ', (2 players)' });
  assert.equal(freshTarget(stored, undefined), stored);          // no list yet
  assert.equal(freshTarget(stored, []), stored);                 // gone: the 404 path drops it
  assert.equal(freshTarget(player, list), player);
  assert.equal(freshTarget(null, list), null);
});

test('pickerRows carries a player\'s colour marker (dot before the nickname); aliases have none', () => {
  const marker = { id: 3, name: 'Fish', color: 'tag-2' };
  const rows = pickerRows(
    [{ id: 1, username: 'fishy', site: 'GGPoker', hands: 5, vpip: null, pfr: null, last_seen: null, hero: false, marker }],
    [], '',
  );
  assert.deepEqual(rows[0].marker, marker);
});

test('targetParams / targetOf / targetKey', () => {
  assert.deepEqual(targetParams(null), {});
  assert.deepEqual(targetParams(player), { player_id: 12 });
  assert.deepEqual(targetParams(aliasN), { alias_id: 4 });
  assert.deepEqual(targetOf({ player_id: 1, alias_id: 2 }), { alias_id: 2 });
  assert.deepEqual(targetOf({ player_id: 1 }), { player_id: 1 });
  assert.deepEqual(targetOf({}), {});
  assert.equal(targetKey(null), 'hero');
  assert.equal(targetKey(player), 'p:12');
  assert.equal(targetKey(aliasN), 'a:4');
});

test('a report on an alias is keyed apart from the player with the same id', () => {
  assert.notEqual(queryKeyOf({ workspace_id: 1, alias_id: 4, chain: [] }), queryKeyOf({ workspace_id: 1, player_id: 4, chain: [] }));
  assert.equal(queryKeyOf({ workspace_id: 1, chain: [] }), JSON.stringify([1, null, '[]']));
});

test('alias edits refetch the queries keyed by an alias, not the player / hero ones', async () => {
  const aliasKeys = [
    ['reports', 'spot', 'session', queryKeyOf({ workspace_id: 1, alias_id: 3, chain: [] })],
    ['reports', 'split', 'tables', queryKeyOf({ workspace_id: 1, alias_id: 3, chain: [] })],
    queryKeys.hands.list({ chain: [], alias_id: 3 }),
    sessionsQueryKey({ workspace_id: 1, alias_id: 3 }),
    generalQueryKey({ alias_id: 3 }),
  ];
  const otherKeys = [
    ['reports', 'spot', 'session', queryKeyOf({ workspace_id: 1, player_id: 3, chain: [] })],
    ['reports', 'spot', null, queryKeyOf({ workspace_id: 1, chain: [] })],
    queryKeys.hands.list({ chain: [], player_id: 3 }),
    sessionsQueryKey({ workspace_id: 1 }),
    generalQueryKey({ player_id: 3 }),
    ['population', 'overview', { alias_id: 3 }],                // not a target-scoped family
  ];
  for (const k of aliasKeys) assert.equal(isAliasTargetQuery({ queryKey: k }), true, JSON.stringify(k));
  for (const k of otherKeys) assert.equal(isAliasTargetQuery({ queryKey: k }), false, JSON.stringify(k));

  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } } });
  for (const k of [...aliasKeys, ...otherKeys, queryKeys.identities.targets(1)]) qc.setQueryData(k, 1);
  await invalidateAliasEdits(qc);
  const stale = (k: readonly unknown[]) => qc.getQueryState(k)?.isInvalidated === true;
  for (const k of aliasKeys) assert.equal(stale(k), true, JSON.stringify(k));
  for (const k of otherKeys) assert.equal(stale(k), false, JSON.stringify(k));
  assert.equal(stale(queryKeys.identities.targets(1)), true);
});
