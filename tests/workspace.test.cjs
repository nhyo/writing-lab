const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');

test('本机文库 · 导入、证据、编辑、重启、排除、删除及窄屏', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/ui-test-'));
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  let app = buildApp(dir);
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [],
    external = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (req) => {
    if (new URL(req.url()).hostname !== '127.0.0.1') external.push(req.url());
  });
  page.on('dialog', (dialog) => dialog.accept());
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const see = (text) => page.getByText(text, { exact: false }).first().waitFor();
  const shot = async (name) => {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    if (process.env.LAB_SCREENSHOTS)
      await page.screenshot({ path: path.join('private', name + '.png') });
  };
  try {
    await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
    await see('从一篇原稿开始');
    // 最小 Word ZIP 夹具，只包含压缩后的 word/document.xml 和两段中文。
    const docx =
      'UEsDBBQAAAAIAElDm11BrZp8jwAAANEAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK1GoyM3JK7Yqt1XPKCkpsNLXL07OSM1NLNbLL0jNA8ql5RflJpYAuUXp+uX5RSkFRfnJqcXFmXnpuTn6RgYGZvq5iZl56nY25VZJ+SmVILoARBSBiBK7JzvWPpvW/nzNmic7Gp6t2/q4oclGHyQOIovAZAG6FpDiXT04FevDLNJHeMIOAFBLAQIUABQAAAAIAElDm11BrZp8jwAAANEAAAARAAAAAAAAAAAAAACAAQAAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAQABAD8AAAC+AAAAAAA=';
    const parsed = await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return Files.text(new File([bytes], '原稿.docx'));
    }, docx);
    assert.equal(parsed, '中文第一段。\n\n第二段。');
    await shot('library-empty');
    await click('导入文件');
    await page.setInputFiles('#files', [
      { name: '损坏.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('bad') },
      {
        name: '项目开发手记.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('开发一款自己的写作工具要多久？\r\n我先写了一个原型。'),
      },
      {
        name: '实验记录.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('我帮忙整理了三组实验结果。暂时还不能确定误差是不是由光照导致的。'),
      },
    ]);
    await see('无法读取 DOCX');
    await click('确认导入');
    await see('实验记录.txt · 导入成功');
    await click('关闭');
    await see('2 篇文章');
    await click('项目开发手记');
    await click('编辑文章');
    await page.fill('[name=tags]', '原型，写作');
    await page.selectOption('[name=genreId]', '+');
    await page.fill('[name=genreName]', '技术随笔');
    await click('保存文章');
    await see('原型，写作');
    assert.equal(await page.getByText('第 2 版').count(), 0);
    await click('＋  添加文章');
    await page.fill('[name=title]', '冬天的校园路线');
    await page.fill('[name=body]', '我一直很好奇，到了冬天，大家还会走最短的路吗？');
    await click('保存文章');
    await see('3 篇文章');
    await page.fill('#query', '光照');
    await see('1 篇文章');
    await page.fill('#query', '');
    await see('3 篇文章');
    await page.selectOption('#genre', { label: '技术随笔' });
    await see('1 篇文章');
    await page.selectOption('#genre', '');
    await see('3 篇文章');
    await shot('library-desktop');
    await click('实验记录');
    await page.locator('#segments summary').click();
    await click('用作素材');
    await page.fill('[name=title]', '实验分工');
    await click('保存素材');
    await see('实验分工');
    await click('确认核实');
    await see('已核实');
    await click('实验记录 · 第 1 句');
    await page.locator('.piece.focus').waitFor();
    await click('关闭');
    await click('写作风格');
    await click('新建第一个风格');
    await page.fill('#style-form [name=name]', '平实记录');
    await click('创建风格');
    await see('「平实记录」还没有有效样本');
    await page.evaluate(async () => {
      const style = state.profiles.find((p) => p.name === '平实记录');
      await api('styles/members', { documents: state.documents.map((d) => d.id), add: [style.id] });
      await refresh();
    });
    await see('平均句长');
    await shot('library-profiles');
    await click('我的文章');
    await click('冬天的校园路线');
    await click('编辑文章');
    await page.fill('[name=body]', '我一直很好奇，冬天大家走哪条路？');
    await click('保存文章');
    await see('第 2 版');
    await page.goto('about:blank');
    app.server.closeAllConnections();
    await app.close();
    app = buildApp(dir);
    await page.goto(await app.listen({ port: 0, host: '127.0.0.1' }));
    await see('第 2 版');
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      await shot('library-mobile-' + width);
    }
    await click('实验记录');
    await click('排除风格');
    await see('恢复风格');
    await shot('library-detail');
    assert.equal(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true);
    await click('彻底删除文章');
    await click('确认彻底删除');
    await see('2 篇文章');
    await click('个人素材');
    await see('还没有个人素材');
    await click('旧实验');
    await click('导入实验 JSON');
    await page.setInputFiles('#files', {
      name: 'old.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ version: 1, data: { textA: '初稿', meta: '旧记录', facts: '实验要求' } }),
      ),
    });
    await click('确认导入');
    await see('实验 · 导入成功');
    await click('关闭');
    await see('旧记录 · v1');
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
  } catch (err) {
    console.error(errors, await page.locator('body').innerText());
    throw err;
  } finally {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
