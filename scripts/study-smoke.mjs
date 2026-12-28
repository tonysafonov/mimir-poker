/** Called only from the isolated review smoke. The example is generated in its own empty workspace. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function studySmoke(page, base, evidence) {
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = async filename => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, filename + '.png'), animations: 'disabled' });
  };
  const presentation = name => page.getByRole('checkbox', { name, exact: true }).click();
  const visibleFocus = async expected => {
    await expected.waitFor();
    assert.ok(await expected.evaluate(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return document.activeElement === el && top >= 0 && bottom <= window.innerHeight;
    }));
  };
  const originalSize = page.viewportSize();
  const practiceQueues = [];
  const recordQueue = response => {
    if (response.url().endsWith('/api/study/practice') && response.ok()) practiceQueues.push(response.request().postDataJSON().queue);
  };
  page.on('response', recordQueue);
  // From the regular sample, offer archived dates without applying them or adding study hands there.
  const workspaces = await (await page.request.get(base + '/api/workspaces')).json();
  const regular = workspaces.find(w => w.hand_count === 2000);
  await page.evaluate(() => localStorage.setItem('ohm.locale', 'en'));
  if (regular) {
    await page.evaluate(id => localStorage.setItem('ohm_active_workspace_id', String(id)), regular.id);
    await page.goto(base + '/training/practice');
    await page.getByRole('combobox', { name: 'Player, room and stake' }).click();
    await page.getByRole('option').first().click();
    await page.getByLabel('A From', { exact: true }).fill('2010-01-01');
    await page.getByLabel('A To', { exact: true }).fill('2010-01-02');
    await page.getByText(/outside the available dates/).waitFor();
    assert.ok(await button('Apply to this study').isDisabled());
    await button('Use available dates').click();
    assert.ok(await button('Apply to this study').isEnabled());
    await button('Create a database for the example').click();
    await button('Import fictional study hands here').waitFor();
  } else {
    const created = await page.request.post(base + '/api/workspaces', { data: { name: 'Study example' } });
    assert.equal(created.status(), 201);
    await page.evaluate(id => localStorage.setItem('ohm_active_workspace_id', String(id)), (await created.json()).id);
  }
  const id = Number(await page.evaluate(() => localStorage.getItem('ohm_active_workspace_id')));
  assert.notEqual(id, regular?.id);
  await page.goto(base + '/home');
  await page.getByRole('link', { name: 'Study a fictional example' }).click();
  await page.getByText(/700 fictional hands.*Study example/).waitFor();
  await button('Import fictional study hands here').click();
  await page.getByText(/The opener mix explains/).waitFor();
  const table = page.getByRole('table');
  assert.match(await table.innerText(), /90\/200.*45/);
  assert.match(await table.innerText(), /110\/200.*55/);
  await shot('study-comparison-en');
  await page.setViewportSize({ width: 900, height: 600 });
  const review = button('Review decisions — BTN, B');
  await review.press('Enter');
  await visibleFocus(page.getByRole('heading', { name: 'BTN · B' }));
  await button('All opportunities · 150').waitFor();
  await button('Pin and compare').waitFor();
  await shot('study-selected-900-en');
  // Wrap across the page boundary while one card remains pinned.
  await button('Pin and compare').click();
  await button('Previous').click();
  await button('Previous').click();
  await page.getByText('150 / 150', { exact: true }).waitFor();
  assert.equal(await page.getByText('What would change your choice?').count(), 2);
  await button('Cases only · 90').click();
  await button('Pin and compare').click();
  assert.equal(await page.getByText('What would change your choice?').count(), 2);
  await presentation('Presentation mode');
  assert.equal(await button('Show cards').count(), 2);
  await button('Show cards').first().click();
  await presentation('Presentation mode');
  await presentation('Presentation mode');
  assert.equal(await button('Show cards').count(), 2);
  await presentation('Presentation mode');
  await button('Practise all opportunities').press('Enter');
  await visibleFocus(page.getByRole('heading', { name: 'Prepare an exercise' }));
  const goal = page.getByLabel('Goal', { exact: true });
  await goal.fill('Revisit the opening size');
  await presentation('Presentation mode');
  assert.equal(await goal.count(), 0);
  await presentation('Presentation mode');
  const attach = page.getByRole('checkbox', { name: 'Attach the practice hands to the saved spot' });
  await attach.click();
  await button('Compare periods').click();
  await visibleFocus(review);
  await button('Practice').click();
  assert.equal(await goal.inputValue(), 'Revisit the opening size');
  assert.ok(await attach.isChecked());

  await page.locator('summary').filter({ hasText: 'Strategy chart' }).click();
  const download = page.waitForEvent('download');
  await button('Download example format').click();
  const chart = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const load = data => page.getByLabel('Import your chart').setInputFiles({
    name: 'chart.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await load(chart);
  const count = page.getByText(/Eligible decisions.*11 \/ 150/);
  await count.waitFor();
  await page.getByText(/The selection changed/).waitFor();
  assert.equal(await attach.isChecked(), false);
  await load({ ...chart, revision: 'invalid', cells: { '88': { fold: 0, call: 0.9, raise: 0.3 } } });
  await page.getByText(/Invalid weights for 88/).waitFor();
  assert.ok(await count.isVisible());
  await shot('study-invalid-chart-900-en');
  await attach.click();
  await button('Save and practise · 3').click();
  await button('Unsure').waitFor();
  assert.equal(await page.getByText(/Recorded play/).count(), 0);
  const note = page.getByLabel('Private reasoning and follow-up');
  await note.fill('Try a larger open');
  await presentation('Presentation mode');
  assert.equal(await note.count(), 0);
  await button('Show cards').click();
  await presentation('Presentation mode');
  assert.equal(await note.inputValue(), 'Try a larger open');
  await presentation('Presentation mode');
  await button('Show cards').waitFor();
  await button('Unsure').click();
  await page.getByText(/Recorded play/).waitFor();
  assert.equal(await page.getByText('Try a larger open').count(), 0);
  await button('Pause exercise').click();
  await button('Review again · 1').waitFor();
  assert.equal(await page.getByText(/Revisit the opening size/).count(), 0);
  const checkPicker = async () => {
    await page.goto(base + '/training/spot');
    const rows = page.locator('[data-slot="spot-row"]');
    await rows.first().waitFor();
    assert.ok(await rows.count() >= 3);
    for (const row of await rows.all()) {
      assert.ok(await row.evaluate(el => {
        const name = el.firstElementChild;
        const action = el.querySelector('button');
        return name.clientWidth > 200 && action.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
          && el.scrollWidth <= el.clientWidth + 1;
      }));
    }
  };
  await checkPicker();
  await shot('study-picker-900-en');
  const openerRow = page.locator('[data-slot="spot-row"]').filter({ hasText: 'Open Raise · Big Blind · vs Button' });
  await openerRow.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('link', { name: 'Study this' }).click();
  await page.getByText(/Practice keeps BB vs BTN/).waitFor();
  await page.getByRole('checkbox', { name: /Include all-in opens/ }).click();
  await button('Use example periods').click();
  await page.getByText(/Eligible decisions.*150 \/ 150/).waitFor();
  await shot('study-spot-practice-900-en');
  await page.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('main').getByText('200 hands', { exact: true }).waitFor();
  await page.getByRole('main').getByRole('link', { name: 'Focus', exact: true }).click();
  await page.getByRole('link', { name: 'Spot Review', exact: true }).waitFor();
  await page.evaluate(() => localStorage.setItem('ohm.locale', 'ru'));
  await checkPicker();
  await shot('study-picker-900-ru');
  await page.goto(base + '/training/practice');
  await button('Взять периоды из примера').click();
  await button('Мои упражнения').click();
  await button('Повторить · 1').click();
  await button('Не уверен').waitFor();
  await presentation('Режим презентации');
  assert.equal(await page.getByLabel('Ваши рассуждения и вопрос на будущее').count(), 0);
  await button('Показать карты').click();
  await presentation('Режим презентации');
  await presentation('Режим презентации');
  await button('Показать карты').waitFor();
  await shot('study-private-900-ru');
  await presentation('Режим презентации');
  if (originalSize) await page.setViewportSize(originalSize);
  await shot('study-practice-ru');
  await button('Колл').click();
  await page.getByText(/Как сыграно/).waitFor();
  await button('Прервать упражнение').click();
  await button('Повторить · 0').waitFor();
  const journal = await (await page.request.get(base + '/api/study/journal?workspace_id=' + id)).json();
  assert.equal(journal.exercises[0].chart.revision, chart.revision);
  page.off('response', recordQueue);
  assert.deepEqual([...new Set(practiceQueues.map(queue => queue.length))], [3, 1]);
  for (const queue of practiceQueues) assert.deepEqual(queue, journal.exercises[0].scope.queue.slice(0, queue.length));
  assert.deepEqual(journal.attempts.map(a => a.choice), ['unsure', 'call']);
  assert.equal(journal.attempts[0].hand_id, journal.attempts[1].hand_id);
  assert.equal(journal.attempts[0].action_index, journal.attempts[1].action_index);
  assert.equal(journal.attempts[0].note, 'Try a larger open');
  const spots = await (await page.request.get(base + '/api/spots/saved?workspace_id=' + id)).json();
  assert.ok(spots.spots[0].instance_id);
  assert.equal(spots.spots[0].instance_id, journal.exercises[0].spot_instance_id);
  assert.equal(spots.spots[0].work.target, 'Revisit the opening size');
  assert.equal(spots.spots[0].hand_ids.length, 3);
}
