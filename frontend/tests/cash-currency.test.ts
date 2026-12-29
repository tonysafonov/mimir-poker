import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionRow } from '../src/lib/sessions/types';
import type { SplitRow } from '../src/lib/reports/types';
import { sessionHeader } from '../src/lib/review/figures';
import { totalOf } from '../src/lib/review/days';
import { scopeBrief } from '../src/lib/review/brief';
import { cashUnit, graphAmount } from '../src/lib/results/graph-prefs';
import { cashAnswer } from '../src/lib/results/answer';
import { breakdownRows } from '../src/lib/results/breakdown';
import { rakeCells } from '../src/lib/results/money-columns';
import { handMoney } from '../src/lib/hands/list-format';

const row = (currency: string | null, won: number | null, bb: number) => ({
  currency, won, won_ev: won, won_bb: bb, won_ev_bb: bb, hands: 1, duration_s: 180,
} as SessionRow);

test('Review never adds currencies within or between sessions', () => {
  const separate = [row('USD', -1, -1), row('EUR', 3, 3), row('GBP', -2.5, -2.5)];
  for (const rows of [separate, [row(null, null, -0.5)]]) {
    const period = totalOf(rows, false);
    assert.equal(period.won, null);
    assert.equal(period.wonBb, -0.5);
    const scope = scopeBrief(rows);
    assert.deepEqual([scope.result, scope.ev, scope.luck], [null, null, null]);
    assert.deepEqual([scope.resultBb, scope.evBb], [-0.5, -0.5]);
  }
  const mixed = sessionHeader({ row: row(null, null, -0.5), hideMoney: false, range: null, recipe: null });
  assert.deepEqual(mixed.figures.slice(0, 2).map(f => f.text), ['-0.5 bb', '-0.5 bb']);
  assert.equal(cashUnit('usd', null), 'bb');
  const totals = { hands: 3, wonBb: -0.5, evBb: 2, wonUsd: null, evUsd: null, hasEv: true };
  assert.equal(cashAnswer(totals, null, 'usd').result.text, '-0.5 bb');
});

test('One currency follows the sample across hand, session, graph, EV and rake', () => {
  for (const [code, symbol] of [['USD', '$'], ['EUR', '€'], ['GBP', '£']]) {
    const unit = cashUnit('usd', code);
    const session = row(code, 3, 3);
    const header = sessionHeader({ row: session, hideMoney: false, range: null, recipe: null });
    assert.deepEqual(header.figures.slice(0, 2).map(f => f.text), ['+' + symbol + '3.00', '+' + symbol + '3.00']);
    assert.equal(totalOf([session, session], false).currency, code);
    assert.equal(scopeBrief([session, session]).result, 6);
    assert.equal(handMoney(3, false, symbol + '0.50/' + symbol + '1'), '+' + symbol + '3.00');
    assert.equal(graphAmount(3, unit, true), '+' + symbol + '3');
    const totals = { hands: 1, wonBb: 3, evBb: 2, wonUsd: 3, evUsd: 2, hasEv: true };
    const answer = cashAnswer(totals, null, unit);
    assert.equal(answer.result.text, '+' + symbol + '3.00');
    assert.equal(answer.cards?.text, '+' + symbol + '1.00');
    const split = { key: 'a', caption: 'A', filter: { k: 'date' }, values: { hands: 1, won: 3, bb100: 300 },
      money: { rake: 0.1, rake_bb: 0.1, jackpot: 0, jackpot_bb: 0 } } as SplitRow;
    assert.equal(breakdownRows([split], unit)[0].result, '+' + symbol + '3.00');
    assert.equal(rakeCells(split, unit).rake, symbol + '0.10');
    assert.equal(cashUnit('bb', code), 'bb');
  }
});
