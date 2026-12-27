/** Run: cd frontend && npx tsx --test tests/popup-tab-memory.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POPUP_TAB_MEMORY_KEY, recallTab, rememberTab, type TabStorage } from '../src/lib/popup-tab-memory';

function mem(): TabStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
const TABS = ['range', 'boards', 'hands'] as const;

test('a remembered tab is read back per key', () => {
  const s = mem();
  rememberTab('postflop:cbet', 'hands', s);
  rememberTab('preflop:raise', 'range', s);
  assert.equal(recallTab('postflop:cbet', TABS, s), 'hands');
  assert.equal(recallTab('preflop:raise', TABS, s), 'range');
  assert.equal(recallTab('postflop:other', TABS, s), undefined);
});

test('a tab the popup does not have, or broken storage, gives nothing', () => {
  const s = mem();
  rememberTab('k', 'boards', s);
  assert.equal(recallTab('k', ['range', 'hands'], s), undefined);
  s.data.set(POPUP_TAB_MEMORY_KEY, '{nope');
  assert.equal(recallTab('k', TABS, s), undefined);
  s.data.set(POPUP_TAB_MEMORY_KEY, '[1]');
  assert.equal(recallTab('k', TABS, s), undefined);
  assert.equal(recallTab('k', TABS, null), undefined);
});
