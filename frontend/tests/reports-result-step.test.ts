/**
 * Run: cd frontend && npx tsx --test tests/reports-result-step.test.ts
 *
 * Seen side by side (2026-11-01): in Hand2Note 4.1.261's Reports, WTSD (and Won Hand) on the
 * Stats tab is clickable and opens a page titled by its filter's name, "Went to Showdown"
 * ("Went to Showdown" / "Won Hand"); the clicked stat is drawn
 * selected.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_FILTER, lastPillKey, pills, pushStep, setScope } from '../src/lib/modern/filter.ts';
import { isResultFlag, resultLabel } from '../src/lib/reports/result-step.ts';
import { isSelectedStat, statKey } from '../src/lib/reports/stat-groups.ts';
import { normaliseOwnSteps, stepLabel } from '../src/lib/reports/steps.ts';
import type { SpotStat, Step } from '../src/lib/reports/types.ts';
import { isStep } from '../src/lib/reports/step-guard.ts';

const WTSD: Step = { k: 'result', v: 'went_to_showdown', label: 'Went to Showdown' };
const WON: Step = { k: 'result', v: 'won_hand', label: 'Won Hand' };

test('result step: stored steps are validated', () => {
  assert.ok(isStep({ k: 'result', v: 'went_to_showdown' }));
  assert.ok(isStep(WON));
  for (const bad of [{ k: 'result' }, { k: 'result', v: 'lost_hand' }, { k: 'result', v: 1 }, { k: 'result', v: 'toString' }]) {
    assert.equal(isStep(bad), false, JSON.stringify(bad));
  }
  assert.equal(isResultFlag('constructor'), false);
});

test('the clicked stat is the selected one; labels do not matter', () => {
  const stat = (id: string, filter?: Step): SpotStat => ({ id, caption: id, value: 24, sample: 100, format: 'pct', filter });
  const key = statKey({ k: 'result', v: 'went_to_showdown' });
  assert.ok(isSelectedStat(stat('wtsd', WTSD), key));
  assert.equal(isSelectedStat(stat('won_hand', WON), key), false);
  assert.equal(isSelectedStat(stat('wsd'), key), false); // not clickable
  assert.equal(isSelectedStat(stat('wtsd', WTSD), null), false);
});

test('a page filter keeps a result step with its other steps', () => {
  const out = normaliseOwnSteps([WTSD, { k: 'pos', v: ['BTN'] }]);
  assert.equal(out.length, 2);
  assert.ok(out.some((s) => s.k === 'result' && s.v === 'went_to_showdown'));
});

test('modern: a clicked WTSD narrows the global filter and is the selected stat', () => {
  let f = setScope(EMPTY_FILTER, 'stakes', { k: 'stakes', v: ['NL10'] });
  assert.equal(lastPillKey(f), null);
  f = pushStep(f, { k: 'row', key: 'V01', label: 'VPIP' });
  f = pushStep(f, WTSD);
  assert.deepEqual(pills(f).map((p) => stepLabel(p.step)), ['VPIP', 'Went to Showdown']);
  assert.equal(lastPillKey(f), statKey(WTSD));
  // Went to Showdown and Won Hand both hold (two Hand2Note pages); the same flag again is one step
  f = pushStep(f, WON);
  f = pushStep(f, WTSD);
  assert.deepEqual(f.steps.filter((s) => s.k === 'result').map((s) => s.k === 'result' && s.v), ['went_to_showdown', 'won_hand']);
});

test('result step: chip text is the Hand2Note filter name', () => {
  assert.equal(resultLabel('went_to_showdown'), 'Went to Showdown');
  assert.equal(resultLabel('won_hand'), 'Won Hand');
  // without a label (an older stored step) the chip text is the name
  assert.equal(stepLabel({ k: 'result', v: 'went_to_showdown' }), 'Went to Showdown');
  assert.equal(stepLabel({ k: 'result', v: 'won_hand' }), 'Won Hand');
});

test('WTSD-qualified showdowns remain distinct from the saved all-showdowns filter', () => {
  assert.equal(isResultFlag('postflop_showdown'), true);
  assert.equal(stepLabel({ k: 'result', v: 'postflop_showdown' }), 'Showdown after flop action');
  assert.equal(stepLabel({ k: 'result', v: 'went_to_showdown' }), 'Went to Showdown');
});
