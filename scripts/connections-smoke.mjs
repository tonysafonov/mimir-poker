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
  await button('Preview shared data').waitFor();
  const { code } = (await broker('connect')).result;
  try {
    assert.equal((await call('describe_study')).error.code, 'approval_required');
    await dialog.getByText('Client waiting', { exact: false }).waitFor();
    await button('Preview shared data').click();
    await button('Allow client ' + code).waitFor();
    // Changing permissions must discard the previous approval button.
    const flop = dialog.getByRole('checkbox', { name: 'Flop continuation bet' });
    await flop.click();
    await button('Allow client ' + code).waitFor({ state: 'detached' });
    await button('Preview shared data').click();
    await button('Allow client ' + code).click();
    await button('Stop access').waitFor();
    assert.equal(await dialog.getByRole('checkbox').count(), 0);
    const { study, demo } = (await call('describe_study')).result;
    assert.equal(demo, true);
    const { rows } = (await call('compare_stat', {
      study, metric: 'bb_vs_steal.fold', group_by: 'opener',
    })).result;
    assert.equal(rows.at(-1).delta_pp, 10);
    const { assignment } = (await call('prepare_exercise', { study, ref: rows[0].ref, count: 3 })).result;
    assert.equal(assignment.count, 3);
    await button('Review draft').waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-active.png'), animations: 'disabled' });
    await button('Review draft').click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Use report periods', exact: true }).waitFor();
    assert.deepEqual(await page.locator('main input[type=date]').evaluateAll(inputs => inputs.map(input => input.value)),
      ['2025-01-01', '2025-01-31', '2025-02-01', '2025-02-28']);
    await page.getByRole('button', { name: 'Use report periods', exact: true }).click();
    await page.getByText('Eligible decisions · 150 / 150').waitFor();
    await page.getByRole('button', { name: 'Save and practise · 3' }).waitFor();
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
    assert.equal((await call('describe_study')).result.study, study);
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-presentation.png'), animations: 'disabled' });
    await stop.click();
    await page.getByText('Assistant access stopped.', { exact: true }).waitFor();
    await access.waitFor({ state: 'detached' });
    assert.equal((await call('describe_study')).error.code, 'access_ended');

    await page.goto(base + '/configuration#connections');
    const next = (await broker('connect')).result;
    await dialog.getByText('Client waiting', { exact: false }).waitFor();
    const full = dialog.getByRole('checkbox', { name: 'Full database access' });
    assert.equal(await full.isChecked(), false);
    await full.click();
    await button('Review full database access').click();
    const allow = button('Grant full read access · ' + next.code);
    await allow.waitFor();
    assert.ok(await allow.isDisabled());
    await dialog.getByRole('checkbox', { name: /I understand that this client/ }).click();
    await full.click();
    await allow.waitFor({ state: 'detached' });
    await full.click();
    await button('Review full database access').click();
    await allow.waitFor();
    assert.ok(await allow.isDisabled());
    await dialog.getByRole('checkbox', { name: /I understand that this client/ }).click();
    await allow.click();
    await button('Stop access').waitFor();
    assert((await call('describe_workspace')).result.columns.hands.includes('raw_text'));
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Full access is on' }).waitFor();
    await stop.click();
    await page.getByRole('link', { name: 'Full access is on' }).waitFor({ state: 'detached' });
    assert.equal((await call('describe_workspace')).error.code, 'access_ended');
  } finally {
    await broker('disconnect');
  }
}
