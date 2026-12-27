/**
 * Unit tests for src/lib/general-titles.ts (popup titles, tooltips, tab-memory action type).
 *
 * Run: cd frontend && npx tsx --test tests/general-titles.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GENERAL_CELLS } from '../src/lib/h2n-layout';
import { cellTooltip, statAction, statTitle } from '../src/lib/general-titles';
import { installLocale } from '../src/lib/i18n';
import ru from '../src/lib/i18n/ru';
import { findStats } from '../src/lib/statistics/find';

const cell = (id: string) => {
  const meta = GENERAL_CELLS[id];
  assert.ok(meta, `missing cell ${id}`);
  return meta;
};

test('titles distinguish the action, street and actual position filters', () => {
  assert.equal(statTitle(cell('preflop.open_raise.EP')), 'EP · First preflop raise');
  assert.equal(statTitle(cell('preflop.three_bet.EP')), 'EP · 3-Bet against the first raiser');
  assert.equal(statTitle(cell('preflop.three_bet_ip.BB')), '3-Bet from BB against SB');
  assert.equal(statTitle(cell('preflop.three_bet_oop.BB')), '3-Bet from BB against EP, MP, CO or BTN');
  assert.equal(statTitle(cell('postflop.cbet.River')), 'SRP · Third barrel on the river');
  assert.equal(statTitle(cell('postflop.donk.River')), 'River · Donk Bet');
  assert.equal(statTitle(cell('steal.steal.BTN')), 'BTN · Steal attempt');
  assert.doesNotMatch(statTitle(cell('postflop.vs_missed_cbet_check_fold_oop.Turn')), /position|oop/i);
});

test('every title is descriptive, repeated stats share a name and actions have a type', () => {
  for (const meta of Object.values(GENERAL_CELLS)) {
    const title = statTitle(meta);
    assert.ok(title.length > 0, meta.id);
    assert.notEqual(title, meta.name, meta.id);
    if (meta.sameAs) assert.equal(title, statTitle(cell(meta.sameAs)), meta.id);
    if (meta.kind === 'action') assert.ok(statAction(meta), meta.id);
  }
});

test('Russian titles retain seat codes and support Cyrillic search alongside English aliases', () => {
  installLocale('ru', ru);
  try {
    for (const meta of Object.values(GENERAL_CELLS)) assert.match(statTitle(meta), /[а-яё]/i, meta.id);
    assert.equal(statTitle(cell('preflop.open_raise.BTN')), 'BTN · Первый рейз на префлопе');
    assert.ok(findStats('рейз баттон').includes('preflop.open_raise.BTN'));
    assert.ok(findStats('баррель терн').includes('postflop.cbet.Turn'));
    assert.ok(findStats('SRP контбет').includes('postflop.vs_cbet_raised.Fold'));
    assert.ok(!findStats('SRP контбет').includes('postflop.fold_to_cbet.Flop'));
    assert.match(statTitle(cell('postflop.fold_to_cbet.Flop')), /Все банки с рейзом/);
    assert.ok(findStats('3bet button').includes('preflop.three_bet.BTN'));
  } finally {
    installLocale('en', {});
  }
});

test('tooltips: built-in totals show their name, expressions their formula, actions nothing', () => {
  assert.equal(cellTooltip(cell('summary.hands.Total')), 'Hands played');
  assert.equal(cellTooltip(cell('summary.bb100.Total')), 'Net result (bb/100)');
  assert.equal(cellTooltip(cell('preflop.four_bet_range.Total')), 'Estimated 4-Bet range');
  assert.equal(cellTooltip(cell('postflop.wtsd.Total')), cell('postflop.wtsd.Total').formula);
  assert.equal(cellTooltip(cell('preflop.open_raise.EP')), undefined);
});

test('tab memory groups by action type', () => {
  assert.equal(statAction(cell('postflop.cbet.Flop')), 'bet');
  assert.equal(statAction(cell('postflop.fold_to_cbet.Turn')), 'fold');
  assert.equal(statAction(cell('postflop.vs_cbet_3bet.Call')), 'call');
  assert.equal(statAction(cell('postflop.missed_cbet_ip.Flop')), 'check');
  assert.equal(statAction(cell('preflop.three_bet.BB')), 'raise');
});
