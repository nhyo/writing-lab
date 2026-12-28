const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');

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
  const merged = original.slice(0, 4) + '风吹了进来。' + original.slice(4);
  assert.equal(await body.inputValue(), merged);
  // 改动模型文字与自己的文字，只有前者进入记录。
  await body.fill(merged.replace('风吹了进来', '有风进来').replace('亲手改过的', ''));
  await click('我的修改');
  const panel = p.locator('dialog[open]');
  await panel.getByRole('heading', { name: /^本次修改 · [12] 处$/ }).waitFor();
  assert.ok(await panel.getByLabel('记录我对模型文字的修改').isChecked());
  assert.doesNotMatch(await panel.innerText(), /亲手改过/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 375);
  await click('整理本次修改');
  await panel.getByText(/已整理 [12] 处/).waitFor();
  if (process.env.LAB_SCREENSHOTS) await p.screenshot({ path: 'private/my-edits.png' });
  await panel.getByLabel('记录我对模型文字的修改').uncheck();
  await panel.getByText(/已整理 [12] 处/).waitFor();
  assert.equal(await panel.getByRole('button', { name: '整理本次修改' }).count(), 0);
  p.once('dialog', (d) => d.accept());
  await click('删除这篇草稿的修改记录');
  await panel.getByText('记录已关闭。').waitFor();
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
