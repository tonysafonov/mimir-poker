/**
 * The Stats screen's reading aids (lib/statistics/definitions.ts, lib/statistics/cell-info.ts):
 * every row and cell of the General layout has a definition, labels map to the stat to their right,
 * sample levels follow the Stat Appearance thresholds, and the comparison mark stays on the row.
 * Section numbers refer to docs/specs/H2N-COMPATIBLE-STATS.md.
 *
 * Run: cd frontend && npx tsx --test tests/stats-reading.test.ts
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { GENERAL_CELLS, GENERAL_CELL_IDS, GENERAL_LAYOUT, layoutStatIds, rowWidth } from '../src/lib/h2n-layout';
import { DEFINED_STATS, cellDefinitionLines, gridName, labelStatKeys, rowDefinitionLines, statDefinition, statKey } from '../src/lib/statistics/definitions';
import {
  WIN_RATE_THIN_HANDS, cellInfo, cellSampleLevel, compareMark, emptyBaselineNote, frequencyWithSample, inlineCompareNote, sampleLevel, sampleWords, winRateLevel,
} from '../src/lib/statistics/cell-info';
import { resolveCellDisplay, setStatAppearance } from '../src/lib/format/h2n';
import type { StatAppearance } from '../src/lib/config/types';
import type { CompareCellView } from '../src/lib/modern/compare';

const DEFAULT_CFG: StatAppearance = {
  one_decimal_below: 10, show_99_for_100: true, leading_zero: false, shorten_amounts: true, show_sample_below: 15,
  dim_below: 10, vs_user_substitute_above: 50, dim_small_samples: true, show_vs_user: false, show_vs_user_above: 15,
};

afterEach(() => {
  setStatAppearance(DEFAULT_CFG);
});

test('every cell the layout places has a definition, and no definition is orphaned', () => {
  const placed = new Set(layoutStatIds().map(statKey));
  for (const key of placed) assert.ok(statDefinition(key), `no definition for ${key}`);
  for (const key of DEFINED_STATS) assert.ok(placed.has(key), `definition for a stat the grid does not show: ${key}`);
  for (const id of layoutStatIds()) assert.ok(cellDefinitionLines(id).length > 0, id);
});

test('names that mislead say so (H2N-COMPATIBLE-STATS.md 4.2, 4.4, 4.6)', () => {
  // 3-Bet In Position EP-BTN test no position; Check-Fold has no position condition
  assert.match(statDefinition('preflop.three_bet_ip')!.caveat!, /no position/);
  assert.match(statDefinition('postflop.vs_missed_cbet_check_fold_oop')!.caveat!, /flop must check through/);
  // the Steal block's Fold to 3Bet is another stat, column by column
  const steal = cellDefinitionLines('steal.fold_to_3bet.SB');
  assert.ok(steal.some((l) => l.startsWith('SB:')));
  assert.ok(!cellDefinitionLines('steal.fold_to_3bet.Total').some((l) => l.startsWith('SB:')));
  // the row's name lists every column's note
  assert.equal(rowDefinitionLines('steal.fold_to_3bet').filter((l) => /^(Total|BTN|SB):/.test(l)).length, 3);
  assert.deepEqual(rowDefinitionLines('nope.nope'), []);
  // Both limp rows exclude small blind completes
  assert.match(statDefinition('preflop.limp')!.caveat!, /completes/);
  assert.match(statDefinition('preflop.limp_fold')!.caveat!, /completes are excluded/);
});

test('steal shares include call or fold decisions while standalone 3-Bet requires raise rights', () => {
  for (const action of ['fold', 'call', '3bet']) {
    const key = `steal.vs_steal_${action}`;
    assert.match(rowDefinitionLines(key).join(' '), /same sample.*only call or fold/);
    for (const seat of ['SB', 'BB']) {
      assert.deepEqual(cellDefinitionLines(`${key}.${seat}`), rowDefinitionLines(key));
    }
  }
  assert.match(statDefinition('preflop.three_bet')!.counts, /re-raise possible/);
});

test('the six reading groups place every API cell exactly once and keep complete grid rows', () => {
  assert.deepEqual(GENERAL_LAYOUT.map((table) => table.id), ['summary', 'preflop', 'steal', 'postflop', 'missed', 'outcomes']);
  const ids = layoutStatIds();
  assert.equal(new Set(ids).size, 102);
  assert.deepEqual(ids.sort(), [...GENERAL_CELL_IDS].sort());
  for (const table of GENERAL_LAYOUT) {
    if (table.tracks) assert.equal(table.tracks.length, table.columns, table.id);
    for (const row of table.rows) assert.equal(rowWidth(row), table.columns, table.id);
  }
});

test('summary and outcomes have their own lines, with no positional headers or unrelated totals', () => {
  const [summary, , , , , outcomes] = GENERAL_LAYOUT;
  assert.equal(summary.rows.length, 1);
  assert.deepEqual([...labelStatKeys(summary).values()], ['summary.hands', 'summary.bb100', 'summary.vpip', 'summary.pfr']);
  assert.equal(outcomes.rows.length, 1);
  assert.deepEqual([...labelStatKeys(outcomes).values()], ['postflop.wwsf', 'postflop.wtsd', 'postflop.wsd']);
});

test('the preflop totals separate limps and squeezes from replies to each raise', () => {
  const pre = GENERAL_LAYOUT[1];
  const groups = new Map<string, string[]>();
  const active = new Map<number, string[]>();
  for (const row of pre.rows) {
    let column = 0;
    for (const cell of row) {
      if (cell.type === 'text' && cell.tone === 'heading' && cell.span === 2) {
        const ids: string[] = [];
        groups.set(cell.text, ids);
        active.set(column + 1, ids);
      }
      if (cell.type === 'stat') active.get(column)?.push(GENERAL_CELLS[cell.id].stat);
      column += 'span' in cell ? cell.span ?? 1 : 1;
    }
  }
  assert.deepEqual(Object.fromEntries(groups), {
    'Limped': ['limp', 'limp_fold'],
    'Facing a raise': ['squeeze'],
    'Facing a 3-bet': ['four_bet', 'four_bet_fold', 'four_bet_range'],
    'Facing a 4-bet': ['fold_to_4bet', 'call_4bet', 'five_bet'],
  });
});

test('row labels name the stat to their right and column headers have no tooltip', () => {
  const [, pre, steal, post, missed] = GENERAL_LAYOUT;
  const p = labelStatKeys(pre);
  assert.equal(p.get('1-0'), 'preflop.open_raise');
  assert.equal(p.get('5-0'), 'preflop.three_bet_oop');
  assert.equal(p.get('6-0'), 'preflop.fold_to_3bet');
  assert.equal(p.get('0-1'), undefined, 'the Total column header');
  assert.equal(p.get('0-0'), undefined, 'the Preflop section');
  const s = labelStatKeys(steal);
  assert.equal(s.get('1-0'), 'steal.steal');
  assert.equal(s.get('1-5'), 'steal.vs_steal_fold');
  assert.equal(s.get('0-0'), undefined, 'the Steal heading of the header row');
  const q = labelStatKeys(post);
  assert.equal(q.get('1-0'), 'postflop.cbet');
  assert.equal(q.get('0-5'), undefined, 'vs. Continuation Bet Flop has only column headers after it');
  assert.equal(q.get('1-5'), 'postflop.vs_cbet_raised');
  const m = labelStatKeys(missed);
  assert.equal(m.get('1-0'), 'postflop.missed_cbet_ip');
  assert.equal(m.get('1-2'), 'postflop.missed_cbet_ip_fold', '"→ Fold" names the fold cell after it');
  // Every row has a definition, including the short groups on the right.
  const shown = new Set(layoutStatIds().map(statKey));
  const named = new Set(GENERAL_LAYOUT.flatMap((table) => [...labelStatKeys(table).values()]));
  assert.deepEqual(named, shown);
});

test('grid titles follow the underlying action, including repeated cells', () => {
  assert.equal(gridName(GENERAL_CELLS['preflop.open_raise.BTN']), 'BTN · First preflop raise');
  assert.equal(gridName(GENERAL_CELLS['preflop.open_raise.Total']), 'First preflop raise');
  assert.equal(gridName(GENERAL_CELLS['postflop.fold_to_cbet.Flop']), 'All raised pots · Fold to a flop c-bet');
  assert.equal(gridName(GENERAL_CELLS['postflop.vs_cbet_raised.Fold']), 'SRP · Fold to a flop c-bet');
});

test('c-bet labels distinguish pot types and the two streets pooled against a missed c-bet', () => {
  const labels = GENERAL_LAYOUT.flatMap((table) => table.rows.flat()).flatMap((c) => c.type === 'text' ? [c.text] : []);
  for (const label of [
    'C-Bet · SRP', 'Fold to C-Bet · All Raised Pots', 'SRP', '3-Bet Pot',
    'Missed C-Bet · SRP', 'vs. Missed C-Bet · SRP', 'Bet Flop IP', 'Bet Turn OOP',
  ]) assert.ok(labels.includes(label), label);
  for (const meta of Object.values(GENERAL_CELLS)) {
    if (meta.stat === 'fold_to_cbet') assert.match(gridName(meta), /All raised pots/, meta.id);
    if (meta.stat === 'cbet' || meta.stat === 'vs_cbet_raised' || meta.stat.includes('missed_cbet')) {
      assert.match(gridName(meta), /SRP/, meta.id);
    }
  }
  const total = GENERAL_CELLS['postflop.vs_missed_cbet.Flop'];
  assert.match(total.formula!, /flop opportunities IP \+ turn opportunities OOP/);
  assert.match(statDefinition('postflop.vs_missed_cbet')!.caveat!, /total opportunities in both spots/);
});

test('sample levels follow Stat Appearance (H2N-COMPATIBLE-STATS.md 3.4): mark under 15, faint under 10, none at 0', () => {
  assert.equal(sampleLevel(null), 'ok');
  assert.equal(sampleLevel(0), 'none');
  assert.equal(sampleLevel(1), 'faint');
  assert.equal(sampleLevel(9), 'faint');
  assert.equal(sampleLevel(10), 'thin');
  assert.equal(sampleLevel(14), 'thin');
  assert.equal(sampleLevel(15), 'ok');
  setStatAppearance({ ...DEFAULT_CFG, show_sample_below: 30, dim_small_samples: false });
  assert.equal(sampleLevel(5), 'thin', 'no dimming: only the mark');
  assert.equal(sampleLevel(29), 'thin');
  assert.equal(sampleLevel(30), 'ok');
});

test('win rate is marked by hands, with the chosen threshold', () => {
  assert.equal(winRateLevel(0), 'none');
  assert.equal(winRateLevel(5), 'faint');
  assert.equal(winRateLevel(93), 'thin');
  assert.equal(winRateLevel(WIN_RATE_THIN_HANDS - 1), 'thin');
  assert.equal(winRateLevel(WIN_RATE_THIN_HANDS), 'ok');
  const meta = GENERAL_CELLS['summary.bb100.Total'];
  const input = { value: -124, sample: 93 };
  assert.equal(cellSampleLevel(meta, input), 'thin');
  assert.match(sampleWords('thin', 93, 'bb100')!, /93 hands/);
  // hand counts carry no sample
  const hands = GENERAL_CELLS['summary.hands.Total'];
  assert.equal(cellSampleLevel(hands, { value: 3, sample: null }), 'ok');
});

test('a cell tooltip: value, out of what, sample words, definition', () => {
  const meta = GENERAL_CELLS['preflop.open_raise.BTN'];
  const input = { cases: 6, opps: 11 };
  const info = cellInfo(meta, gridName(meta), input, resolveCellDisplay(input, 'percent'));
  assert.equal(info.title, 'BTN · First preflop raise');
  assert.equal(info.value, '55% · 6 of 11 opportunities');
  assert.deepEqual(info.notes, ['Small sample (11).']);
  assert.ok(info.about[0].startsWith('You make the first raise'));

  const none = cellInfo(meta, 'x', { cases: 0, opps: 0 }, resolveCellDisplay({ cases: 0, opps: 0 }, 'percent'));
  assert.equal(none.value, '--');
  assert.deepEqual(none.notes, ['No opportunities in these hands.']);

  const af = GENERAL_CELLS['postflop.af.Flop'];
  const inf = cellInfo(af, 'x', { value: 'inf', sample: 40 }, resolveCellDisplay({ value: 'inf', sample: 40 }, 'percent'));
  assert.equal(inf.value, '∞ · sample 40', 'no % after a non-number');

  const wr = GENERAL_CELLS['summary.bb100.Total'];
  const w = cellInfo(wr, 'x', { value: 3.21, sample: 5000 }, resolveCellDisplay({ value: 3.21, sample: 5000 }, 'bb100'));
  assert.equal(w.value, '3.2 bb/100 over 5,000 hands');
});

test('Vs Hero has a separate value and exact sample in the tooltip and detail', () => {
  const meta = GENERAL_CELLS['preflop.open_raise.BTN'];
  const overall = { cases: 100, opps: 400 };
  assert.equal(frequencyWithSample(overall), '25% · 100/400');
  for (const [cases, opps, expected] of [
    [0, 0, '-- · 0/0'], [0, 1, '0% · 0/1'], [1, 1, '100% · 1/1'], [30, 60, '50% · 30/60'],
  ] as const) {
    const input = { ...overall, vs_user: { cases, opps, sample: opps } };
    const info = cellInfo(meta, gridName(meta), input, resolveCellDisplay(input));
    assert.equal(info.value, '25% · 100 of 400 opportunities');
    assert.deepEqual(info.notes, ['Vs Hero · ' + expected]);
    assert.equal(frequencyWithSample({ cases, opps }), expected);
  }
  assert.equal(frequencyWithSample({ value: 25, sample: 4 }), '25% · sample 4');
  assert.deepEqual(cellInfo(meta, 'x', { ...overall, vs_user: null }, resolveCellDisplay(overall)).notes, []);
});

const view = (over: Partial<CompareCellView>): CompareCellView => ({ text: '28', band: '27.0 to 29.0', change: null, thin: false, title: 'Previous period: 28', ...over });

test('comparison beside the number: own past shows an arrow only for a clear change', () => {
  const own = { ownPast: true };
  const cell = { value: 28, band: [27, 29] as [number, number] };
  assert.deepEqual(compareMark(view({ change: { arrow: '↑', text: '+2.0', label: 'Up', clear: true } }), cell, own, 30), { text: '↑', clear: true });
  assert.equal(compareMark(view({ change: { arrow: '→', text: '+0.3', label: 'No clear change', clear: false } }), cell, own, 28.3), null);
  assert.equal(compareMark(null, undefined, own, 30), null);
  // another player: its number
  assert.deepEqual(compareMark(view({}), cell, { ownPast: false }, 30), { text: '28', clear: false });
  // a reference file's corridor: an arrow only outside it
  const corridor = { value: null, band: [27, 29] as [number, number] };
  assert.deepEqual(compareMark(view({ text: '' }), corridor, { ownPast: false }, 31), { text: '↑', clear: true });
  assert.deepEqual(compareMark(view({ text: '' }), corridor, { ownPast: false }, 20), { text: '↓', clear: true });
  assert.equal(compareMark(view({ text: '' }), corridor, { ownPast: false }, 28), null);
  assert.equal(compareMark(view({ text: '' }), corridor, { ownPast: false }, null), null);
  assert.match(inlineCompareNote({ name: 'Previous period', ownPast: true }), /arrow/);
  assert.match(inlineCompareNote({ name: 'Villain', ownPast: false }), /small one/);
  assert.match(inlineCompareNote({ name: 'ref.json', ownPast: false }, true), /range/);
  assert.match(emptyBaselineNote({ name: 'Previous period' }), /no hands/);
});

test('stat detail summary with units (H2N-COMPATIBLE-STATS.md 6.1a, 6.2): same numbers, said with their unit', async () => {
  const { readableSummary } = await import('../src/lib/statistics/detail');
  const items = readableSummary({
    ap: { value: 0.454, sample: 120 },
    ap_weak: null,
    won_hand: { value: null, cases: 69, opps: 100 },
    wtsd: { value: null, cases: 8, opps: 100 },
    wsd: { value: null, cases: 0, opps: 0 },
    next: {} as never,
  });
  assert.deepEqual(items.map((i) => i.id), ['ap', 'won_hand', 'wtsd', 'wsd']);
  assert.equal(items[0].text, '+0.45 bb/hand');
  assert.equal(items[0].tone, 'pos');
  assert.equal(items[1].text, '69%');
  assert.equal(items[2].text, '8%');
  assert.equal(items[3].text, '--', 'no showdowns: no percent sign');
  assert.equal(items[3].faint, true);
  const neg = readableSummary({ ap: { value: -2.5, sample: 5 }, ap_weak: { value: null, sample: 0 }, won_hand: { value: null, cases: 1, opps: 3 }, wtsd: { value: null, cases: 0, opps: 3 }, wsd: { value: null, cases: 0, opps: 0 }, next: {} as never });
  assert.equal(neg[0].text, '-2.5 bb/hand');
  assert.equal(neg[0].faint, true, 'five hands: the subtle level, as the grid');
  assert.equal(neg[1].id, 'ap_weak');
  assert.equal(neg[1].text, '--');
});

test('find a stat: names, short names, every word, matrix order', async () => {
  const { findStats, queryWords } = await import('../src/lib/statistics/find');
  assert.deepEqual(findStats(''), []);
  assert.deepEqual(findStats('   '), []);
  assert.deepEqual(queryWords('CBet flop'), ['continuation', 'bet', 'flop']);
  const cbet = findStats('cbet');
  assert.ok(cbet.includes('postflop.cbet.Flop') && cbet.includes('postflop.cbet.River'));
  assert.ok(cbet.includes('postflop.fold_to_cbet.Flop'), 'Fold to Continuation Bet has the words too');
  assert.deepEqual(findStats('cbet turn').filter((id) => id.startsWith('postflop.cbet.')), ['postflop.cbet.Turn']);
  assert.deepEqual(findStats('wtsd'), ['postflop.wtsd.Total']);
  assert.deepEqual(findStats('w$sd'), ['postflop.wsd.Total']);
  assert.deepEqual(findStats('wwsf'), ['postflop.wwsf.Total']);
  assert.deepEqual(findStats('vpip'), ['summary.vpip.Total']);
  assert.deepEqual(findStats('bb/100'), ['summary.bb100.Total']);
  // 3-Bet = 3Bet = 3b; a position narrows it; full seat names work too
  const tb = findStats('3b btn');
  assert.ok(tb.includes('preflop.three_bet.BTN') && tb.includes('preflop.three_bet_ip.BTN'));
  assert.ok(!tb.includes('preflop.three_bet.CO'));
  assert.ok(findStats('3bet button').includes('preflop.three_bet.BTN'));
  assert.ok(findStats('f3b').includes('steal.fold_to_3bet.SB'));
  // word starts only: "bet" is not inside "3bet"
  assert.ok(!findStats('bet').includes('preflop.three_bet.Total'));
  assert.deepEqual(findStats('nothing like this'), []);
  // matrix order: the PRE-FLOP block before Steal
  const f3b = findStats('fold to 3bet');
  assert.ok(f3b.indexOf('preflop.fold_to_3bet.Total') < f3b.indexOf('steal.fold_to_3bet.Total'));
});
