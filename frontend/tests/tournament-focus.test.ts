import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bridgeDisagreement,
  bridgeFigures,
  bridgeSample,
  currencyTitle,
  depthGrid,
  depthHeadline,
  forcedAnteComparison,
  groupRowViews,
  moneyFigures,
  moneyText,
  resultRowViews,
  resultsLine,
  roiReadingWords,
  tournamentCompareNote,
  selectionFigures,
  stageViews,
  tournamentRowViews,
  wholeTournamentNote,
} from '../src/lib/tournaments/focus';
import type {
  CurrencyBlock,
  DepthBlock,
  DepthBucket,
  DepthCell,
  DepthStage,
  MoneyStats,
  MoneyViews,
  RoiReading,
  TournamentFocusThresholds,
  TournamentGroupRow,
  TournamentRow,
} from '../src/lib/tournaments/types';

const T: TournamentFocusThresholds = {
  roi_min_tournaments: 500,
  roi_enough_tournaments: 5000,
  roi_max_no_result_share: 0.2,
  winrate_min_hands: 40_000,
};

function stats(over: Partial<MoneyStats> = {}): MoneyStats {
  const priced = (over.tournaments ?? 5) - (over.price_unknown ?? 0);
  return {
    tournaments: 5, freerolls: 0, price_unknown: 0, cost_sample: priced, paid: 5, result_known: 5, no_result: 0,
    hands: 394, bb_won: 52.9, ev_bb_won: -3.1, bb100: 13.42, ev_bb100: -0.78, chips_won: -70_000, ev_chips_won: -68_250,
    received: 1, bounty_won: null, bounty_not_stated: 0, invested: 16.8, net_won: -15.8, buyins_won: -4.6,
    roi: -92, roi_invested: -94, abi: 3.36, abi_sample: priced, reentries: 0, rebuys: 0,
    itm: { hits: 1, sample: 5, not_stated: 0 }, turbo: 1, hyper: 0, speed_not_stated: 4,
    ...over,
  };
}

function views(over: Partial<MoneyViews> = {}): MoneyViews {
  return { known: stats(), all: stats(), roi_reading: 'too_few', ...over };
}

function groupRow(key: string, label: string, over: Partial<TournamentGroupRow> = {}): TournamentGroupRow {
  return { ...views(), key, label, filter: [{ k: 'tourn', v: [1] }], ...over };
}

function block(over: Partial<CurrencyBlock> = {}): CurrencyBlock {
  return { currency: 'USD', totals: views(), groups: [], ...over };
}

function tournamentRow(over: Partial<TournamentRow> = {}): TournamentRow {
  return {
    site_id: 1, account: null, tournament_id: 150000007, name: 'Sample Knockout $2.50', currency: 'USD',
    first_hand_at: '2024-05-14T12:00:00', last_hand_at: '2024-05-14T13:00:00', entry_cost: 2.5,
    format: 'knockout', speed: null, is_knockout: true, table_size: 8, total_players: 2400,
    result: 'summary', place: 1201, received: 1, bounty_won: null, itm: null, reentries: 0, rebuys: 0,
    invested: 2.5, net_won: -1.5, hands: 94, forced_ante_hands: 0, chips_won: -10_000, ev_chips_won: -9_500, bb_won: 46.5, ev_bb_won: 40,
    filter: [{ k: 'tourn', v: [150000007] }],
    ...over,
  };
}

const bucket = (key: string, label: string, lo: number, hi: number | null, over: Partial<DepthBucket> = {}): DepthBucket => ({
  key, label, lo, hi, hands: 100, bb100: 5, ev_bb100: 4, enough_hands: false, filter: [{ k: 'stack', lo, hi }], ...over,
});

const cell = (bucketKey: string, position: DepthCell['position'], over: Partial<DepthCell> = {}): DepthCell => ({
  bucket: bucketKey, position, hands: 1000, bb100: 2, ev_bb100: 1, enough_hands: false, filter: [{ k: 'pos', v: [position] }], ...over,
});

const stage = (key: DepthStage['key'], label: string, lo: number, hi: number | null, over: Partial<DepthBucket> = {}): DepthStage => ({
  ...bucket(key, label, lo, hi, over), key,
});

function depth(over: Partial<DepthBlock> = {}): DepthBlock {
  return {
    hands: 2000, bb100: 3, ev_bb100: 2, enough_hands: false, stack_not_stated: 0, without_forced_antes: null,
    buckets: [bucket('0-20', 'Under 20 bb', 0, 20), bucket('100+', '100 bb and up', 100, null, { hands: 0, bb100: null, ev_bb100: null })],
    cells: [cell('0-20', 'BB'), cell('0-20', 'EP')],
    stages: [stage('early', 'Early', 60, null), stage('middle', 'Middle', 20, 60), stage('late', 'Late', 0, 20)],
    ...over,
  };
}

const figure = (list: { key: string }[], key: string) => {
  const found = list.find((f) => f.key === key);
  assert.ok(found, `no figure ${key}`);
  return found as ReturnType<typeof moneyFigures>[number];
};

test('money carries its own currency and is never shown as dollars by default', () => {
  assert.equal(moneyText(1234.5, 'USD'), '$1,234.50');
  assert.equal(moneyText(-3.2, 'EUR'), '-€3.20');
  assert.equal(moneyText(3.2, 'GBP', true), '+£3.20');
  assert.equal(moneyText(5, 'T$'), 'T$5.00');
  assert.equal(moneyText(12, 'FPP'), '12.00 FPP');
  assert.equal(moneyText(12, null), '12.00');
  assert.equal(moneyText(-0.001, 'USD', true), '$0.00');
  assert.equal(currencyTitle(null), 'Currency not stated');
});

test('the forced ante comparison keeps both samples and both rates visible', () => {
  assert.equal(forcedAnteComparison(depth()), null);
  const comparison = forcedAnteComparison(depth({
    without_forced_antes: { hands: 1997, bb100: -0.124, ev_bb100: -1.23, enough_hands: false },
  }))!;
  assert.deepEqual(comparison.rows, [
    { label: 'Without all-in antes', hands: '1,997', bb100: '-0.12', ev: '-1.23' },
    { label: 'All hands', hands: '2,000', bb100: '+3.00', ev: '+2.00' },
  ]);
  assert.match(comparison.note, /3 of 2,000/);
});

test('all forced means no remaining rate and a visible count', () => {
  const comparison = forcedAnteComparison(depth({
    hands: 1, without_forced_antes: { hands: 0, bb100: null, ev_bb100: null, enough_hands: false },
  }))!;
  assert.deepEqual(comparison.rows[0], { label: 'Without all-in antes', hands: '0', bb100: '--', ev: '--' });
  assert.match(comparison.note, /1 of 1/);
});

test('mark a tournament only when every recorded hand was forced', () => {
  const rows = [1, 2].map((hands) => tournamentRow({ hands, forced_ante_hands: 1, name: 'Daily' }));
  const [forced, mixed] = tournamentRowViews(rows, 'USD');
  assert.equal(forced.name, 'All-in antes only · Daily');
  assert.equal(mixed.name, 'Daily');
  assert.equal(forced.net, mixed.net);
});

test('stack grid: every bucket in the order sent, positions in table order, only those with hands', () => {
  const grid = depthGrid(depth(), T);
  assert.deepEqual(grid.positions, ['EP', 'BB']);
  assert.deepEqual(grid.rows.map((r) => r.key), ['0-20', '100+']);
  assert.equal(grid.rows[0].cells[0]?.bb100, '+2.00');
  assert.equal(grid.rows[1].cells[0], null);
});

test('a bucket without hands stays on screen with nothing to open', () => {
  const empty = depthGrid(depth(), T).rows[1].whole;
  assert.equal(empty.bb100, '--');
  assert.equal(empty.hands, '0');
  assert.equal(empty.filter, null);
  assert.equal(empty.hint, 'No hands.');
});

test('a bb/100 gets a colour only with enough hands', () => {
  const below = depthGrid(depth({ cells: [cell('0-20', 'BB', { hands: 1000, bb100: -8 })] }), T).rows[0].cells[0];
  assert.equal(below?.tone, 'plain');
  assert.equal(below?.bb100, '-8.00');
  assert.match(below?.hint ?? '', /under 40,000/);

  const thin = depthGrid(depth({ cells: [cell('0-20', 'BB', { hands: 30, bb100: -8 })] }), T).rows[0].cells[0];
  assert.equal(thin?.tone, 'subtle');

  const enough = depthGrid(depth({ cells: [cell('0-20', 'BB', { hands: 40_000, bb100: -8, enough_hands: true })] }), T).rows[0].cells[0];
  assert.equal(enough?.tone, 'neg');
});

test('the headline says what limits it', () => {
  const small = depthHeadline(depth({ stack_not_stated: 1 }), T);
  assert.equal(small.figures[0].text, '+3.00');
  assert.equal(small.figures[0].tone, 'plain');
  assert.equal(small.notes.length, 2);
  assert.match(small.notes[1], /^1 hand without a stack is in no row/);

  assert.deepEqual(depthHeadline(depth({ enough_hands: true }), T).notes, []);
});

test('stages keep every row and name their stack range', () => {
  const rows = stageViews(depth({ stages: [stage('early', 'Early', 60, null, { hands: 0, bb100: null, ev_bb100: null }), stage('middle', 'Middle', 20, 60), stage('late', 'Late', 0, 20)] }), T);
  assert.deepEqual(rows.map((s) => s.range), ['60 bb and up', '20 to 60 bb', 'Under 20 bb']);
  assert.equal(rows[0].filter, null);
  assert.equal(rows[0].bb100, '--');
  assert.notEqual(rows[1].filter, null);
});

test('the results line counts from `all` in either reading', () => {
  const v = views({
    known: stats({ tournaments: 3, result_known: 3, no_result: 0 }),
    all: stats({ tournaments: 5, result_known: 3, no_result: 2 }),
  });
  const known = resultsLine(v, 'known');
  assert.equal(known.missing, true);
  assert.equal(known.text, '2 of 5 tournaments have no result. The money below reads the 3 with one.');
  assert.equal(resultsLine(v, 'all').text, '2 of 5 tournaments have no result. The money below reads all 5, each missing result as a loss.');
});

test('the results line: nothing missing, one missing, none known, price not stated', () => {
  assert.deepEqual(resultsLine(views(), 'known'), { text: 'All 5 tournaments have a result.', missing: false });
  const one = stats({ tournaments: 1, result_known: 1 });
  assert.equal(resultsLine(views({ known: one, all: one }), 'known').text, 'The 1 tournament has a result.');

  const lost = stats({ tournaments: 1, result_known: 0, no_result: 1 });
  const none = resultsLine(views({ known: stats({ tournaments: 0, result_known: 0 }), all: lost }), 'known');
  assert.match(none.text, /^1 of 1 tournament has no result\. No money to read/);

  const unpriced = stats({ price_unknown: 2 });
  assert.match(resultsLine(views({ known: unpriced, all: unpriced }), 'known').text, /2 with no stated price are not a freeroll/);
});

test('only a readable group gets a verdict; the number stays in every state', () => {
  const tones: Record<RoiReading, string> = { no_sample: 'subtle', too_few: 'plain', results_missing: 'plain', early: 'plain', enough: 'neg' };
  for (const [reading, tone] of Object.entries(tones) as [RoiReading, string][]) {
    const f = moneyFigures(views({ roi_reading: reading }), 'known', 'USD', T);
    assert.equal(figure(f, 'roi').text, '-92.0%', reading);
    assert.equal(figure(f, 'roi').tone, tone, reading);
    assert.equal(figure(f, 'net').text, '-$15.80', reading);
    assert.equal(figure(f, 'net').tone, tone, reading);
  }
});

test('a reading says why in words', () => {
  const v = views({ known: stats({ paid: 3 }), all: stats({ tournaments: 900, paid: 403, no_result: 400 }) });
  assert.equal(roiReadingWords(v, T).word, 'Too few');
  assert.match(roiReadingWords(v, T).hint, /^3 paid tournaments with a result: under 500/);
  assert.equal(roiReadingWords({ ...v, roi_reading: 'results_missing' }, T).word, 'Results missing');
  assert.match(roiReadingWords({ ...v, roi_reading: 'results_missing' }, T).hint, /400 of 403 paid tournaments, over 20%/);
  assert.equal(roiReadingWords({ ...v, roi_reading: 'enough' }, T).word, 'Readable');
});

test('sums that hold no priced tournament are "--", not a 0 that reads as break-even', () => {
  const s = stats({ tournaments: 2, price_unknown: 2, paid: 0, invested: null, net_won: null, buyins_won: null, roi: null, roi_invested: null, abi: null, abi_sample: 0 });
  const f = moneyFigures(views({ known: s, all: s, roi_reading: 'no_sample' }), 'known', 'USD', T);
  assert.equal(figure(f, 'net').text, '--');
  assert.equal(figure(f, 'invested').text, '--');
  assert.equal(figure(f, 'buyins').text, '--');
  assert.equal(figure(f, 'roi').text, '--');
});

test('a known buy-in alone cannot establish net winnings or ROI', () => {
  const s = stats({ tournaments: 1, abi: 10, abi_sample: 1, cost_sample: 0, paid: 0, result_known: 1,
    invested: null, net_won: null, buyins_won: null, roi: null, roi_invested: null });
  const v = views({ known: s, all: s, roi_reading: 'no_sample' });
  const f = moneyFigures(v, 'known', 'USD', T);
  for (const key of ['net', 'invested', 'roi', 'buyins']) assert.equal(figure(f, key).text, '--');
  assert.equal(figure(selectionFigures(block({ totals: v })), 'abi').text, '$10.00');
  assert.match(resultsLine(v, 'known').text, /1 tournament with missing rebuy or add-on costs/);
  assert.equal(figure(bridgeFigures(v, 'known', 'USD', T), 'net').text, '--');
  const [row] = tournamentRowViews([tournamentRow({ invested: null, net_won: null })], 'USD');
  assert.equal(row.net, 'Incomplete costs');
});

test('mixed totals show the number with complete costs', () => {
  const s = stats({ cost_sample: 3, paid: 3 });
  const v = views({ known: s, all: s });
  const net = figure(moneyFigures(v, 'known', 'USD', T), 'net');
  assert.equal(net.text, '-$15.80');
  assert.equal(net.sub, 'Costs known for 3 of 5');
  assert.match(resultsLine(v, 'known').text, /exclude 2 tournaments/);
});

test('no known result at all leaves the default reading empty, not zero', () => {
  const none = stats({ tournaments: 0, paid: 0, result_known: 0, hands: 0, bb100: null, ev_bb100: null, received: 0, invested: null, net_won: null, roi: null, roi_invested: null, abi: null, abi_sample: 0, itm: { hits: 0, sample: 0, not_stated: 0 } });
  const v = views({ known: none, all: stats({ result_known: 0, no_result: 5 }), roi_reading: 'no_sample' });
  const f = moneyFigures(v, 'known', 'USD', T);
  assert.equal(figure(f, 'received').text, '--');
  assert.equal(figure(f, 'net').text, '--');
  assert.equal(figure(f, 'itm').text, '--');
  const bridge = bridgeFigures(v, 'known', 'USD', T);
  assert.deepEqual(bridge.map((b) => b.text), ['--', '--', '--', '--']);
});

test('ITM keeps what can\'t be said on screen', () => {
  const s = stats({ itm: { hits: 1, sample: 3, not_stated: 2 } });
  const itm = figure(moneyFigures(views({ known: s }), 'known', 'USD', T), 'itm');
  assert.equal(itm.text, '33.3%');
  assert.equal(itm.sub, '1 of 3, 2 not stated');
});

test('bounties: a missing figure is "--" with its count, and a block without any shows nothing', () => {
  assert.equal(moneyFigures(views(), 'known', 'USD', T).some((f) => f.key === 'bounty'), false);
  const notStated = figure(moneyFigures(views({ known: stats({ bounty_not_stated: 4 }) }), 'known', 'USD', T), 'bounty');
  assert.equal(notStated.text, '--');
  assert.equal(notStated.sub, '4 not stated');
  assert.equal(figure(moneyFigures(views({ known: stats({ bounty_won: 7.5 }) }), 'known', 'USD', T), 'bounty').text, '$7.50');
});

test('selection reads totals.all, keeps speed not stated, and the format mix in the order sent', () => {
  const b = block({
    totals: views({
      known: stats({ tournaments: 1 }),
      all: stats({ tournaments: 5, reentries: 2, turbo: 1, hyper: 0, speed_not_stated: 4, abi: 3.36, abi_sample: 4 }),
    }),
    groups: [{
      by: 'format',
      rows: [
        groupRow('default', 'Standard', { all: stats({ tournaments: 1 }) }),
        groupRow('knockout', 'Knockout', { all: stats({ tournaments: 4 }) }),
      ],
    }],
  });
  const f = selectionFigures(b);
  assert.equal(figure(f, 'tournaments').text, '5');
  assert.equal(figure(f, 'reentries').text, '2');
  assert.equal(figure(f, 'abi').text, '$3.36');
  assert.equal(figure(f, 'abi').sub, '4 of 5 with a price');
  assert.equal(figure(f, 'turbo').text, '20%');
  assert.equal(figure(f, 'turbo').sub, '1 of 5');
  assert.equal(figure(f, 'speed').text, '80%');
  assert.equal(figure(f, 'format').text, 'Standard 20%, Knockout 80%');
});

test('group rows stay in the order sent, whatever their ROI', () => {
  const b = block({
    groups: [{
      by: 'buy_in',
      rows: [
        groupRow('freeroll', 'Freeroll', { known: stats({ roi: null, paid: 0 }), roi_reading: 'no_sample' }),
        groupRow('5-25', '5 to 25', { known: stats({ roi: -40 }) }),
        groupRow('25-100', '25 to 100', { known: stats({ roi: 80 }) }),
        groupRow('0-5', 'Under 5', { known: stats({ roi: 10 }) }),
      ],
    }],
  });
  assert.deepEqual(groupRowViews(b, 'buy_in', 'known', T).map((r) => r.key), ['freeroll', '5-25', '25-100', '0-5']);
});

test('a group row: the reading picks the money, the missing count always comes from `all`', () => {
  const b = block({
    currency: 'EUR',
    groups: [{
      by: 'format',
      rows: [groupRow('knockout', 'Knockout', {
        known: stats({ tournaments: 3, paid: 3, roi: -50, net_won: -5 }),
        all: stats({ tournaments: 5, no_result: 2, paid: 5, roi: -80, net_won: -12 }),
      })],
    }],
  });
  const known = groupRowViews(b, 'format', 'known', T)[0];
  assert.equal(known.tournaments, '5');
  assert.equal(known.noResult, '2');
  assert.equal(known.roi, '-50.0%');
  assert.equal(known.net, '-€5.00');
  assert.equal(known.reading, 'Too few');
  assert.equal(known.roiTone, 'plain');
  const all = groupRowViews(b, 'format', 'all', T)[0];
  assert.equal(all.roi, '-80.0%');
  assert.equal(all.noResult, '2');
});

test('a group too big for one step says so and has nothing to open', () => {
  const b = block({ groups: [{ by: 'format', rows: [groupRow('default', 'Standard', { filter: null })] }] });
  const row = groupRowViews(b, 'format', 'known', T)[0];
  assert.equal(row.filter, null);
  assert.match(row.hint, /cannot select these entries/);
});

test('a group that is not in the block has no rows', () => {
  assert.deepEqual(groupRowViews(block(), 'speed', 'known', T), []);
  assert.deepEqual(resultRowViews(block(), T), []);
});

test('the bridge says which hands it reads, and when they are not the stack table\'s', () => {
  const s = stats({ hands: 150, tournaments: 3 });
  assert.equal(bridgeSample(s, 150), 'Over 150 hands of 3 tournaments.');
  assert.match(bridgeSample(s, 394) ?? '', /^Over 150 hands of 3 tournaments, not the 394 of the stack table above/);
  assert.equal(bridgeSample(stats({ hands: 0, tournaments: 0 }), 97), null);
});

test('under All a group with no result reads as counted losses, not as no sample', () => {
  const none = stats({ paid: 1, tournaments: 1, no_result: 1, roi: -100 });
  const v = { known: stats({ paid: 0, tournaments: 0, no_result: 0, roi: null }), all: none, roi_reading: 'no_sample' as const };
  assert.equal(roiReadingWords(v, T, 'all').word, 'Counted as a loss');
  assert.match(roiReadingWords(v, T, 'all').hint, /The paid tournament has no result/);
  assert.equal(roiReadingWords(v, T).word, 'No sample');
  assert.equal(roiReadingWords(v, T, 'known').word, 'No sample');
});

test('under All a readable group\'s hint says the missing results count as losses', () => {
  const v = { known: stats({ paid: 3 }), all: stats({ paid: 5, tournaments: 5, no_result: 2 }), roi_reading: 'too_few' as const };
  assert.match(roiReadingWords(v, T, 'all').hint, /also counts the 2 without a result as losses/);
  assert.doesNotMatch(roiReadingWords(v, T).hint, /counts the/);
});

test('a comparison tournament Focus does not read is said, with a closed one\'s reason', () => {
  assert.equal(tournamentCompareNote(null), null);
  assert.match(tournamentCompareNote({ source: { name: 'Previous period' }, block: null }) ?? '', /^Previous period: not read on this screen/);
  assert.equal(tournamentCompareNote({ source: { name: 'Regulars' }, block: 'Tournaments have no regulars norm.' }), 'Regulars: Tournaments have no regulars norm.');
});

test('the bridge shows bb/100, bb, chips and money, and says when they disagree', () => {
  const bridge = bridgeFigures(views(), 'known', 'USD', T);
  assert.deepEqual(bridge.map((f) => f.text), ['+13.42', '+52.9', '-70,000', '-$15.80']);
  assert.equal(bridge[0].sub, 'EV -0.78');
  assert.equal(bridge[0].tone, 'subtle');
  assert.equal(bridge[3].tone, 'plain');
  assert.match(bridgeDisagreement(stats()) ?? '', /bb\/100 is positive and money is negative/);
  assert.match(bridgeDisagreement(stats({ bb100: -2, net_won: 10 })) ?? '', /bb\/100 is negative and money is positive/);
  assert.equal(bridgeDisagreement(stats({ bb100: 2, net_won: 10 })), null);
  assert.equal(bridgeDisagreement(stats({ bb100: null })), null);
  assert.equal(bridgeDisagreement(stats({ tournaments: 2, price_unknown: 2 })), null);
});

test('bb/100 by result reads `all`, where the tournaments without a result are', () => {
  const b = block({
    groups: [{
      by: 'result',
      rows: [
        groupRow('cashed', 'Cashed', { all: stats({ tournaments: 1, hands: 1, bb100: 20 }) }),
        groupRow('not_stated', 'Not stated', { known: stats({ tournaments: 0, bb100: null }), all: stats({ tournaments: 2, hands: 244, bb100: 47.6 }) }),
      ],
    }],
  });
  const rows = resultRowViews(b, T);
  assert.deepEqual(rows.map((r) => r.key), ['cashed', 'not_stated']);
  assert.equal(rows[0].hands, '1 hand');
  assert.equal(rows[1].bb100, '+47.60');
  assert.equal(rows[1].tournaments, '2');
});

test('a tournament without a result is not a -100 % loss', () => {
  const [row] = tournamentRowViews([tournamentRow({ result: 'none', place: null, received: null, net_won: null, itm: null, bb_won: 141 })], 'USD');
  assert.equal(row.net, 'No result');
  assert.equal(row.netTone, 'subtle');
  assert.equal(row.received, '--');
  assert.equal(row.place, '--');
  assert.equal(row.bb, '+141.0');
});

test('a known result of unknown price says so, and has no money number', () => {
  const [row] = tournamentRowViews([tournamentRow({ entry_cost: null, invested: null, net_won: null })], 'USD');
  assert.equal(row.price, '--');
  assert.equal(row.net, 'Price not stated');
});

test('a tournament row reads left to right from bb to money', () => {
  const [row] = tournamentRowViews([tournamentRow()], 'USD');
  assert.equal(row.id, '1:150000007');
  assert.equal(row.date, 'May 14, 2024');
  assert.equal(row.price, '$2.50');
  assert.equal(row.bb, '+46.5');
  assert.equal(row.chips, '-10,000');
  assert.equal(row.place, '1,201 / 2,400');
  assert.equal(row.received, '$1.00');
  assert.equal(row.net, '-$1.50');
  assert.equal(row.netTone, 'neg');
});

test('two accounts in one event have distinct row keys and names', () => {
  const rows = ['Hero', 'Villain'].map((account) => tournamentRow({ account, name: 'Daily' }));
  const views = tournamentRowViews(rows, 'USD');
  assert.notEqual(views[0].id, views[1].id);
  assert.deepEqual(views.map((r) => r.name), ['Hero · Daily', 'Villain · Daily']);
});

test('a room that prints no name gets the id; no total players leaves the place alone', () => {
  const [row] = tournamentRowViews([tournamentRow({ name: '', tournament_id: 77, total_players: null, place: 12, first_hand_at: null })], 'USD');
  assert.equal(row.name, 'Tournament 77');
  assert.equal(row.place, '12');
  assert.equal(row.date, '--');
});

test('a block lists only its own currency, in the order sent', () => {
  const rows = [
    tournamentRow({ tournament_id: 3, currency: 'EUR' }),
    tournamentRow({ tournament_id: 1 }),
    tournamentRow({ tournament_id: 2, currency: null }),
    tournamentRow({ tournament_id: 4 }),
  ];
  assert.deepEqual(tournamentRowViews(rows, 'USD').map((r) => r.id), ['1:1', '1:4']);
  assert.deepEqual(tournamentRowViews(rows, null).map((r) => r.id), ['1:2']);
});

test('the whole-tournament note shows when a step can keep part of a tournament', () => {
  assert.equal(wholeTournamentNote([]), null);
  assert.equal(wholeTournamentNote([{ k: 'tourn', v: [1] }, { k: 'room', v: [1] }, { k: 'bounty', v: 'bounty' }]), null);
  assert.match(wholeTournamentNote([{ k: 'date', from: '2026-10-01' }]) ?? '', /whole tournaments/);
  assert.match(wholeTournamentNote([{ k: 'stack', lo: 0, hi: 60, incl: true }]) ?? '', /whole tournaments/);
});
