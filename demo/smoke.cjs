// Optional browser test of both editions. Needs the demo at http://127.0.0.1:4318/ (npm run dev:demo),
// a local Chrome, and playwright-core, which is not a dependency of this project.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const root = process.env.DEMO_URL ?? 'http://127.0.0.1:4318/';
const han = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

async function edition(browser, lang) {
  let page;
  try {
    await visit(browser, lang, (p) => (page = p));
  } catch (e) {
    console.error(lang, 'failed with the page showing:', await page?.evaluate(() => document.getElementById('notice')?.textContent).catch(() => ''));
    throw e;
  }
}
async function visit(browser, lang, opened) {
  const zh = lang === 'zh';
  const step = (name) => console.log(`${lang} ${name}`);
  const context = await browser.newContext({ locale: zh ? 'zh-CN' : 'en-US', viewport: { width: 1280, height: 900 } });
  const errors = [], outside = [];
  context.on('request', (r) => {
    if (!r.url().startsWith(root) && !/^(data|blob):/.test(r.url())) outside.push(r.url());
  });
  const watch = (page) => {
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
    page.on('dialog', (d) => d.accept());
    return page;
  };
  const page = watch(await context.newPage());
  opened(page);
  const idle = () => page.waitForFunction(() => !busy);
  const act = async (name, value, scope = '') => {
    await page.click(`${scope}[data-act=${name}]${value === undefined ? '' : `[data-value="${value}"]`}`);
    await idle();
  };
  const nav = async (name) => {
    await page.click(`[data-nav=${name}]`);
    await idle();
  };
  const translated = async (where) => {
    if (zh) return;
    const left = await page.evaluate((source) => {
      const re = new RegExp(source);
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const found = [];
      while (walk.nextNode()) {
        const n = walk.currentNode;
        if (!n.parentElement.closest('script, style, #demo-language') && re.test(n.textContent)) found.push(n.textContent.trim());
      }
      for (const e of document.querySelectorAll('[placeholder], [title], [aria-label], textarea'))
        for (const v of [e.placeholder, e.title, e.ariaLabel, e.value]) if (v && re.test(v)) found.push(v.slice(0, 200));
      return found;
    }, han.source);
    assert.deepEqual(left, [], where);
  };

  // The first visit follows the browser's language and offers the tour.
  await page.goto(root);
  await page.waitForSelector('.driver-popover');
  assert.equal(new URL(page.url()).pathname, zh ? '/' : '/en/');
  const at = (n) => page.waitForFunction((n) => document.querySelector('.driver-popover-progress-text')?.textContent.startsWith(n + ' /'), n);
  const last = Number((await page.textContent('.driver-popover-progress-text')).split('/')[1]);
  const entered = [];
  for (let n = 1; n < last; n++) {
    await at(n);
    if ([7, 11, 12, 13, 15, 16, 17, 20, 21].includes(n)) {
      await page.click('.driver-popover-prev-btn');
      await at(n - 1);
      await page.click('.driver-popover-next-btn');
      await at(n);
    }
    await translated('tour ' + n);
    // Where a page's button is highlighted, it can be clicked itself.
    const button = page.locator('[data-nav].driver-active-element');
    if (await button.count()) {
      const name = await button.getAttribute('data-nav');
      assert.equal(await button.getAttribute('aria-current'), 'false', name);
      await button.click();
      await at(n + 1);
      assert.equal(await page.locator(`[data-nav=${name}]`).getAttribute('aria-current'), 'true', name);
      entered.push(name);
    } else await page.click('.driver-popover-next-btn');
  }
  assert.deepEqual(entered, ['writing', 'library', 'profiles', 'materials']);
  await at(last);
  await translated('tour ' + last);
  await page.click('.driver-popover-next-btn');
  await page.waitForSelector('.driver-popover', { state: 'detached' });
  step('tour');

  // The merge made during the tour is still there after a reload, and in a second tab.
  await page.reload();
  await page.waitForSelector('#app article');
  assert.equal(await page.locator('.driver-popover').count(), 0);
  await nav('writing');
  const draft = () => page.inputValue('#draft-body');
  const cliche = zh ? '总而言之' : 'In conclusion';
  assert.ok(!(await draft()).includes(cliche));
  await page.fill('#draft-body', (await draft()) + (zh ? '\n\n我把伞挂在椅背上。' : '\n\nI hung my umbrella on the chair.'));
  await act('write-save');
  const other = watch(await context.newPage());
  await other.goto(page.url());
  await other.click('[data-nav=writing]');
  await other.waitForSelector('#draft-body');
  assert.equal(await other.inputValue('#draft-body'), await draft());
  await other.close();
  step('kept after reload');

  // Polish a whole draft, then continue at its end.
  const texts = await page.evaluate(() => DemoContent.polish.concat(DemoContent.trims).map(([a]) => a));
  for (const whole of [true, false]) {
    if (whole)
      for (const { value } of await page.$$eval('#writing-task option', (l) => l.map(({ value }) => ({ value })))) {
        await page.selectOption('#writing-task', value);
        await idle();
        const body = await draft();
        if (texts.some((t) => body.includes(t))) break;
      }
    await page.evaluate((whole) => {
      const el = document.getElementById('draft-body');
      el.focus();
      el.setSelectionRange(whole ? 0 : el.value.length, el.value.length);
    }, whole);
    const before = await draft();
    await act('write-assist');
    await page.waitForSelector('.demo-note');
    await translated('assist');
    await page.check('#permit-once');
    await act('write-send');
    await page.waitForSelector('#accept-merge');
    await translated('assist result');
    await page.locator('.accept-patch').last().check();
    await page.click('#accept-merge');
    await idle();
    await page.waitForSelector('#draft-body');
    assert.notEqual(await draft(), before);
  }
  step('polish and continue');

  // Rules and facts from articles.
  for (const mode of ['rules', 'facts']) {
    await act('write-tab', 'sources');
    await act('write-mode', mode);
    if (mode === 'rules') {
      const picker = page.locator('#app select:not(#writing-task)').first();
      await picker.selectOption({ index: 1 });
      await idle();
    }
    await act('write-pick-some');
    await act('write-preview');
    await page.waitForSelector('.demo-note');
    await page.check('#permit-once');
    await act('write-send');
    await page.waitForFunction(() => !modal.open);
    await idle();
    await translated('extract ' + mode);
    await nav('writing');
  }
  step('extraction');

  // The styles, with the import of a distilled result.
  await nav('profiles');
  const tabs = page.locator('.style-tabs button');
  for (let i = 0; i < (await tabs.count()); i++) {
    await tabs.nth(i).click();
    await idle();
    await page.evaluate(() => document.querySelectorAll('#app details').forEach((d) => (d.open = true)));
    await translated('style tab ' + i);
    if (await page.locator('#study-reply').count()) {
      await page.click('#demo-fill');
      await act('style-check');
      await page.waitForFunction(() => document.getElementById('study-result').textContent.trim());
      await translated('distilled');
      step('distilled: ' + (await page.locator('#study-result').innerText()).split('\n')[0]);
    }
  }
  await tabs.nth(2).click();
  await idle();
  const waiting = await page.locator('[data-act=style-confirm]').count();
  assert.ok(waiting);
  await page.locator('[data-act=style-confirm]').first().click();
  await idle();
  // A rule no other article supports yet asks once more.
  if (await page.evaluate(() => modal.open)) {
    await translated('confirm');
    await page.locator('#panel .actions button').nth(1).click();
    await idle();
  }
  await page.waitForFunction((n) => document.querySelectorAll('[data-act=style-confirm]').length === n, waiting - 1);
  step('styles');

  // A new article, found again by search.
  await nav('library');
  await act('new');
  await page.fill('#article [name=title]', 'Smoke test');
  await page.fill('#article [name=body]', zh ? '今天测试一下。写三句话。保存以后应该能搜到。' : 'A short test today. It has three sentences. It should turn up in the search.');
  await page.click('#article .primary');
  await page.waitForFunction(() => document.querySelectorAll('#app article').length === 18);
  await translated('library');
  for (const name of ['materials', 'legacy']) {
    await nav(name);
    await translated(name);
  }
  step('library');

  // Nothing is wider than a phone.
  await page.setViewportSize({ width: 375, height: 812 });
  for (const name of ['library', 'writing', 'profiles', 'materials']) {
    await nav(name);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `${name} is ${wide}px too wide`);
  }
  step('phone');

  // Reset, then change language.
  await page.click('#demo-menu summary');
  await translated('menu');
  await page.click('#demo-reset');
  await page.waitForFunction(() => document.querySelectorAll('#app article').length === 17);
  await nav('writing');
  assert.ok((await draft()).includes(cliche));
  await page.click('#demo-language');
  await page.waitForSelector('#app article');
  assert.equal(new URL(page.url()).pathname, zh ? '/en/' : '/');
  step('reset and language');

  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const results = await Promise.allSettled(['zh', 'en'].map((lang) => edition(browser, lang)));
    for (const r of results) if (r.reason) console.error(r.reason);
    if (results.some((r) => r.reason)) process.exitCode = 1;
    else console.log('ok');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
