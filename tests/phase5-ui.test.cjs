const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { legacyLibrary, fingerprint } = require('./fixtures/legacy-library.cjs');
const { samples } = require('../experiments/genre/samples.cjs');

// 从第四阶段的旧文库开始，走完导入、确认、改类、分配风格、提取预览与历史核对。
const pick = (label) => samples().find((s) => s.accept[0] === label);
for (const [name, width, height] of [['桌面', 1280, 900], ['窄屏', 375, 812]])
  test(`F10 ${name}走通旧库升级后的完整流程`, async (t) => {
    const dir = fs.mkdtempSync(path.resolve('private/phase5-ui-'));
    const { homes, second } = legacyLibrary(dir, 18);
    const other = fingerprint(homes[1]);
    const app = buildApp(dir);
    const browser = await chromium.launch(
      process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
    );
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const errors = [], outside = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(5000);
    t.after(async () => {
      await browser.close();
      app.server.closeAllConnections();
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const click = (text) => page.getByRole('button', { name: text, exact: true }).first().click();
    const see = (text) => page.getByText(text).first().waitFor();
    const entry = (title) => page.locator('.article', { hasText: title }).or(page.locator('[data-id]', { hasText: title })).first();
    const fits = async (where) =>
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, where);
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    page.on('request', (r) => {
      if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) outside.push(r.url());
    });
    await page.goto(origin);
    // 有两个身份时先选择。
    await page.getByRole('button', { name: /默认用户/ }).first().click();
    await click('我的文章');
    await page.locator('.shelf-tabs').waitFor();
    await fits('文章列表');

    // 导入两篇，不填体裁。
    const [lab, letter] = [pick('实验报告'), pick('书信邮件')];
    await click('导入文件');
    await page.setInputFiles('#files', [lab, letter].map((s) => ({
      name: s.title + '.txt', mimeType: 'text/plain', buffer: Buffer.from(s.body),
    })));
    await page.locator('#preview .piece').nth(1).waitFor();
    await fits('导入');
    await click('确认导入');
    await see('导入成功 · 未分类');
    await page.locator('dialog').getByRole('button', { name: /未分类/ }).first().click();

    // 一篇按建议确认，一篇改选。
    await entry(lab.title).getByRole('button', { name: '确认 · 实验报告' }).click();
    await see(/已按建议分类|已改为「实验报告」/);
    await entry(letter.title).locator('select').first().selectOption({ label: '散文随笔' });
    await see('已改为「散文随笔」');
    await fits('未分类');

    // 在风格页把两种体裁的文章放进同一风格。
    await click('写作风格');
    await click('＋ 新建风格');
    await page.locator('dialog input[name=name]').fill('克制的叙述');
    await page.locator('dialog button.primary').click();
    await page.selectOption('#style-profile', { label: '克制的叙述' });
    await click('来源与快照');
    await click('＋ 加入文章');
    for (const s of [lab, letter])
      await page.locator('#add-members label', { hasText: s.title }).locator('input').check();
    await click('加入所选文章');
    await see('2 篇样本');
    await fits('风格来源');

    // 旧草稿的正文仍在，换风格提取规则，只预览不发送。
    await click('写作台');
    await page.locator('#writing-task').selectOption({ label: '旧题' });
    await page.waitForFunction(() => document.querySelector('#draft-body')?.value.startsWith('手写正文甲'));
    await fits('写作台');
    await click('来源与预览');
    await click('提取规则');
    await page.selectOption('#rule-target', { label: '克制的叙述 · 2 篇' });
    const line = page.locator('[name=writing-source]').first();
    await line.check();
    await click('核对发送内容');
    await see('实际请求正文');
    const request = await page.locator('.request-preview pre').innerText();
    // 风格名称与文章标题只在本机显示，不进入请求。
    assert.ok(!request.includes('克制的叙述') && !request.includes(lab.title + '.txt'));
    assert.equal(await page.getByRole('button', { name: '确认并发送一次' }).count(), 0);
    await click('取消外发');
    await fits('提取预览');

    // 旧历史稿的来源仍能逐项核对。
    await page.getByRole('button', { name: /^写作历史/ }).click();
    await click('核对成稿');
    await see('为什么要修改甲？');
    await see('开头 · 先说明背景');
    await page.keyboard.press('Escape');
    await fits('写作历史');
    if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: `private/phase5-${width}.png` });

    const { documents, tasks } = await page.evaluate(async () => ({ ...(await api('library')), ...(await api('writing')) }));
    const got = (s) => documents.find((d) => d.title.startsWith(s.title));
    assert.deepEqual([got(lab).genre, got(letter).genre], ['实验报告', '散文随笔']);
    assert.deepEqual(got(lab).styles, got(letter).styles);
    assert.equal(tasks.find((x) => x.id === 't1').card.genre, '技术随笔');
    assert.deepEqual([errors, outside], [[], []]);
    // 另一个身份从头到尾没有变化。
    const now = fingerprint(homes[1]);
    for (const [table, hash] of Object.entries(other)) assert.equal(now[table], hash, table + second);
  });
