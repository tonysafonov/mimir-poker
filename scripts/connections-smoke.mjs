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
  // Simulate only the packaged registration bridge. No real client config is touched.
  await page.addInitScript(() => {
    if (location.hash !== '#connections' && !location.pathname.endsWith('/training/practice')) return;
    window.testRegistrations = [];
    window.electronAPI = {
      onMimirReplay: listener => {
        window.triggerReplay = listener;
        return () => { delete window.triggerReplay; };
      },
      studyCommand: async () => '/example/ohm-backend',
      setupStudyClient: async id => { window.testRegistrations.push(id); return 'configured'; },
    };
  });
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(base + '/configuration#connections');
  await dialog.getByText('MCP is off').waitFor();
  const toggle = dialog.getByRole('switch', { name: 'MCP server' });
  assert.equal(await toggle.isChecked(), false);
  await button('Cursor').waitFor();
  if (evidence) await page.screenshot({ path: join(evidence, 'quick-en.png'), animations: 'disabled' });
  for (const app of ['Cursor', 'Claude Desktop', 'Claude Code', 'Codex']) await button(app).click();
  assert.deepEqual(await page.evaluate(() => window.testRegistrations), ['cursor', 'claude-desktop', 'claude-code', 'codex']);
  assert.equal((await broker('connect')).error.code, 'mcp_disabled');
  try {
    await toggle.click();
    await dialog.getByText('MCP is on · 0 connected').waitFor();
    assert.equal((await broker('connect')).result.connected, true);
    assert.equal((await call('connect')).result.session_type, 'cash');
    const result = await call('query', { sql: 'SELECT count(*) FROM hands' });
    assert.deepEqual(result.result.rows, [[700]]);
    await dialog.getByText('Recent requests').click();
    await dialog.getByText(/query · ok/).waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, 'platform-active.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.goto(base + '/training/practice');
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByRole('checkbox', { name: 'Presentation mode' }).waitFor();
    const target = await call('query', { sql: "SELECT hand_id, action_index FROM decisions WHERE is_hero AND street='flop' AND facing_action='bet' ORDER BY hand_id LIMIT 1" });
    const [hand_id, before_action] = target.result.rows[0];
    const show = async mode => {
      const answer = await call('show', { hand_id, before_action, mode });
      await page.evaluate(reference => window.triggerReplay(reference), answer.result._desktop);
    };
    await page.setViewportSize({ width: 1100, height: 950 });
    await show('quiz');
    const quiz = page.getByRole('dialog', { name: 'How would you play?' });
    await quiz.getByRole('button', { name: 'Reveal played action' }).waitFor();
    await page.keyboard.press('End');
    await quiz.getByText('BTN bets 2 bb', { exact: true }).waitFor();
    assert.equal(await quiz.getByText('Hero folds', { exact: true }).count(), 0);
    await quiz.getByRole('textbox').fill('My private answer');
    if (evidence) await page.screenshot({ path: join(evidence, 'mcp-quiz.png'), animations: 'disabled' });
    await quiz.getByRole('button', { name: 'Reveal played action' }).click();
    const replay = page.getByRole('dialog', { name: 'Hand replay' });
    await replay.getByText('Hero folds', { exact: true }).waitFor();
    await replay.getByText(/My private answer/).waitFor();
    await page.keyboard.press('Escape');
    await replay.waitFor({ state: 'hidden' });
    await show('replay');
    await replay.getByText('BTN bets 2 bb', { exact: true }).waitFor();
    assert.equal(await replay.getByText(/My private answer/).count(), 0);
    await page.keyboard.press('ArrowRight');
    await replay.getByText('Hero folds', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await replay.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByRole('checkbox', { name: 'Presentation mode' }).click();
    const access = page.getByRole('link', { name: /MCP is on/ });
    const stop = page.getByRole('button', { name: 'Turn off MCP' });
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
    await page.getByText('MCP server turned off.', { exact: true }).waitFor();
    await access.waitFor({ state: 'detached' });
    assert.equal((await call('describe')).error.code, 'access_ended');
  } finally {
    await broker('disconnect');
  }
}
