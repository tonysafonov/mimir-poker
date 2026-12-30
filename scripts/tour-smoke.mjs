/** Check the recorded landing tour offline after build:landing. --stills requires ImageMagick. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../frontend/dist-landing/', import.meta.url));
const output = fileURLToPath(new URL('../frontend/landing/public/demo/', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const lang of ['en', 'ru']) {
    const page = await browser.newPage({ locale: lang, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async r => {
      const url = new URL(r.request().url());
      if (url.origin !== 'https://demo.invalid') return r.abort();
      if (url.pathname === '/') {
        return r.fulfill({ contentType: 'text/html', body:
          '<body style="margin:0"><iframe style="border:0;width:100%;height:100%"></iframe></body>' });
      }
      const file = resolve(root, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(root)) return r.abort();
      await r.fulfill({ path: file });
    });
    page.setDefaultTimeout(15000);
    // Check the self-contained landing first, then the full tracker demo below.
    await page.goto('https://demo.invalid/' + (lang === 'ru' ? 'ru.html' : 'index.html'));
    const tour = page.locator('#tour');
    const stats = page.locator('#parity');
    const choice = tour.getByRole('button', { name: /^(Fold|Фолд)$/ });
    const embedded = tour.frameLocator('iframe');
    await embedded.getByRole('heading', { name: /^(Sessions|Сессии)$/ }).first().waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'Loading Review must not skip the hero');
    await tour.scrollIntoViewIfNeeded();
    assert.equal(await tour.locator('.demo-switch').count(), 0);
    await embedded.locator('a[data-sidebar][href="/explore/stats"]').click();
    await embedded.getByRole('button', { name: /831 (of|из) 7[, ]379/ }).waitFor();
    const sample = stats.locator('a[href="#tour"]').first();
    await sample.click();
    await tour.getByRole('button', { name: /Jump to the river|Перейти к риверу/ }).click();
    await choice.click();
    await tour.getByText(/Your choice|Твой выбор/).waitFor();
    await tour.getByRole('button', { name: /Next hand|Следующая раздача/ }).click();
    await tour.getByText(/2\/6/).waitFor();
    await tour.getByRole('button', { name: /Back to the tracker|Вернуться в трекер/ }).click();
    await embedded.getByRole('button', { name: /831 (of|из) 7[, ]379/ }).waitFor();
    await stats.getByRole('button', { name: 'PFR' }).click();
    await stats.getByText('21.4%', { exact: true }).waitFor();
    assert.match(await stats.getByRole('link', { name: /PFR/ }).getAttribute('href'), /stats\/pfr$/);
    await sample.click();
    await tour.getByText(/What counted|Что попало в стат/).waitFor();
    await tour.getByRole('button', { name: /Jump to the river|Перейти к риверу/ }).click();
    await choice.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    // The table rescales in ResizeObserver after the desktop-to-phone switch.
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    await tour.getByRole('button', { name: /^(Raise|Рейз)$/ }).click();
    await tour.getByText(/Your choice|Твой выбор/).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('https://demo.invalid/');
    await page.evaluate(() => {
      window.misses = [];
      window.addEventListener('message', e => {
        if (e.data?.type === 'mimir-demo:miss') window.misses.push(e.data.path);
      });
    });
    const frame = page.frameLocator('iframe');
    const main = frame.locator('main');
    async function open(screen) {
      const url = '/demo.html?screen=' + encodeURIComponent(screen) + '&lang=' + lang;
      const ready = page.waitForEvent('framenavigated', { predicate: f => f.url().endsWith(url) });
      await page.locator('iframe').evaluate((el, href) => { el.src = href; }, url);
      await ready;
      await main.waitFor();
      const content = page.frames().find(f => f.url().endsWith(url));
      await content.waitForLoadState('networkidle');
      await content.evaluate(() => document.fonts.ready);
    }
    for (const [name, screen] of Object.entries({ home: '/home', stats: '/explore/stats', spots: '/explore/spots', review: '/review' })) {
      console.log(lang, name);
      await open(screen);
      if (process.argv.includes('--stills')) {
        const png = await page.screenshot({ animations: 'disabled' });
        execFileSync('magick', ['png:-', '-strip', '-quality', '92', resolve(output, name + (lang === 'ru' ? '-ru' : '') + '.webp')], { input: png });
      }
      if (name === 'stats') {
        await main.getByRole('button', { name: /831 (of|из) 7[, ]379/ }).click();
        await main.getByRole('tab', { name: /^(Hands|Раздачи)$/ }).click();
        await main.getByRole('tabpanel', { name: /^(Hands|Раздачи)$/ }).waitFor();
      } else if (name === 'home') {
        await main.getByRole('button', { name: /^(Biggest pot|Самый большой банк)/ }).first().click();
        await frame.getByRole('dialog').first().waitFor();
      } else if (name === 'review') {
        const session = main.locator('[data-session-id]').nth(1);
        await session.click();
        await main.locator('[data-session-id][aria-current=true]').nth(0).waitFor();
      } else {
        await main.getByRole('option').first().click();
        await main.getByRole('listbox').nth(1).waitFor();
      }
      await page.frames()[1].waitForLoadState('networkidle');
      assert.deepEqual(await page.evaluate(() => window.misses), [], 'Unrecorded tour request');
    }
    for (const screen of ['/focus', '/training/practice', '/configuration#connections']) {
      await open(screen);
      await main.getByRole('heading', { name: /Available in the desktop app|Доступно в приложении/ }).waitFor();
      await main.getByRole('button', { name: /Return to the demo|Вернуться в демо/ }).click();
      await main.getByRole('button', { name: /^(Biggest pot|Самый большой банк)/ }).first().waitFor();
    }
    assert.deepEqual(await page.evaluate(() => window.misses), []);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
