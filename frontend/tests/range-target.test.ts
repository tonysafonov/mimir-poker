/**
 * The target range: storage, and missing / extra hands against the filter's range.
 * Run: cd frontend && npx tsx --test tests/range-target.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_TARGETS,
  TARGET_LIST_MAX,
  TARGET_MIN_EXPECTED_HANDS,
  TARGET_NAME_MAX,
  TARGET_PLAYED_SHARE,
  activeTarget,
  addTarget,
  compareTarget,
  drawTarget,
  extraLine,
  listText,
  missingLine,
  parseTargets,
  pickTarget,
  removeTarget,
  renameTarget,
  restoreTarget,
  serializeTargets,
  shortList,
  targetListFileName,
  targetListText,
  targetTitle,
  targetsKey,
} from '../src/lib/ranges/target.ts';

const cells = (hands: Record<string, number>) => Object.entries(hands).map(([cls, n]) => ({ cls, hands: n }));

test('targets are kept per workspace, and nothing is stored without one', () => {
  assert.notEqual(targetsKey(1), targetsKey(2));
  assert.equal(serializeTargets(NO_TARGETS), null);
  const s = drawTarget(addTarget(NO_TARGETS), '1', ['AA', 'KK']);
  assert.deepEqual(parseTargets(serializeTargets(s)), s);
});

test('a stored value that cannot be read costs only itself', () => {
  assert.deepEqual(parseTargets(null), NO_TARGETS);
  assert.deepEqual(parseTargets('not json'), NO_TARGETS);
  assert.deepEqual(parseTargets('null'), NO_TARGETS);
  assert.deepEqual(parseTargets('{"targets":3}'), NO_TARGETS);
  const s = parseTargets(JSON.stringify({
    targets: [{ id: '1', name: 'CO', classes: ['KK', 'AA', 'AA', 'KAs', 'nope', 7] }, { id: 2 }, { id: '1', name: 'again' }, null],
    active: 'gone',
  }));
  // bad classes dropped, grid order, a repeated id and a bad entry left out, active falls to the first
  assert.deepEqual(s, { targets: [{ id: '1', name: 'CO', classes: ['AA', 'KK'] }], active: '1' });
});

test('adding shows the new target; removing falls to the first one left', () => {
  const two = addTarget(addTarget(NO_TARGETS));
  assert.equal(two.active, '2');
  assert.equal(activeTarget(two)?.name, 'Target 2');
  assert.equal(pickTarget(two, '1').active, '1');
  assert.equal(pickTarget(two, 'gone').active, '2');
  assert.equal(removeTarget(two, '2').active, '1');
  assert.equal(removeTarget(two, '1').active, '2');
  assert.deepEqual(removeTarget(removeTarget(two, '1'), '2'), NO_TARGETS);
});

test('undo brings a target back, under a new id if that one was taken', () => {
  const two = addTarget(addTarget(NO_TARGETS));
  const gone = two.targets[1];
  assert.equal(restoreTarget(removeTarget(two, '2'), gone).active, '2');
  const taken = addTarget(removeTarget(two, '2'));
  const back = restoreTarget(taken, gone);
  assert.equal(new Set(back.targets.map((t) => t.id)).size, 3);
  assert.equal(activeTarget(back)?.name, gone.name);
});

test('names: cut to the limit, and an empty one still has a title', () => {
  const s = renameTarget(addTarget(NO_TARGETS), '1', 'x'.repeat(TARGET_NAME_MAX + 5));
  assert.equal(s.targets[0].name.length, TARGET_NAME_MAX);
  assert.equal(targetTitle({ id: '1', name: '  ', classes: [] }), 'Untitled target');
});

test('drawing keeps grid order and valid classes only', () => {
  const s = drawTarget(addTarget(NO_TARGETS), '1', ['QQ', 'AA', 'XX']);
  assert.deepEqual(s.targets[0].classes, ['AA', 'QQ']);
});

test('a target class with its share of the hands is played', () => {
  const c = compareTarget(['AA', 'KK'], cells({ AA: 50, KK: 50 }));
  assert.equal(c.cells.get('AA')?.state, 'played');
  assert.equal(c.cells.get('AA')?.expected, 50);
  assert.equal(c.missing.length, 0);
  assert.equal(c.extra.length, 0);
  assert.equal(c.hands_inside, 100);
});

test('expected hands follow combos: an offsuit class counts three times its suited twin', () => {
  const c = compareTarget(['AKs', 'AKo'], cells({ AKs: 16, AKo: 0 }));
  assert.equal(c.cells.get('AKs')?.expected, 4);
  assert.equal(c.cells.get('AKo')?.expected, 12);
  assert.deepEqual(c.missing.map((m) => m.cls), ['AKo']);
});

test('a class with no hands is missing only once its absence says something', () => {
  // 6 combos each: KK expects half of the hands inside
  const under = TARGET_MIN_EXPECTED_HANDS * 2 - 1;
  assert.equal(compareTarget(['AA', 'KK'], cells({ AA: under })).cells.get('KK')?.state, 'unclear');
  const enough = TARGET_MIN_EXPECTED_HANDS * 2;
  assert.equal(compareTarget(['AA', 'KK'], cells({ AA: enough })).cells.get('KK')?.state, 'missing');
});

test('a class far under its share is missing even with some hands', () => {
  // AA 196, KK 4: KK expects 100; a quarter of that is the line
  const c = compareTarget(['AA', 'KK'], cells({ AA: 196, KK: 4 }));
  assert.equal(c.cells.get('KK')?.state, 'missing');
  const atLine = 100 * TARGET_PLAYED_SHARE;
  assert.equal(compareTarget(['AA', 'KK'], cells({ AA: 200 - atLine, KK: atLine })).cells.get('KK')?.state, 'played');
});

test('a wider range does not raise what the target expects', () => {
  const c = compareTarget(['AA', 'KK'], cells({ AA: 10, KK: 10, QQ: 1000 }));
  assert.equal(c.cells.get('KK')?.expected, 10);
  assert.equal(c.missing.length, 0);
});

test('any hand outside the target is extra, most hands first', () => {
  const c = compareTarget(['AA'], cells({ AA: 10, '72o': 1, KQs: 6 }));
  assert.deepEqual(c.extra.map((e) => e.cls), ['KQs', '72o']);
  assert.equal(c.hands_extra, 7);
  assert.equal(c.cells.get('QQ')?.state, 'outside');
});

test('hands only outside the target: its classes can not be read, the hands are extra', () => {
  const c = compareTarget(['AA', 'KK'], cells({ '72o': 100 }));
  assert.equal(c.hands_inside, 0);
  assert.equal(c.missing.length, 0);
  assert.deepEqual(c.unclear.map((u) => u.cls), ['AA', 'KK']);
  assert.equal(c.hands_extra, 100);
});

test('an empty target and an empty filter', () => {
  const none = compareTarget([], cells({ AA: 5 }));
  assert.equal(none.target_size, 0);
  assert.equal(none.extra.length, 1);
  const empty = compareTarget(['AA'], []);
  assert.equal(empty.cells.get('AA')?.state, 'unclear');
  assert.equal(empty.cells.size, 169);
});

test('missing hands: the most expected first', () => {
  const c = compareTarget(['AA', 'AKs', 'AKo'], cells({ AA: 110 }));
  assert.deepEqual(c.missing.map((m) => m.cls), ['AKo', 'AKs']);
});

test('the counts in words', () => {
  const c = compareTarget(['AA', 'KK'], cells({ AA: 100, '72o': 1 }));
  assert.equal(missingLine(c), 'Missing 1 of 2 starting hands');
  assert.equal(extraLine(c), 'Extra 1 starting hand, played 1 time');
  const more = compareTarget(['AA'], cells({ AA: 5, '72o': 2, '83o': 1 }));
  assert.equal(extraLine(more), 'Extra 2 starting hands, played 3 times');
});

test('a list stops at its limit and says how many are left', () => {
  const list = Array.from({ length: TARGET_LIST_MAX + 3 }, (_, i) => `c${i}`);
  assert.equal(shortList(list).shown.length, TARGET_LIST_MAX);
  assert.equal(shortList(list).more, 3);
  assert.equal(shortList(['a']).more, 0);
  assert.match(listText(list), / and 3 more$/);
  assert.equal(listText(['AJo', 'KTs']), 'AJo, KTs');
});

test('the exported list: name, filter, counts, forgotten, extra', () => {
  const c = compareTarget(['AA', 'KK'], cells({ AA: 100, '72o': 2 }));
  assert.equal(
    targetListText('CO open', 'CO, Raise', c),
    ['CO open', 'CO, Raise', 'Missing 1 of 2 starting hands', 'Extra 1 starting hand, played 2 times', '', 'Forgotten: KK', '', 'Extra: 72o (2)'].join('\n'),
  );
});

test('the exported list leaves out what is empty', () => {
  const c = compareTarget(['AA'], cells({ AA: 10 }));
  assert.equal(
    targetListText('BTN', '', c),
    ['BTN', 'Missing 0 of 1 starting hand', 'Extra 0 starting hands, played 0 times'].join('\n'),
  );
});

test('the file name is safe to save', () => {
  assert.equal(targetListFileName('CO: open/raise'), 'CO openraise, forgotten hands.txt');
  assert.equal(targetListFileName('???'), 'Target, forgotten hands.txt');
});
