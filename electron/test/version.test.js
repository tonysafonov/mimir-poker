// The app version is written in one place: the root package.json. Everything else reads it
// (Electron's app.getVersion(), electron-builder, the frontend's __APP_VERSION__, the backend
// through OHM_APP_VERSION or package.json). These checks catch the copies that can still drift.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const version = JSON.parse(read('package.json')).version;

test('package.json holds a plain X.Y.Z version', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
});

test('package-lock.json carries the same version', () => {
  const lock = JSON.parse(read('package-lock.json'));
  assert.strictEqual(lock.version, version);
  assert.strictEqual(lock.packages[''].version, version);
});

test('the newest CHANGELOG section is the package.json version', () => {
  const first = read('CHANGELOG.md').match(/^## \[(\d+\.\d+\.\d+)\]/m);
  assert.ok(first, 'CHANGELOG.md has no "## [X.Y.Z]" section');
  assert.strictEqual(first[1], version,
    'start a new CHANGELOG section and bump package.json together (npm version X.Y.Z --no-git-tag-version)');
});

test('the backend does not hard-code the version', () => {
  const main = read('backend/app/main.py');
  assert.doesNotMatch(main, /FastAPI\([^)]*version\s*=\s*["']/);
});
