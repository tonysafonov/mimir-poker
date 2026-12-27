/**
 * The Field's "Worth a look" cards (lib/opponents/audits.ts). Spec: docs/specs/FIELD.md §11.1
 * (what each card counts), §11.2 (the screen: thresholds, rows, context lines, the unavailable
 * text), §16.1 (`AUDIT_MIN_HANDS`), §18 (titles, forbidden words), §2.8 (the target's name).
 *
 * Run: cd frontend && npx tsx --test tests/field-audits.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_CONTEXT_MIN_BETS,
  AUDIT_MIN_HANDS,
  AUDIT_TITLES,
  auditCardByKey,
  auditCardView,
  auditNeededText,
  auditRowLabel,
  auditSentence,
  auditsHeading,
  auditTooltip,
  delayedNeedContext,
  delayedNeedItems,
  riverCallContext,
  riverCallItems,
  unstoredLine,
} from '../src/lib/opponents/audits';
import {
  AUDIT_KEYS,
  POST_SIZE_BUCKETS,
  RESPONSE_ROWS,
  type AuditCard,
  type AuditKey,
  type AuditRow,
  type Band,
  type BetAnswers,
  type Frequency,
  type PostSizeBucket,
  type ResponseCell,
  type ResponseRow,
  type ResponseRowKey,
  type ResponsesResponse,
} from '../src/lib/opponents/types';
import type { Step } from '../src/lib/reports/types';

const freq = (hits: number, opps: number): Frequency => ({ hits, opps, pct: opps ? (hits / opps) * 100 : null, ci: opps ? [Math.max(0, (hits / opps) * 100 - 5), Math.min(100, (hits / opps) * 100 + 5)] : null });

function row(key: string, hands: number, hits: number, extra: Partial<AuditRow> = {}): AuditRow {
  return {
    key,
    hands,
    share: hands ? freq(hits, hands) : null,
    won_bb: hands ? hands * 0.5 : null,
    bb_per_hand: hands ? 0.5 : null,
    bb_per_hand_ci: hands >= 2 ? [-0.25, 1.25] : null,
    required: null,
    steps: [{ k: 'line', dsl: 'river: H:B' } as Step],
    open_hands: null,
    ...extra,
  };
}

/** A card with its totals pooled from the rows, as the backend sends them (§11.1 "Card totals"). */
function card(key: AuditKey, rows: AuditRow[], extra: Partial<AuditCard> = {}): AuditCard {
  const hands = rows.reduce((a, r) => a + r.hands, 0);
  const hits = rows.reduce((a, r) => a + (r.share?.hits ?? 0), 0);
  const won = rows.reduce((a, r) => a + (r.won_bb ?? 0), 0);
  return {
    key,
    available: true,
    reason: null,
    hands,
    rows,
    steps: [{ k: 'line', dsl: 'river: H:B' } as Step],
    open_hands: null,
    share: hands ? freq(hits, hands) : null,
    won_bb: hands ? won : null,
    bb_per_hand: hands ? won / hands : null,
    bb_per_hand_ci: hands >= 2 ? [-0.25, 1.25] : null,
    ...extra,
  };
}

// ── thresholds and states ──────────────────────────────────────────────────────────────────

test('AUDIT_MIN_HANDS = 10 (§16.1)', () => {
  assert.equal(AUDIT_MIN_HANDS, 10);
  assert.equal(AUDIT_CONTEXT_MIN_BETS, 10);
});

test('a card under AUDIT_MIN_HANDS reads "Too few hands to look at yet (N)." and has no rows', () => {
  const v = auditCardView(card('folds_to_delayed', [row('ip', 5, 2), row('oop', 4, 1)]), null);
  assert.equal(v.state, 'too_few');
  assert.equal(v.stateText, 'Too few hands to look at yet (9).');
  assert.deepEqual(v.rows, []);
  assert.equal(v.share, null);
  assert.equal(v.bb, null);
});

test('a card of exactly AUDIT_MIN_HANDS hands is read', () => {
  const v = auditCardView(card('folds_to_delayed', [row('ip', 6, 2), row('oop', 4, 1)]), null);
  assert.equal(v.state, 'ok');
  assert.equal(v.stateText, null);
  assert.equal(v.handsText, '10 hands');
});

test('a card without hands says so; an unavailable card says why (§11.2)', () => {
  const none = auditCardView(card('river_calls_by_size', []), null);
  assert.equal(none.state, 'none');
  assert.equal(none.stateText, 'None in these hands.');
  const off = auditCardView(card('river_nothing_bets_vs_fish', [], { available: false, reason: 'tournament', hands: 0, steps: null }), null);
  assert.equal(off.state, 'unavailable');
  assert.equal(off.stateText, "Needs your reg rule's types: cash only.");
  assert.deepEqual(off.rows, []);
  // unavailable wins even with hands
  const offWithHands = auditCardView(card('river_nothing_bets_vs_fish', [row('bet_50_70', 30, 10)], { available: false, reason: 'tournament' }), null);
  assert.equal(offWithHands.state, 'unavailable');
});

test('rows: a row under AUDIT_MIN_HANDS is faint with its count only; rows without hands are hidden', () => {
  const c = card('river_nothing_bets_vs_fish', [
    row('bet_le_35', 0, 0),
    row('bet_50_70', 9, 6, { required: [38.2, 44.4] }),
    row('bet_70_100', 10, 4, { required: [42, 47] }),
    row('no_room', 12, 3),
  ]);
  const v = auditCardView(c, null);
  assert.deepEqual(v.rows.map((r) => r.key), ['bet_50_70', 'bet_70_100', 'no_room']);
  // its steps open every such river bet, not only those a fish answered: the words say "all" (§11.1)
  assert.equal(v.openLabel, 'Open all such river bets');
  assert.match(v.rowOpenHint ?? '', /not only those answered by a fish/);
  assert.equal(v.rows[0].openHint, null);         // no open_hands (a response recorded before it)
  // with the backend's open counts the words carry them: card and row
  const counted = auditCardView(card('river_nothing_bets_vs_fish', [
    row('bet_50_70', 22, 9, { open_hands: 140 }),
    row('no_room', 13, 8, { steps: null, open_hands: null }),
  ], { open_hands: 1893 }), null);
  assert.equal(counted.openLabel, 'Open all 1,893 such river bets');
  // the card says both numbers (§2.6 "Open counts", §11.2)
  assert.equal(counted.openCount, '35 bets answered by a fish · opens all 1,893 such river bets');
  assert.equal(v.openCount, null);
  assert.equal(counted.rows[0].openHint, 'Open all 140 such river bets of this size: not only those answered by a fish.');
  assert.equal(counted.rows[1].openHint, null);
  const thin = v.rows[0];
  assert.equal(thin.readable, false);
  assert.equal(thin.share, null);
  assert.equal(thin.bb, null);
  assert.equal(thin.needed, null);
  assert.equal(thin.handsText, '9 hands');
  const ok = v.rows[1];
  assert.equal(ok.readable, true);
  assert.equal(ok.share?.text, '40% [35–45]');
  assert.equal(ok.bb?.text, '+0.50 bb per hand');
  assert.equal(ok.bb?.band, '[-0.25 to +1.25]');
  assert.equal(ok.needed, 'Needs 42–47% folds');
  assert.equal(ok.label, '>70–100% pot');
  assert.equal(v.rows[2].label, 'All-in / short');
  assert.equal(v.rows[2].needed, null);
});

test('without card totals (a recorded response) the share pools the rows; no bare bb per hand', () => {
  const c = card('folds_to_delayed', [row('ip', 40, 10), row('oop', 60, 30, { won_bb: -60, bb_per_hand: -1 })]);
  for (const k of ['share', 'won_bb', 'bb_per_hand', 'bb_per_hand_ci', 'open_hands'] as const) delete (c as Partial<AuditCard>)[k];
  const v = auditCardView(c, null);
  assert.equal(v.shareWord, 'Folded');
  assert.match(v.share?.text ?? '', /^40% \[\d+–\d+\]$/);
  // no card totals: no bb per hand without its interval (§11.2), no card-level needed band
  assert.equal(v.bb, null);
  assert.equal(v.needed, null);
  assert.equal(v.openLabel, null);
  assert.equal(v.openCount, null);
  assert.deepEqual(v.rows.map((r) => r.label), ['In position', 'Out of position']);
});

test('card totals (§11.1): a card of several rows shows its pooled share and bb per hand with interval', () => {
  const c = card('folds_to_delayed', [row('ip', 142, 50), row('oop', 353, 200)], {
    share: freq(250, 495),
    won_bb: -757.35,
    bb_per_hand: -1.53,
    bb_per_hand_ci: [-2.28, -0.78],
  });
  const v = auditCardView(c, null);
  assert.equal(v.handsText, '495 hands');
  assert.match(v.share?.text ?? '', /^51% \[\d+–\d+\]$/);
  assert.equal(v.bb?.text, '-1.53 bb per hand');
  assert.equal(v.bb?.band, '[-2.28 to -0.78]');
  assert.equal(v.needed, null);
  assert.equal(v.rows.length, 2);
  // a total without its interval (one hand) is never shown bare
  const bare = auditCardView(card('folds_to_delayed', [row('ip', 30, 5), row('oop', 0, 0)], { bb_per_hand: 2, bb_per_hand_ci: null, share: freq(5, 30) }), null);
  assert.equal(bare.bb, null);
});

test('open counts (§2.6, §11.2): "Open these N hands", both numbers only where they differ', () => {
  // delayed: the rows open exactly what they count, one number
  const delayed = auditCardView(card('folds_to_delayed', [
    row('ip', 142, 50, { open_hands: 142 }),
    row('oop', 353, 200, { open_hands: 353 }),
  ], { steps: null, open_hands: null }), null);
  assert.equal(delayed.openCount, null);
  assert.equal(delayed.openLabel, null);
  assert.equal(delayed.rows[0].openHint, 'Open these 142 hands');
  assert.equal(delayed.rows[1].openHint, 'Open these 353 hands');
  // show both numbers if a response has different counts
  const calls = auditCardView(card('river_calls_by_size', [
    row('call_vs_le_35', 320, 150, { open_hands: 319 }),
    row('call_vs_50_70', 272, 120, { open_hands: 271 }),
  ], { open_hands: 590 }), null);
  assert.equal(calls.openLabel, 'Open these 590 hands');
  assert.equal(calls.openCount, '592 calls · opens 590 hands');
  assert.equal(calls.rows[0].openHint, 'Open these 319 hands');
  // the same numbers: one
  const same = auditCardView(card('river_calls_by_size', [row('call_vs_le_35', 20, 10, { open_hands: 20 })], { open_hands: 20 }), null);
  assert.equal(same.openCount, null);
  assert.equal(same.openLabel, 'Open these 20 hands');
  // check-back: one row, one number
  const back = auditCardView(card('river_checkback_top_pair', [row('all', 247, 200)], { open_hands: 247 }), null);
  assert.equal(back.openLabel, 'Open these 247 hands');
  assert.equal(back.openCount, null);
  // one hand
  const one = auditCardView(card('river_checkback_top_pair', [row('all', 12, 6)], { open_hands: 1 }), null);
  assert.equal(one.openLabel, 'Open this hand');
});

test('a one-row card shows the row in its figures, with the interval and the needed band', () => {
  const c = card('river_checkback_top_pair', [row('all', 25, 15)]);
  const v = auditCardView(c, null);
  assert.deepEqual(v.rows, []);
  assert.equal(v.shareWord, 'Won at showdown');
  assert.equal(v.share?.text.startsWith('60% ['), true);
  assert.equal(v.bb?.band, '[-0.25 to +1.25]');
  assert.equal(v.needed, null); // the check-back card has no needed band
  const calls = auditCardView(card('river_calls_by_size', [row('call_vs_50_70', 30, 12, { required: [27.3, 30] })]), null);
  assert.equal(calls.needed, 'Needs to win 27–30%');
});

test('needed texts per card (§11.1): folds for the fish card, won showdowns for calls, none otherwise', () => {
  const band: Band = [38, 44];
  assert.equal(auditNeededText('river_nothing_bets_vs_fish', band), 'Needs 38–44% folds');
  assert.equal(auditNeededText('river_calls_by_size', band), 'Needs to win 38–44%');
  assert.equal(auditNeededText('river_checkback_top_pair', band), null);
  assert.equal(auditNeededText('folds_to_delayed', band), null);
  assert.equal(auditNeededText('river_calls_by_size', null), null);
});

test('row labels per card', () => {
  assert.equal(auditRowLabel('river_calls_by_size', 'call_vs_le_35'), '≤35% pot');
  assert.equal(auditRowLabel('river_calls_by_size', 'call_vs_gt_150'), '>150% pot');
  assert.equal(auditRowLabel('river_nothing_bets_vs_fish', 'bet_le_35'), '≤35% pot');
  assert.equal(auditRowLabel('folds_to_delayed', 'oop'), 'Out of position');
  assert.equal(auditRowLabel('river_checkback_top_pair', 'all'), 'All');
});

test('cards come in AUDIT_KEYS order and are found by key', () => {
  assert.deepEqual([...AUDIT_KEYS], ['river_nothing_bets_vs_fish', 'river_checkback_top_pair', 'river_calls_by_size', 'folds_to_delayed']);
  const cards = [card('folds_to_delayed', []), card('river_calls_by_size', [])];
  assert.equal(auditCardByKey(cards, 'river_calls_by_size')?.key, 'river_calls_by_size');
  assert.equal(auditCardByKey(cards, 'river_checkback_top_pair'), null);
  assert.equal(auditCardByKey(undefined, 'folds_to_delayed'), null);
});

// ── words ──────────────────────────────────────────────────────────────────────────────────

test('titles (§18) and the heading with a name (§2.8)', () => {
  assert.deepEqual(AUDIT_TITLES, {
    river_nothing_bets_vs_fish: 'River bets with nothing, answered by a fish',
    river_checkback_top_pair: 'River checked behind with top pair or better',
    river_calls_by_size: 'River calls by bet size',
    folds_to_delayed: 'Folds to a delayed c-bet',
  });
  assert.equal(auditsHeading(null), 'Worth a look');
  assert.equal(auditsHeading('Villain'), "Worth a look: Villain's hands");
});

test('every sentence and tooltip names the target when it is not the hero', () => {
  for (const key of AUDIT_KEYS) {
    assert.match(auditSentence(key, 'Villain'), /Villain/, key);
    assert.doesNotMatch(auditSentence(key, null), /Villain|\{name\}/, key);
  }
  assert.match(auditTooltip('folds_to_delayed', 'Villain'), /where Villain faced the bet, whatever Villain answered/);
  assert.match(auditTooltip('folds_to_delayed', null), /where you faced the bet, whatever you answered/);
  assert.match(auditTooltip('river_nothing_bets_vs_fish', null), /including those against other players/);
  assert.match(auditTooltip('river_calls_by_size', null), /after another call.*original price.*after a raise is excluded/);
});

test('no verdict or advice words in any card copy (§0, §18)', () => {
  const copy: string[] = [];
  for (const key of AUDIT_KEYS) {
    copy.push(AUDIT_TITLES[key], auditSentence(key, null), auditSentence(key, 'X'), auditTooltip(key, null), auditTooltip(key, 'X'));
  }
  for (const text of copy) {
    assert.doesNotMatch(text, /\b(exploit|leak|should|mistake|good|bad|under-bluff|over-fold|profitable)\w*/i, text);
  }
});

test('unstored line (§2.7)', () => {
  assert.equal(unstoredLine(0, null), null);
  assert.equal(unstoredLine(1200, null), 'Bet numbers are being filled in: 1,200 of your hands are not counted yet.');
  assert.equal(unstoredLine(3, 'Villain'), "Bet numbers are being filled in: 3 of Villain's hands are not counted yet.");
});

// ── context lines (§11.2) ──────────────────────────────────────────────────────────────────

function answers(bets: number, calls: number): BetAnswers {
  return { bets, fold: freq(bets - calls, bets), call: freq(calls, bets), raise: freq(0, bets) };
}

function cell(bucket: PostSizeBucket, vsMe: BetAnswers | null, extra: Partial<ResponseCell> = {}): ResponseCell {
  return {
    bucket,
    field: null,
    vs_me: vsMe,
    bets: vsMe?.bets ?? 0,
    open_bets: 0,
    my_bets: vsMe?.bets ?? 0,
    required: null,
    required_mid: null,
    steps: null,
    ...extra,
  };
}

function responses(cells: Partial<Record<ResponseRowKey, ResponseCell[]>>): ResponsesResponse {
  const rows: ResponseRow[] = RESPONSE_ROWS.map((key): ResponseRow => ({
    key,
    street: key.startsWith('river') ? 'river' : key.startsWith('turn') ? 'turn' : key.startsWith('flop') ? 'flop' : 'preflop',
    cells: cells[key] ?? POST_SIZE_BUCKETS.map((b) => cell(b, null)),
    total: { field: null, vs_me: null, bets: 0, my_bets: 0, required: null, required_mid: null },
    steps: null,
  }));
  return { session_type: 'cash', cohort: 'all', hands: 1000, rows, unstored: 0 };
}

test('river calls context: the target\'s calls summed per size over barrel / after a check / lead', () => {
  const resp = responses({
    river_barrel: [cell('bet_50_70', answers(30, 12)), cell('bet_le_35', answers(4, 1))],
    river_after_check: [cell('bet_50_70', answers(20, 8)), cell('bet_le_35', answers(5, 3))],
    river_lead: [cell('bet_50_70', answers(50, 21)), cell('bet_gt_150', answers(9, 2))],
    // a turn row is not read
    turn_barrel: [cell('bet_50_70', answers(500, 400))],
  });
  const items = riverCallItems(resp);
  assert.deepEqual(items.map((i) => [i.bucket, i.bets, i.calls]), [['bet_50_70', 100, 41]]);
  assert.ok(items[0].ci && items[0].ci[0] < 41 && items[0].ci[1] > 41);
  assert.match(riverCallContext(resp, null) ?? '', /^When you bet the river, they called: >50–70% pot 41% \[\d+–\d+\]$/);
  assert.match(riverCallContext(resp, 'Villain') ?? '', /^When Villain bet the river, they called: /);
});

test('river calls context: sizes in bucket order, a size at exactly 10 bets kept, none → null', () => {
  const resp = responses({
    river_barrel: [cell('bet_gt_150', answers(10, 5)), cell('bet_le_35', answers(10, 2))],
  });
  assert.deepEqual(riverCallItems(resp).map((i) => i.bucket), ['bet_le_35', 'bet_gt_150']);
  assert.equal(riverCallContext(responses({}), null), null);
  assert.equal(riverCallContext(undefined, null), null);
});

test('delayed context: the turn_delayed row\'s needed band per size with at least 10 bets', () => {
  const resp = responses({
    turn_delayed: [
      cell('bet_35_50', null, { bets: 9, required: [20, 25] }),
      cell('bet_50_70', null, { bets: 10, required: [33.4, 40.6] }),
      cell('bet_70_100', null, { bets: 80, required: [38, 44] }),
      cell('no_room', null, { bets: 50, required: null }),
    ],
    turn_barrel: [cell('bet_50_70', null, { bets: 500, required: [1, 2] })],
  });
  assert.deepEqual(delayedNeedItems(resp).map((i) => i.bucket), ['bet_50_70', 'bet_70_100']);
  assert.equal(delayedNeedContext(resp), 'A delayed c-bet needs, in folds: >50–70% pot 33–41% · >70–100% pot 38–44%');
  assert.equal(delayedNeedContext(responses({})), null);
  assert.equal(delayedNeedContext(undefined), null);
});

// ── filter pills in Russian (§2.6 "Pill labels") ───────────────────────────────────────────

test('every Field step label reads in Russian on its pill; stat names stay in English', async () => {
  const { installLocale } = await import('../src/lib/i18n');
  const { default: ru } = await import('../src/lib/i18n/ru');
  const { stepLabel } = await import('../src/lib/reports/steps');
  installLocale('ru', ru);
  try {
    const line = (label: string): Step => ({ k: 'line', dsl: 'river: H:B', label } as Step);
    const lines = [
      'River bet after a turn bet or raise', 'River bet', 'Called a river bet', 'River checked behind',
      'Faced a delayed c-bet on the turn, in position', 'Faced a delayed c-bet on the turn',
      'Called a turn bet', 'Turn bet, called', 'River bet, called',
    ];
    for (const l of lines) assert.notEqual(stepLabel(line(l)), l, l);
    const prices = ['≤35%', '>35–50%', '>50–70%', '>70–100%', '>100–150%', '>150%'];
    const sizes = [
      ...prices.flatMap((p) => [`${p} pot`, `Call vs. ${p} pot`, `Fold vs. ${p} pot`]),
      'Raise 1–2x', 'Raise >2–3x', 'Raise >3–4x', 'Raise >3–3.5x', 'Raise >3.5–4x', 'Raise >4x',
      'Raise 2bb', 'Raise >2–2.5bb', 'Raise >2.5–3bb', 'Raise >3bb',
    ];
    for (const l of sizes) assert.notEqual(stepLabel({ k: 'betsize', bucket: 'x', label: l } as Step), l, l);
    assert.equal(
      stepLabel({ k: 'hv', street: 'river', cats: ['nut_flush_blocker', 'busted_draw', 'unpaired_ace', 'high_card'], label: 'Nut flush blocker, Missed draw, Ace high, High card' }),
      'Блокер натсового флеша, Незакрывшееся дро, Туз старшая, Старшая карта',
    );
    assert.equal(
      stepLabel({ k: 'hv', street: 'river', cats: ['full_house_plus', 'flush', 'straight', 'three_kind', 'two_pair', 'overpair', 'top_pair'], label: 'Full house or better, Flush, Straight, Three of a kind, Two pair, Overpair, Top pair' }),
      'Фулл-хаус или лучше, Флеш, Стрит, Тройка, Две пары, Оверпара, Топ-пара',
    );
    assert.notEqual(stepLabel({ k: 'faced', street: 'preflop', a: 'open_shove', label: 'Open Raise All-in' } as unknown as Step), 'Open Raise All-in');
    // stat names stay English (the glossary)
    assert.equal(stepLabel({ k: 'row', key: 'RC01', label: 'Continuation Bet Flop' } as Step), 'Continuation Bet Flop');
  } finally {
    installLocale('en', {});
  }
});
