/** Run after studySmoke, in its fictional workspace. Only the Node test acts as the broker. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export async function connectionsSmoke(page, base, evidence, brokerToken) {
  const channel = randomBytes(16).toString('hex');
  async function broker(action, body = {}) {
    const response = await fetch(base + '/api/platform/v1/' + action, {
      headers: { 'Content-Type': 'application/json', 'X-Mimir-Broker': brokerToken },
      method: 'POST', body: JSON.stringify({ channel, ...body }),
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const call = (method, params = {}) => broker('call', { method, params });
  const dialog = page.getByRole('dialog', { name: 'Connections' });
  const button = name => dialog.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    localStorage.setItem('ohm.locale', 'en');
    localStorage.setItem('ohm.rail.open', '1');
  });
  await page.goto(base + '/configuration#connections');
  await dialog.getByText('No client waiting for approval.').waitFor();
  const { code } = (await broker('connect')).result;
  try {
    assert.equal((await call('connect')).error.code, 'approval_required');
    await dialog.getByText('Client waiting', { exact: false }).waitFor();
    const allow = button('Allow client ' + code);
    await allow.waitFor();
    assert(await allow.isDisabled());
    const consent = dialog.getByRole('checkbox', { name: /I verified the code/ });
    await consent.click();
    assert(await allow.isEnabled());
    await dialog.getByText('Tournaments', { exact: true }).click();
    await allow.waitFor();
    assert(await allow.isDisabled());
    await dialog.getByText('Cash', { exact: true }).click();
    await allow.waitFor();
    assert(await allow.isDisabled());
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-consent.png'), animations: 'disabled' });
    await consent.click();
    await allow.click();
    await button('Stop access').waitFor();
    assert.equal((await call('connect')).result.session_type, 'cash');
    const result = await call('query', { sql: 'SELECT count(*) FROM hands' });
    assert.deepEqual(result.result.rows, [[700]]);
    await dialog.getByText(/query · ok/).waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-active.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.goto(base + '/training/practice');
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByRole('checkbox', { name: 'Presentation mode' }).click();
    const access = page.getByRole('link', { name: 'Assistant access is on' });
    const stop = page.getByRole('button', { name: 'Stop access' });
    for (const folded of [false, true]) {
      if (folded) await page.locator('[data-sidebar="trigger"]').click();
      await page.locator('[data-state="' + (folded ? 'collapsed' : 'expanded') + '"][data-variant="inset"]').waitFor();
      for (const item of [access, stop]) {
        await item.waitFor();
        assert.ok(await item.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
            && el.scrollWidth <= el.clientWidth;
        }));
      }
    }
    assert.equal((await call('describe')).result.session_type, 'cash');
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-presentation.png'), animations: 'disabled' });
    await stop.click();
    await page.getByText('Assistant access stopped.', { exact: true }).waitFor();
    await access.waitFor({ state: 'detached' });
    assert.equal((await call('describe')).error.code, 'access_ended');
  } finally {
    await broker('disconnect');
  }
}
