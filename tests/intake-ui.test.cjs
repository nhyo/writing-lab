const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { saveTask } = require('../dist/services/tasks');
const { join } = require('./fixtures/styles.cjs');

test('H08 模型提取界面 · 留出提示、结果条数、检验后启用和窄屏', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/intake-ui-'));
  const docs = new Documents(openStore(dir));
  const ids = [1, 2, 3, 4, 5].map((n) => docs.import({ title: '合成文章' + n, genre: '随笔', body: `第${n}次整理时雨已经停了。大家把记录重新看了一遍。谁还记得第${n}次的结果？` }).id);
  const profile = join(docs.db, '边做边写', ...ids);
  saveTask(docs.db, { topic: '合成任务', assistance: 'both', style: profile });
  docs.db.close();
  const app = buildApp(dir, {
    configured: true,
    name: '测试替身',
    model: 'fixture',
    async complete(req) {
      const evidence = (re) => JSON.parse(req.messages[1].content).filter((x) => re.test(x.text)).map((x) => ({ slot: x.slot, quote: x.text, verdict: 'support' }));
      const plain = { topic: '结构', statement: '先叙述经过，再说明原因', advice: '先写经过', evidence: evidence(/整理时/) };
      const items = [plain, { ...plain, statement: '经常先叙述经过，再说明原因' }, { topic: '收束', statement: '最后发问', advice: '问读者', habit: 'closeQuestion:high', evidence: evidence(/记得/) }];
      return { content: JSON.stringify({ items }), model: 'fixture', usage: null };
    },
  });
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(async () => {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png') });
  };
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  await click('来源与预览');
  await click('提取规则');
  await page.getByText('推荐　选 4 篇，留 1 篇检验').waitFor();
  await page.locator('.source-article summary').first().click();
  for (const text of ['第1次整理时雨已经停了。', '谁还记得第1次的结果？']) await page.getByLabel(text).check();
  await click('核对发送内容');
  await page.check('#permit-once');
  await click('确认并发送一次');
  await page.getByText('已提取 2 条候选。未保存　与已有规则重复 1 条').first().waitFor();
  await click('写作风格');
  await click('规则与反例');
  const card = (name) => page.locator('[data-rule]').filter({ has: page.getByRole('heading', { name }) });
  await card('末句是提问').getByText('未参与提取的文章　4 支持 · 0 反例 · 0 待核对').waitFor();
  await card('先叙述经过').getByText('0 支持 · 0 反例 · 4 待核对').waitFor();
  await card('先叙述经过').getByRole('button', { name: '确认规则' }).click();
  await page.getByText('另有 4 篇没有参与提取').waitFor();
  await shot('intake-ask');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('intake-narrow');
  await page.setViewportSize({ width: 1280, height: 900 });
  await click('逐篇核对');
  await page.getByText('参与提取', { exact: true }).waitFor();
  assert.equal(await page.getByText('用于检验', { exact: true }).count(), 4);
  await click('关闭');
  await card('先叙述经过').getByRole('button', { name: '确认规则' }).click();
  await click('仍然启用');
  await card('先叙述经过').getByText('已启用', { exact: true }).waitFor();
  await card('先叙述经过').scrollIntoViewIfNeeded();
  await shot('intake-card');
  assert.deepEqual(errors, []);
});
