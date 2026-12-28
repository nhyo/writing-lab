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

test('F07 在风格页加入、移出文章和改体裁，改名、归档与恢复', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/style-members-'));
  const docs = new Documents(openStore(dir));
  const a = docs.import({ title: '雨夜', body: '为什么停下来？雨一直下。', genre: '散文随笔' });
  docs.import({ title: '相机', body: '先取出电池。再测电压。', genre: '技术笔记' });
  const off = docs.import({ title: '停用稿', body: '这一篇暂时停用。' });
  docs.change(off.id, { action: 'enable', enabled: false, revision: 1 });
  join(docs.db, '短句', a.id, off.id);
  join(docs.db, '另一个', a.id);
  docs.db.close();
  const app = buildApp(dir);
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const see = (text) => page.getByText(text).first().waitFor();
  const member = (name) => page.locator('[data-member]', { hasText: name });
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作风格');
  await page.selectOption('#style-profile', { label: '短句' });
  await see('1 篇样本');
  await click('来源与快照');
  await member('停用稿').getByText('文章已禁用').waitFor();
  await click('＋ 加入文章');
  assert.equal(await page.locator('#add-members [type=checkbox]').count(), 1);
  await page.fill('#add-query', '没有');
  assert.equal(await page.locator('#add-members label:visible').count(), 0);
  await page.fill('#add-query', '技术');
  await page.locator('#add-members [type=checkbox]').check();
  await see('已选 1 篇');
  await click('加入所选文章');
  await see('2 篇样本');
  await member('相机').locator('select').selectOption({ label: '项目总结' });
  await see('《相机》已改为「项目总结」');
  assert.equal(await page.locator('[data-member]').count(), 3);
  await member('雨夜').getByRole('button', { name: '移出风格' }).click();
  await see('已移出 1 项');
  await see('1 篇样本');
  await page.selectOption('#style-profile', { label: '另一个' });
  await member('雨夜').waitFor();
  await page.selectOption('#style-profile', { label: '短句' });
  await click('撤销');
  await see('2 篇样本');
  if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', 'style-members.png') });
  await click('管理风格');
  await page.fill('#style-manage [name=name]', '短句与留白');
  await page.fill('#style-manage [name=note]', '适合随笔');
  await click('保存');
  await see('适合随笔');
  await click('管理风格');
  await click('归档…');
  await see('3 篇文章的归属');
  await click('确认归档');
  await see('已归档 1');
  assert.equal(await page.locator('#style-profile option', { hasText: '短句与留白' }).count(), 0);
  await click('已归档 1');
  await click('恢复');
  await see('已恢复「短句与留白」');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
});
