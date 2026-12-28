const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { join } = require('./fixtures/styles.cjs');

test('S10 档案界面 · 证据、偏好、体裁预览、重启和窄屏回退', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/scene-test-'));
  const docs = new Documents(openStore(dir));
  const a = docs.import({
    title: '改造手记',
    genre: '技术随笔',
    body: '为什么要修改？我们反复检查记录。因为不够清楚，所以从第一步重新开始。\n经过测试能正常显示了。',
  });
  const b = docs.import({
    title: '原型记录',
    genre: '技术随笔',
    body: '从这个最简单的原型开始，我们反复检查记录，逐步验证设计。',
  });
  const c = docs.import({ title: '实验小结', genre: '课程报告', body: '分组得到三份实验数据。' });
  join(docs.db, '边做边写', a.id, b.id);
  join(docs.db, '客观简报', c.id);
  docs.db.close();
  let app = buildApp(dir);
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url() !== 'about:blank' && new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url());
  });
  page.on('dialog', (d) => d.accept());
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const see = (text) => page.getByText(text).first().waitFor();
  const fill = (key, text) => page.locator('#style-form [name=' + key + ']').fill(text);
  const shot = async (file) => {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    if (process.env.LAB_SCREENSHOTS)
      await page.screenshot({ path: path.join('private', file + '.png') });
  };
  const start = async () => {
    await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
    await click('写作风格');
    await page.selectOption('#style-profile', { label: '边做边写' });
    await see('2 篇样本');
  };
  await start();
  await shot('style-overview');
  await page.locator('.style-metrics button').first().click();
  await see('分子贡献');
  await click('定位原句');
  await page.locator('.piece.focus').waitFor();
  await click('关闭');
  await click('规则与反例');
  await click('支持 1');
  await see('支持 · 定位原句');
  await click('关闭');
  await click('确认规则');
  await see('已启用');
  await click('逐篇复核');
  await click('标注原句');
  await page.selectOption('[name=verdict]', 'support');
  await fill('reason', '人工复查');
  await click('保存标注');
  await see('第 3 版');
  await click('确认规则');
  await see('已启用');
  await click('我的偏好');
  await click('＋ 记录偏好');
  await fill('topic', '开头');
  await fill('advice', '先说明背景');
  await fill('reason', '个人选择');
  await click('保存偏好');
  await see('风格偏好 · 第 1 版');
  await click('试填本次要求');
  await fill('topic', '开头');
  await fill('advice', '先介绍实验');
  await click('查看优先顺序');
  await see('先介绍实验');
  await click('关闭');
  await click('保存快照');
  await see('对比与回退');
  await click('预览移除');
  await see('与原文全量重算一致');
  await click('关闭');
  await click('＋ 新建风格');
  await fill('name', '旅途见闻');
  await click('创建风格');
  await see('可手选参考');
  await click('参考其他风格');
  await click('客观简报 · 1 篇');
  await see('参考 · 客观简报');
  await click('关闭');
  await see('0 篇样本');
  await page.goto('about:blank');
  app.server.closeAllConnections();
  await app.close();
  app = buildApp(dir);
  await page.setViewportSize({ width: 375, height: 812 });
  await start();
  await shot('style-mobile');
  await click('来源与快照');
  await click('对比与回退');
  await see('跳过 0 篇');
  await shot('style-history');
  await click('回退到此组合');
  await see('已更新档案');
  await click('我的偏好');
  await click('风格偏好 · 第 1 版');
  await page.getByRole('dialog').getByText('个人选择').waitFor();
  await click('关闭');
  await click('撤销');
  await fill('reason', '改变决定');
  await click('确认撤销');
  await see('归纳 · 第 5 版');
  await click('规则与反例');
  await see('已启用');
  await shot('style-rule');
  assert.deepEqual(errors, []);
});
