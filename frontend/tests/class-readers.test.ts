/**
 * Which cached queries a Fish / Reg mark refreshes (lib/players/class-readers.ts; FIELD.md §3.2,
 * §17.2): every key holding a chain with a `vs` step, however the chain is encoded, and the
 * whole spot tree (its regulars baseline and `vs` level read classes whatever the chain).
 * Run: cd frontend && npx tsx --test tests/class-readers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyHasVsStep, readsPlayerClasses } from '../src/lib/players/class-readers.ts';
import { chainParam, queryKeyOf } from '../src/lib/reports/api.ts';
import { queryKeys } from '../src/lib/query-keys.ts';
import type { Step } from '../src/lib/reports/types.ts';

const FISH: Step[] = [{ k: 'stakes', v: ['NL50'] } as unknown as Step, { k: 'vs', v: 'fish' }];
const PLAIN: Step[] = [{ k: 'stakes', v: ['NL50'] } as unknown as Step];

test('a vs chain as step objects: General grid, popup, hand lists, Reports views', () => {
  assert.equal(readsPlayerClasses(['general', 'grid', { workspace_id: 1, chain: FISH }]), true);
  assert.equal(readsPlayerClasses(['general', 'detail', 'pfr', { workspace_id: 1, chain: FISH }]), true);
  assert.equal(readsPlayerClasses(queryKeys.hands.list({ workspace_id: 1, chain: FISH })), true);
  assert.equal(readsPlayerClasses(['reports', 'spot', { chain: FISH }]), true);
});

test('a vs chain as a JSON string, once or twice encoded (chainParam, queryKeyOf)', () => {
  assert.equal(keyHasVsStep(['hands', 'list', { chain: chainParam(FISH) }]), true);
  const q = { workspace_id: 1, player_id: 7, chain: FISH } as Parameters<typeof queryKeyOf>[0];
  assert.equal(readsPlayerClasses(['reports', 'graph', queryKeyOf(q)]), true);
});

test('a chain without a vs step is left alone', () => {
  assert.equal(readsPlayerClasses(['general', 'grid', { workspace_id: 1, chain: PLAIN }]), false);
  const q = { workspace_id: 1, player_id: 7, chain: PLAIN } as Parameters<typeof queryKeyOf>[0];
  assert.equal(readsPlayerClasses(['reports', 'graph', queryKeyOf(q)]), false);
  assert.equal(readsPlayerClasses(['hands', 'list', { chain: chainParam(PLAIN), q: 'vs' }]), false);
  assert.equal(readsPlayerClasses(['home', 1, { player_id: 7 }]), false);
  assert.equal(readsPlayerClasses(['players', 'notes', 7]), false);
  // a name or text that merely contains "vs" is not a step
  assert.equal(readsPlayerClasses(['players', 'list', { search: 'vs fish', note: '{"k":"vs"' }]), false);
});

test('the spot tree and its street levels are refreshed whatever the chain', () => {
  assert.equal(readsPlayerClasses(queryKeys.focus('tree', { workspace_id: 1, chain: PLAIN })), true);
  assert.equal(readsPlayerClasses(queryKeys.focus('regulars-gate', { workspace_id: 1, chain: [] })), true);
  assert.equal(readsPlayerClasses(queryKeys.spotStreet({ workspace_id: 1, chain: [] })), true);
});
