const test = require('node:test'),
  assert = require('node:assert/strict');
const path = require('node:path'),
  fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
test('Chrome 修订历史、局部锁句、比较与恢复、窄屏', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/rev-ui-'));
  const docs = new Documents(openStore(dir));
  const sent = [];
  const mock = {
    name: '替身',
    model: 'sim',
    configured: true,
    async complete(body) {
      sent.push(body);
      return {
        content: '{"edits":[{"id":"E1","text":"我打开了实验记录。"}]}',
        model: 'sim',
        usage: null,
      };
    },
  };
  const writing = new Writing(docs, mock);
  const task = writing.save({ topic: '实验日志 · 我怎样发现问题', assistance: 'draft' });
  const original = '我参与了三组实验。\r\n第二天重新整理了实验记录。';
  writing.manual({ task: task.id, revision: 1, body: original });
  docs.db.close();
  const app = buildApp(dir, mock);
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  p.on('pageerror', (err) => errors.push(err.message));
  p.on('dialog', (d) => d.accept());
  p.setDefaultTimeout(15000);
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
  const see = (text) => p.getByText(text, { exact: false }).first().waitFor();
  const text = p.locator('#rev-text');
  const choose = async (a, b) =>
    text.evaluate(
      (el, [a, b]) => {
        el.focus();
        el.setSelectionRange(a, b);
      },
      [a, b],
    );
  const shot = async (file) => {
    assert.ok(await p.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (process.env.LAB_SCREENSHOTS) await p.screenshot({ path: 'private/' + file + '.png' });
  };
  await p.goto(url);
  await see('从一篇原稿开始');
  await click('写作台');
  await click('写作历史 · 1');
  await click('修订历史稿');
  await choose(0, 9);
  await click('锁定选区');
  await see('已锁 1 处');
  await choose(10, 23);
  await click('修改选区');
  const part = p.getByLabel('可改片段 E1');
  await part.fill('我先查了原始数据。');
  await click('保存新版');
  await see('已保存到本机 · 第 2 版');
  assert.equal(await text.inputValue(), '我参与了三组实验。\n我先查了原始数据。');
  await p.locator('#rev-notes summary').click();
  await click('确认写作偏好');
  // 稿件没有体裁时不替作者猜测范围。
  const range = p.locator('#rev-feedback [name=range]');
  assert.equal(await range.inputValue(), '');
  await range.selectOption('global');
  await p.getByLabel('偏好名称').fill('开头');
  await p.getByLabel('下次写', { exact: false }).fill('先写检查过程');
  await p.locator('#rev-feedback input[type=checkbox]').check();
  await click('确认保存');
  await see('已确认偏好');
  await click('撤回偏好');
  await see('已撤回');
  await click('比较版本');
  await p.locator('#rev-delta ins').first().waitFor();
  assert.deepEqual(await p.locator('#rev-delta .prose').allTextContents(), [
    original.replace('\r', ''),
    await text.inputValue(),
  ]);
  await shot('rev-desktop');
  if (process.env.LAB_SCREENSHOTS)
    await p.locator('#rev-diff').screenshot({ path: 'private/revision-example.png' });
  await p.setViewportSize({ width: 360, height: 780 });
  await shot('rev-narrow');
  await p.locator('#rev-work [name=version]').selectOption({ index: 1 });
  await p.locator('#rev-export summary').click();
  for (const fmt of ['TXT', 'Markdown', '核对清单']) {
    const ready = p.waitForEvent('download');
    await click('下载' + (fmt === '核对清单' ? '' : ' ') + fmt);
    const download = await ready;
    const contents = fs.readFileSync(await download.path(), 'utf8');
    if (fmt === '核对清单')
      assert.ok(contents.includes('待作者核实') && !contents.includes('我参与了三组实验'));
    else assert.equal(contents, original);
  }
  await click('恢复为新版');
  await see('已保存到本机 · 第 3 版');
  assert.equal(await text.inputValue(), original.replace('\r', ''));
  await choose(10, 23);
  await click('模型修订选区');
  await p.getByLabel('修改要求').fill('换个说法');
  await click('预览局部请求');
  await p.locator('#rev-consent').check();
  await click('发送局部请求');
  await p.getByLabel('采纳 E1').check();
  await click('采纳并保存');
  await see('已保存到本机 · 第 4 版');
  assert.ok((await text.inputValue()).endsWith('我打开了实验记录。'));
  assert.equal(sent.length, 1);
  await p.locator('#rev-calls summary').click();
  await see('第 3 版 → 第 4 版');
  await click('关闭');
  await click('导入成稿');
  await p.getByLabel('完整正文').fill('另一个试验。');
  await click('保存历史稿');
  await click('首稿盲评');
  await click('开始盲评');
  await p.locator('#blind-form select').selectOption('tie');
  await p.locator('#blind-form section textarea').first().fill('改过的初稿。');
  await p.locator('#blind-form [name=notes]').fill('只测试界面。');
  await shot('blind-narrow');
  await click('提交并揭晓');
  await see('探索性对照');
  await click('核对参评版本');
  await p.locator('dialog h2').getByText('核对成稿').waitFor();
  await click('关闭');
  await click('关键句补写');
  await p.getByLabel('关键句和空缺').fill('原来如此。 【补写】到这里就结束了。');
  await click('保存并锁定关键句');
  await click('选中下一处空缺');
  await click('修改选区');
  assert.equal(await part.inputValue(), '【补写】');
  await part.fill('经过反复核对。');
  await click('保存新版');
  await see('已保存到本机 · 第 2 版');
  assert.equal(await text.inputValue(), '原来如此。 经过反复核对。到这里就结束了。');
  assert.deepEqual(errors, []);
});
