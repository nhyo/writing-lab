const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { buildApp } = require('../dist/app');
const { join } = require('./fixtures/styles.cjs');

test('提炼风格界面 · 复制全文、核对返回结果、导入确认后出现在润色提示词中', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/distill-ui-'));
  const docs = new Documents(openStore(dir));
  const ids = [1, 2, 3].map((n) => docs.import({ title: '合成文章' + n, genre: '随笔', body: `第${n}天早上我去看河，水比昨天高了一点。\n我站了一会儿，想起第${n}次忘了带伞，就往回走。\n后来第${n}扇门还是没有关上。` }).id);
  ids.push(docs.import({ title: '合成日记', genre: '日记', body: '今天只写了一行字，然后就睡了。' }).id);
  join(docs.db, '日常', ...ids);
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
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png'), fullPage: true });
  };
  await page.goto(origin);
  await click('写作风格');
  await click('提炼风格');
  await page.getByText(/^已选 4 \/ 4 篇/).waitFor();
  // 筛选同时限定列表、文档和批量勾选，其他体裁的勾选不受影响。
  const genre = page.getByLabel('按体裁筛选');
  await page.locator('#study-reply').fill('先粘贴的内容');
  await genre.selectOption({ label: '日记 · 1 篇' });
  await page.getByText(/^已选 1 \/ 1 篇/).waitFor();
  assert.equal(await page.locator('#study-reply').inputValue(), '先粘贴的内容');
  await click('全部取消');
  await page.getByText(/^已选 0 \/ 1 篇/).waitFor();
  await genre.selectOption({ label: '全部体裁 · 4 篇' });
  await page.getByText(/^已选 3 \/ 4 篇/).waitFor();
  await genre.selectOption({ label: '随笔 · 3 篇' });
  await page.getByText(/^已选 3 \/ 3 篇/).waitFor();
  await page.locator('[data-study]').nth(2).uncheck();
  await page.getByText(/^已选 2 \/ 3 篇/).waitFor();
  await click('复制文档');
  await page.getByText('已复制', { exact: true }).waitFor();
  const text = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  assert.equal(text, await page.locator('#study-text').inputValue());
  assert.ok(text.includes('第1天早上') && !text.includes('合成文章') && !text.includes('只写了一行字'));
  const [file] = await Promise.all([page.waitForEvent('download'), click('下载 Markdown')]);
  assert.equal(file.suggestedFilename(), '提炼风格-日常.md');
  assert.equal(fs.readFileSync(await file.path(), 'utf8'), text);

  const field = page.locator('#study-reply');
  await field.fill('不是结果');
  await click('核对');
  await page.getByText('没有找到可以读取的 JSON').waitFor();
  assert.equal(await field.inputValue(), '不是结果');

  const end = (n) => `后来第${n}扇门还是没有关上。`;
  const items = [
    { topic: '结尾', statement: '用没做完的动作收住全篇', advice: '停在动作上，不补感想', support: [end(1), end(2), '编出来的一句话。'], counter: [] },
    { topic: '停顿', statement: '走神时另起一段', advice: '让动作打断思路', support: ['我站了一会儿，想起第1次忘了带伞，就往回走。'], counter: [] },
    { topic: '景物', statement: '爱写海边日出', advice: '多写海', support: ['太阳从海面上升起来。'], counter: [] },
  ];
  const reply = path.join(dir, 'reply.md');
  fs.writeFileSync(reply, '结果如下\n```json\n' + JSON.stringify({ items }) + '\n```');
  await page.locator('#study-file').setInputFiles(reply);
  await page.getByText('已选 2 / 2 条').waitFor();
  await page.getByText('2 篇支持 · 1 处引用没有找到，已忽略').waitFor();
  await page.getByText('不能导入 · 1 条').click();
  await page.getByText('引用的原句在文章中找不到').waitFor();
  await shot('distill-desktop');
  await page.setViewportSize({ width: 375, height: 812 });
  await shot('distill-mobile');
  await page.setViewportSize({ width: 1280, height: 900 });

  // 查看原句后回来，粘贴的内容与勾选都还在。
  await page.getByText('查看原句').first().click();
  await page.getByRole('button', { name: '《合成文章1》' }).first().click();
  await page.locator('.piece.focus').waitFor();
  await click('关闭');
  await page.getByText('已选 2 / 2 条').waitFor();
  await click('导入并确认');
  await page.getByText('已导入 2 条，确认 1 条。1 条待你确认').waitFor();
  await page.getByRole('heading', { name: '写法 · 1' }).waitFor();
  assert.match(await page.locator('#export-text').inputValue(), /- 结尾：停在动作上，不补感想/);
  await page.locator('[data-act=style-confirm]').first().click();
  await page.getByRole('heading', { name: '写法 · 2' }).waitFor();
  assert.match(await page.locator('#export-text').inputValue(), /- 停顿：让动作打断思路/);
  await click('提炼风格');
  assert.equal(await field.inputValue(), '');
  assert.deepEqual([errors, outside], [[], []]);
});
