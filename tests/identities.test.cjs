const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { buildApp } = require('../dist/app');
const { Documents } = require('../dist/services/documents');
const { openStore } = require('../dist/db/connection');
const { chromium } = require('playwright-core');

function start(t, detect) {
  const dir = fs.mkdtempSync(path.resolve('private/personas-'));
  const docs = new Documents(openStore(dir));
  const original = docs.import({
    title: '既有文库',
    body: '旧文章内容。',
    language: 'zh-CN',
    genre: '技术随笔',
  });
  docs.db.close();
  let app = buildApp(dir, undefined, detect);
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function call(token, resource, payload, status = 200, method = payload ? 'POST' : 'GET') {
    const headers = { host: '127.0.0.1', origin: 'http://127.0.0.1' };
    if (token) headers['x-lab-token'] = token;
    const res = await app.inject({ url: '/api/' + resource, method, headers, payload });
    assert.equal(res.statusCode, status, resource + ' ' + res.body.slice(0, 140));
    return res.json();
  }
  const enter = async (params, token) =>
    (await call(token || (await call(null, 'session')).token, 'session', params)).token;
  return {
    app,
    enter,
    call,
    dir,
    original,
    async restart() {
      await app.close();
      app = buildApp(dir, undefined, detect);
    },
  };
}

test('本机身份隔离文库、风格、素材、历史和原件，切换后旧令牌失效，重启保留文库', async (t) => {
  const { dir, call, enter, restart, original } = start(t, async () => ({
    scores: [0.7],
    tokens: 10,
    model: 'fixture',
  }));
  const initial = await call(null, 'session');
  await call(null, 'library', undefined, 401);
  await call(initial.token, 'library', undefined, 401);
  await call(initial.token, 'documents', { body: '禁止写入' }, 401);
  await call(initial.token, 'session', { id: '../default' }, 400);
  const a = await enter({ id: 'default' });
  const otherA = await enter({ id: 'default' });
  const article = {
    title: '甲的记录',
    body: '图书馆的钟停了。',
    language: 'zh-CN',
    file: { name: '甲.txt', bytes: Buffer.from('图书馆的钟停了。').toString('base64') },
  };
  const doc = await call(a, 'documents', article);
  await call(a, 'local-review', { version: doc.version });
  await call(a, 'materials', { statement: '甲的素材', verification: 'verified' });
  await call(a, 'experiments', { version: 1, data: { textA: '实验甲', meta: '甲的实验' } });
  const task = await call(a, 'writing/tasks', { topic: '仅甲可见', assistance: 'draft' });
  const query = { task: task.id, revision: 1 };
  const out = await call(a, 'writing/import', { ...query, body: '甲的历史稿。' });
  const preview = await call(a, 'writing/preview', { ...query, keys: [], purpose: 'draft' });
  const first = await call(a, 'library');
  assert.ok(first.documents.some((x) => x.id === original.id));
  assert.ok(first.experiments.length && first.profiles.length && first.materials.length);
  const b = await enter({ name: '乙' }, a);
  await call(a, 'library', undefined, 401);
  await call(a, 'documents', { body: '不应写入' }, 403);
  await call(b, 'session', { name: ' 乙 ' }, 400);
  await call(b, 'session', { name: '   ' }, 400);
  const picker = await call(b, 'session');
  assert.doesNotMatch(JSON.stringify(picker), /仅甲可见|甲的记录|甲的素材|甲的实验/);
  const empty = await call(b, 'library?identity=default');
  for (const key of ['documents', 'profiles', 'materials', 'experiments'])
    assert.deepEqual(empty[key], []);
  assert.deepEqual((await call(b, 'writing')).tasks, []);
  assert.deepEqual(await call(b, 'search?q=' + encodeURIComponent('图书馆')), []);
  assert.deepEqual(await call(b, 'writing/' + task.id + '/history'), []);
  await call(b, 'writing/import', { ...query, body: '越界' }, 400);
  await call(b, 'writing/send', { purpose: 'draft', ticket: preview.ticket, confirm: true }, 400);
  await call(b, 'style/view', { profile: first.profiles[0].id }, 400);
  await call(b, 'local-review', { version: doc.version }, 400);
  await call(
    b,
    'documents/' + doc.id + '/report',
    { version: doc.version, revision: 1, gptzero: 'Human', turnitin: '' },
    400,
  );
  await call(b, 'documents/' + doc.id, undefined, 400);
  await call(b, 'documents/' + out.id, undefined, 400);
  await call(b, 'documents/' + doc.id, { action: 'edit', revision: 1, body: '越界' }, 400);
  const impact = await call(otherA, 'documents/' + doc.id + '/impact');
  await call(b, 'documents/' + doc.id, { key: impact.key }, 400, 'DELETE');
  const copy = await call(b, 'documents', { ...article, title: '乙的记录' });
  assert.equal(copy.duplicate, false);
  assert.notEqual(copy.id, doc.id);
  const files = path.join(dir, 'identities', picker.current, 'originals');
  assert.equal(fs.readdirSync(files).length, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'originals')).length, 1);
  assert.equal((await call(otherA, 'documents/' + doc.id)).review.label, 'Human');
  assert.equal((await call(b, 'documents/' + copy.id)).review, undefined);
  await restart();
  await call(b, 'library', undefined, 401);
  const nextB = await enter({ id: picker.current });
  assert.deepEqual(
    (await call(nextB, 'library')).documents.map((d) => d.title),
    ['乙的记录'],
  );
  const key = (await call(nextB, 'documents/' + copy.id + '/impact')).key;
  await call(nextB, 'documents/' + copy.id, { key }, 200, 'DELETE');
  assert.equal(fs.readdirSync(files).length, 0);
  assert.equal(fs.readdirSync(path.join(dir, 'originals')).length, 1);
  const nextA = await enter({ id: 'default' }, nextB);
  assert.deepEqual(await call(nextA, 'library'), first);
});

test('切换时尚未完成的自检只写回发起身份', async (t) => {
  let resume, mark;
  const started = new Promise((resolve) => (mark = resolve));
  const { call, enter, original } = start(
    t,
    () =>
      new Promise((resolve) => {
        resume = resolve;
        mark();
      }),
  );
  const a = await enter({ id: 'default' });
  const check = call(a, 'local-review', { version: original.version });
  await started;
  const b = await enter({ name: '新身份' }, a);
  resume({ model: 'fixture', tokens: 10, scores: [0.8] });
  await check;
  assert.equal((await call(b, 'library')).documents.length, 0);
  const next = await enter({ id: 'default' }, b);
  assert.equal((await call(next, 'documents/' + original.id)).review.label, 'Human');
});

test('Chrome 创建、切换、刷新、独立标签页及手机布局', async (t) => {
  const { app } = start(t);
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const errors = [];
  context.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)));
  context.on('request', (r) => {
    if (!r.url().startsWith(url + '/')) errors.push(r.url());
  });
  context.setDefaultTimeout(6000);
  try {
    const page = await context.newPage();
    const see = (p, s) => p.getByText(s, { exact: true }).first().waitFor();
    const option = (p, name) => p.locator('.identity-option').filter({ hasText: name }).click();
    const shot = async (file) => {
      assert.ok(
        await page.evaluate(() =>
          [document.documentElement, document.querySelector('dialog')].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
        ),
      );
      if (process.env.LAB_SCREENSHOTS)
        await page.screenshot({ path: path.join('private', file + '.png') });
    };
    await page.goto(url);
    await see(page, '既有文库');
    await page.locator('#identity').click();
    await page.fill('#new-alias', '第二位作者');
    await page.getByText('创建并进入').click();
    await see(page, '从一篇原稿开始');
    assert.doesNotMatch(await page.locator('body').innerText(), /既有文库/);
    await page.getByText('粘贴第一篇原稿').click();
    await page.fill('[name=title]', '乙的散文');
    await page.fill('[name=body]', '我记得那天下了很大的雪。');
    await page.getByText('保存文章').click();
    await see(page, '乙的散文');
    await page.reload();
    await see(page, '乙的散文');
    const cloneReady = page.waitForEvent('popup');
    await page.evaluate(() => {
      window.open('/', '_blank');
    });
    const clone = await cloneReady;
    await see(clone, '乙的散文');
    const second = await context.newPage();
    await second.goto(url);
    await see(second, '选择本机身份');
    assert.doesNotMatch(await second.locator('body').innerText(), /乙的散文|既有文库/);
    await option(second, '默认用户');
    await see(second, '既有文库');
    await page.locator('#identity').click();
    await shot('identity-desktop');
    for (const width of [820, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await shot('identity-' + width);
    }
    await option(page, '默认用户');
    await see(page, '既有文库');
    await clone.getByText('乙的散文').click();
    await clone.locator('dialog .prose').getByText('我记得那天下了很大的雪。').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /乙的散文/);
    await page.locator('#identity').click();
    await option(page, '第二位作者');
    await see(page, '乙的散文');
    await second.reload();
    await see(second, '既有文库');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
