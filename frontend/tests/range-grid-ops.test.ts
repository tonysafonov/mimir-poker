/**
 * Preflop range drag painting, copy texts and JSON export.
 * Run: npx tsx --test tests/range-grid-ops.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPaint,
  classComboLabels,
  classCombos,
  gtoWizardText,
  paintMode,
  rangeExportCells,
  rangeExportFileName,
  rangeText,
} from '../src/lib/reports/range-grid';

test('pressing an unselected cell paints, a selected one erases, along the path', () => {
  assert.equal(paintMode(['AA'], 'KK'), 'paint');
  assert.equal(paintMode(['AA'], 'AA'), 'erase');
  assert.deepEqual(applyPaint(['KK'], ['AA', 'AKs'], 'paint'), ['AA', 'AKs', 'KK']);
  assert.deepEqual(applyPaint(['AA', 'AKs', 'KK'], ['AKs', 'QQ'], 'erase'), ['AA', 'KK']);
  // a press alone (path = the pressed cell) toggles it
  assert.deepEqual(applyPaint([], ['AA'], paintMode([], 'AA')), ['AA']);
  assert.deepEqual(applyPaint(['AA'], ['AA'], paintMode(['AA'], 'AA')), []);
});

test('Copy: the selected cell labels joined with a comma and no space', () => {
  assert.equal(rangeText(['AA', 'AKs', 'KK']), 'AA,AKs,KK');
  assert.equal(rangeText([]), '');
});

test('combos: 6 / 4 / 12, high card first, suits in Hearts, Diamonds, Clubs, Spades order', () => {
  assert.equal(classCombos('AA'), 6);
  assert.equal(classCombos('AKs'), 4);
  assert.equal(classCombos('AKo'), 12);
  assert.deepEqual(classComboLabels('AA'), ['AdAh', 'AcAh', 'AsAh', 'AcAd', 'AsAd', 'AsAc']);
  assert.deepEqual(classComboLabels('AKs'), ['AhKh', 'AdKd', 'AcKc', 'AsKs']);
  assert.deepEqual(classComboLabels('T9o'), [
    'Th9d', 'Th9c', 'Th9s', 'Td9h', 'Td9c', 'Td9s', 'Tc9h', 'Tc9d', 'Tc9s', 'Ts9h', 'Ts9d', 'Ts9c',
  ]);
  assert.deepEqual(classComboLabels('X'), []);
});

test('GTO Wizard copy for both grids: hands per combo relative to the maximum, empty classes omitted', () => {
  // AA 6/6 = 1 per combo (the max), AKs 2/4 = 0.5, KK 0 hands: not listed
  const text = gtoWizardText(
    [{ cls: 'AA', hands: 6, ap_bb: 0 }, { cls: 'AKs', hands: 2, ap_bb: 0 }, { cls: 'KK', hands: 0, ap_bb: 0 }],
  );
  assert.equal(
    text,
    'AdAh: 1,AcAh: 1,AsAh: 1,AcAd: 1,AsAd: 1,AsAc: 1,AhKh: 0.5,AdKd: 0.5,AcKc: 0.5,AsKs: 0.5',
  );
  assert.equal(gtoWizardText([]), '');
});

test('GTO Wizard copy retains all rare combos, even below four decimals, without scientific notation', () => {
  // (1/12) / (300/4) = 1/900
  const text = gtoWizardText([{ cls: 'AKs', hands: 300, ap_bb: 0 }, { cls: 'AKo', hands: 1, ap_bb: 0 }]);
  assert.deepEqual(text.split(',').slice(4), classComboLabels('AKo').map((combo) => combo + ': 0.0011'));
  const tiny = gtoWizardText([{ cls: 'AA', hands: 5_000_000, ap_bb: 0 }, { cls: 'AKo', hands: 1, ap_bb: 0 }]);
  assert.ok(tiny.includes('AhKd: 0.0000001,'));
});

test('GTO Wizard copy rounds once, half to even at four decimals', () => {
  const text = gtoWizardText([
    { cls: 'AA', hands: 20_000, ap_bb: 0 },
    { cls: 'KK', hands: 5, ap_bb: 0 }, // 0.00025
    { cls: 'QQ', hands: 7, ap_bb: 0 }, // 0.00035
  ]);
  assert.ok(text.includes('KdKh: 0.0002,'));
  assert.ok(text.includes('QdQh: 0.0004,'));
  assert.ok(gtoWizardText([{ cls: 'QQ', hands: 6, ap_bb: 0 }, { cls: 'JJ', hands: 4, ap_bb: 0 }]).includes('JcJd: 0.6667'));
});

test('report JSON: populated classes in grid order, weight = hands / known hands without rounding', () => {
  const out = rangeExportCells([{ cls: 'AA', hands: 1, ap_bb: 5.5 }, { cls: 'KK', hands: 2, ap_bb: -1 }], 3);
  assert.deepEqual(out, [
    { CellIndex: 0, CellAbbreviation: 'AA', HandCount: 1, Weight: 1 / 3, ActionProfit: 5.5 },
    { CellIndex: 14, CellAbbreviation: 'KK', HandCount: 2, Weight: 2 / 3, ActionProfit: -1 },
  ]);
  // AKs above the diagonal (row 0, col 1), AKo below (row 1, col 0)
  const idx = rangeExportCells([{ cls: 'AKo', hands: 1, ap_bb: 0 }, { cls: 'AKs', hands: 1, ap_bb: 0 }], 2);
  assert.deepEqual(idx.map((c) => [c.CellAbbreviation, c.CellIndex]), [['AKs', 1], ['AKo', 13]]);
  assert.equal(rangeExportCells([{ cls: 'AA', hands: 1, ap_bb: 0 }], 8)[0].Weight, 0.125);
  assert.deepEqual(rangeExportCells([{ cls: 'AA', hands: 1, ap_bb: 5.5 }, { cls: 'KK', hands: 2, ap_bb: -1 }], 0), out);
  assert.deepEqual(rangeExportCells([], 0), []);
  assert.deepEqual(rangeExportCells([{ cls: 'AKs', hands: 0, ap_bb: 0 }], 0), []);
});

test('JSON retains index zero and rare hands, omitting zero action profit', () => {
  const out = rangeExportCells(
    [{ cls: 'AA', hands: 1, ap_bb: 0 }, { cls: 'KK', hands: 1, ap_bb: 1e-50 }, { cls: '22', hands: 1, ap_bb: -0.25 }],
    1000,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(out)), [
    { CellIndex: 0, CellAbbreviation: 'AA', HandCount: 1, Weight: 0.001 },
    { CellIndex: 14, CellAbbreviation: 'KK', HandCount: 1, Weight: 0.001 },
    { CellIndex: 168, CellAbbreviation: '22', HandCount: 1, Weight: 0.001, ActionProfit: -0.25 },
  ]);
  // key order as in Hand2Note's export file
  assert.deepEqual(Object.keys(out[2]), ['CellIndex', 'CellAbbreviation', 'HandCount', 'Weight', 'ActionProfit']);
});

test('heat map JSON: weight = hands per combo / the average of the classes with hands', () => {
  // AA 6/6 = 1, AKs 2/4 = 0.5: average 0.75
  const out = rangeExportCells([
    { cls: 'AA', hands: 6, ap_bb: 1 },
    { cls: 'AKs', hands: 2, ap_bb: 0 },
    { cls: 'KK', hands: 0, ap_bb: 0 },
  ], 8, 'heatmap');
  assert.deepEqual(out.map((c) => c.Weight), [4 / 3, 2 / 3]);
  assert.equal(out[0].CellIndex, 0);
  const rare = rangeExportCells([{ cls: 'AKs', hands: 300, ap_bb: 0 }, { cls: 'AKo', hands: 1, ap_bb: 0 }], 301, 'heatmap');
  assert.equal(rare[1].Weight, 2 / 901);
  assert.deepEqual(rangeExportCells([], 0, 'heatmap'), []);
});

test('export file name: PreflopRange.json, a heat map "<Action> Range.json"', () => {
  assert.equal(rangeExportFileName(), 'PreflopRange.json');
  assert.equal(rangeExportFileName('fold'), 'Fold Range.json');
});
