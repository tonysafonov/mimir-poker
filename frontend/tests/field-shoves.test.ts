/**
 * Tests for the Field tab's tournament block "Calling all-ins" (lib/opponents/shoves.ts,
 * lib/opponents/api-shoves.ts). Spec: docs/specs/FIELD.md §13 (the block), §2.7 (states), §2.8
 * (headings with the target's name), §16.1 (`SHOVE_MIN`).
 * Run: cd frontend && npx tsx --test tests/field-shoves.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getShoves, shovesQuery } from '../src/lib/opponents/api-shoves.ts';
import {
  SHOVE_COLUMNS, SHOVE_MIN, SHOVE_NOTE, SHOVE_TABLES, depthLabel, rowHasShoves, rowOpens, shoveBlockView, shoveCell,
  shoveColumnCaption, shoveOpenHint, shoveRowLabel, shoveTableCaption, unstoredLine,
} from '../src/lib/opponents/shoves.ts';
import type { Frequency, ShoveRow, ShovesResponse } from '../src/lib/opponents/types';
import { queryKeys } from '../src/lib/query-keys.ts';
import type { Step } from '../src/lib/reports/types';

const freq = (hits: number, opps: number, ci: [number, number] | null = opps ? [10, 60] : null): Frequency => ({
  hits, opps, pct: opps ? (hits / opps) * 100 : null, ci,
});

const FACED: Step = { k: 'faced', street: 'preflop', a: 'open_raise_allin' } as Step;
const coverSteps = (v: 'covers' | 'covered'): Step[] => [{ k: 'covering', v } as Step, FACED];

function row(key: string, you: Frequency | null, field: Frequency | null = null, vs_me: Frequency | null = null, steps: Step[] | null = null): ShoveRow {
  return { key, you, field, vs_me, steps };
}

const NONE = row('all', null, null, null);

function response(over: Partial<ShovesResponse> = {}): ShovesResponse {
  return {
    session_type: 'tournament',
    hands: 5000,
    total: row('all', freq(30, 100), freq(400, 1000), freq(40, 120)),
    by_cover: [
      row('covers', freq(20, 60), freq(200, 500), freq(10, 30), coverSteps('covers')),
      row('covered', freq(9, 38), freq(180, 450), freq(28, 85), coverSteps('covered')),
      row('equal', freq(1, 2), freq(20, 50), freq(2, 5)),
    ],
    by_depth: ['0-20', '20-40', '40-60', '60-100', '100+'].map((k) => row(k, freq(6, 20), freq(80, 200), freq(8, 24), [{ k: 'stack', lo: 0, hi: 20 } as Step, FACED])),
    by_bounty: [
      row('bounty', freq(15, 50), freq(200, 500), freq(20, 60), [{ k: 'bounty', v: 'bounty' } as Step, FACED]),
      row('no_bounty', freq(15, 50), freq(200, 500), freq(20, 60), [{ k: 'bounty', v: 'no_bounty' } as Step, FACED]),
    ],
    reshove_total: row('all', freq(12, 40), freq(90, 300), freq(5, 25)),
    reshove_by_depth: ['0-20', '20-40'].map((k) => row(k, freq(6, 20), freq(45, 150), null)),
    unstored: 0,
    ...over,
  };
}

test('SHOVE_MIN is 20 (§16.1)', () => {
  assert.equal(SHOVE_MIN, 20);
  assert.deepEqual(SHOVE_TABLES, ['cover', 'bounty', 'depth', 'reshove']);
  assert.deepEqual(SHOVE_COLUMNS, ['you', 'field', 'vs_me']);
});

test('shoveCell: value + interval + sample from SHOVE_MIN all-ins, the count only below, "--" without any', () => {
  const v = shoveCell(freq(7, 20, [16.3, 57.9]));
  assert.equal(v.level, 'value');
  assert.equal(v.text, '35%');
  assert.equal(v.band, '[16–58]');
  assert.equal(v.sample, '7 of 20');
  assert.match(v.hint, /Called 7 of 20 all-ins faced\. 95% interval: \[16–58\]\./);

  const below = shoveCell(freq(7, SHOVE_MIN - 1));
  assert.equal(below.level, 'count');
  assert.equal(below.text, '19 all-ins');
  assert.equal(below.band, null);
  assert.equal(below.sample, null);
  assert.match(below.hint, /from 20 all-ins/);
  assert.equal(shoveCell(freq(0, 1)).text, '1 all-in');

  assert.deepEqual(shoveCell(null).text, '--');
  assert.equal(shoveCell(null).level, 'none');
  assert.equal(shoveCell(freq(0, 0)).level, 'none');

  // a value without an interval keeps the sample, no band
  const noBand = shoveCell(freq(10, 40, null));
  assert.equal(noBand.band, null);
  assert.equal(noBand.sample, '10 of 40');
  // large counts are grouped
  assert.equal(shoveCell(freq(1234, 5678)).sample, '1,234 of 5,678');
});

test('row labels: cover, depth buckets with an en dash, bounty, total', () => {
  assert.equal(shoveRowLabel('cover', 'covers'), 'Covers the shover');
  assert.equal(shoveRowLabel('cover', 'covered'), 'Covered by the shover');
  assert.equal(shoveRowLabel('cover', 'equal'), 'Equal stacks');
  assert.equal(shoveRowLabel('depth', '0-20'), '0–20 bb');
  assert.equal(shoveRowLabel('depth', '60-100'), '60–100 bb');
  assert.equal(shoveRowLabel('depth', '100+'), '100+ bb');
  assert.equal(shoveRowLabel('reshove', '20-40'), '20–40 bb');
  assert.equal(shoveRowLabel('bounty', 'bounty'), 'Bounty');
  assert.equal(shoveRowLabel('bounty', 'no_bounty'), 'No bounty');
  for (const table of SHOVE_TABLES) assert.equal(shoveRowLabel(table, 'all'), 'Total');
  // an unknown key shows as it came
  assert.equal(depthLabel('weird'), 'weird');
  assert.equal(shoveRowLabel('cover', 'other'), 'other');
});

test('captions: "you" words take the target name (§2.8)', () => {
  assert.equal(shoveColumnCaption('you', null).caption, 'You');
  assert.equal(shoveColumnCaption('field', null).caption, 'Against everyone');
  assert.equal(shoveColumnCaption('vs_me', null).caption, 'Against your all-ins');
  assert.equal(shoveColumnCaption('you', 'Fishy').caption, 'Fishy');
  assert.equal(shoveColumnCaption('field', 'Fishy').caption, 'Against everyone');
  assert.equal(shoveColumnCaption('vs_me', 'Fishy').caption, "Against Fishy's all-ins");
  assert.match(shoveColumnCaption('field', 'Fishy').hint, /other than Fishy/);
  assert.match(shoveColumnCaption('field', null).hint, /other than you/);

  assert.equal(shoveTableCaption('cover', null).caption, 'By stacks against the shover');
  assert.equal(shoveTableCaption('depth', null).caption, 'By your depth');
  assert.equal(shoveTableCaption('depth', 'Fishy').caption, "By Fishy's depth");
  assert.equal(shoveTableCaption('bounty', 'Fishy').caption, 'Bounty or not');
  assert.equal(shoveTableCaption('reshove', null).caption, 'Facing a re-shove by your depth');
  assert.equal(shoveTableCaption('reshove', 'Fishy').caption, "Facing a re-shove by Fishy's depth");
  for (const table of SHOVE_TABLES) assert.ok(shoveTableCaption(table, null).hint.length > 0);

  assert.equal(shoveOpenHint(null), 'Open your hands of this row');
  assert.equal(shoveOpenHint('Fishy'), "Open Fishy's hands of this row");
});

test('shoveBlockView: four tables, each with its rows then the total row', () => {
  const view = shoveBlockView(response(), null);
  assert.deepEqual(view.tables.map((t) => t.key), ['cover', 'bounty', 'depth', 'reshove']);
  assert.equal(view.empty, false);
  const cover = view.tables[0];
  assert.deepEqual(cover.rows.map((r) => r.key), ['covers', 'covered', 'equal', 'all']);
  assert.deepEqual(cover.rows.map((r) => r.total), [false, false, false, true]);
  assert.equal(cover.rows[3].label, 'Total');
  assert.equal(cover.rows[3].cells.you.text, '30%');
  assert.equal(cover.rows[3].cells.field.text, '40%');
  // equal stacks: no steps, too few all-ins for a share
  assert.equal(cover.rows[2].steps, null);
  assert.equal(cover.rows[2].cells.you.level, 'count');
  // the depth table: five buckets + the open-shove total
  const depth = view.tables[2];
  assert.equal(depth.key, 'depth');
  assert.equal(depth.rows.length, 6);
  assert.equal(depth.rows[5].cells.you.text, '30%');
  // the re-shove table's total is reshove_total, its rows open nothing
  const reshove = view.tables[3];
  assert.deepEqual(reshove.rows.map((r) => r.key), ['0-20', '20-40', 'all']);
  assert.equal(reshove.rows[2].cells.you.text, '30%');
  assert.equal(reshove.rows[2].cells.vs_me.level, 'value');
  assert.ok(reshove.rows.every((r) => r.steps === null));
  assert.equal(reshove.rows[0].cells.vs_me.text, '--');
  // the note on types and depth is always there
  assert.deepEqual(view.notes, [SHOVE_NOTE]);
});

test('shoveBlockView: a row where no column faced an all-in is left out', () => {
  const r = response();
  const view = shoveBlockView({ ...r, by_cover: r.by_cover.map((x) => (x.key === 'equal' ? { ...x, you: null, field: null, vs_me: null } : x)) }, null);
  assert.deepEqual(view.tables[0].rows.map((x) => x.key), ['covers', 'covered', 'all']);
});

test('shoveBlockView: no bounty event hides the bounty table', () => {
  const view = shoveBlockView(response({ by_bounty: [] }), null);
  assert.deepEqual(view.tables.map((t) => t.key), ['cover', 'depth', 'reshove']);
});

test('shoveBlockView: no all-in faced at all is the empty line, no table', () => {
  const view = shoveBlockView(response({
    total: NONE, by_cover: [], by_depth: [], by_bounty: [], reshove_total: { ...NONE, you: freq(0, 0) }, reshove_by_depth: [],
  }), null);
  assert.equal(view.empty, true);
  assert.deepEqual(view.tables, []);
  assert.deepEqual(view.notes, ['No all-ins faced in these hands.', SHOVE_NOTE]);
});

test('shoveBlockView: re-shoves without an open all-in keep the re-shove table and say so', () => {
  const view = shoveBlockView(response({ total: NONE }), null);
  assert.equal(view.empty, false);
  assert.deepEqual(view.tables.map((t) => t.key), ['reshove']);
  assert.deepEqual(view.notes, ['No open all-ins faced in these hands.', SHOVE_NOTE]);
});

test('shoveBlockView: open all-ins without re-shoves hide the re-shove table', () => {
  const view = shoveBlockView(response({ reshove_total: NONE, reshove_by_depth: [] }), null);
  assert.deepEqual(view.tables.map((t) => t.key), ['cover', 'bounty', 'depth']);
});

test('shoveBlockView: the bet-facts line while unstored hands remain (§2.7), with the name', () => {
  const hero = shoveBlockView(response({ unstored: 12345 }), null);
  assert.deepEqual(hero.notes, ['Bet numbers are being filled in: 12,345 of your hands are not counted yet.', SHOVE_NOTE]);
  const other = shoveBlockView(response({ unstored: 3 }), 'Fishy');
  assert.equal(other.notes[0], "Bet numbers are being filled in: 3 of Fishy's hands are not counted yet.");
  assert.equal(unstoredLine(1, null), 'Bet numbers are being filled in: 1 of your hands are not counted yet.');
});

test('rowHasShoves: any column with an all-in faced', () => {
  assert.equal(rowHasShoves(NONE), false);
  assert.equal(rowHasShoves(row('all', freq(0, 0), null, null)), false);
  assert.equal(rowHasShoves(row('all', null, null, freq(0, 1))), true);
});

test('rowOpens: rows with steps the filter can take; total, equal and re-shove rows never', () => {
  const view = shoveBlockView(response(), null);
  const [covers, , equal, total] = view.tables[0].rows;
  assert.equal(rowOpens(covers, () => true), true);
  assert.deepEqual(covers.steps, coverSteps('covers'));
  assert.equal(rowOpens(covers, () => false), false);
  assert.equal(rowOpens(equal, () => true), false);
  assert.equal(rowOpens(total, () => true), false);
  assert.ok(view.tables[3].rows.every((r) => !rowOpens(r, () => true)));
  // an empty step list opens nothing
  const empty = shoveBlockView(response({ by_cover: [row('covers', freq(1, 1), null, null, [])] }), null);
  assert.equal(empty.tables[0].rows[0].steps, null);
});

test('shovesQuery: the field key, heavy, never stale, tournaments only', () => {
  const params = { workspace_id: 1, session_type: 'tournament' as const };
  const q = shovesQuery(params);
  assert.deepEqual(q.queryKey, queryKeys.field('shoves', params));
  assert.deepEqual(q.queryKey.slice(0, 3), ['general', 'field', 'shoves']);
  assert.equal(q.staleTime, Infinity);
  assert.equal(q.retry, 0);
  assert.equal(q.enabled, true);
  assert.equal(shovesQuery({ workspace_id: 1 }).enabled, false);
});

test('getShoves: GET /api/field/shoves with the General request; a failure says so', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  try {
    globalThis.fetch = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(response()), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const r = await getShoves({ workspace_id: 3, player_id: 7, session_type: 'tournament' });
    assert.equal(r.total.you?.hits, 30);
    const url = new URL(urls[0], 'http://x');
    assert.equal(url.pathname, '/api/field/shoves');
    assert.equal(url.searchParams.get('workspace_id'), '3');
    assert.equal(url.searchParams.get('player_id'), '7');
    assert.equal(url.searchParams.get('session_type'), 'tournament');
    assert.equal(url.searchParams.get('cohort'), null);

    globalThis.fetch = (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch;
    await assert.rejects(getShoves({ workspace_id: 3, session_type: 'tournament' }), /Calling all-ins failed/);
  } finally {
    globalThis.fetch = original;
  }
});
