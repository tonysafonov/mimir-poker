const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { chooseUserDataDir, devDataDir } = require('../user-data');

const appData = path.join('/', 'Users', 'u', 'Library', 'Application Support');
const current = path.join(appData, 'Mimir Poker');
const existsIn = (...dirs) => (p) => dirs.some((d) => p === path.join(d, 'data'));

test('development opens the backend data directory for absolute, relative and default paths', () => {
  const root = path.resolve(__dirname, '../..');
  const sample = path.join(root, 'data', 'alpha-sample');
  assert.strictEqual(devDataDir(sample), sample);
  assert.strictEqual(devDataDir('sample'), path.join(root, 'backend', 'sample'));
  assert.strictEqual(devDataDir(), path.join(root, 'data'));
});

test('fresh install: the new folder', () => {
  assert.deepStrictEqual(chooseUserDataDir(current, appData, existsIn()), { dir: current, legacy: false });
});

test('upgrade: a legacy folder with data is kept', () => {
  const legacy = path.join(appData, 'Open Holdem Manager');
  assert.deepStrictEqual(chooseUserDataDir(current, appData, existsIn(legacy)), { dir: legacy, legacy: true });
});

test('the lowercase legacy name is found too', () => {
  const legacy = path.join(appData, 'open-holdem-manager');
  assert.deepStrictEqual(chooseUserDataDir(current, appData, existsIn(legacy)), { dir: legacy, legacy: true });
});

test('the new folder wins once it has data', () => {
  const legacy = path.join(appData, 'Open Holdem Manager');
  assert.deepStrictEqual(chooseUserDataDir(current, appData, existsIn(current, legacy)), { dir: current, legacy: false });
});
