import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SplitRow } from '../src/lib/reports/types';
import { breakdownRows } from '../src/lib/results/breakdown';
import { rakeCells, totalRow } from '../src/lib/results/money-columns';

function split(key: string, filter: SplitRow['filter'], values: SplitRow['values'], money?: SplitRow['money']): SplitRow {
  return { key, caption: key, filter, values, ...(money ? { money } : {}) };
}

test('rake columns: rake alone (the jackpot fee apart) and rake bb/100, in the row unit', () => {
  const row = split('a', { k: 'mode', v: 'fast' }, { hands: 1000, bb100: -2, won: -40 }, { rake: 30, rake_bb: 300, jackpot: 8, jackpot_bb: 80 });
  assert.deepEqual(rakeCells(row, 'usd'), { rake: '$30.00', rakeBb100: '30.00' });
  assert.deepEqual(rakeCells(row, 'bb'), { rake: '300.0 bb', rakeBb100: '30.00' });
  assert.deepEqual(rakeCells(split('b', { k: 'mode', v: 'fast' }, { hands: 10, won: 1 }), 'usd'), { rake: '--', rakeBb100: '--' });
});

test('the Total line is the graph of the breakdown: the answer when nothing is picked', () => {
  const last = {
    hand_number: 200, played_at: '', cumulative_bb: -400, cumulative_ev_bb: -300, cumulative_rake_bb: 900, cumulative_jackpot_bb: 100,
    cumulative_showdown_bb: 0, cumulative_nonshowdown_bb: 0, cumulative_usd: -441.66, cumulative_ev_usd: 0, cumulative_rake_usd: 996.84,
    cumulative_jackpot_usd: 270.44, cumulative_showdown_usd: 0, cumulative_nonshowdown_usd: 0,
  };
  const variance = { sd_bb: 1, sd_bb100: 1, winrate_bb100: -200, ci_lower_bb100: -300, ci_upper_bb100: -100, n: 200 };
  const row = totalRow({ points: [last], variance, hands: 200 })!;
  assert.equal(row.values.won, -441.66);
  assert.equal(row.values.bb100, -200);
  assert.equal(row.values.ev_bb100, -150);
  assert.deepEqual(row.money, { rake: 996.84, rake_bb: 900, jackpot: 270.44, jackpot_bb: 100 });
  const view = breakdownRows([row], 'usd', 'month')[0];
  assert.equal(view.result, '-$441.66');
  assert.deepEqual(view.range, [-300, -100]);
  assert.equal(totalRow({ points: [], variance: null, hands: 0 }), null);
});

