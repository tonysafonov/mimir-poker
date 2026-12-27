const test = require('node:test');
const assert = require('node:assert');
const { menuTemplate, WEBSITE_URL } = require('../app-menu');

const REPO = 'https://github.com/tonysafonov/mimir-poker';

function build(isMac) {
  const calls = { feedback: 0, urls: [] };
  const template = menuTemplate({
    isMac,
    repoUrl: REPO,
    openFeedback: () => { calls.feedback += 1; },
    openUrl: (url) => { calls.urls.push(url); },
  });
  return { template, calls };
}

test('macOS gets the app menu first; other systems start with File', () => {
  assert.strictEqual(build(true).template[0].role, 'appMenu');
  assert.strictEqual(build(false).template[0].role, 'fileMenu');
  assert.ok(!build(false).template.some((m) => m.role === 'appMenu'));
});

test('Help: Send Feedback… opens the window, the rest open https pages', () => {
  const { template, calls } = build(true);
  const help = template[template.length - 1];
  assert.strictEqual(help.role, 'help');
  const items = help.submenu.filter((i) => i.click);
  assert.strictEqual(items[0].label, 'Send Feedback…');
  for (const item of items) item.click();
  assert.strictEqual(calls.feedback, 1);
  assert.deepStrictEqual(calls.urls, [WEBSITE_URL, `${REPO}/issues/new/choose`, `${REPO}/releases`]);
  for (const url of calls.urls) assert.match(url, /^https:\/\//);
});
