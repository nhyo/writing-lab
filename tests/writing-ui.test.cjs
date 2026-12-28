const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { join } = require('./fixtures/styles.cjs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Materials } = require('../dist/services/materials');
const { styleView, styleChange } = require('../dist/services/style');

test('提取规则 · 直接选择或新建风格，空列表说明原因，草稿体裁不变', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/genre-ui-'));
  const docs = new Documents(openStore(dir));
  const a = docs.import({ title: '笔记', body: '我先看了记录。再核对时间。' });
  const b = docs.import({ title: '停用稿', genre: '课程报告', body: '这次实验只测速度。' });
  const c = docs.import({ title: '译稿', origin: 'translated', body: '不参与风格。' });
  join(docs.db, '日常记录', a.id);
  const off = join(docs.db, '客观简报', b.id, c.id);
  docs.change(b.id, { action: 'enable', enabled: false, revision: 1 });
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
  const see = (text) => page.getByText(text).first().waitFor();
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  await click('＋ 新建草稿');
  await page.locator('#task-form input[name=topic]').fill('记录与核对');
  await click('写作设置');
  const genre = page.locator('#task-form [name=genreId]');
  assert.equal(await genre.inputValue(), '');
  // 新建名称在独立窗口完成，半截文字不会被自动保存成体裁。
  await genre.selectOption('+');
  await page.fill('#new-genre [name=name]', '调查手记');
  await click('创建并选用');
  await see('已保存到本机');
  await click('来源与预览');
  await see('调查手记');
  await click('提取规则');
  await see('先选择规则归入的写作风格');
  assert.equal(await page.locator('[data-act=write-preview]').count(), 0);
  await page.selectOption('#rule-target', off);
  await see('风格包含 2 篇文章，目前都不能使用');
  await see('文章已禁用');
  await see('来源不是本人原稿');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.selectOption('#rule-target', '+');
  await page.fill('#new-style [name=name]', '克制的叙述');
  await click('创建并选用');
  await see('风格里还没有文章');
  await page.selectOption('#rule-target', { label: '日常记录 · 1 篇' });
  await see('2 句 · ');
  await page.locator('.source-article summary').click();
  assert.equal(await page.locator('[name=writing-source]:checked').count(), 0);
  await see('我先看了记录。');
  const [task] = await page.evaluate(async () => (await api('writing')).tasks);
  assert.equal(task.card.genre, '调查手记');
  assert.equal(task.card.style, null);
});

test('Chrome 本机自检与撤回、模型授权、两稿对照和窄屏', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/writing-ui-'));
  const docs = new Documents(openStore(dir));
  const sample = docs.import({ title: '校园寻路', genre: '技术笔记', body: '校园地图如何规划路线？先核对楼层。' });
  docs.import({ title: '模型初稿', origin: 'ai', body: '这是测试使用的外部稿件。' });
  new Materials(docs).save({ statement: '校园地图完成了三组实验。', verification: 'verified' });
  const profile = join(docs.db, '开发手记', sample.id);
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
    await page.locator('#task-form [name=genreId]').selectOption({ label: '技术笔记' });
    await page.locator('#task-form [name=style]').selectOption(profile);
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

test('来源与预览 · 行文节奏引用很多文章时，文字和勾选框不被挤压', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/sources-ui-'));
  const docs = new Documents(openStore(dir));
  for (let i = 1; i <= 8; i++)
    docs.import({ title: `这是第 ${i} 篇标题很长很长很长的散文`, genre: '散文随笔', body: `雨下了第 ${i} 天。我在窗边坐着。` });
  const { Writing } = require('../dist/services/writing');
  const writing = new Writing(docs, { name: '替身', model: 'mock', configured: false });
  const genreId = docs.list()[0].genre_id;
  writing.save({ topic: '下雨', genreId, assistance: 'both' });
  writing.close();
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
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  await click('来源与预览');
  const row = page.locator('.writing-source', { hasText: '节奏参考' });
  for (const [width, least] of [[1280, 900], [820, 600], [375, 230]]) {
    await page.setViewportSize({ width, height: 900 });
    const [box, text, links, whole] = await Promise.all(
      ['input', 'label > span', '.row', 'label'].map((s) => row.locator(s).first().boundingBox()),
    );
    assert.equal(box.width, 16, `${width} 勾选框`);
    assert.ok(whole.width >= least && text.height < 260, `${width} 可用宽 ${whole.width}，文字高 ${text.height}`);
    assert.ok(links.y >= whole.y + whole.height - 1, `${width} 文章链接在文字下方`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await row.locator('input').check();
  assert.equal(await row.locator('input').isChecked(), true);
  assert.equal(await row.locator('.row button').count(), 8);
});

test('来源与预览 · 按文章选择，全选、取消、超出上限和提取后的去向', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/pick-ui-'));
  const docs = new Documents(openStore(dir));
  const ids = [1, 2, 3, 4, 5, 6].map((n) => docs.import({ title: '记录' + n, genre: '随笔', body: `第${n}次整理时雨已经停了。大家把记录重新看了一遍。` }).id);
  const profile = join(docs.db, '日常', ...ids);
  const { saveTask } = require('../dist/services/tasks');
  saveTask(docs.db, { topic: '整理', style: profile, assistance: 'both' });
  const sent = [];
  const app = buildApp(dir, {
    configured: true,
    name: '替身',
    model: 'fixture',
    async complete(req) {
      sent.push(req);
      const [first] = JSON.parse(req.messages[1].content);
      return { content: JSON.stringify({ items: [{ statement: '整理了记录', owner: '本人', evidence: [{ slot: 'S1', quote: first.text }] }] }), model: 'fixture', usage: null };
    },
  });
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const total = page.locator('#source-total');
  const send = page.locator('[data-act=write-preview]');
  const checked = () => page.locator('[name=writing-source]:checked').count();
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png') });
  };
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  await click('来源与预览');
  // 没有提纲时提醒，并直接带到提纲框。正文字数与目标并排显示。
  await click('去写提纲');
  await page.waitForFunction(() => document.activeElement.name === 'outline');
  await page.locator('#draft-count').getByText('0 / 1000 字').waitFor();
  await page.fill('#draft-body', '先写 一句。');
  await page.fill('#task-form [name=length]', '800');
  await page.locator('#draft-count').getByText('5 / 800 字').waitFor();
  await page.fill('#task-form [name=outline]', '先写经过，再写想法');
  await page.getByText('已保存到本机').first().waitFor();
  await shot('length-editor');
  await click('来源与预览');
  await total.waitFor();
  assert.equal(await page.getByText('提纲和必要事实都是空的').count(), 0);
  // 起草：分组全选与取消，合计随之变化。
  const examples = page.locator('[data-group=example]');
  await examples.getByRole('button', { name: '全部选中' }).click();
  await total.getByText('6 句范例').waitFor();
  await shot('pick-draft');
  await examples.getByRole('button', { name: '全部取消' }).click();
  assert.doesNotMatch(await total.innerText(), /范例/);

  // 提取素材：不展开句子也能整篇选择。
  await click('提取素材');
  await total.getByText('还没有选择文章').waitFor();
  assert.equal(await send.isDisabled(), true);
  assert.equal(await page.locator('.source-article .writing-source').first().isVisible(), false);
  await click('全部选中');
  await total.getByText('6 篇文章的 12 句').waitFor();
  await shot('pick-facts');
  await click('全部取消');
  assert.equal(await checked(), 0);
  const first = page.locator('.source-article').first();
  await first.locator('[data-article]').check();
  assert.equal(await checked(), 2);
  await first.locator('summary').click();
  await first.locator('[name=writing-source]').first().uncheck();
  assert.equal(await first.locator('[data-article]').evaluate((e) => e.indeterminate), true);
  await first.getByText('已选 1 / 2 句').waitFor();
  await first.locator('[data-article]').check();

  // 页面估算的字符数与服务端一致。
  const [, size] = (await total.innerText()).match(/约 (\d+) \//);
  await send.click();
  await page.getByText(`输入 ${size} 字符`).waitFor();
  await page.check('#permit-once');
  await click('确认并发送一次');
  await page.locator('#notice').getByRole('button', { name: '去核实素材' }).click();
  await page.getByText('整理了记录').first().waitFor();
  assert.equal(JSON.parse(sent[0].messages[1].content).length, 2);

  // 提取过的有标记，可以只选其余文章。
  await click('写作台');
  await click('来源与预览');
  await page.getByText('已提取过', { exact: true }).waitFor();
  assert.equal(await page.getByText('已提取过', { exact: true }).count(), 1);
  await click('只选没提取过的 5 篇');
  await total.getByText('5 篇文章的 10 句').waitFor();

  // 提取规则：推荐留出几篇，全选时提醒。
  await click('提取规则');
  await click('推荐　选 4 篇，留 2 篇检验');
  await total.getByText('留出 2 篇').waitFor();
  await click('全部选中');
  await total.getByText('没有文章可以检验').waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await shot('pick-rules-mobile');

  // 超出上限时不能发送，一键缩减到放得下。
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const n of [7, 8]) docs.import({ title: '长文' + n, genre: '随笔', body: Array.from({ length: 150 }, (_, i) => `这是第${n}篇长文里的第${i}句话，写得稍微长一些，用来占满一次能够发送的字数上限，看看页面怎样提示。`).join('') });
  await page.reload();
  await click('写作台');
  await click('来源与预览');
  await click('提取素材');
  await total.getByText('还没有选择文章').waitFor();
  await click('全部选中');
  await total.getByText('超出一次能发送的上限').waitFor();
  assert.equal(await send.isDisabled(), true);
  await shot('pick-over');
  await click('只保留放得下的');
  assert.equal(await send.isDisabled(), false);
  await total.getByText('7 篇文章').waitFor();
  await send.click();
  await page.getByText('实际请求正文').waitFor();
  assert.deepEqual(errors, []);
});

test('正文 · 本地检测不打断写作，改动后标明过期，刷新后仍在', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/check-ui-'));
  let release;
  const seen = [];
  const app = buildApp(dir, undefined, (body) => {
    seen.push(body);
    return new Promise((resolve, reject) => (release = (s) => (s === null ? reject(Error('x')) : resolve({ model: 'fixture', tokens: 30, scores: [s] }))));
  });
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
  const strip = page.locator('#draft-check');
  const has = (text) => strip.getByText(text).waitFor();
  const body = page.locator('#draft-body');
  const finish = async (score) => {
    while (!release) await page.waitForTimeout(20);
    release(score);
    release = null;
  };
  const shot = async (file) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', file + '.png') });
  };
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await click('写作台');
  assert.equal(await strip.isVisible(), false);
  await click('本地检测');
  await page.getByText('正文还是空的').waitFor();
  const first = '雪下了一夜，早上才停。\n我去楼下看了看车。';
  await body.fill(first);
  await click('本地检测');
  await has('正在本机检测');
  // 检测时仍能继续写，结果只对应点击时的正文。
  await body.fill(first + '又写一句。');
  await finish(0.62);
  await has('Human 得分 62.0 / 100');
  await has('正文已改动');
  assert.deepEqual(seen, [first]);
  await body.fill(first);
  await strip.getByText('正文已改动').waitFor({ state: 'detached' });
  await shot('check-desktop');
  await body.fill(first + '重写结尾。');
  await click('重新检测');
  await finish(0.31);
  await has('上次 62.0');
  await page.getByText('已保存到本机').first().waitFor();
  await page.reload();
  await click('写作台');
  await has('Human 得分 31.0 / 100');
  assert.equal(await strip.getByText('正文已改动').count(), 0);
  // 失败时保留原结果。
  await click('本地检测');
  await finish(null);
  await strip.locator('.danger').waitFor();
  await has('Human 得分 31.0 / 100');
  // 新草稿没有结果，切换后各看各的。
  await click('＋ 新建草稿');
  assert.equal(await strip.isVisible(), false);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await click('写作台');
  await has('Human 得分 31.0 / 100');
  await strip.scrollIntoViewIfNeeded();
  await shot('check-mobile');
  await click('清除结果');
  await strip.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});
