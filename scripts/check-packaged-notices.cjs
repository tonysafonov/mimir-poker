// electron-builder runs this after copying resources, before signing or making installers.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { listPackage } = require('@electron/asar');

module.exports = async ({ appOutDir, packager, electronPlatformName }) => {
  const resources = packager.getResourcesDir(appOutDir);
  for (const file of ['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.txt']) {
    const source = file === 'THIRD-PARTY-LICENSES.txt' ? join('build-meta', file) : file;
    const packed = readFileSync(join(resources, file));
    if (!packed.length || !packed.equals(readFileSync(join(__dirname, '..', source)))) {
      throw new Error(`Packaged ${file} differs from the build input`);
    }
  }
  const electronDir = electronPlatformName === 'darwin' ? resources : appOutDir;
  for (const file of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    if (!readFileSync(join(electronDir, file)).length) throw new Error(`Empty Electron notice: ${file}`);
  }
  // The shell uses only Electron and Node built-ins. Review any new runtime dependency.
  const entries = listPackage(join(resources, 'app.asar'));
  const dependency = entries.find(file => /(^|[/\\])node_modules[/\\]/.test(file));
  if (dependency) throw new Error(`Review new app.asar dependency and notices: ${dependency}`);
};
