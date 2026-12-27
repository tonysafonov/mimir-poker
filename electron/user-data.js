// Which folder Electron's userData points at across the rename to Mimir Poker.
// userData (the DuckDB file in data/, localStorage, IndexedDB) lives in appData/<app name>, and the
// name comes from productName (package.json name in dev). Renaming the app moves it, so an install
// that already has data in a legacy folder keeps using that folder instead of starting empty.
const fs = require('fs');
const path = require('path');

const LEGACY_NAMES = ['Open Holdem Manager', 'open-holdem-manager'];

/**
 * Returns { dir, legacy }: the folder to use and whether it is a legacy one.
 * The current folder wins once it has a data/ folder; otherwise the first legacy folder with one.
 */
function chooseUserDataDir(current, appData, exists = fs.existsSync) {
  if (exists(path.join(current, 'data'))) return { dir: current, legacy: false };
  for (const name of LEGACY_NAMES) {
    const dir = path.join(appData, name);
    if (dir !== current && exists(path.join(dir, 'data'))) return { dir, legacy: true };
  }
  return { dir: current, legacy: false };
}

// scripts/dev.mjs runs Python from backend/, so relative OHM_DATA_DIR paths start there.
function devDataDir(override) {
  return path.resolve(__dirname, '..', 'backend', override || '../data');
}

module.exports = { chooseUserDataDir, devDataDir, LEGACY_NAMES };
