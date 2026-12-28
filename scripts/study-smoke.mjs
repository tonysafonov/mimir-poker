/** Called only from the isolated review smoke. The example is generated in its own empty workspace. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function studySmoke(page, base, evidence) {
  const created = await page.request.post(base + '/api/workspaces', { data: { name: 'Fictional study' } });
  assert.equal(created.status(), 201);
  const { id } = await created.json();
  await page.evaluate(workspace => {
    localStorage.setItem('ohm_active_workspace_id', String(workspace));
    localStorage.setItem('ohm.locale', 'en');
  }, id);
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = async filename => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, filename + '.png'), animations: 'disabled' });
  };
  await page.goto(base + '/focus');
  await page.getByRole('link', { name: 'Study a fictional example' }).click();
  await button('Import fictional study hands here').click();
  await page.getByText(/The opener mix explains/).waitFor();
  const table = page.getByRole('table');
  assert.match(await table.innerText(), /90\/200.*45/);
  assert.match(await table.innerText(), /110\/200.*55/);
  await shot('study-comparison-en');
  await button('Review decisions — BTN, B').click();
  await button('All opportunities · 150').waitFor();
  await button('Cases only · 90').click();
  await button('Pin and compare').click();
  assert.equal(await page.getByText('What would change your choice?').count(), 2);
  await button('Practise all opportunities').click();
  await page.getByLabel('Goal', { exact: true }).fill('Revisit the opening size');
  await page.getByText('Attach the practice hands to the saved spot').click();
  await button('Save and practise · 3').click();
  await button('Unsure').waitFor();
  assert.equal(await page.getByText(/Recorded play/).count(), 0);
  await page.getByLabel('Private reasoning and follow-up').fill('Try a larger open');
  await button('Unsure').click();
  await page.getByText(/Recorded play/).waitFor();
  await button('Pause exercise').click();
  await button('Review again · 1').waitFor();
  await page.evaluate(() => localStorage.setItem('ohm.locale', 'ru'));
  await page.reload();
  await button('Мои упражнения').click();
  await button('Повторить · 1').click();
  await button('Не уверен').waitFor();
  await shot('study-practice-ru');
  await button('Колл').click();
  await page.getByText(/Как сыграно/).waitFor();
  await button('Прервать упражнение').click();
  await button('Повторить · 0').waitFor();
  const journal = await (await page.request.get(base + '/api/study/journal?workspace_id=' + id)).json();
  assert.deepEqual(journal.attempts.map(a => a.choice), ['unsure', 'call']);
  assert.equal(journal.attempts[0].hand_id, journal.attempts[1].hand_id);
  assert.equal(journal.attempts[0].action_index, journal.attempts[1].action_index);
  assert.equal(journal.attempts[0].note, 'Try a larger open');
  const spots = await (await page.request.get(base + '/api/spots/saved?workspace_id=' + id)).json();
  assert.equal(spots.spots[0].work.target, 'Revisit the opening size');
  assert.equal(spots.spots[0].hand_ids.length, 3);
}
