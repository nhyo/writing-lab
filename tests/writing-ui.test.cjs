const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Materials } = require('../dist/services/materials');
const { styleView, styleChange } = require('../dist/services/style');

test('G00–10 Chrome 录入与复测、模型授权、两稿对照和窄屏', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/writing-ui-'));
  const docs = new Documents(openStore(dir));
  docs.import({ title: '校园寻路', genre: '技术随笔', body: '校园地图如何规划路线？先核对楼层。' });
  docs.import({ title: '模型初稿', origin: 'ai', body: '这是测试使用的外部稿件。' });
  new Materials(docs).save({ statement: '校园地图完成了三组实验。', verification: 'verified' });
  const profile = docs.db.prepare('SELECT id FROM style_profiles').get().id;
  styleChange(docs.db, {
    profile,
    action: 'status',
    rule: profile,
    status: 'confirmed',
    token: styleView(docs.db, { profile }).token,
  });
  docs.db.close();
  const sent = [];
  const app = buildApp(dir, {
    configured: true,
    name: '本机测试替身',
    model: 'fixture',
    async complete(req) {
      sent.push(req);
      return {
        content: '校园地图如何规划路线？进行了五组实验。' + sent.length,
        model: 'fixture',
        usage: { input: 128, output: 50 },
      };
    },
  });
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url());
  });
  page.on('dialog', (d) => d.accept());
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const see = (text) => page.getByText(text).first().waitFor();
  const modal = page.locator('dialog');
  const field = (name) => modal.locator('[name=' + name + ']');
  const shot = async (file) => {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    if (process.env.LAB_SCREENSHOTS) {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.getElementById('notice').textContent = '';
      });
      await page.screenshot({ path: path.join('private', file + '.png') });
    }
  };
  try {
    await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
    await click('检测基线');
    await see('0 / 2');
    await page
      .locator('.check-list article')
      .filter({ hasText: '校园寻路' })
      .getByRole('button', { name: '分组', exact: true })
      .click();
    await field('cohort').selectOption('original');
    await field('batch').fill('春季试点');
    await click('保存分组');
    await page.locator('.check-list').getByText('独立原稿').waitFor();
    const log = async (score) => {
      await page
        .locator('.check-list article')
        .filter({ hasText: '校园寻路' })
        .getByText('录入结果')
        .click();
      await field('label').selectOption('Human');
      await field('confidence').fill(score);
      await field('toolVersion').fill(score === '0' ? 'v1' : 'v2');
      await field('mode').fill('测试');
      await field('note').fill('<b>合成测试</b>');
      await click('保存检测记录');
      await modal.waitFor({ state: 'hidden' });
    };
    await log('0');
    await see('1 / 2');
    await log('88.2');
    await see('历史 · 2');
    await shot('check-coverage');
    await page.selectOption('[name=environment]', { label: 'v1 / 测试' });
    await page.locator('.check-list').getByText('0%', { exact: false }).waitFor();
    await page.selectOption('[name=environment]', '');
    await click('历史 · 2');
    await modal.getByText('<b>合成测试</b>').first().waitFor();
    await click('移除记录');
    await see('历史 · 1');
    assert.equal(
      (await page.locator('.check-list').getByText('0%', { exact: false }).count()) > 0,
      true,
    );
    await page.selectOption('.check-tools [name=batch]', { label: '春季试点' });
    await see('1 / 1');
    await click('写作台');
    await click('＋ 新建任务');
    await field('topic').fill('校园地图开发手记');
    await field('outline').fill('先介绍寻路需求。\n再说明验证过程。');
    await field('assistance').selectOption('both');
    await click('保存任务');
    await see('核对发送内容');
    await shot('writing-workbench');
    await click('核对发送内容');
    await see('实际请求正文');
    await click('取消外发');
    assert.equal(sent.length, 0);
    for (let i = 0; i < 2; i++) {
      if (i) {
        await click('来源与预览');
        await page.locator('[data-kind=advice]').uncheck();
      }
      await click('核对发送内容');
      await modal.getByText('实际请求正文').waitFor();
      await click('确认并发送一次');
      await see('请先核对请求');
      assert.equal(sent.length, i);
      await page.check('#permit-once');
      await click('确认并发送一次');
      await page.getByRole('button', { name: '核对成稿' }).nth(i).waitFor();
      assert.equal(sent.length, i + 1);
    }
    assert.equal(JSON.stringify(sent).includes('合成测试'), false);
    await click('核对成稿');
    await see('与范例重合');
    await see('请核对 五组');
    await click('关闭');
    await click('同题对照');
    await click('并排查看');
    await see('任务、模型设置、事实和范例一致');
    await shot('writing-compare');
    await click('导入成稿');
    await field('body').fill('离线手动另存的外部稿件。');
    await click('保存历史稿');
    await see('外部稿件');
    assert.equal(sent.length, 2);
    await page.setViewportSize({ width: 375, height: 812 });
    await click('来源与预览');
    await see('核对发送内容');
    await shot('writing-mobile');
    await click('检测基线');
    await see('检测覆盖');
    await page.selectOption('.check-tools [name=batch]', '');
    await see('1 / 5');
    await shot('check-mobile');
    await page.setViewportSize({ width: 320, height: 850 });
    await shot('check-narrow');
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(errors, (await page.locator('body').innerText()).slice(-750));
    throw e;
  }
});
