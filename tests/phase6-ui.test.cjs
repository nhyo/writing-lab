const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright-core');
const { buildApp } = require('../dist/app');
const { legacyLibrary, fingerprint } = require('./fixtures/legacy-library.cjs');

// 从第五阶段结束时的旧文库开始，走完发现、确认、起草、修改、归纳、提取和使用记录。
const added = ['draft_traces', 'draft_rounds', 'rule_templates', 'rule_reviews', 'rule_edits'];
for (const [name, width, height] of [['桌面', 1280, 900], ['窄屏', 375, 812]])
  test(`H10 ${name}从旧库升级后走完规则学习全流程`, async (t) => {
    const dir = fs.mkdtempSync(path.resolve('private/phase6-ui-'));
    const { homes, second } = legacyLibrary(dir, 20);
    const other = fingerprint(homes[1]);
    const old = fingerprint(homes[0]);
    const sent = [];
    const app = buildApp(dir, {
      configured: true,
      name: '本机替身',
      model: 'fixture',
      async complete(req) {
        sent.push(req);
        if (!req.response_format) return { content: `第${sent.length}天早上雨停了——灯还亮着。大家收好雨伞。谁会先出门？`, model: 'fixture', usage: null };
        const lines = JSON.parse(req.messages[1].content);
        const evidence = [{ slot: 'S1', quote: lines[0].text, verdict: 'support' }];
        const items = [{ topic: '结构', statement: '先交代时间，再写动作', advice: '先写时间', evidence }, { topic: '结尾', statement: '最后发问', advice: '问读者', habit: 'closeQuestion:high', evidence }];
        return { content: JSON.stringify({ items }), model: 'fixture', usage: null };
      },
    });
    const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width, height } });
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
    const fits = async (where) => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, where);
      if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: `private/phase6-${width}-${where}.png` });
    };
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    page.on('request', (r) => {
      if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) outside.push(r.url());
    });
    const card = (title) => page.locator('[data-rule]').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const rules = async () => {
      await click('写作风格');
      await page.selectOption('#style-profile', { label: '边做边写' });
      await click('规则与反例');
      await see(/^自动发现/);
    };
    await page.goto(origin);
    await page.getByRole('button', { name: /默认用户/ }).first().click();
    await page.locator('.shelf-tabs').waitFor();

    // 导入五篇，放进新风格。
    await click('导入文件');
    await page.setInputFiles('#files', [1, 2, 3, 4, 5].map((n) => ({
      name: `合成文章${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`第${n}次整理时雨已经停了。大家把记录重新看了一遍。谁还记得第${n}次的结果？`),
    })));
    await page.locator('#preview .piece').nth(4).waitFor();
    await click('确认导入');
    await see('5 篇没有选择体裁');
    await page.keyboard.press('Escape');
    await click('写作风格');
    await click('＋ 新建风格');
    await page.locator('dialog input[name=name]').fill('边做边写');
    await page.locator('dialog button.primary').click();
    await page.selectOption('#style-profile', { label: '边做边写' });
    await click('来源与快照');
    await click('＋ 加入文章');
    for (const n of [1, 2, 3, 4, 5]) await page.locator('#add-members label', { hasText: '合成文章' + n }).locator('input').check();
    await click('加入所选文章');
    await see('5 篇样本');

    // 从文章中发现并确认。
    await rules();
    const found = (id) => page.locator(`[data-found="${id}"]`);
    await found('closeQuestion:high').getByRole('button', { name: '确认', exact: true }).click();
    await card('末句是提问').getByText('已启用', { exact: true }).waitFor();
    await fits('发现');

    // 起草、合并、修改、整理。
    const draft = async (n) => {
      await click('写作台');
      await click('正文').catch(() => {});
      await click('＋ 新建草稿');
      await page.getByLabel('草稿标题').fill('合成草稿' + n);
      if (!(await page.locator('.draft-settings').isVisible())) await click('写作设置');
      await page.locator('#task-form [name=style]').selectOption({ label: '边做边写 · 5 篇' });
      await page.locator('#task-form [name=assistance]').selectOption('both');
      await see('已保存到本机');
      await click('来源与预览');
      await click('核对发送内容');
      const request = await page.locator('.request-preview pre').innerText();
      await page.check('#permit-once');
      await click('确认并发送一次');
      await page.locator('.accept-patch').first().check();
      await fits('合并');
      await click('合并所选改动');
      const body = page.locator('#draft-body');
      await body.fill((await body.inputValue()).replace('——', '，'));
      await see('已保存到本机');
      await click('我的修改');
      await click('整理本次修改');
      await see(/已整理 \d 处/);
      await fits('整理');
      await page.keyboard.press('Escape');
      return request;
    };
    for (const n of [1, 2, 3]) {
      const request = await draft(n);
      assert.match(request, /用一个问题结尾/);
      assert.doesNotMatch(request, /尽量不用破折号|边做边写|合成文章/);
    }
    // 三份稿件都去掉破折号，形成候选。确认后进入下一次请求。
    await rules();
    await found('edit/dash:low').getByText('来自你的修改').waitFor();
    await found('edit/dash:low').getByRole('button', { name: '确认', exact: true }).click();
    await card('少用破折号').getByText('已启用', { exact: true }).waitFor();
    assert.match(await draft(4), /尽量不用破折号/);

    // 模型提取：重复的不保存，另一条需要其他文章支持。
    await click('来源与预览');
    await click('提取规则');
    await page.selectOption('#rule-target', { label: '边做边写 · 5 篇' });
    await page.locator('[name=writing-source]').first().check();
    await click('核对发送内容');
    await page.check('#permit-once');
    await click('确认并发送一次');
    await see('已提取 1 条候选。未保存　与已有规则重复 1 条');
    await rules();
    await card('先交代时间，再写动作').getByRole('button', { name: '确认规则' }).click();
    await see('另有 4 篇没有参与提取');
    await click('取消');

    // 使用记录、停用和撤销。
    await card('末句是提问').getByText(/用于 4 份稿件　4 份遵守/).waitFor();
    await card('少用破折号').getByText(/用于 1 份稿件.*1 份未判断是否遵守/).waitFor();
    await card('少用破折号').getByRole('button', { name: '使用记录' }).click();
    await page.locator('dialog').getByRole('heading', { name: '合成草稿4' }).waitFor();
    await fits('使用记录');
    await page.keyboard.press('Escape');
    await card('少用破折号').getByRole('button', { name: '停用' }).click();
    await see('已更新档案');
    assert.equal(await card('少用破折号').getByText('已启用', { exact: true }).count(), 0);
    await click('撤销');
    await card('少用破折号').getByText('已启用', { exact: true }).waitFor();
    await fits('规则');
    assert.equal(sent.length, 5);
    assert.deepEqual([errors, outside], [[], []]);

    // 旧规则、快照、草稿和历史仍在，只多出新内容。
    const rows = (home, sql) => {
      const db = new DatabaseSync(path.join(home, 'writing-lab.sqlite'), { readOnly: true });
      try {
        return db.prepare(sql).all();
      } finally {
        db.close();
      }
    };
    const mine = fingerprint(homes[0]);
    for (const table of ['style_profile_snapshots', 'snapshot_sources', 'snapshot_rules', 'materials', 'material_evidence', 'style_omissions']) assert.equal(mine[table], old[table], table);
    assert.equal(rows(homes[0], "SELECT body FROM writing_drafts WHERE task_id='t1'")[0].body.startsWith('手写正文甲'), true);
    assert.deepEqual(rows(homes[0], "SELECT status FROM style_rule_versions WHERE rule_id='r1' ORDER BY revision").map((r) => r.status), ['candidate', 'confirmed']);
    assert.deepEqual([rows(homes[0], 'PRAGMA foreign_key_check'), rows(homes[0], 'PRAGMA integrity_check')[0].integrity_check], [[], 'ok']);

    // 切换到另一个身份：看不到任何学到的内容，原有各表不变。
    const seen = await page.evaluate(async (id) => {
      const call = async (url, token, body) =>
        (await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'x-lab-token': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })).json();
      const { token: first } = await call('/api/session', '');
      const { token } = await call('/api/session', first, { id });
      const { profiles } = await call('/api/library', token);
      const views = [];
      for (const p of profiles) views.push(await Promise.all([{}, { suggest: '1' }, { usage: '1' }].map((x) => call('/api/style/view', token, { profile: p.id, ...x }))));
      return JSON.stringify([profiles, views]);
    }, second);
    assert.match(seen, /技术随笔/);
    assert.doesNotMatch(seen, /边做边写|合成草稿|合成文章|dash:low"/);
    const now = fingerprint(homes[1]);
    for (const [table, hash] of Object.entries(other)) assert.equal(now[table], hash, table);
    for (const table of added) assert.equal(rows(homes[1], `SELECT count(*) n FROM ${table}`)[0].n, 0, table);
  });
