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

test('F04 列表直接改类、撤销和回到未分类，另一页的修改不被覆盖', async (t) => {
  const { page, click, see, documents, fits, shot } = await open(t, {
    seed: (docs) => {
      docs.import({ title: '雨夜', body: '雨落在铁皮棚上。', genre: '散文随笔' });
      const old = docs.import({ title: '旧稿', body: '旧稿的正文。' });
      docs.setGenre(old.id, 'genre-lab', 'legacy');
      docs.import({ title: '相机', body: '先取出电池再测电压。' });
    },
  });
  const genre = (name) => page.getByLabel(`《${name}》的体裁`);
  const shown = async (title) => (await documents()).find((d) => d.title === title);
  await genre('雨夜').selectOption({ label: '个人日记' });
  await see('《雨夜》已改为「个人日记」');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '《雨夜》的体裁');
  await click('撤销');
  await see('已撤销');
  assert.equal((await shown('雨夜')).genre, '散文随笔');
  await genre('雨夜').selectOption('');
  await see('未分类 2');
  await click('撤销');
  await see('未分类 1');
  // 另一页改了标题，本页列表仍是旧修订。
  const doc = await shown('雨夜');
  await page.evaluate((d) => api('documents/' + d.id, { action: 'edit', title: '雨夜二', revision: d.revision }), doc);
  await genre('雨夜').selectOption({ label: '观点评论' });
  await see('《雨夜二》已在别处更新，未做修改');
  assert.equal((await shown('雨夜二')).genre, '散文随笔');
  await click('逐篇或批量复核');
  await see('1 篇文章');
  await click('确认沿用');
  await see('已确认沿用原体裁');
  assert.equal((await shown('旧稿')).genre_basis, 'user');
  await see('3 篇文章');
  // 批量改类可撤销，每篇回到各自原来的体裁。
  await click('全选这 3 篇');
  await shot('library-batch');
  await page.locator('#batch-genre').selectOption('+');
  await page.fill('#new-genre [name=name]', '手记');
  await click('创建并选用');
  await see('3 篇已改为「手记」');
  await click('撤销');
  await see('已撤销');
  assert.deepEqual(Object.fromEntries((await documents()).map((d) => [d.title, d.genre])), { 雨夜二: '散文随笔', 旧稿: '实验报告', 相机: '' });
  // 选择在操作后保留，便于接着处理。批量加入风格不影响原有的其他风格。
  await click('取消全选');
  await page.getByLabel('选择 相机').check();
  await page.getByLabel('选择 旧稿').check();
  await click('加入风格');
  await page.fill('#member-form [name=fresh]', '步骤清楚');
  await page.locator('#member-form .primary').click();
  await see('已加入 2 项');
  await page.locator('.entry', { hasText: '相机' }).getByRole('button', { name: '风格 · 步骤清楚' }).click();
  await page.fill('#member-form [name=fresh]', '短句');
  await click('保存');
  await see('风格 · 步骤清楚、短句');
  assert.deepEqual((await documents()).map((d) => d.styles.length).sort(), [0, 1, 2]);
  await see('已选 2 篇');
  await click('移出风格');
  await page.locator('#member-form').getByLabel('步骤清楚').check();
  await page.locator('#member-form .primary').click();
  await see('已移出 2 项');
  await see('风格 · 短句');
  await page.setViewportSize({ width: 375, height: 812 });
  await fits();
  await shot('library-batch-mobile');
});

test('F04 体裁管理中新建、改名、归档前看影响并恢复', async (t) => {
  const { page, click, see, fits, shot } = await open(t, {
    seed: (docs) => docs.import({ title: '雨夜', body: '雨落在铁皮棚上。', genre: '散文随笔' }),
  });
  await click('体裁管理');
  const row = (name) => page.locator('[data-genre-row]', { hasText: name });
  await click('＋ 新建体裁');
  await page.fill('#new-genre [name=name]', '家书');
  await click('创建并选用');
  await row('家书').waitFor();
  await row('散文随笔').getByRole('button', { name: '重命名' }).click();
  await page.fill('#genre-form [name=name]', '家书');
  await click('保存名称');
  await see('已有体裁「家书」');
  await page.fill('#genre-form [name=name]', '随笔');
  await click('保存名称');
  await see('已重命名');
  await row('随笔').getByRole('button', { name: '归档' }).click();
  await see('1 篇文章会保留这个体裁');
  await click('确认归档');
  await see('已归档，可随时恢复');
  await shot('genre-catalogue');
  await click('全部文章 1');
  const select = page.getByLabel('《雨夜》的体裁');
  assert.equal(await select.locator('option:checked').textContent(), '随笔');
  await click('＋  添加文章');
  assert.equal(await page.locator('#article [name=genreId] option', { hasText: '随笔' }).count(), 0);
  await click('关闭');
  await click('体裁管理');
  await row('随笔').getByRole('button', { name: '恢复' }).click();
  await see('已恢复「随笔」');
  await row('随笔').getByRole('button', { name: '1 篇文章' }).click();
  await see('1 篇文章');
  await page.setViewportSize({ width: 360, height: 780 });
  await click('体裁管理');
  await fits();
});
