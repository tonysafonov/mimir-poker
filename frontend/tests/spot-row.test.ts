import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SpotNode, SpotNorm } from '../src/lib/focus/types';
import {
  bandText,
  nodeCompare,
  normCompare,
  pastCompare,
  levelWords,
  LINE_MONEY_HIDDEN_NOTE,
  LINE_MONEY_NOTE,
  plainSpotLabel,
  SPOT_EARLY_HANDS,
  SPOT_ENOUGH_HANDS,
  spotRowColumns,
  spotListWidth,
  spotRowFromNode,
  spotRowTemplate,
  spotRowView,
  spotSampleState,
  shareText,
  type SpotRowData,
} from '../src/lib/spots/row';

function node(over: Partial<SpotNode> = {}): SpotNode {
  return {
    id: 'open_raise/BB/BTN',
    parent: 'open_raise/BB',
    dim: 'raiser',
    key: 'BTN',
    keys: { spot: 'open_raise', pos: 'BB', raiser: 'BTN' },
    group: 'one_raiser',
    label: 'vs Button',
    title: 'Open Raise · Big Blind · vs Button',
    steps: [],
    hands: 1200,
    share: 0.125,
    bb100: -5,
    bb100_se: 2,
    bb100_ci: [-9, -1],
    ev_bb100: -4.2,
    ev_se: 2.5,
    ev_ci: [-9.12, 0.74],
    contribution_bb100: -0.53,
    contribution_se: 0.3,
    contribution_ci: [-1.11, 0.06],
    actions: [],
    norm: null,
    gain_bb100: null,
    gain_se: null,
    gain_ci: null,
    ...over,
  };
}

function norm(over: Partial<SpotNorm> = {}): SpotNorm {
  return { ev_bb100: 1.5, se: 1, ci: [-0.5, 3.5], hands: 9000, coverage: 0.85, source: 'regs', ...over };
}

function row(over: Partial<SpotRowData> = {}): SpotRowData {
  return { ...spotRowFromNode(node()), ...over };
}

test('sample state: edges of each state', () => {
  assert.equal(spotSampleState(0), 'none');
  assert.equal(spotSampleState(1), 'thin');
  assert.equal(spotSampleState(SPOT_EARLY_HANDS - 1), 'thin');
  assert.equal(spotSampleState(SPOT_EARLY_HANDS), 'early');
  assert.equal(spotSampleState(SPOT_ENOUGH_HANDS - 1), 'early');
  assert.equal(spotSampleState(SPOT_ENOUGH_HANDS), 'enough');
});

test('plain words: hand-start path, heads-up seat, fixed order', () => {
  assert.equal(
    plainSpotLabel({ spot: 'open_raise', pos: 'BB', raiser: 'BTN' }),
    'In the big blind, one raise in front, first raise from the button',
  );
  assert.equal(plainSpotLabel({ spot: 'unopened', pos: 'BTN' }), 'On the button, nobody had entered the pot');
  assert.equal(plainSpotLabel({ spot: 'unopened', pos: 'SBHU' }), 'In the small blind, heads-up, nobody had entered the pot');
  assert.equal(
    plainSpotLabel({ stack: '20-40', pos: 'CO', spot: 'one_limp' }),
    'In the cutoff, one limp in front, 20-40 bb stack',
  );
});

test('plain words: pot path', () => {
  assert.equal(
    plainSpotLabel({ pot: 'three_bet', role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' }),
    '3-bet pot, you made the last raise, acting last on the flop, the button against the big blind',
  );
  assert.equal(plainSpotLabel({ pot: 'single_raised', pair: 'multiway' }), 'Single-raised pot, three or more players on the flop');
  assert.equal(plainSpotLabel({ pot: 'no_flop' }), 'The hand ended before the flop');
});

test('plain words: other at the top, other below, an unknown key', () => {
  assert.equal(plainSpotLabel({ spot: 'other' }), 'Hands that fit no other row');
  assert.equal(plainSpotLabel({ pot: 'other' }), 'Hands that fit no other row');
  assert.equal(plainSpotLabel({ spot: 'open_raise', pos: 'BB', raiser: 'other' }), 'In the big blind, one raise in front, the rest of these hands');
  assert.equal(plainSpotLabel({ pot: 'limped', stack: 'other' }), 'Limped pot, the rest of these hands');
  assert.equal(plainSpotLabel({ spot: 'not_a_row' }), '');
});

test('row from a node: whole path by default, last level for a tree', () => {
  assert.equal(spotRowFromNode(node()).name, 'Open Raise · Big Blind · vs Button');
  assert.equal(spotRowFromNode(node(), { name: 'label' }).name, 'vs Button');
  // a tree row says its own level only: the rows above it say the rest
  assert.equal(spotRowFromNode(node(), { name: 'label' }).plain, 'First raise from the button');
  assert.equal(spotRowFromNode(node()).plain, 'In the big blind, one raise in front, first raise from the button');
});

test('row from a node: gain comes only from the node, compare only from the caller', () => {
  const plain = spotRowFromNode(node({ norm: norm() }));
  assert.equal(plain.gain, null);
  assert.equal(plain.compare, null);
  const gained = spotRowFromNode(node({ gain_bb100: 0.71, gain_ci: [0.1, 1.3] }));
  assert.deepEqual(gained.gain, { value: 0.71, ci: [0.1, 1.3] });
});

test('view: hands, share, EV with its interval, contribution', () => {
  const view = spotRowView(row());
  assert.equal(view.hands, '1.2k');
  assert.equal(view.hands_exact, '1,200 hands');
  assert.equal(view.share, '12.5%');
  assert.equal(view.sample, 'early');
  assert.equal(view.sample_label, 'Early sign');
  assert.deepEqual(view.ev, { text: '-4.20', band: '-9.1 to +0.7', tone: 'neg' });
  assert.deepEqual(view.contribution, { text: '-0.53', band: '-1.11 to +0.06', tone: 'neg' });
  assert.equal(view.compare, null);
  assert.equal(view.gain, null);
});

test('view: a thin sample keeps its numbers and loses the money colour', () => {
  const view = spotRowView(row({ hands: 40 }));
  assert.equal(view.sample, 'thin');
  assert.equal(view.ev.text, '-4.20');
  assert.equal(view.ev.tone, 'subtle');
  assert.equal(view.contribution.tone, 'subtle');
});

test('view: no hands and no numbers', () => {
  const view = spotRowView(row({
    hands: 0,
    share: null,
    ev_bb100: null,
    ev_ci: null,
    contribution_bb100: null,
    contribution_ci: null,
  }));
  assert.equal(view.hands, '0');
  assert.equal(view.hands_exact, '0 hands');
  assert.equal(view.share, '--');
  assert.equal(view.sample_label, 'No hands');
  assert.deepEqual(view.ev, { text: '--', band: null, tone: 'subtle' });
  assert.deepEqual(view.contribution, { text: '--', band: null, tone: 'subtle' });
});

test('view: a value without an interval has no band', () => {
  assert.equal(spotRowView(row({ ev_ci: null })).ev.band, null);
  assert.equal(bandText(null, 1), null);
});

test('norm: every source is named, with its sample and coverage', () => {
  const regs = normCompare(norm());
  assert.equal(regs.source, 'Regulars here');
  assert.equal(regs.value, 1.5);
  assert.deepEqual(regs.ci, [-0.5, 3.5]);
  assert.equal(regs.hands, 9000);
  assert.equal(regs.change, null);
  assert.match(regs.hint ?? '', /9,000 hands/);
  assert.match(regs.hint ?? '', /85%/);
  assert.equal(normCompare(norm({ source: 'regs_parent' })).source, 'Regulars, wider spot');
  const pool = normCompare(norm({ source: 'pool' }));
  assert.equal(pool.source, 'Average player');
  assert.match(pool.hint ?? '', /Not a target/);
});

test('compare view: value, band, source; no money colour on a baseline', () => {
  const view = spotRowView(row({ compare: normCompare(norm()) })).compare;
  assert.equal(view?.text, '1.50');
  assert.equal(view?.band, '-0.5 to +3.5');
  assert.equal(view?.tone, 'plain');
  assert.equal(view?.source, 'Regulars here');
  assert.equal(view?.change, null);
});

test('compare view: a thin baseline is subtle, a spot missing there still names its source', () => {
  const thin = spotRowView(row({ compare: normCompare(norm({ hands: 100 })) })).compare;
  assert.equal(thin?.tone, 'subtle');
  const missing = spotRowView(row({ compare: nodeCompare(undefined, 'Another player') })).compare;
  assert.equal(missing?.text, '--');
  assert.equal(missing?.source, 'Another player');
});

test('own past: the difference and its interval from both standard errors', () => {
  const compare = pastCompare(
    { hands: 1000, ev_bb100: 2, ev_se: 3 },
    { hands: 1000, ev_bb100: -1, ev_se: 4, ev_ci: [-9, 7] },
    'Last month',
    2,
  );
  assert.equal(compare.value, -1);
  assert.deepEqual(compare.change, { value: 3, ci: [-7, 13], direction: 'unclear' });
});

test('own past: direction only when the interval leaves zero', () => {
  const past = { hands: 1000, ev_bb100: 2, ev_se: 1, ev_ci: null };
  const up = pastCompare({ hands: 1000, ev_bb100: 10, ev_se: 1 }, past, 'Before', 1.96);
  assert.equal(up.change?.direction, 'up');
  const down = pastCompare({ hands: 1000, ev_bb100: -6, ev_se: 1 }, past, 'Before', 1.96);
  assert.equal(down.change?.direction, 'down');
  const view = spotRowView(row({ compare: down })).compare?.change;
  assert.equal(view?.text, '-8.00');
  assert.equal(view?.tone, 'neg');
  assert.equal(view?.label, 'Down');
});

test('a line row: the compared number follows its own money rule', () => {
  const past = { hands: 1000, ev_bb100: 2, ev_se: 1, ev_ci: null };
  const down = pastCompare({ hands: 1000, ev_bb100: -6, ev_se: 1 }, past, 'Before', 1.96);
  // under SPOT_EARLY_HANDS a line's money says nothing yet: the compared one neither
  const early = spotRowView(row({ hands: 115, line_money: true, compare: down })).compare;
  assert.equal(early?.text, '--');
  assert.equal(early?.change, null);
  // past it, muted like the row's own
  const late = spotRowView(row({ hands: 5000, line_money: true, compare: down })).compare;
  assert.equal(late?.tone, 'subtle');
  assert.equal(late?.change?.tone, 'subtle');
  assert.equal(late?.change?.label, 'Down');
});

test('own past: a thin side or a missing standard error gives no direction', () => {
  const past = { hands: 1000, ev_bb100: 2, ev_se: 1, ev_ci: null };
  const thinNow = pastCompare({ hands: 100, ev_bb100: 10, ev_se: 1 }, past, 'Before', 1.96);
  assert.equal(thinNow.change?.direction, 'unclear');
  const thinPast = pastCompare({ hands: 1000, ev_bb100: 10, ev_se: 1 }, { ...past, hands: 100 }, 'Before', 1.96);
  assert.equal(thinPast.change?.direction, 'unclear');
  const noSe = pastCompare({ hands: 1000, ev_bb100: 10, ev_se: null }, past, 'Before', 1.96);
  assert.deepEqual(noSe.change, { value: 8, ci: null, direction: 'unclear' });
  const view = spotRowView(row({ compare: noSe })).compare?.change;
  assert.equal(view?.tone, 'subtle');
  assert.equal(view?.label, 'No clear change');
});

test('own past: no spot or no number there gives no change', () => {
  const missing = pastCompare({ hands: 1000, ev_bb100: 10, ev_se: 1 }, undefined, 'Before', 1.96);
  assert.equal(missing.value, null);
  assert.equal(missing.hands, 0);
  assert.equal(missing.change, null);
  const empty = pastCompare(
    { hands: 1000, ev_bb100: 10, ev_se: 1 },
    { hands: 0, ev_bb100: null, ev_se: null, ev_ci: null },
    'Before',
    1.96,
  );
  assert.equal(empty.change, null);
});

test('gain view: signed, with its interval, no money colour', () => {
  const view = spotRowView(row({ gain: { value: 0.71, ci: [0.1, 1.3] } }));
  assert.deepEqual(view.gain, { text: '+0.71', band: '+0.10 to +1.30', tone: 'plain' });
});

test('columns: a column shows when any row of the list has it', () => {
  const plain = row();
  const gained = row({ gain: { value: 1, ci: null } });
  const compared = row({ compare: normCompare(norm()) });
  const folded = row({ vs_fold: { value: 12, ci: null } });
  assert.deepEqual(spotRowColumns([plain]), { compare: false, gain: false, vs_fold: false, action: false });
  assert.deepEqual(spotRowColumns([plain, gained]), { compare: false, gain: true, vs_fold: false, action: false });
  assert.deepEqual(spotRowColumns([plain, compared], true), { compare: true, gain: false, vs_fold: false, action: true });
  assert.deepEqual(spotRowColumns([plain, folded]), { compare: false, gain: false, vs_fold: true, action: false });
  assert.deepEqual(spotRowColumns([]), { compare: false, gain: false, vs_fold: false, action: false });
});

test('template: one track per shown column, only the name stretches', () => {
  const tracks = (columns: Parameters<typeof spotRowTemplate>[0]) => spotRowTemplate(columns).split(' ').filter((t) => t.endsWith('rem')).length;
  assert.equal(tracks({ compare: false, gain: false, vs_fold: false, action: false }), 4);
  assert.equal(tracks({ compare: true, gain: false, vs_fold: false, action: false }), 5);
  assert.equal(tracks({ compare: false, gain: false, vs_fold: true, action: false }), 5);
  assert.equal(tracks({ compare: true, gain: true, vs_fold: false, action: true }), 7);
  assert.equal(tracks({ compare: true, gain: true, vs_fold: true, action: true }), 8);
  assert.match(spotRowTemplate({ compare: false, gain: false, vs_fold: false, action: false }), /^minmax\(0, 1fr\) /);
});

test('list width: the numbers stay near the names; each optional column widens the list', () => {
  const none = { compare: false, gain: false, vs_fold: false, action: true };
  assert.equal(spotListWidth(none), 'max-w-4xl');
  assert.equal(spotListWidth({ ...none, vs_fold: true }), 'max-w-5xl');
  assert.equal(spotListWidth({ ...none, compare: true }), 'max-w-5xl');
  assert.equal(spotListWidth({ ...none, compare: true, gain: true }), 'max-w-6xl');
});

test('level words: one level of a node, capitalised; Other and unknown keys', () => {
  assert.equal(levelWords('place', 'ip'), 'Acting last on the flop');
  assert.equal(levelWords('pair', 'BTN_vs_BB'), 'The button against the big blind');
  assert.equal(levelWords('role', 'raiser'), 'You made the last raise');
  assert.equal(levelWords('pot', 'other'), 'Hands that fit no other row');
  assert.equal(levelWords('pot', 'nope'), '');
});

test('a line row under the early sample says why its money is "--", unlike a decision row of the same size', () => {
  const line = spotRowView(row({ hands: 115, line_money: true }));
  const decision = spotRowView(row({ hands: 67 }));
  assert.equal(line.ev.text, '--');
  assert.equal(line.money_note, LINE_MONEY_HIDDEN_NOTE);
  assert.equal(line.sample_hint, LINE_MONEY_HIDDEN_NOTE);
  assert.notEqual(decision.ev.text, '--');
  assert.notEqual(decision.sample_hint, LINE_MONEY_HIDDEN_NOTE);
  // past it, the line's money shows with the plain line note
  assert.equal(spotRowView(row({ hands: 5000, line_money: true })).money_note, LINE_MONEY_NOTE);
});

test('share: one decimal, "<0.1%" for a real share that rounds to nothing', () => {
  assert.equal(shareText(0.125), '12.5%');
  assert.equal(shareText(0.0004), '<0.1%');
  assert.equal(shareText(0), '0.0%');
});
