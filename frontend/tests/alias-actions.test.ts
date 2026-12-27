import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToAliasSummary, aliasOfAccount, canCreateAliasFrom, editableAliasId, planAddToAlias, planAliasSave, reportPlayers, type AliasMembership } from '../src/lib/players/alias-actions';
import { idsKey, idsOfKey, playersTarget, setTargetParams, targetCaption, targetKey, targetOf, targetParams, parseStoredTarget } from '../src/lib/players/target';

const member = (workspace_id: number, player_id: number, username: string) => ({ workspace_id, player_id, username });
const fish: AliasMembership = { id: 7, display_name: 'Fish', aliases: [member(1, 3, 'a'), member(1, 4, 'b'), member(2, 9, 'z')] };
const regs: AliasMembership = { id: 8, display_name: 'Regs', aliases: [member(1, 5, 'c')] };
const fishTarget = { kind: 'alias' as const, id: 7, name: 'Fish', player_count: 2, sites: [] };

// The alias actions act on the player ids of the report player
test('report players of every target kind', () => {
  assert.deepEqual(reportPlayers(null, [], { player_id: 1, username: 'Hero' }, 1), [{ id: 1, username: 'Hero' }]);
  assert.deepEqual(reportPlayers(null, [], { username: 'Hero' }, 1), []);
  assert.deepEqual(reportPlayers({ kind: 'player', id: 2, username: 'x', site: 'GG' }, [], null, 1), [{ id: 2, username: 'x' }]);
  // an alias: its accounts in this workspace only
  assert.deepEqual(reportPlayers(fishTarget, [fish, regs], null, 1), [{ id: 3, username: 'a' }, { id: 4, username: 'b' }]);
  assert.deepEqual(reportPlayers(fishTarget, undefined, null, 1), []);
  assert.deepEqual(reportPlayers(playersTarget([5, 2], ['GG']), [], null, 1), [{ id: 2, username: '' }, { id: 5, username: '' }]);
  assert.equal(editableAliasId(fishTarget), 7);
  assert.equal(editableAliasId(playersTarget([1, 2], [])), null);
  assert.equal(editableAliasId(null), null);
});

test('which accounts join an alias: members stay, accounts of another alias are left out', () => {
  const players = [{ id: 3, username: 'a' }, { id: 5, username: 'c' }, { id: 6, username: 'd' }];
  // Adding players to an alias is a union: a member is already in; Regs holds c (one alias per account here)
  assert.deepEqual(planAddToAlias(players, [fish, regs], 7, 1), {
    add: [{ id: 6, username: 'd' }], already: [{ id: 3, username: 'a' }], elsewhere: [{ id: 5, username: 'c' }],
  });
  // the report's own alias is listed too: adding its players to itself changes nothing
  assert.deepEqual(planAddToAlias([{ id: 3, username: 'a' }, { id: 4, username: 'b' }], [fish], 7, 1).add, []);
  // memberships of another workspace don't count
  assert.deepEqual(planAddToAlias([{ id: 9, username: 'z' }], [fish, regs], 8, 1).add, [{ id: 9, username: 'z' }]);
  assert.deepEqual([...aliasOfAccount([fish, regs], 1, 7)], [[5, 'Regs']]);
  assert.deepEqual([...aliasOfAccount([fish, regs], 2, null)], [[9, 'Fish']]);
});

test('the summary after adding players to an alias', () => {
  assert.equal(addToAliasSummary('Fish', { added: 2, already: 0, elsewhere: [], failed: [] }), '2 players added to Fish');
  assert.equal(addToAliasSummary('Fish', { added: 1, already: 1, elsewhere: [], failed: [] }), '1 player added to Fish; 1 already in it');
  assert.equal(
    addToAliasSummary('Fish', { added: 0, already: 2, elsewhere: ['c'], failed: ['#6'] }),
    '0 players added to Fish; 2 already in it; in another alias: c; not added: #6',
  );
});

test('an unnamed multi-select target', () => {
  const t = playersTarget([4, 2, 4], ['GG', 'PS', 'GG']);
  assert.deepEqual(t, { kind: 'players', ids: [2, 4], sites: ['GG', 'PS'] });
  assert.deepEqual(targetParams(t), { player_ids: [2, 4] });
  assert.equal(targetKey(t), 'm:2-4');
  // Hand2Note's unnamed alias caption
  assert.deepEqual(targetCaption(t), { name: 'Alias', detail: ', (2 players)' });
  assert.deepEqual(targetCaption(playersTarget([9], ['GG'])), { name: 'Alias', detail: ', GG' });
  // stored and read back; a broken one is the hero
  assert.deepEqual(parseStoredTarget(JSON.parse(JSON.stringify(t))), t);
  assert.equal(parseStoredTarget({ kind: 'players', ids: [] }), null);
  // alias_id wins, then player_ids, then player_id
  assert.deepEqual(targetOf({ player_id: 1, player_ids: [2, 3] }), { player_ids: [2, 3] });
  assert.deepEqual(targetOf({ alias_id: 5, player_ids: [2, 3] }), { alias_id: 5 });
  const sp = new URLSearchParams();
  setTargetParams(sp, { player_ids: [2, 3] });
  assert.equal(sp.toString(), 'player_ids=2%2C3');
  assert.equal(idsKey([2, 3]), '2,3');
  assert.deepEqual(idsOfKey('2,3'), [2, 3]);
  assert.equal(idsOfKey(''), undefined);
});

// Hand2Note never saves an empty alias: the alias editor's submit stores nothing when
// the alias has no players, and saving an empty alias is an error
test('saving the alias editor: accounts of another alias are skipped, an empty result stores nothing', () => {
  const m = (workspaceId: number, playerId: number, aliasId?: number) => ({ workspaceId, playerId, username: `p${playerId}`, aliasId });
  // a new alias from an alias report (Fish): every account is in Fish, nothing would remain
  const fromFish = [m(1, 3), m(1, 4)];
  const plan = planAliasSave(fromFish, fromFish, [fish, regs], null);
  assert.deepEqual(plan.join, []);
  assert.deepEqual(plan.skipped, fromFish);
  assert.equal(plan.remaining, 0);
  // one free account: it joins, the alias has one member
  const mixed = [m(1, 3), m(1, 6)];
  assert.deepEqual(planAliasSave(mixed, mixed, [fish, regs], null), { join: [m(1, 6)], skipped: [m(1, 3)], remaining: 1 });
  // editing Fish: its own accounts don't count as taken; a stored member is never skipped
  const edit = [m(1, 3, 100), m(1, 5)];
  assert.deepEqual(planAliasSave(edit, [m(1, 5)], [fish, regs], 7), { join: [], skipped: [m(1, 5)], remaining: 1 });
  // memberships are per workspace: player 9 is in Fish only in workspace 2
  assert.equal(planAliasSave([m(1, 9)], [m(1, 9)], [fish], null).remaining, 1);
  assert.equal(planAliasSave([m(2, 9)], [m(2, 9)], [fish], null).remaining, 0);
  // no members at all (an emptied edit, an empty new alias): nothing to store
  assert.equal(planAliasSave([], [], [fish], 7).remaining, 0);
  // alias list unknown: nothing is skipped (the save re-reads it before writing)
  assert.equal(planAliasSave(fromFish, fromFish, undefined, null).remaining, 2);
});

test('Create Alias From Selected Player(s) is off when every report account is already in an alias', () => {
  assert.equal(canCreateAliasFrom([{ id: 3, username: 'a' }, { id: 4, username: 'b' }], [fish, regs], 1), false);
  assert.equal(canCreateAliasFrom([{ id: 3, username: 'a' }, { id: 6, username: 'd' }], [fish, regs], 1), true);
  assert.equal(canCreateAliasFrom([{ id: 9, username: 'z' }], [fish], 1), true);
  assert.equal(canCreateAliasFrom([], [fish], 1), false);
  assert.equal(canCreateAliasFrom([{ id: 3, username: 'a' }], undefined, 1), true);
});
