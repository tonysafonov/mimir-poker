/** Synthetic MCP Apps host. Use the real helper, no workspace data or browser profile. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

export async function checkInline(html, quiz, tool) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 960 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    let calls = 0;
    await page.exposeFunction('reveal', async args => {
      calls++;
      assert.deepEqual(args, { surface: 'inline', reveal_token: quiz._meta['mimir/replay'].token });
      return tool('show', args);
    });
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<style>body{margin:0}iframe{width:100%;border:0}</style><iframe sandbox="allow-scripts"></iframe>' }));
    await page.goto('https://mimir.test/');
    await page.evaluate(({ html, quiz }) => {
      const frame = document.querySelector('iframe');
      const send = msg => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...msg }, '*');
      window.onmessage = async ({ data: m }) => {
        if (m.method === 'ui/initialize') send({ id: m.id, result: { hostContext: { locale: 'en' } } });
        if (m.method === 'ui/notifications/initialized') send({ method: 'ui/notifications/tool-result', params: quiz });
        if (m.method === 'ui/notifications/size-changed') frame.height = m.params.height;
        if (m.method === 'tools/call') send({ id: m.id, result: await window.reveal(m.params.arguments) });
      };
      frame.srcdoc = html;
    }, { html, quiz });
    const frame = page.frameLocator('iframe');
    const click = name => frame.getByRole('button', { name, exact: true }).click();
    try {
      await frame.locator('.replayer-felt').waitFor();
      await click('Start');
      await click('Back to decision');
      await click('End');
      if (process.env.MIMIR_SCREENSHOTS) await page.screenshot({ path: process.env.MIMIR_SCREENSHOTS + '/quiz.png' });
      await click('Fold');
      await click('Change choice');
      await frame.getByRole('button', { name: /^Call / }).click();
      assert.equal(calls, 0);
      await click('Show played move');
      await frame.getByText('Mimir Poker · Replay').waitFor();
      assert.equal(calls, 1);
      await click('End');
      await click('Start');
      await click('Step forward');
      await click('Play');
      await click('Pause');
      await page.setViewportSize({ width: 360, height: 900 });
      assert(await frame.locator('body').evaluate(el => el.scrollWidth <= innerWidth));
    } finally {
      assert.deepEqual(errors, []);
    }
  } finally {
    await browser.close();
  }
}
