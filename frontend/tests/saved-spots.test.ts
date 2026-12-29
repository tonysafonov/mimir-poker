import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HandSummary } from '../src/lib/api';
import type { SpotNode } from '../src/lib/focus/types';
import { EMPTY_FILTER, applySpot, setSpotPill, toQuery, type ModernFilter } from '../src/lib/modern/filter';
import type { SpotResponse, SpotStat, Step } from '../src/lib/reports/types';
import { keepItems, keepLine, reviewNoteFileName, reviewNoteText } from '../src/lib/spots/review-note';
import { takeSpotPath } from '../src/lib/spots/spot-path-state';
import {
  activeNotice, activeSpots, addSpot, attachHand, clearWork, detachHand, editSpot, finishWork, importSpots, isOpenSpot, localDateTime, localSteps,
  nextSpotId, otherActive, pickHand, readSpotText, removeSpot, resumeWork, saveBlock, shownName, setTarget, shareBlock, sharePayload, situationName,
  situationSteps, spotChain, spotCode, spotFileEntry, spotFileName, spotFileText, spotFull, spotHandRows, spotHandTarget, spotSituation, SPOT_CODE_PREFIX,
  SPOT_TEXT_LIMIT, startWork, workFigures, workMoment, workPeriods, workSample,
} from '../src/lib/spots/saved';
import { SAVED_SPOT_LIMITS, type SavedSpot, type SavedSpotsDoc, type SpotWork } from '../src/lib/spots/types';

const NOW = new Date(2026, 10, 5, 21, 7, 9);
const NOW_TEXT = '2026-11-05T21:07:09';
const POS: Step = { k: 'pos', v: ['BTN'] };
const ROW: Step = { k: 'row', key: 'P01' };
const TABLE: Step = { k: 'table', v: ['Oslo'] };

function spot(over: Partial<SavedSpot> = {}): SavedSpot {
  return {
    id: 1,
    name: 'BTN open',
    steps: [POS, ROW],
    session_type: 'cash',
    note: null,
    created_at: '2026-10-01T10:00:00',
    work: null,
    hand_ids: [],
    ...over,
  };
}

function work(over: Partial<SpotWork> = {}): SpotWork {
  return { checkpoint_id: null, started_at: '2026-10-27T23:05:00', status: 'active', target: null, target_date: null, ...over };
}

function hand(id: string, over: Partial<HandSummary> = {}): HandSummary {
  return {
    id, played_at: '2026-10-28T20:15:00', stakes: '$0.05/$0.10', bb_amount: 0.1, position: 'BTN', card1: 'Ah', card2: 'Kd',
    won_bb: -12.5, all_in_ev_bb: -12.5, rit_boards: 1, is_cashout: false, marked: false, tags: [], preflop_actions: [], flop_cards: [],
    flop_pot: 0, flop_actions: [], turn_card: null, turn_pot: 0, turn_actions: [], river_card: null, river_pot: 0, river_actions: [],
    ...over,
  };
}

const filter = (over: Partial<ModernFilter> = {}): ModernFilter => ({ ...EMPTY_FILTER, ...over });
const doc = (...spots: SavedSpot[]): SavedSpotsDoc => ({ spots });

test('stored times are the local clock without a zone', () => {
  assert.equal(localDateTime(NOW), NOW_TEXT);
  assert.equal(localDateTime(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02T03:04:05');
});

test('a spot stores the pills, no scope and no editor models of a line', () => {
  const line = { k: 'line', dsl: 'pre: H:R', label: 'Open', rows: { streets: {}, last: {} }, line: { actions: [] }, name: 'x' } as unknown as Step;
  const f = filter({ steps: [{ k: 'stakes', v: ['$1/$2'] }, { k: 'date', from: '2026-01-01' }, POS, line] });
  assert.deepEqual(situationSteps(f), [POS, { k: 'line', dsl: 'pre: H:R', label: 'Open' }]);
});

test('saving needs a situation, and room in the document', () => {
  const steps = (n: number): Step[] => Array.from({ length: n }, () => ROW);
  assert.match(saveBlock(filter({ steps: [{ k: 'stakes', v: ['$1/$2'] }] }), doc()) ?? '', /situation/);
  assert.equal(saveBlock(filter({ steps: [POS] }), doc()), null);
  assert.match(saveBlock(filter({ steps: steps(SAVED_SPOT_LIMITS.MAX_STEPS + 1) }), doc()) ?? '', /50 steps/);
  const full = doc(...Array.from({ length: SAVED_SPOT_LIMITS.MAX_SPOTS }, (_, i) => spot({ id: i + 1 })));
  assert.match(saveBlock(filter({ steps: [POS] }), full) ?? '', /500 saved spots/);
});

test('a new spot gets the next free id, trimmed text and no work', () => {
  const next = addSpot(doc(spot({ id: 7 })), { name: '  CO open ', steps: [POS], session_type: 'tournament', note: '   ' }, NOW);
  assert.deepEqual(next.spots[1], {
    id: 8, name: 'CO open', steps: [POS], session_type: 'tournament', note: null, created_at: NOW_TEXT, work: null, hand_ids: [],
  });
  assert.equal(nextSpotId(doc()), 1);
});

test('editing a study spot preserves its local identity, deleting and reusing its id does not', () => {
  const original = spot({ instance_id: 'study-instance' });
  const renamed = editSpot(doc(original), 1, { name: 'Updated spot', note: 'My notes' });
  const updated = startWork(renamed, 1, NOW);
  assert.equal(updated.spots[0].instance_id, original.instance_id);
  assert.equal(spotFileText(sharePayload('', updated.spots)!).includes('study-instance'), false);
  const next = addSpot(removeSpot(updated, 1), { name: 'New spot', steps: [POS], session_type: 'cash' }, NOW);
  assert.equal(next.spots[0].id, original.id);
  assert.equal(next.spots[0].instance_id, undefined);
});

test('an edit keeps the old name when the new one is blank', () => {
  const edited = editSpot(doc(spot()), 1, { name: '  ', note: ' watch sizing ' }).spots[0];
  assert.equal(edited.name, 'BTN open');
  assert.equal(edited.note, 'watch sizing');
  assert.deepEqual(removeSpot(doc(spot()), 1), doc());
});

test('the open spot compares steps, not labels', () => {
  const f = filter({ steps: [{ k: 'date', from: '2026-01-01' }, { ...POS, label: 'Button' }, ROW] });
  assert.equal(isOpenSpot(f, spot()), true);
  assert.equal(isOpenSpot(filter({ steps: [POS] }), spot()), false);
});

// ── The spot pill and the Spots path (lib/spots/saved.ts shownSituation) ───────────────────────

const POT: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] };
const FLOP: Step = { k: 'sline', street: 'flop', v: ['Bc'] };
const TURN: Step = { k: 'sline', street: 'turn', v: ['Xx'] };
const DATE: Step = { k: 'date', from: '2026-01-01' };

test('Save takes the spot pill handed over from Spots: alone it is a situation, and it reopens as the same one', () => {
  const pillOnly = setSpotPill(filter({ steps: [DATE] }), [POT, FLOP, TURN]);
  assert.equal(saveBlock(pillOnly, doc()), null);
  assert.deepEqual(situationSteps(pillOnly), [POT, FLOP, TURN]);
  const both = setSpotPill(filter({ steps: [DATE, POS] }), [POT, FLOP]);
  const steps = situationSteps(both);
  assert.deepEqual(steps, [POS, POT, FLOP]);
  // opened again, it narrows every query the same way
  const reopened = applySpot(filter({ steps: [DATE] }), { steps });
  assert.deepEqual(toQuery(reopened, 1).chain, toQuery(both, 1).chain);
  assert.equal(isOpenSpot(both, spot({ steps: [POS, POT, FLOP] })), true);
  assert.equal(isOpenSpot(both, spot({ steps: [POS] })), false);
});

test('Save refuses a pill whose lines the bar\'s own steps would drop on reopening, and says why', () => {
  const faced: Step = { k: 'faced', street: 'preflop', a: 'open_raise' };
  const f = setSpotPill(filter({ steps: [faced] }), [POT, FLOP, TURN]);
  assert.match(saveBlock(f, doc()) ?? '', /street lines would be lost/);
  // a line of the bar's own anchors the flop too
  const lined = setSpotPill(filter({ steps: [POT, { k: 'sline', street: 'flop', v: ['Xx'] }] }), [POT, FLOP]);
  assert.match(saveBlock(lined, doc()) ?? '', /street lines would be lost/);
  // too many steps counts the pill's as well
  const many = setSpotPill(filter({ steps: Array.from({ length: SAVED_SPOT_LIMITS.MAX_STEPS }, () => ROW) }), [POT]);
  assert.match(saveBlock(many, doc()) ?? '', /50 steps/);
});

test('on Spots a saved spot opened there is the open one: its steps are on the bar and in the path; the pill is not read there', () => {
  const saved = spot({ steps: [POS, POT, FLOP] });
  // what the saved spots menu does on Spots: the spot's own part becomes the path (?spot=)
  const taken = takeSpotPath(saved.steps)!;
  const opened = applySpot(filter({ steps: [DATE] }), { steps: taken.kept });
  assert.equal(isOpenSpot(opened, saved), false);
  assert.equal(isOpenSpot(opened, saved, taken.moved.steps), true);
  assert.equal(saveBlock(opened, doc(), taken.moved.steps), null);
  assert.deepEqual(situationSteps(opened, taken.moved.steps), [POS, POT, FLOP]);
  // the spot pill doesn't apply on Spots: the root path with only a pill is no situation there
  const pill = setSpotPill(filter({ steps: [DATE] }), [POT, FLOP]);
  assert.match(saveBlock(pill, doc(), []) ?? '', /situation/);
  assert.equal(isOpenSpot(pill, spot({ steps: [POT, FLOP] }), []), false);
});

test('a spot saved with a handed-over spot pill (Work on this) is named after the steps it saves', () => {
  const pillOnly = setSpotPill(filter({ steps: [DATE] }), [POT, FLOP]);
  assert.notEqual(shownName(pillOnly), '');
  assert.equal(shownName(pillOnly), situationName(situationSteps(pillOnly)));
  // with pills of the bar's own, they come first, as in the steps
  const both = setSpotPill(filter({ steps: [DATE, POS] }), [POT, FLOP]);
  assert.equal(shownName(both), situationName([POS, POT, FLOP]));
  // on Spots the path follows the pills instead of the pill
  assert.equal(shownName(both, [POT]), situationName([POS, POT]));
});

test('opening a spot names the session type only when it differs from the shown one', () => {
  assert.deepEqual(spotSituation(spot(), 'cash'), { steps: [POS, ROW] });
  assert.deepEqual(spotSituation(spot(), 'tournament'), { steps: [POS, ROW], session_type: 'cash' });
});

test('one active item by default: starting a spot marks the others done, what they hold kept', () => {
  const start = doc(spot({ id: 1, work: work({ target: 'fold less' }) }), spot({ id: 2 }));
  const next = startWork(start, 2, NOW, { target: ' 3-bet more ', target_date: ' ' });
  assert.deepEqual(next.spots[0].work, work({ target: 'fold less', status: 'done' }));
  assert.deepEqual(next.spots[1].work, { checkpoint_id: null, started_at: NOW_TEXT, status: 'active', target: '3-bet more', target_date: null });
  assert.deepEqual(activeSpots(next).map((s) => s.id), [2]);
  assert.equal(activeNotice(next), null);
});

test('more than one active item is allowed, and the screen says so', () => {
  const start = doc(spot({ id: 1, work: work() }), spot({ id: 2 }));
  const next = startWork(start, 2, NOW, { alongside: true });
  assert.equal(activeSpots(next).length, 2);
  assert.match(activeNotice(next) ?? '', /^2 spots in progress/);
  assert.deepEqual(otherActive(next, 1).map((s) => s.id), [2]);
});

test('a work from a checkpoint stores its moment as the fallback', () => {
  const point = { id: 4, checkpoint_at: '2026-10-20T08:30:00.123456' };
  const next = startWork(doc(spot()), 1, NOW, { checkpoint: point }).spots[0].work;
  assert.equal(next?.checkpoint_id, 4);
  assert.equal(next?.started_at, '2026-10-20T08:30:00');
});

test('finish, resume and clear keep to their own fields', () => {
  const start = doc(spot({ id: 1, work: work({ target: 'x' }), note: 'n' }), spot({ id: 2, work: work() }));
  const done = finishWork(start, 1);
  assert.equal(done.spots[0].work?.status, 'done');
  assert.equal(done.spots[1].work?.status, 'active');
  const resumed = resumeWork(done, 1);
  assert.deepEqual(resumed.spots[0].work, work({ target: 'x' }));
  assert.equal(resumed.spots[1].work?.status, 'done');
  assert.equal(activeSpots(resumeWork(done, 1, { alongside: true })).length, 2);
  const cleared = clearWork(start, 1).spots[0];
  assert.equal(cleared.work, null);
  assert.equal(cleared.note, 'n');
});

test('a target is the user\'s text; a spot with no work takes none', () => {
  const next = setTarget(doc(spot({ work: work() })), 1, ' under 60% ', ' by December ').spots[0].work;
  assert.equal(next?.target, 'under 60%');
  assert.equal(next?.target_date, 'by December');
  assert.equal(setTarget(doc(spot()), 1, 'x', 'y').spots[0].work, null);
});

test('a live checkpoint sets the moment; a deleted one reads as started_at', () => {
  const live = [{ id: 4, name: 'New ranges', checkpoint_at: '2026-10-20T08:30:00' }];
  assert.deepEqual(workMoment(work({ checkpoint_id: 4 }), live), { at: '2026-10-20T08:30:00', checkpoint_name: 'New ranges', checkpoint_lost: false });
  assert.deepEqual(workMoment(work({ checkpoint_id: 9 }), live), { at: '2026-10-27T23:05:00', checkpoint_name: null, checkpoint_lost: true });
  assert.deepEqual(workMoment(work(), live), { at: '2026-10-27T23:05:00', checkpoint_name: null, checkpoint_lost: false });
});

test('before and since split the spot at the moment, over the bar\'s scope without its date', () => {
  const f = filter({
    player: { kind: 'player', id: 12, username: 'Villain', site: 'GG' },
    steps: [{ k: 'date', from: '2026-11-01' }, { k: 'stakes', v: ['$1/$2'] }, { k: 'session', start: '2026-11-01T10:00:00', end: '2026-11-01T11:00:00' }, { k: 'tsize', v: [6] }],
    clean: { cash: { no_hu: true } },
  });
  const periods = workPeriods(f, spot({ work: work() }), 3, NOW, []);
  assert.ok(periods);
  const situation = [{ k: 'nohu' }, { k: 'stakes', v: ['$1/$2'] }, POS, { ...ROW }];
  assert.deepEqual(periods.before.chain, [{ k: 'date', to: '2026-10-27T23:05:00' }, ...situation]);
  assert.deepEqual(periods.since.chain, [{ k: 'date', from: '2026-10-27T23:05:00', to: '2026-11-05' }, ...situation]);
  assert.equal(periods.before.workspace_id, 3);
  assert.equal(periods.before.player_id, 12);
  assert.equal(periods.since.player_id, 12);
});

test('before and since read the spot\'s own session type, and keep their key through the day', () => {
  const s = spot({ session_type: 'tournament', work: work() });
  const early = workPeriods(filter(), s, 1, new Date(2026, 10, 5, 0, 1), []);
  const late = workPeriods(filter(), s, 1, new Date(2026, 10, 5, 23, 59), []);
  assert.equal(early?.since.session_type, 'tournament');
  assert.equal(early?.before.session_type, 'tournament');
  assert.deepEqual(early?.since, late?.since);
});

test('a spot with no work has no periods', () => {
  assert.equal(workPeriods(filter(), spot(), 1, NOW, []), null);
});

const stat = (id: string, value: number | null, caption = id): SpotStat => ({ id, caption, value, sample: 10, format: 'bb100' });
const response = (hands: number, stats: SpotStat[]): SpotResponse => ({ hands, kind: 'plain', hit_label: null, stats });

test('figures keep a row a single side has, and leave out the rest', () => {
  const rows = workFigures(response(10, [stat('ev_bb100', 1), stat('vpip', 2)]), response(10, [stat('bb100', 3)]));
  assert.deepEqual(rows.map((r) => [r.id, r.before?.value ?? null, r.since?.value ?? null]), [['ev_bb100', 1, null], ['bb100', null, 3]]);
  assert.deepEqual(workFigures(undefined, undefined), []);
});

test('a period\'s sample is named by the spot row\'s rule', () => {
  assert.equal(workSample({ hands: 0 }).state, 'none');
  assert.equal(workSample({ hands: 120 }).label, 'Thin sample');
  assert.equal(workSample({ hands: 1200 }).label, 'Early sign');
});

test('attached hands keep their order, once each, up to the limit', () => {
  let d = attachHand(doc(spot()), 1, 'a');
  d = attachHand(d, 1, 'b');
  d = attachHand(d, 1, 'a');
  assert.deepEqual(d.spots[0].hand_ids, ['a', 'b']);
  assert.deepEqual(detachHand(d, 1, 'a').spots[0].hand_ids, ['b']);
  const full = doc(spot({ hand_ids: Array.from({ length: SAVED_SPOT_LIMITS.MAX_HANDS }, (_, i) => `h${i}`) }));
  assert.equal(attachHand(full, 1, 'z').spots[0].hand_ids.length, SAVED_SPOT_LIMITS.MAX_HANDS);
});

test('attaching nothing leaves the document as it is, so nothing is written and nothing is announced', () => {
  const full = doc(spot({ hand_ids: Array.from({ length: SAVED_SPOT_LIMITS.MAX_HANDS }, (_, i) => `h${i}`) }));
  assert.equal(spotFull(full.spots[0]), true);
  assert.equal(attachHand(full, 1, 'z'), full);
  const one = doc(spot({ hand_ids: ['a'] }));
  assert.equal(spotFull(one.spots[0]), false);
  assert.equal(attachHand(one, 1, 'a'), one);
  assert.equal(attachHand(one, 9, 'a'), one);
});

test('one list: attached in order, then marked ones, each hand once, dead ids counted', () => {
  const { rows, missing } = spotHandRows(
    ['b', 'gone', 'a'],
    [hand('a'), hand('b', { marked: true }), hand('a', { player_id: 2 })],
    [hand('c', { marked: true }), hand('a', { marked: true }), hand('c', { marked: true, player_id: 2 })],
  );
  assert.deepEqual(rows.map((r) => [r.hand.id, r.attached, r.marked]), [['b', true, true], ['a', true, true], ['c', false, true]]);
  assert.equal(missing, 1);
  assert.equal(rows[1].hand.player_id, undefined);
});

test('a typed number picks the exact hand, else the only match', () => {
  assert.equal(pickHand([hand('RC12'), hand('RC123')], 2, ' RC123 ')?.id, 'RC123');
  assert.equal(pickHand([hand('RC12')], 1, 'C12')?.id, 'RC12');
  assert.equal(pickHand([hand('RC12'), hand('RC13')], 7, 'RC'), null);
  assert.equal(pickHand([], 0, 'x'), null);
});

test('the spot\'s chain has its steps only, and the list reads the player on the bar', () => {
  const s = spot({ steps: [ROW, { k: 'row', key: 'P02' }], session_type: 'tournament' });
  assert.deepEqual(spotChain(s).map((x) => x.k), ['row', 'row']);
  assert.deepEqual(spotHandTarget(filter({ player: { kind: 'alias', id: 3, name: 'A', player_count: 2, sites: [] } }), s), { alias_id: 3, session_type: 'tournament' });
  assert.deepEqual(spotHandTarget(filter(), spot()), {});
});

test('a file drops local steps and everything that belongs to this database', () => {
  const s = spot({ steps: [POS, TABLE, { k: 'with', player_id: 4 }, { k: 'tourn', v: [9] }, { k: 'room', v: [1] }], note: 'private', hand_ids: ['a'], work: work() });
  assert.deepEqual(spotFileEntry(s), { name: 'BTN open', session_type: 'cash', steps: [POS, { k: 'room', v: [1] }] });
  assert.equal(localSteps(s), 3);
  const text = spotFileText(sharePayload('', [s])!);
  assert.doesNotMatch(text, /private|Oslo|started_at|hand_ids/);
});

test('one spot is a spot file, several a set; a spot of local steps alone is not shared', () => {
  const local = spot({ id: 2, steps: [TABLE] });
  assert.match(shareBlock(local) ?? '', /this database/);
  assert.equal(sharePayload('x', [local]), null);
  assert.deepEqual(sharePayload('x', [spot(), local]), { version: 1, kind: 'mimir-spot', name: 'BTN open', session_type: 'cash', steps: [POS, ROW] });
  const set = sharePayload(' Prep ', [spot(), spot({ id: 3, name: 'CO' })]);
  assert.equal(set?.kind, 'mimir-spot-set');
  assert.equal(set?.name, 'Prep');
  assert.equal(sharePayload('  ', [spot(), spot({ id: 3 })])?.name, 'Spot set');
});

test('a file name keeps letters and digits only', () => {
  assert.equal(spotFileName(sharePayload('', [spot({ name: 'BB: vs/3-bet? ' })])!), 'BB vs 3-bet.mimir-spot.json');
  assert.equal(spotFileName(sharePayload('', [spot({ name: '???' })])!), 'spot.mimir-spot.json');
});

test('a code and a file read back to the same spots, non-Latin text included', () => {
  const payload = sharePayload('Набор', [spot({ name: 'Блайнды' }), spot({ id: 2, name: 'CO', session_type: 'tournament', steps: [POS] })])!;
  for (const text of [spotCode(payload), spotFileText(payload), `  ${spotCode(payload)}\n`]) {
    const read = readSpotText(text);
    assert.ok(read.ok);
    assert.equal(read.set_name, 'Набор');
    assert.deepEqual(read.entries.map((e) => e.name), ['Блайнды', 'CO']);
    assert.deepEqual(read.entries[1], { name: 'CO', session_type: 'tournament', steps: [POS] });
  }
  assert.ok(spotCode(payload).startsWith(SPOT_CODE_PREFIX));
  assert.doesNotMatch(spotCode(payload), /[+/=\s]/);
});

test('a reader takes local and scope steps out, and says how many', () => {
  const steps = [POS, TABLE, { k: 'date', from: '2026-01-01' }, { k: 'stakes', v: ['$1/$2'] }];
  const read = readSpotText(JSON.stringify({ version: 1, kind: 'mimir-spot', name: ' X ', session_type: 'cash', steps }));
  assert.ok(read.ok);
  assert.deepEqual(read.entries, [{ name: 'X', session_type: 'cash', steps: [POS] }]);
  assert.equal(read.left_out, 3);
  assert.equal(read.set_name, null);
});

test('a reader strips the editor models a foreign line step carries', () => {
  const steps = [{ k: 'line', dsl: 'pre: H:R', rows: { streets: {}, last: {} } }];
  const read = readSpotText(JSON.stringify({ version: 1, kind: 'mimir-spot', name: 'X', session_type: 'cash', steps }));
  assert.ok(read.ok);
  assert.deepEqual(read.entries[0].steps, [{ k: 'line', dsl: 'pre: H:R' }]);
});

test('a bad spot of a set is named and the others stay', () => {
  const entry = { name: 'Fine', session_type: 'cash', steps: [POS] };
  const read = readSpotText(JSON.stringify({
    version: 1,
    kind: 'mimir-spot-set',
    name: 'S',
    spots: [
      entry,
      { ...entry, name: 'Unknown', steps: [{ k: 'nonsense' }] },
      { ...entry, name: 'Local', steps: [TABLE] },
      { ...entry, name: '  ' },
      { ...entry, name: 'Type', session_type: 'spin' },
      { ...entry, name: 'Long', steps: Array.from({ length: SAVED_SPOT_LIMITS.MAX_STEPS + 1 }, () => ROW) },
      null,
    ],
  }));
  assert.ok(read.ok);
  assert.deepEqual(read.entries.map((e) => e.name), ['Fine']);
  assert.deepEqual(read.skipped.map((s) => s.name), ['Unknown', 'Local', 'Unnamed spot', 'Type', 'Long', 'Unnamed spot']);
});

test('anything else is refused with a reason', () => {
  const refused = (text: string) => {
    const read = readSpotText(text);
    assert.equal(read.ok, false);
    return read.ok ? '' : read.error;
  };
  assert.match(refused('hello'), /not a spot file/);
  assert.match(refused('{"version":1,"steps":[]}'), /not a spot file/);
  assert.match(refused('[1]'), /not a spot file/);
  assert.match(refused(`${SPOT_CODE_PREFIX}%%%`), /not a spot file/);
  assert.match(refused('{"version":1,"kind":"mimir-spot-set","name":"x"}'), /not a spot file/);
  assert.match(refused('{"version":2,"kind":"mimir-spot"}'), /newer version/);
  assert.match(refused(' '.repeat(SPOT_TEXT_LIMIT + 1)), /too long/);
});

test('an import adds new spots with no work, skips what is saved, and holds the limit', () => {
  const start = doc(spot({ id: 4, steps: [{ ...POS, label: 'Button' }] }));
  const entries = [
    { name: 'Same steps', session_type: 'cash' as const, steps: [POS] },
    { name: 'New', session_type: 'cash' as const, steps: [ROW] },
    { name: 'New twice', session_type: 'cash' as const, steps: [ROW] },
    { name: 'Other type', session_type: 'tournament' as const, steps: [POS] },
  ];
  const result = importSpots(start, entries, NOW);
  assert.equal(result.added, 2);
  assert.equal(result.repeats, 2);
  assert.deepEqual(result.doc.spots.map((s) => s.id), [4, 5, 6]);
  assert.deepEqual(result.doc.spots[1], { id: 5, name: 'New', steps: [ROW], session_type: 'cash', note: null, created_at: NOW_TEXT, work: null, hand_ids: [] });
  const full = doc(...Array.from({ length: SAVED_SPOT_LIMITS.MAX_SPOTS }, (_, i) => spot({ id: i + 1, steps: [{ k: 'row', key: `R${i}` }] })));
  const over = importSpots(full, entries, NOW);
  assert.equal(over.added, 0);
  assert.equal(over.over, 4);
});

test('the situation in a line stays within a name\'s limit', () => {
  assert.equal(situationName([POS, { k: 'known', label: 'Cards known' }]), 'Position: BTN · Cards known');
  const long = Array.from({ length: 50 }, () => ({ k: 'known', label: 'A long enough label' }) as Step);
  assert.equal(situationName(long).length, SAVED_SPOT_LIMITS.MAX_NAME);
});

test('keep items are one per line', () => {
  assert.deepEqual(keepItems(' wide steals \n\n  river bluffs\n'), ['wide steals', 'river bluffs']);
});

test('a Keep item from Focus carries its interval and sample', () => {
  const node = {
    id: 'a', title: 'Unopened · Button', keys: {}, hands: 1234, share: 0.1, ev_bb100: 5.2, ev_ci: [1, 9.4],
    contribution_bb100: 0.52, contribution_ci: null, gain_bb100: null, gain_ci: null,
  } as unknown as SpotNode;
  assert.equal(keepLine(node), 'Unopened · Button: 5.20 EV bb/100 (+1.0 to +9.4), 1,234 hands (Early sign)');
});

test('a review note holds the spots, target, numbers with their sample, hands and Keep', () => {
  const s = spot({
    note: 'first line\nsecond line',
    hand_ids: ['RC1', 'gone'],
    work: work({ target: 'fold less', target_date: 'December' }),
  });
  const text = reviewNoteText({
    date: NOW,
    player: 'Hero',
    keep: ['wide steals'],
    spots: [{
      spot: s,
      moment: { at: '2026-10-20T08:30:00', checkpoint_name: 'New ranges', checkpoint_lost: false },
      before: response(1234, [stat('ev_bb100', -3.2, 'Win Rate EV, bb/100')]),
      since: response(120, [stat('ev_bb100', 1.1, 'Win Rate EV, bb/100')]),
      hands: spotHandRows(s.hand_ids, [hand('RC1')], []),
    }],
  });
  assert.equal(text, [
    'Review note, 2026-11-05',
    'Player: Hero',
    '',
    'Spots',
    '',
    '1. BTN open (in progress)',
    '   Cash · Position: BTN · P01',
    '   Target: fold less, by December',
    '   Counted from: 2026-10-20 08:30, checkpoint "New ranges"',
    '   Before: 1,234 hands (Early sign). Since: 120 hands (Thin sample).',
    '   Win Rate EV, bb/100: -3.2 before, 1.1 since',
    '   Note:',
    '      first line',
    '      second line',
    '   Hands:',
    '      RC1 · 2026-10-28 20:15 · $0.05/$0.10 · BTN · AhKd · -12.5 bb',
    '      1 hand attached but not found for this player',
    '',
    'Keep',
    '- wide steals',
    '',
  ].join('\n'));
});

test('a review note leaves out what a spot does not have', () => {
  const text = reviewNoteText({
    date: NOW,
    player: null,
    keep: [],
    spots: [{ spot: spot({ work: null }), moment: null, before: null, since: null, hands: { rows: [], missing: 0 } }],
  });
  assert.doesNotMatch(text, /Player:|Target:|Counted from|Hands:|Keep/);
  assert.match(text, /1\. BTN open\n/);
});

test('a note says when more hands are marked than it lists', () => {
  const note = (more: number) => reviewNoteText({
    date: NOW,
    player: null,
    keep: [],
    spots: [{ spot: spot({ work: null }), moment: null, before: null, since: null, hands: { rows: [{ hand: hand('a'), attached: false, marked: true }], missing: 0 }, more_marked: more }],
  });
  assert.match(note(50), /50 hands more marked in this spot, not listed here/);
  assert.doesNotMatch(note(0), /more marked/);
});

test('a deleted checkpoint is said in the note', () => {
  const text = reviewNoteText({
    date: NOW,
    player: null,
    keep: [],
    spots: [{
      spot: spot({ work: work({ status: 'done', target_date: 'soon' }) }),
      moment: { at: '2026-10-27T23:05:00', checkpoint_name: null, checkpoint_lost: true },
      before: null,
      since: null,
      hands: { rows: [], missing: 0 },
    }],
  });
  assert.match(text, /\(done\)/);
  assert.match(text, /Target: by soon/);
  assert.match(text, /its checkpoint was deleted/);
  assert.match(text, /Before: not read\. Since: not read\./);
  assert.equal(reviewNoteFileName(NOW), 'Review note 2026-11-05.txt');
});

test('spot imports upgrade exact strength matches and skip ambiguous spots as a whole', () => {
  const entry = (name: string, cats: string[]) => ({ name, session_type: 'cash', steps: [POS, { k: 'hv', street: 'river', cats }] });
  const read = readSpotText(JSON.stringify({
    version: 1, kind: 'mimir-spot-set', name: 'Pairs',
    spots: [entry('Full', ['tpwk', 'tptk']), entry('Partial', ['tpwk']), entry('Draw', ['flush_draw'])],
  }));
  assert.ok(read.ok);
  assert.deepEqual(read.entries, [entry('Full', ['top_pair'])]);
  assert.deepEqual(read.skipped.map((s) => s.name), ['Partial', 'Draw']);
});
