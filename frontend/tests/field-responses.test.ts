/**
 * Tests for Response to your bets, pure (lib/opponents/responses.ts). Spec: docs/specs/FIELD.md
 * §7.3 (cells, views, carets, flat response, your sizes, cohort too thin, hidden rows, steps), §2.6
 * (click-through words), §12 (the B side), §16.1 (thresholds).
 * Run: cd frontend && npx tsx --test tests/field-responses.test.ts
 */
import { test } from 'node:test';
import { shareWithBand } from '../src/lib/format';
import assert from 'node:assert/strict';
import { wilsonBand } from '../src/lib/modern/compare.ts';
import {
  COHORT_THIN_SHARE, FLAT_MAX_POINTS, FLAT_MIN_BETS, FLAT_MIN_BUCKETS, RESPONSE_COMPARE_MIN, RESPONSE_MIN_BETS, RESPONSE_THIN_BETS,
  ROW_KIND, ROW_STREET, RESPONSE_ROW_LABELS, answeredByLine, bandPosition, bucketLabel, bucketsOf, cellView, clickable, cohortNoun,
  cohortRuleHint, cohortTooThin, compareShare, flatBadgeText, flatResponse, hiddenRowsLine, neededText, openWords, responseGroups,
  compactLine, responsesHeading, sampleWords, shareLine, shareView, totalInput, unstoredLine, yourSizes, myBetsOf,
} from '../src/lib/opponents/responses.ts';
import {
  POST_SIZE_BUCKETS, PRE_SIZE_BUCKETS, RERAISE_SIZE_BUCKETS, RESPONSE_ROWS,
  type BetAnswers, type CohortKey, type Frequency, type ResponseCell, type ResponseRow, type ResponseRowKey, type ResponsesResponse, type SizeBucket,
} from '../src/lib/opponents/types.ts';
import type { Step } from '../src/lib/reports/types';

const freq = (hits: number, opps: number): Frequency => {
  const p = opps > 0 ? (hits / opps) * 100 : null;
  return { hits, opps, pct: p, ci: p === null ? null : wilsonBand(p, opps) };
};

/** `bets` answered: `fold` everyone folded, `call` called, the rest raised. */
const answers = (bets: number, fold: number, call = 0): BetAnswers => ({
  bets, fold: freq(fold, bets), call: freq(call, bets), raise: freq(bets - fold - call, bets),
});

const cell = (bucket: SizeBucket, field: BetAnswers | null, vsMe: BetAnswers | null, extra: Partial<ResponseCell> = {}): ResponseCell => ({
  bucket,
  field,
  vs_me: vsMe,
  bets: (field?.bets ?? 0) + (vsMe?.bets ?? 0),
  open_bets: 0,
  my_bets: vsMe?.bets ?? 0,
  required: bucket === 'no_room' ? null : [38, 44],
  required_mid: bucket === 'no_room' ? null : 41,
  steps: null,
  ...extra,
});

const sum = (xs: (BetAnswers | null)[]): BetAnswers | null => {
  const bets = xs.reduce((s, a) => s + (a?.bets ?? 0), 0);
  if (bets === 0) return null;
  const fold = xs.reduce((s, a) => s + (a?.fold?.hits ?? 0), 0);
  const call = xs.reduce((s, a) => s + (a?.call?.hits ?? 0), 0);
  return answers(bets, fold, call);
};

/** A row with every bucket of its kind present (missing ones empty) and its total summed. */
function row(key: ResponseRowKey, cells: ResponseCell[] = [], steps: Step[] | null = null): ResponseRow {
  const all = bucketsOf(ROW_KIND[key]).map((b) => cells.find((c) => c.bucket === b) ?? cell(b, null, null));
  const field = sum(all.map((c) => c.field));
  const vsMe = sum(all.map((c) => c.vs_me));
  return {
    key,
    street: ROW_STREET[key],
    cells: all,
    total: { field, vs_me: vsMe, bets: (field?.bets ?? 0) + (vsMe?.bets ?? 0), my_bets: vsMe?.bets ?? 0, required: [30, 50], required_mid: 40 },
    steps,
  };
}

const response = (rows: ResponseRow[], cohort: CohortKey = 'all', unstored = 0): ResponsesResponse => ({
  session_type: 'cash', cohort, hands: 1000, rows, unstored,
});

// ── rows, buckets, groups ───────────────────────────────────────────────────────────────────

test('every row has a label, a street and a bucket kind matching the contract (§7.2)', () => {
  for (const key of RESPONSE_ROWS) {
    assert.ok(RESPONSE_ROW_LABELS[key], key);
    assert.ok(ROW_STREET[key], key);
  }
  assert.deepEqual(RESPONSE_ROWS.filter((k) => ROW_KIND[k] === 'pre'), ['open', 'steal_co', 'steal_btn', 'steal_sb', 'iso']);
  assert.deepEqual(RESPONSE_ROWS.filter((k) => ROW_KIND[k] === 'reraise'), ['three_bet_ip', 'three_bet_oop', 'squeeze', 'four_bet']);
  assert.equal(RESPONSE_ROW_LABELS.flop_cbet_srp_ip, 'Flop c-bet · single-raised · in position');
  assert.equal(RESPONSE_ROW_LABELS.river_after_check, 'River bet after a checked turn');
});

test('bucket columns per kind and their labels (§7.3)', () => {
  assert.deepEqual(bucketsOf('pre'), PRE_SIZE_BUCKETS);
  assert.deepEqual(bucketsOf('reraise'), RERAISE_SIZE_BUCKETS);
  assert.deepEqual(bucketsOf('post'), POST_SIZE_BUCKETS);
  assert.deepEqual(POST_SIZE_BUCKETS.map(bucketLabel), ['≤35%', '>35–50%', '>50–70%', '>70–100%', '>100–150%', '>150%', 'All-in / short']);
  assert.deepEqual(PRE_SIZE_BUCKETS.map(bucketLabel), ['2bb', '>2–2.5bb', '>2.5–3bb', '>3bb', 'All-in / short']);
  assert.deepEqual(RERAISE_SIZE_BUCKETS.map(bucketLabel), ['≤3x', '>3–3.5x', '>3.5–4x', '>4x', 'All-in / short']);
});

test('responseGroups: streets in order, preflop split by bucket kind, empty rows hidden and counted', () => {
  const rows = RESPONSE_ROWS.map((k) => row(k));
  const withBets = (k: ResponseRowKey, b: SizeBucket) => row(k, [cell(b, answers(20, 10), null)]);
  rows[RESPONSE_ROWS.indexOf('river_lead')] = withBets('river_lead', 'bet_50_70');
  rows[RESPONSE_ROWS.indexOf('steal_btn')] = withBets('steal_btn', 'pre_open_2_25bb');
  rows[RESPONSE_ROWS.indexOf('squeeze')] = row('squeeze', [cell('rr_3_35x', null, answers(12, 6))]);
  rows[RESPONSE_ROWS.indexOf('flop_cbet_srp_ip')] = withBets('flop_cbet_srp_ip', 'bet_35_50');
  // the server's order is not relied on
  const { groups, hidden } = responseGroups([...rows].reverse());
  assert.equal(hidden, RESPONSE_ROWS.length - 4);
  assert.deepEqual(groups.map((g) => g.street), ['preflop', 'flop', 'river']);
  assert.deepEqual(groups[0].tables.map((tb) => [tb.kind, tb.rows.map((r) => r.key)]), [['pre', ['steal_btn']], ['reraise', ['squeeze']]]);
  assert.deepEqual(groups[1].tables.map((tb) => tb.kind), ['post']);
  assert.deepEqual(groups[2].tables[0].rows.map((r) => r.key), ['river_lead']);
});

test('responseGroups: no bets at all leaves no group', () => {
  const { groups, hidden } = responseGroups(RESPONSE_ROWS.map((k) => row(k)));
  assert.equal(groups.length, 0);
  assert.equal(hidden, RESPONSE_ROWS.length);
});

test('hiddenRowsLine: none, one, many', () => {
  assert.equal(hiddenRowsLine(0), null);
  assert.equal(hiddenRowsLine(1), '1 spot without bets in these hands is hidden.');
  assert.equal(hiddenRowsLine(7), '7 spots without bets in these hands are hidden.');
});

// ── one side's share, thresholds ────────────────────────────────────────────────────────────

test('shareView: no bets, the count under RESPONSE_MIN_BETS, faint under RESPONSE_THIN_BETS (§16.1)', () => {
  assert.equal(RESPONSE_MIN_BETS, 10);
  assert.equal(RESPONSE_THIN_BETS, 50);
  assert.equal(shareView(null, 'fold').state, 'none');
  assert.equal(shareView(null, 'fold').text, '--');
  const seven = shareView(answers(7, 3), 'fold');
  assert.equal(seven.state, 'count');
  assert.equal(seven.text, '7 bets');
  assert.equal(seven.value, null);
  assert.equal(shareView(answers(1, 1), 'fold').text, '1 bet');
  const ten = shareView(answers(10, 5), 'fold');
  assert.equal(ten.state, 'value');
  assert.equal(ten.faint, true);
  assert.equal(shareView(answers(49, 20), 'fold').faint, true);
  assert.equal(shareView(answers(50, 20), 'fold').faint, false);
});

test('shareView: the view picks the share; the line reads value [interval] · sample', () => {
  const a = answers(674, 384, 200);
  const fold = shareView(a, 'fold');
  assert.equal(fold.text, '57%');
  assert.match(fold.band ?? '', /^\[\d+–\d+\]$/);
  assert.equal(fold.sample, '674');
  assert.equal(shareLine(fold), `57% ${fold.band} · 674`);
  assert.equal(shareView(a, 'call').text, '30%');
  assert.equal(shareView(a, 'raise').text, '13%');
  // the server's interval wins over a recomputed one
  const own: BetAnswers = { ...a, fold: { ...a.fold!, ci: [53, 61] } };
  assert.equal(shareLine(shareView(own, 'fold')), '57% [53–61] · 674');
});

test('neededText: the band in whole percent, one number when both ends round alike', () => {
  assert.equal(neededText([38.2, 44.4]), '38–44%');
  assert.equal(neededText([40.6, 41.4]), '41%');
  assert.equal(neededText(null), null);
});

test('bandPosition: only when the whole interval is outside the band', () => {
  assert.equal(bandPosition([45, 50], [38, 44]), 'above');
  assert.equal(bandPosition([30, 37.9], [38, 44]), 'below');
  assert.equal(bandPosition([44, 50], [38, 44]), null, 'touching the band is inside');
  assert.equal(bandPosition([35, 40], [38, 44]), null);
  assert.equal(bandPosition(null, [38, 44]), null);
  assert.equal(bandPosition([45, 50], null), null);
});

// ── cells ───────────────────────────────────────────────────────────────────────────────────

test('cellView: Needs and carets under Everyone folded only', () => {
  const c = cell('bet_50_70', { ...answers(674, 384), fold: { hits: 384, opps: 674, pct: 57, ci: [53, 61] } }, { ...answers(153, 75), fold: { hits: 75, opps: 153, pct: 49, ci: [41, 57] } });
  const fold = cellView(c, 'fold');
  assert.equal(fold.needs, '38–44%');
  assert.equal(fold.field.position, 'above');
  assert.equal(fold.field.caret, 'Folded 57% [53–61]; this size needs 38–44%. Worth a look.');
  assert.equal(fold.vs_me.position, null, 'an interval that overlaps the band gets no caret');
  assert.equal(fold.vs_me.caret, null);
  const call = cellView(c, 'call');
  assert.equal(call.needs, null);
  assert.equal(call.field.position, null);
  assert.equal(call.field.caret, null);
});

test('cellView: no band and no caret on All-in / short', () => {
  const c = cell('no_room', answers(500, 450), null, { required: [10, 20] });
  const v = cellView(c, 'fold');
  assert.equal(v.needs, null);
  assert.equal(v.field.position, null);
});

test('cellView: a count-only side gets no caret; a row total gets none either', () => {
  const c = cell('bet_le_35', answers(8, 8), null, { required: [10, 20] });
  assert.equal(cellView(c, 'fold').field.position, null);
  const r = row('turn_barrel', [cell('bet_70_100', answers(400, 380), null, { required: [10, 20] })]);
  const total = cellView(totalInput(r), 'fold');
  assert.equal(total.needs, '30–50%');
  assert.equal(total.field.position, null);
});

// ── flat response ───────────────────────────────────────────────────────────────────────────

test('flatResponse: constants (§16.1)', () => {
  assert.equal(FLAT_MIN_BUCKETS, 3);
  assert.equal(FLAT_MIN_BETS, 50);
  assert.equal(FLAT_MAX_POINTS, 5);
});

test('flatResponse: three readable sizes within 5 points with overlapping ends', () => {
  const r = row('flop_cbet_srp_ip', [
    cell('bet_35_50', answers(200, 80), null),
    cell('bet_50_70', answers(200, 84), null),
    cell('bet_70_100', answers(200, 88), null),
    // All-in / short is left out even with a very different share
    cell('no_room', answers(500, 450), null),
  ]);
  const flat = flatResponse(r, 'field');
  assert.ok(flat);
  assert.equal(flat.sizes, 3);
  assert.ok(Math.abs(flat.spread - 4) < 1e-9);
  assert.equal(flatBadgeText(flat, null), 'Against everyone: Fold share within 5 points across 3 sizes — worth a look');
  assert.equal(flatResponse(r, 'vs_me'), null, 'the other side has no bets');
});

test('flatResponse: too few readable sizes, a spread over 5 points, or ends apart are not flat', () => {
  const two = row('turn_barrel', [
    cell('bet_35_50', answers(200, 80), null),
    cell('bet_50_70', answers(200, 82), null),
    cell('bet_70_100', answers(49, 20), null), // under FLAT_MIN_BETS: not readable
  ]);
  assert.equal(flatResponse(two, 'field'), null);
  const wide = row('turn_barrel', [
    cell('bet_35_50', answers(200, 80), null),
    cell('bet_50_70', answers(200, 84), null),
    cell('bet_70_100', answers(200, 93), null), // 46.5% vs 40%: 6.5 points
  ]);
  assert.equal(flatResponse(wide, 'field'), null);
  const apart = row('turn_barrel', [
    cell('bet_35_50', answers(20000, 8000), null), // 40.0%
    cell('bet_50_70', answers(20000, 8400), null),
    cell('bet_70_100', answers(20000, 8900), null), // 44.5%: within 5 points, intervals apart
  ]);
  assert.equal(flatResponse(apart, 'field'), null);
});

test('flatResponse: the against-you side and a named target', () => {
  const r = row('river_barrel', [
    cell('bet_50_70', null, answers(60, 30)),
    cell('bet_70_100', null, answers(60, 31)),
    cell('bet_100_150', null, answers(60, 32)),
    cell('bet_gt_150', null, answers(60, 30)),
  ]);
  const flat = flatResponse(r, 'vs_me');
  assert.ok(flat);
  assert.equal(flat.sizes, 4);
  assert.equal(flatBadgeText(flat, 'Ivan'), 'Against Ivan: Fold share within 5 points across 4 sizes — worth a look');
});

// ── your sizes ──────────────────────────────────────────────────────────────────────────────

test('yourSizes: the share of the target bets per size, sample in the hint', () => {
  const r = row('flop_cbet_srp_oop', [
    cell('bet_le_35', answers(100, 50), answers(12, 6)),
    cell('bet_35_50', null, answers(41, 20)),
    cell('bet_70_100', answers(300, 100), answers(47, 20)),
  ]);
  const s = yourSizes(r);
  assert.ok(s);
  assert.equal(s.total, 100);
  assert.deepEqual(s.parts.map((p) => [p.bucket, p.share]), [['bet_le_35', 0.12], ['bet_35_50', 0.41], ['bet_70_100', 0.47]]);
  assert.equal(s.text, '≤35% 12% · >35–50% 41% · >70–100% 47%');
  assert.equal(s.hint, 'Of your 100 bets of this spot, by size.');
  assert.equal(yourSizes(r, 'Ivan')?.hint, "Of Ivan's 100 bets of this spot, by size.");
  assert.equal(yourSizes(row('turn_probe', [cell('bet_le_35', answers(30, 10), null)])), null);
  // A size with bets never reads 0%: 38 of 12,070 is "<1%"
  const few = yourSizes(row('open', [cell('pre_open_2_25bb', null, answers(12032, 6000)), cell('pre_open_25_3bb', null, answers(38, 20))]));
  assert.equal(few?.parts.find((p) => p.bucket === 'pre_open_25_3bb')?.shareText, '<1%');
});

test('yourSizes reads my_bets: the same under every cohort (§7.3), vs_me.bets only without the field', () => {
  // under cohort fish the cell's vs_me holds the bets fish answered; my_bets stays the target's bets
  const fish = row('flop_cbet_srp_ip', [
    cell('bet_35_50', null, answers(8, 4), { my_bets: 60 }),
    cell('bet_50_70', null, answers(2, 1), { my_bets: 40 }),
  ]);
  const s = yourSizes(fish);
  assert.equal(s?.total, 100);
  assert.deepEqual(s?.parts.map((p) => [p.bucket, p.share]), [['bet_35_50', 0.6], ['bet_50_70', 0.4]]);
  // a size the cohort never answered still counts in Your sizes
  const unanswered = yourSizes(row('flop_cbet_srp_ip', [cell('bet_70_100', null, null, { my_bets: 7 })]));
  assert.equal(unanswered?.total, 7);
  // a response recorded before my_bets (the landing demo): vs_me.bets, the same number under All
  const old: Partial<ResponseCell> = cell('bet_35_50', null, answers(9, 3));
  delete old.my_bets;
  assert.equal(myBetsOf(old as ResponseCell), 9);
  assert.equal(myBetsOf(undefined), 0);
});

test('compactLine / shares: the sample only while faint; a small share or a tight interval keeps a decimal', () => {
  const big = shareView(answers(674, 384), 'fold');
  assert.equal(compactLine(big), `${big.text} ${big.band}`);
  const thin = shareView(answers(38, 20), 'fold');
  assert.ok(compactLine(thin).endsWith(' · 38'));
  assert.equal(sampleWords(big), '674 bets.');
  // 35 of 17,669: "0.2% [0.1–0.3]", never "0% [0–0]"
  const tiny = shareView(answers(17669, 35), 'fold');
  assert.equal(tiny.text, '0.2%');
  assert.match(tiny.band ?? '', /^\[0\.1–0\.3\]$/);
  assert.deepEqual(shareWithBand(9.2, [8.8, 9.4]), { text: '9.2%', band: '[8.8–9.4]' });
  assert.deepEqual(shareWithBand(57, [53, 61]), { text: '57%', band: '[53–61]' });
  // a well-read small share keeps a decimal; a thin one keeps whole points
  assert.deepEqual(shareWithBand(6.3, [5.9, 6.8]), { text: '6.3%', band: '[5.9–6.8]' });
  assert.deepEqual(shareWithBand(7, [1, 31]), { text: '7%', band: '[1–31]' });
});

// ── cohort too thin ─────────────────────────────────────────────────────────────────────────

test('cohortTooThin: more than 80% of the cells with bets under All keep fewer than 10 field bets', () => {
  assert.equal(COHORT_THIN_SHARE, 0.8);
  const buckets = ['bet_le_35', 'bet_35_50', 'bet_50_70', 'bet_70_100', 'bet_100_150'] as const;
  const all = response([row('turn_barrel', buckets.map((b) => cell(b, answers(100, 50), null)))]);
  // five cells with bets under All: 5 of 5 thin -> too thin
  const thin = response([row('turn_barrel', buckets.map((b) => cell(b, answers(4, 2), null)))], 'fish');
  assert.deepEqual(cohortTooThin(all, thin), { thin: true, bets: 20 });
  // 4 of 5 = 80%, not more than: readable
  const four = response([row('turn_barrel', buckets.map((b, i) => cell(b, answers(i === 0 ? 10 : 4, 2), null)))], 'fish');
  assert.equal(cohortTooThin(all, four).thin, false);
  // never for All, nor before both are in
  assert.equal(cohortTooThin(all, all).thin, false);
  assert.equal(cohortTooThin(undefined, thin).thin, false);
  assert.equal(cohortTooThin(all, undefined).thin, false);
});

test('cohortTooThin: cells without field bets under All do not count', () => {
  const all = response([row('river_lead', [cell('bet_le_35', answers(100, 50), null), cell('bet_35_50', null, answers(30, 10))])]);
  const cohort = response([row('river_lead', [cell('bet_le_35', answers(40, 20), null)])], 'reg');
  assert.equal(cohortTooThin(all, cohort).thin, false);
});

test('cohort words: the header, the rule, the noun; nothing for All', () => {
  assert.equal(cohortNoun('all'), null);
  assert.equal(answeredByLine('all'), null);
  assert.equal(answeredByLine('fish'), 'Answered by fish');
  assert.equal(answeredByLine('reg'), 'Answered by regs');
  assert.equal(answeredByLine('untyped'), 'Answered by players without a type');
  assert.equal(cohortRuleHint('fish'), 'Bets where every opponent still to act was a fish.');
  assert.equal(cohortRuleHint('reg'), 'Bets where every opponent still to act was a reg.');
  assert.equal(cohortRuleHint('untyped'), 'Bets where every opponent still to act was a player without a type.');
  assert.equal(cohortRuleHint('all'), null);
  assert.equal(cohortRuleHint('fish', 'answer'), 'Only the answers of fish.');
});

// ── click-through ───────────────────────────────────────────────────────────────────────────

test('clickable: steps, a target bet to open, and steps that meet the filter', () => {
  const steps: Step[] = [{ k: 'row', key: 'RC02' }, { k: 'betsize', bucket: 'bet_50_70' }];
  const yes = { canOpen: () => true };
  const no = { canOpen: () => false };
  assert.equal(clickable(cell('bet_50_70', null, answers(20, 10), { steps, open_bets: 12 }), yes), true);
  assert.equal(clickable(cell('bet_50_70', null, answers(20, 10), { steps, open_bets: 12 }), no), false);
  assert.equal(clickable(cell('bet_50_70', null, answers(20, 10), { steps: null, open_bets: 12 }), yes), false);
  assert.equal(clickable(cell('bet_50_70', null, answers(20, 10), { steps, open_bets: 0 }), yes), false);
});

test('openWords: your N bets, the name, and a cohort that is not carried into the hands (§2.6, §2.8)', () => {
  const c = { open_bets: 12 };
  assert.deepEqual(openWords(c, { cohort: 'all', targetName: null }), { label: 'Open your 12 bets', hint: null });
  assert.equal(openWords({ open_bets: 1 }, { cohort: 'all', targetName: null }).label, 'Open your 1 bet');
  assert.equal(openWords(c, { cohort: 'all', targetName: 'Ivan' }).label, "Open Ivan's 12 bets");
  assert.deepEqual(openWords(c, { cohort: 'fish', targetName: null }), {
    label: 'Open all 12 of your bets of this size', hint: 'Not only those answered by fish.',
  });
  assert.equal(openWords(c, { cohort: 'reg', targetName: 'Ivan' }).label, "Open all 12 of Ivan's bets of this size");
});

// ── compare and the other lines ─────────────────────────────────────────────────────────────

test('compareShare: marked only when both sides have enough bets and the intervals are apart (§12)', () => {
  assert.equal(RESPONSE_COMPARE_MIN, 100);
  const names = { a: null, b: '$0.10/$0.25' };
  const far = compareShare(answers(400, 228), answers(400, 120), 'fold', names);
  assert.equal(far.apart, true);
  assert.equal(far.direction, 'below');
  assert.ok(far.text.startsWith('B 30% ['));
  assert.ok(far.hint.includes('$0.10/$0.25: 30%'));
  assert.ok(far.hint.endsWith('Apart. Worth a look.'));
  const thinB = compareShare(answers(400, 228), answers(99, 30), 'fold', names);
  assert.equal(thinB.apart, false);
  assert.equal(thinB.direction, null);
  const close = compareShare(answers(400, 228), answers(400, 220), 'fold', names);
  assert.equal(close.apart, false);
  assert.equal(compareShare(answers(400, 228), null, 'fold', names).text, 'B --');
});

test('headings and the unstored line take the name (§2.7, §2.8)', () => {
  assert.equal(responsesHeading(null), 'Response to your bets');
  assert.equal(responsesHeading('Ivan'), "Response to Ivan's bets");
  assert.equal(unstoredLine(0, null), null);
  assert.equal(unstoredLine(1234, null), 'Bet numbers are being filled in: 1,234 of your hands are not counted yet.');
  assert.equal(unstoredLine(5, 'Ivan'), "Bet numbers are being filled in: 5 of Ivan's hands are not counted yet.");
});
