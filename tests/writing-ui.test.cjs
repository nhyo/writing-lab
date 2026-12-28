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

test('大编辑区 · 只发送选区、红绿审阅、部分合并和撤销、光标续写', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/merge-ui-'));
  const requests = [];
  const app = buildApp(dir, {
    configured: true,
    name: '测试替身',
    model: 'fixture',
    async complete(req) {
      requests.push(req);
      return {
        content:
          requests.length === 1 ? '我推开了窗。街角的路灯还亮着。\n天慢慢亮了。' : '风吹了进来。',
        model: 'fixture',
        usage: null,
      };
    },
  });
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const p = await browser.newPage({ viewport: { width: 1280, height: 920 } });
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
  const body = p.locator('#draft-body');
  const send = async () => {
    await click('AI 辅写');
    await p.check('#permit-once');
    await click('确认并发送一次');
    await p.locator('#accept-merge').waitFor();
    assert.equal(await p.locator('#accept-merge').isDisabled(), true);
  };
  await p.goto(await app.listen({ host: '127.0.0.1', port: 0 }));
  await click('写作台');
  await click('＋ 新建草稿');
  await p.getByLabel('草稿标题').fill('天亮之前');
  await p.locator('#task-form [name=assistance]').selectOption('draft');
  const selected = '我打开了窗。街角的路灯还亮着。\n天渐渐亮了。';
  const original = '清早。\n' + selected + '\n这是我亲手改过的结尾。';
  await body.fill(original);
  await body.evaluate((e, n) => e.setSelectionRange(4, 4 + n), selected.length);
  await send();
  assert.doesNotMatch(JSON.stringify(requests[0]), /清早|结尾/);
  assert.equal(await p.locator('.patch').count(), 2);
  assert.deepEqual(await p.locator('.patch del').allTextContents(), ['打', '渐渐']);
  assert.deepEqual(await p.locator('.patch ins').allTextContents(), ['推', '慢慢']);
  await p.locator('.accept-patch').first().check();
  const partial = original.replace('打开', '推开');
  assert.equal(await p.locator('#merged-preview').textContent(), partial);
  if (process.env.LAB_SCREENSHOTS) await p.screenshot({ path: 'private/merge-preview.png' });
  await click('合并所选改动');
  assert.equal(await body.inputValue(), partial);
  await p.reload();
  await click('写作台');
  await click('合并记录');
  await click('撤销这次合并');
  await p.waitForFunction((v) => document.getElementById('draft-body')?.value === v, original);
  await body.evaluate((e) => e.setSelectionRange(4, 4));
  await send();
  assert.doesNotMatch(JSON.stringify(requests[1]), /结尾|街角/);
  assert.equal(await p.locator('.patch del').count(), 0);
  await p.setViewportSize({ width: 375, height: 812 });
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 375);
  await p.locator('.accept-patch').check();
  await click('合并所选改动');
  assert.equal(await body.inputValue(), original.slice(0, 4) + '风吹了进来。' + original.slice(4));
  assert.deepEqual(errors, []);
});

test('手写草稿 · 离开前保存，失败保留输入，跨标签页冲突可导出', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/draft-ui-'));
  const app = buildApp(dir);
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  async function open() {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 } });
    page.setDefaultTimeout(5000);
    await page.goto(url);
    await page.getByRole('button', { name: '写作台', exact: true }).click();
    await page.locator('#draft-body').waitFor();
    return page;
  }
  const a = await open();
  const body = a.locator('#draft-body');
  assert.equal(await a.locator('.draft-settings').isVisible(), false);
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth), 320);
  await a.route(
    '**/api/writing/drafts',
    (r) =>
      r.fulfill({
        status: 400,
        json: { error: '模拟写入失败' },
      }),
    { times: 1 },
  );
  await body.fill('第一行');
  await a.getByText('我的文章', { exact: true }).click();
  await a.locator('#draft-status.save-error').waitFor();
  assert.equal(await body.inputValue(), '第一行');
  await a.getByText('我的文章', { exact: true }).click();
  await body.waitFor({ state: 'hidden' });
  await a.getByText('写作台', { exact: true }).click();
  assert.equal(await body.inputValue(), '第一行');
  const b = await open();
  await body.fill('甲页面先保存');
  await body.press('Control+s');
  await a.locator('#draft-status').getByText('已保存到本机').waitFor();
  await b.locator('#draft-body').fill('乙页面另有内容');
  await b.getByText('保存草稿', { exact: true }).click();
  await b.locator('#draft-status.save-error').waitFor();
  const downloading = b.waitForEvent('download');
  await b.getByText('导出 TXT').click();
  const download = await downloading;
  assert.equal(fs.readFileSync(await download.path(), 'utf8'), '乙页面另有内容');
  await a.reload();
  await a.getByText('写作台', { exact: true }).click();
  assert.equal(await body.inputValue(), '甲页面先保存');
});

test('提取规则 · 无同体裁样本时先选体裁，保存后原地显示该体裁原句', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/genre-ui-'));
  const docs = new Documents(openStore(dir));
  docs.import({ title: '笔记', genre: '待分类', body: '我先看了记录。再核对时间。' });
  docs.import({ title: '实验', genre: '课程报告', body: '这次实验只测速度。' });
  docs.import({ title: '译稿', genre: '翻译练习', origin: 'translated', body: '不参与风格。' });
  docs.db.close();
  const app = buildApp(dir);
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(5000);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const genre = page.locator('input[name=genre]');
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  await click('＋ 新建草稿');
  await page.locator('#task-form input[name=topic]').fill('记录与核对');
  assert.equal(await genre.inputValue(), '技术随笔');
  assert.equal(await page.locator('#writing-genres option').count(), 2);
  await click('来源与预览');
  await click('提取规则');
  const empty = page.getByText('「技术随笔」暂无可提取的原句');
  await empty.waitFor();
  assert.equal(await page.locator('[data-act=write-genre]').count(), 2);
  assert.equal(await page.locator('[data-act=write-preview]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await click('课程报告 · 1 篇 · 1 句');
  assert.equal(await genre.inputValue(), '课程报告');
  await click('关闭');
  await empty.waitFor();
  await click('待分类 · 1 篇 · 2 句');
  assert.equal(await genre.inputValue(), '待分类');
  await click('保存体裁');
  await page.getByText('原句 · 2').waitFor();
  assert.equal(await page.locator('[name=writing-source]:checked').count(), 0);
  assert.equal(await page.getByText('这次实验只测速度。').count(), 0);
  await page.getByText('我先看了记录。').waitFor();
  await page.getByText('仅本机，不调用模型').waitFor();
});

test('Chrome 本机自检与撤回、模型授权、两稿对照和窄屏', async (t) => {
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
  const app = buildApp(
    dir,
    {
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
    },
    async (body) => ({ model: 'fixture', tokens: 12, scores: [body.includes('前稿') ? 0.1 : 0.8] }),
  );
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
    await click('模型初稿');
    await click('开始自检');
    await see('Human 得分 80.0');
    await shot('local-review');
    await click('清除结果');
    await modal.getByText('开始自检').waitFor();
    await click('编辑文章');
    await field('body').fill('前稿写了这句。大家都去上课了。');
    await click('保存文章');
    await click('模型初稿');
    await click('开始自检');
    await see('Human 得分 10.0');
    await click('登记外检结果');
    await field('gptzero').selectOption('AI');
    await click('保存外检结果');
    await modal.getByRole('button', { name: '修改外检结果' }).waitFor();
    await click('编辑文章');
    await field('body').fill('大家都去上课了。门口空了。');
    await click('保存文章');
    await click('模型初稿');
    await click('开始自检');
    await see('Human 得分 80.0');
    await see('需 GPTZero 全文 Human');
    await click('登记外检结果');
    await field('gptzero').selectOption('Human');
    await shot('report-desktop');
    await click('保存外检结果');
    await see('GPTZero AI → GPTZero Human · 前稿独有 1 句，后稿独有 1 句');
    await modal.locator('.revision-diff').getByText('门口空了。').waitFor();
    await shot('human-diff');
    await click('清除结果');
    await modal.getByText('开始自检').waitFor();
    await click('关闭');
    await click('写作台');
    await click('＋ 新建草稿');
    const draft = page.getByLabel('草稿正文');
    assert.equal(await draft.evaluate((el) => document.activeElement === el), true);
    const text = '\n这是私有草稿，从这里开始。\n\n不参与自动外发。  ';
    await draft.fill(text);
    await page.getByLabel('草稿标题').fill('校园地图开发手记');
    await page.locator('#task-form [name=outline]').fill('先介绍寻路需求。\n再说明验证过程。');
    await page.locator('#task-form [name=assistance]').selectOption('both');
    await see('已保存到本机');
    assert.ok((await draft.boundingBox()).height >= 360);
    await shot('draft-desktop');
    await click('收起设置');
    assert.equal(await draft.inputValue(), text);
    await page.reload();
    await click('写作台');
    assert.equal(await draft.inputValue(), text);
    await click('＋ 新建草稿');
    assert.equal(await draft.inputValue(), '');
    await draft.fill('另一篇独立草稿。');
    await click('保存草稿');
    await page.selectOption('#writing-task', { label: '校园地图开发手记' });
    await page.waitForFunction(() =>
      document.getElementById('draft-body')?.value.includes('私有草稿'),
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await click('收起设置');
    await shot('draft-mobile');
    await page.setViewportSize({ width: 1280, height: 900 });
    await click('来源与预览');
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
    assert.equal(JSON.stringify(sent).includes('私有草稿'), false);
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
    await click('我的文章');
    await click('模型初稿');
    await click('开始自检');
    await see('Human 得分 80.0');
    await shot('review-mobile');
    await page.setViewportSize({ width: 320, height: 850 });
    await shot('review-narrow');
    await click('修改外检结果');
    await field('gptzero').selectOption('');
    await field('turnitin').selectOption('pass');
    await shot('report-narrow');
    await click('保存外检结果');
    await modal.locator('.local-review').getByText('Turnitin 通过', { exact: true }).waitFor();
    await click('修改外检结果');
    await field('turnitin').selectOption('');
    await click('保存外检结果');
    await modal.getByRole('button', { name: '登记外检结果' }).waitFor();
    await modal.locator('summary').first().click();
    await modal.getByRole('button', { name: '第 1 版' }).click();
    await click('彻底删除文章');
    await see('3 个版本');
    await click('取消');
    const item = page.locator('article').filter({ hasText: '模型初稿' });
    await item.getByText('彻底删除').click();
    await click('取消');
    await item.getByText('彻底删除').click();
    await shot('remove-narrow');
    await click('确认彻底删除');
    await see('1 篇文章');
    assert.equal(await item.count(), 0);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(errors, (await page.locator('body').innerText()).slice(-750));
    throw e;
  }
});
