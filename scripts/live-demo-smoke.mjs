/** Exercise a running live demo, with independent browser contexts and only synthetic hands. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:5192');
const browser = await chromium.launch({ channel: 'chrome' });
const issues = [];
const shots = process.env.MIMIR_SCREENSHOTS;
async function visit(lang, screen) {
  const page = await browser.newPage({ locale: lang, viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => issues.push(e.message));
  page.on('response', r => {
    const u = new URL(r.url());
    if (u.pathname === '/api/demo' && !r.ok()) issues.push([u.searchParams.get('route'), r.status()]);
  });
  const live = page.waitForResponse(r => new URL(r.url()).pathname === '/api/demo' && r.ok());
  await page.goto(new URL('/demo.html?lang=' + lang + '&screen=' + screen, site).href);
  await live;
  return page;
}
try {
  const p = await visit('en', '/review');
  const goto = async path => p.locator('a[data-sidebar][href="' + path + '"]').click();
  const content = p.locator('main').last();
  const button = name => p.getByRole('button', {name, exact:true});
  await content.getByRole('list', {name:'Sessions'}).waitFor();
  await content.locator('[data-session-id]').last().click();
  await content.locator('[data-session-id][aria-current=true]').waitFor();
  for (const [path, text] of [
    ['/home', /Best session/], ['/focus', /Money vs the field/], ['/explore/spots', /Pots that saw a flop/],
    ['/explore/results', /Win rate/], ['/money', /Jackpot fee/], ['/field', /All opponents/],
    ['/explore/stats', /3-Bet/], ['/explore/hands', /Newest first/],
  ]) {
    await goto(path);
    await content.getByText(text).first().waitFor();
    await p.waitForLoadState('networkidle');
    if (shots) await p.screenshot({ path: shots + '/' + path.split('/').at(-1) + '.png' });
    console.log(path);
    if (path === '/home') {
      for (const name of [/^Biggest pot/, /^Biggest loss/, /^Straight flush/, /^Biggest bluff/]) {
        const open = content.getByRole('button', {name}).first();
        if (!await open.count()) continue;
        await open.click();
        await p.getByLabel('Hand progress').first().waitFor();
        await p.keyboard.press('Escape');
      }
    }
    if (path === '/explore/stats') {
      await p.getByRole('button',{name:/831 of 7,379/}).click();
      await content.getByRole('tab',{name:'Hands',exact:true}).click();
      await content.getByRole('tabpanel',{name:'Hands',exact:true}).waitFor();
    }
  }
  const hand = p.getByRole('region', { name: 'Hand', exact: true });
  const note = hand.getByRole('textbox', { name: 'Notes' });
  await note.fill('Local demo note');
  await hand.getByRole('button', { name: 'Save', exact: true }).click();
  await hand.locator('button:disabled').filter({hasText:/^Save$/}).waitFor();
  await hand.getByRole('button', { name: 'Mark', exact: true }).click();
  await p.getByRole('switch', { name: 'Not marked' }).click();
  await p.getByRole('switch', { name: 'Marked', checked: true }).waitFor();
  await p.keyboard.press('Escape');
  const updated = await p.request.get(new URL('/api/demo?route=/api/hands&marked=true&player_id=1', site).href);
  assert.equal((await updated.json()).total, 8, 'the common database must not change');
  await goto('/home');
  await goto('/explore/hands');
  assert.equal(await note.inputValue(), 'Local demo note');
  const other = await visit('en', '/explore/hands');
  const otherHand = other.getByRole('region', { name: 'Hand', exact:true });
  assert.equal(await otherHand.getByRole('textbox', {name:'Notes'}).inputValue(), '');
  await otherHand.getByRole('button', {name:'Mark',exact:true}).click();
  await other.getByRole('switch',{name:'Not marked'}).waitFor();
  await other.close();
  await p.getByRole('combobox',{name:'Stakes'}).click();
  await p.getByRole('option',{name:'$0.02/$0.05',exact:true}).click();
  await p.getByText(/of 20,000 hands/).first().waitFor();
  await button('Filter').click();
  await p.keyboard.press('Escape');
  await p.close();
  const practice = await visit('en', '/training/practice');
  await practice.getByRole('combobox', {name:'Player, room and stake'}).click();
  await practice.getByRole('option').first().click();
  for (const [label, value] of [['A From','2026-02-01'], ['A To','2026-02-28'], ['B From','2026-03-01'], ['B To','2026-03-31']]) {
    await practice.getByLabel(label, {exact:true}).fill(value);
  }
  const action = name => practice.getByRole('button', { name, exact:true });
  await action('Apply to this study').click();
  await action('Review decisions — BTN, B').click();
  await action('Practise all opportunities').click();
  await practice.getByRole('button', {name:/Save and practise/}).click();
  await action('Unsure').click();
  await practice.getByText(/Recorded play/).waitFor();
  await practice.close();
  const ru = await visit('ru','/review');
  await ru.getByRole('heading',{name:'Сессии'}).first().waitFor();
  await ru.locator('a[data-sidebar][href="/focus"]').click();
  await ru.getByText(/20 000|20 000/).first().waitFor();
  await ru.close();
  assert.deepEqual(issues, []);
  console.log('Live review, filters, stats, replays, EN/RU and two isolated visitors OK');
} finally {
  if (issues.length) console.error(issues);
  await browser.close();
}
