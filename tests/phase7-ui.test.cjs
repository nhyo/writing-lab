const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { saveTask } = require('../dist/services/tasks');
const { buildApp } = require('../dist/app');
const { join } = require('./fixtures/styles.cjs');

test('第七阶段界面 · 先看分析结果，再逐处核对，锁定的文字不改动', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/phase7-ui-'));
  const docs = new Documents(openStore(dir));
  const ids = [1, 2, 3].map((n) => docs.import({ title: '记录' + n, genre: '随笔', body: `第${n}次去的时候下着雨。然而，路上人很多。我们看了很久，才慢慢走回来。` }).id);
  saveTask(docs.db, { topic: '雨天', style: join(docs.db, '日常', ...ids) });
  docs.db.close();
  const app = buildApp(dir);
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const modal = page.getByRole('dialog');
  const body = page.locator('#draft-body');
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png') });
  };
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  const text = '但是天晴了,大家都出门。\n他说“好,走吧”，我就走了。\n关键,结论不能动。\n所以我们回家。\n她问“去哪里';
  await body.fill(text);
  await click('锁定所选');
  await page.getByText('先在正文中选中要锁定的文字').waitFor();
  const at = text.indexOf('关键');
  await body.evaluate((el, a) => el.setSelectionRange(a, a + 5), at);
  await click('锁定所选');
  await page.getByText('已锁定，正文中 1 处受保护').waitFor();

  await click('风格替换');
  await modal.getByText('找到 2 处可以替换').waitFor();
  await modal.getByText('有 1 处标记没有配对').waitFor();
  await modal.getByText('受保护，不改动 · 2 处').click();
  await shot('diagnosis-desktop');
  // 点位置回到正文并选中那一处。
  await modal.locator('.note.warn').getByRole('button', { name: '第 5 行' }).click();
  assert.equal(await modal.isVisible(), false);
  assert.equal(await body.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), '“');

  await click('风格替换');
  await modal.getByRole('button', { name: '开始逐处核对' }).click();
  await modal.getByText('第 1 行 · 还剩 2 处').waitFor();
  await modal.getByRole('button', { name: '替换', exact: true }).click();
  await modal.getByText('第 1 行 · 还剩 1 处').waitFor();
  await modal.getByRole('button', { name: '替换', exact: true }).click();
  await modal.getByText('已替换 2 处').first().waitFor();
  await click('关闭');
  const changed = text.replace('但是天晴了,', '然而，天晴了，');
  assert.equal(await body.inputValue(), changed);

  // 没有建议时说明检查了什么。
  await click('风格替换');
  await modal.getByText('没有需要替换的地方').waitFor();
  await modal.getByText(/检查了 \d+ 处写法/).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await shot('diagnosis-mobile');
  // 解除锁定后立即重新分析。
  await modal.getByRole('button', { name: '解除' }).click();
  await modal.getByText('找到 1 处可以替换').waitFor();
  await click('关闭');
  await shot('tools-mobile');
  assert.equal(await body.inputValue(), changed);
  assert.deepEqual(errors, []);
});
