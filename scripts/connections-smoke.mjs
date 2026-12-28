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
  await page.evaluate(() => localStorage.setItem('ohm.locale', 'en'));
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
    await button('Stop access').click();
    await dialog.getByText('No client connected.', { exact: false }).waitFor();
    assert.equal((await call('describe_study')).error.code, 'access_ended');
  } finally {
    await broker('disconnect');
  }
}
