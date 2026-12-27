import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroMoneyQuery, isCashMoneyQuery, moneyMonthsQuery } from '../src/lib/money/api';
import { queryKeys } from '../src/lib/query-keys';
import { queryKeyOf } from '../src/lib/reports/api';
import { EVENT_DRIVEN_KEY_PREFIXES, isHeavyQuery } from '../src/lib/query-policy';
import type { ReportQuery } from '../src/lib/reports/types';

const CASH: ReportQuery = { workspace_id: 1, player_id: 7, chain: [] };
const TOUR: ReportQuery = { ...CASH, session_type: 'tournament' };

const startsWith = (key: readonly unknown[], prefix: readonly unknown[]) => prefix.every((p, i) => key[i] === p);

// ── keys: one place, the prefixes the refresh rules match ───────────────────

test('the money keys come from queryKeys and keep the reports/money prefix', () => {
  assert.deepEqual(moneyMonthsQuery(CASH).queryKey, queryKeys.money.months(queryKeyOf(CASH)));
  assert.deepEqual(heroMoneyQuery(3).queryKey, queryKeys.money.hero(3));
  assert.deepEqual(queryKeys.money.hero(3), ['reports', 'money', 'hero', 3]);
  for (const key of [queryKeys.money.months(queryKeyOf(CASH)), queryKeys.money.hero(3)]) {
    assert.ok(startsWith(key, queryKeys.money.all), 'under the money prefix');
    assert.ok(EVENT_DRIVEN_KEY_PREFIXES.some((p) => startsWith(key, p)), 'refreshed by data changes');
    assert.ok(isHeavyQuery({ queryKey: key, meta: undefined }), 'heavy');
  }
});

test('the months key is the report query key: same query, same key; another target, another key', () => {
  assert.deepEqual(queryKeys.money.months(queryKeyOf(CASH)), queryKeys.money.months(queryKeyOf({ ...CASH, chain: [] })));
  assert.notDeepEqual(queryKeys.money.months(queryKeyOf(CASH)), queryKeys.money.months(queryKeyOf({ ...CASH, player_id: 8 })));
});

test('the sites list key is the shared one', () => {
  assert.deepEqual(queryKeys.sites, ['sites']);
});

// ── cash only: a tournament query never asks the backend (it answers 422) ───

test('a cash query (session type absent or cash) is a money query', () => {
  assert.equal(isCashMoneyQuery(CASH), true);
  assert.equal(isCashMoneyQuery({ ...CASH, session_type: 'cash' }), true);
});

test('a tournament query is not: the months query is disabled', () => {
  assert.equal(isCashMoneyQuery(TOUR), false);
  assert.equal(moneyMonthsQuery(TOUR).enabled, false);
  assert.notEqual(moneyMonthsQuery(CASH).enabled, false);
});
