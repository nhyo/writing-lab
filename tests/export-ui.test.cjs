const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { buildApp } = require('../dist/app');
const { join } = require('./fixtures/styles.cjs');

test('风格导出界面 · 确认建议、默认全选、复制与预览一致、来源变化后先核对', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/export-ui-'));
  const docs = new Documents(openStore(dir));
  const ids = [1, 2, 3, 4, 5].map((n) => docs.import({ title: '合成文章' + n, genre: '随笔', body: `为什么第${n}次还要核对？我们把记录重新看了一遍，又补上了缺少的部分。\n那天雨下得很大，我们在屋里等了很久。后来有人去开窗，风一下子吹进来，桌上的纸都乱了。谁还记得第${n}次的结果？` }).id);
  join(docs.db, '日常/随笔', ...ids);
  docs.db.close();
  const app = buildApp(dir);
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const origin = await app.listen({ port: 0, host: '127.0.0.1' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const outside = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => r.url().startsWith('http') && !r.url().startsWith(origin) && outside.push(r.url()));
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const text = page.locator('#export-text');
  const copied = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png'), fullPage: true });
  };
  await page.goto(origin);
  await click('写作风格');
  await click('导出风格');
  await page.getByText('还没有生效的写法').waitFor();
  assert.ok((await page.locator('[data-passage]').count()) >= 5);
  assert.equal(await page.locator('[data-passage]:not(:checked)').count(), 0);
  await shot('export-desktop');

  // 就地确认一条建议，写法立即进入提示词。
  await page.locator('[data-act=style-adopt]').first().click();
  await page.getByRole('heading', { name: '写法 · 1' }).waitFor();
  assert.match(await text.inputValue(), /写法参考\n- /);

  // 连续取消两段，预览只剩其余的段落。
  const boxes = page.locator('[data-passage]');
  const total = await boxes.count();
  await page.evaluate(() => [...document.querySelectorAll('[data-passage]')].slice(0, 2).forEach((x) => x.click()));
  await page.getByText(`已选 ${total - 2} / ${total} 段`).waitFor();
  const seen = await text.inputValue();
  assert.equal(seen.match(/^范例 \d+$/gm).length, total - 2);
  await click('复制润色提示词');
  await page.getByText('已复制润色提示词').waitFor();
  assert.equal(await copied(), seen);

  // 下载内容与风格档案的预览一致。
  const [file] = await Promise.all([page.waitForEvent('download'), click('下载风格档案')]);
  assert.equal(file.suggestedFilename(), '写作风格-日常_随笔.md');
  const saved = fs.readFileSync(await file.path(), 'utf8');
  assert.match(saved, /^# 写作风格/);
  assert.equal(saved, await text.inputValue());

  // 别处停用了一篇文章，旧预览不能再复制。
  const other = new Documents(openStore(dir));
  const left = await boxes.last().getAttribute('data-passage');
  const { document_id: gone } = other.db.prepare('SELECT document_id FROM document_versions WHERE id=?').get(left.split(':')[0]);
  other.change(gone, { revision: other.detail(gone).doc.revision, action: 'enable', enabled: false });
  other.db.close();
  await page.evaluate(() => navigator.clipboard.writeText('原来的剪贴板'));
  await click('复制润色提示词');
  await page.getByText('来源或写法已变化，预览已更新').waitFor();
  assert.equal(await copied(), '原来的剪贴板');
  assert.equal(await page.locator(`[data-passage="${left}"]`).count(), 0);
  await click('复制润色提示词');
  await page.getByText('已复制润色提示词').waitFor();
  assert.equal(await copied(), await text.inputValue());

  await click('全部取消');
  await page.getByText(/^已选 0 \//).waitFor();
  assert.doesNotMatch(await text.inputValue(), /范例/);
  await click('全部选中');
  await page.waitForFunction(() => !document.querySelector('[data-passage]:not(:checked)') && document.getElementById('export-text').value.includes('范例 1'));
  await page.setViewportSize({ width: 375, height: 812 });
  await shot('export-mobile');
  assert.deepEqual([errors, outside], [[], []]);
});
