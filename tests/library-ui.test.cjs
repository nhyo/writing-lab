const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');

// 每个用例各用一个临时文库和一个浏览器，seed 在服务启动前写入数据。
async function open(t, { width = 1280, height = 900, seed } = {}) {
  const dir = fs.mkdtempSync(path.resolve('private/library-ui-'));
  if (seed) {
    const docs = new Documents(openStore(dir));
    seed(docs);
    docs.db.close();
  }
  const app = buildApp(dir);
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('dialog', (dialog) => dialog.accept());
  page.setDefaultTimeout(5000);
  t.after(async () => {
    await browser.close();
    app.server.closeAllConnections();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
  await page.locator('.shelf-tabs').waitFor();
  return {
    page,
    click: (name) => page.getByRole('button', { name, exact: true }).first().click(),
    see: (text) => page.getByText(text).first().waitFor(),
    documents: () => page.evaluate(async () => (await api('library')).documents),
    fits: async () =>
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width),
    shot: async (name) => {
      if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: path.join('private', name + '.png') });
    },
  };
}
const docx =
  'UEsDBBQAAAAIAElDm11BrZp8jwAAANEAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK1GoyM3JK7Yqt1XPKCkpsNLXL07OSM1NLNbLL0jNA8ql5RflJpYAuUXp+uX5RSkFRfnJqcXFmXnpuTn6RgYGZvq5iZl56nY25VZJ+SmVILoARBSBiBK7JzvWPpvW/nzNmic7Gp6t2/q4oclGHyQOIovAZAG6FpDiXT04FevDLNJHeMIOAFBLAQIUABQAAAAIAElDm11BrZp8jwAAANEAAAARAAAAAAAAAAAAAACAAQAAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAQABAD8AAAC+AAAAAAA=';

test('F03 三种文件混合导入，统一填写、逐篇覆盖、单独留空和重复导入', async (t) => {
  const { page, click, see, documents, shot } = await open(t);
  const upload = async () => {
    await click('导入文件');
    await page.setInputFiles('#files', [
      { name: '雨.txt', mimeType: 'text/plain', buffer: Buffer.from('雨落在铁皮棚上。') },
      { name: '相机.md', mimeType: 'text/markdown', buffer: Buffer.from('先取出电池再测电压。') },
      { name: '原稿.docx', mimeType: 'application/octet-stream', buffer: Buffer.from(docx, 'base64') },
      { name: '信.txt', mimeType: 'text/plain', buffer: Buffer.from('外婆，你好。') },
    ]);
    await page.locator('#preview .piece').nth(3).locator('select').waitFor();
  };
  await upload();
  await see('请统一选择体裁，留空将进入未分类');
  const piece = (n) => page.locator('#preview .piece').nth(n);
  await page.locator('#panel > .genre-field select').selectOption({ label: '散文随笔' });
  await piece(1).locator('select').selectOption({ label: '技术笔记' });
  await piece(2).locator('select').selectOption('');
  await piece(3).locator('select').selectOption('+');
  await piece(3).locator('input').fill('家书');
  assert.equal(await piece(0).locator('select').inputValue(), '*');
  await shot('import-genres');
  await click('确认导入');
  await see('信.txt · 导入成功 · 家书');
  await see('原稿.docx · 导入成功 · 未分类');
  const genres = async () => Object.fromEntries((await documents()).map((d) => [d.title, d.genre]));
  const expected = { 雨: '散文随笔', 相机: '技术笔记', 原稿: '', 信: '家书' };
  assert.deepEqual(await genres(), expected);
  await click('去未分类');
  await see('1 篇文章');
  await click('原稿');
  await click('关闭');
  // 再次导入时改选其他体裁，已存在的记录保持原来的选择。
  await upload();
  await page.locator('#panel > .genre-field select').selectOption({ label: '个人日记' });
  await click('确认导入');
  await see('信.txt · 已存在，未重复导入，原有体裁不变');
  assert.deepEqual(await genres(), expected);
});

test('F03 粘贴时可手选、自定义或留空，未分类数量与列表一致', async (t) => {
  const { page, click, see, documents, fits } = await open(t, { width: 375, height: 812 });
  const add = async (title, choose) => {
    await click('＋  添加文章');
    await page.fill('#article [name=title]', title);
    await page.fill('#article [name=body]', title + '的正文。');
    await choose?.();
    await click('保存文章');
    await page.locator('#modal').waitFor({ state: 'hidden' });
  };
  const genre = page.locator('#article [name=genreId]');
  await add('留空');
  await see('可在「未分类」中选择体裁');
  await add('手选', () => genre.selectOption({ label: '观点评论' }));
  await add('自定义', async () => {
    await genre.selectOption('+');
    await page.fill('#article [name=genreName]', '城市漫步');
  });
  const all = await documents();
  assert.deepEqual(Object.fromEntries(all.map((d) => [d.title, d.genre])), {
    留空: '',
    手选: '观点评论',
    自定义: '城市漫步',
  });
  await click('全部文章 3');
  await click('未分类 1');
  await see('1 篇文章');
  assert.equal(await page.locator('.entry').count(), all.filter((d) => !d.genre_id).length);
  await fits();
  // 筛选在刷新后保留。
  await page.fill('#query', '没有这篇');
  await see('没有符合条件的文章');
  await page.evaluate(() => refresh());
  assert.equal(await page.inputValue('#query'), '没有这篇');
});
