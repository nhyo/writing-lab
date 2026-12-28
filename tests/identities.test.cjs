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
  const draftPath = 'writing/' + task.id + '/draft';
  const blank = await call(a, draftPath);
  assert.equal(blank.body, '');
  const update = { ...task.card, id: task.id, revision: 1, edit: 0, body: '  甲的手写草稿\n' };
  const saved = await call(a, 'writing/drafts', update);
  assert.equal(saved.revision, 1);
  assert.equal(saved.edit, 1);
  await call(otherA, 'writing/drafts', { ...update, topic: '过期修改', body: '' }, 400);
  assert.deepEqual(await call(a, draftPath), { ...saved, body: update.body, check: null });
  assert.doesNotMatch(JSON.stringify(await call(a, 'writing')), /手写草稿/);
  const query = { task: task.id, revision: 1 };
  const out = await call(a, 'writing/import', { ...query, body: '甲的历史稿。' });
  const preview = await call(a, 'writing/preview', { ...query, keys: [], purpose: 'draft' });
  const style = await call(a, 'styles', { action: 'create', name: '甲的风格' });
  await call(a, 'styles/members', { documents: [doc.id], add: [style.id] });
  const own = await call(a, 'genres', { action: 'create', name: '甲的体裁' });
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
  await call(b, draftPath, undefined, 400);
  await call(b, 'writing/drafts', update, 400);
  assert.deepEqual(await call(b, 'search?q=' + encodeURIComponent('图书馆')), []);
  assert.deepEqual(await call(b, 'writing/' + task.id + '/history'), []);
  await call(b, 'writing/import', { ...query, body: '越界' }, 400);
  await call(b, 'writing/send', { purpose: 'draft', ticket: preview.ticket, confirm: true }, 400);
  await call(b, 'style/view', { profile: first.profiles[0].id }, 400);
  assert.ok(!empty.genres.some((g) => g.name === '甲的体裁'));
  await call(b, 'documents', { body: '越界体裁。', genreId: own.id }, 400);
  await call(b, 'styles/members', { documents: [doc.id], add: [style.id] }, 400);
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
test('R10 修订、编辑反馈、模型预览和盲评记录遵守身份隔离', async (t) => {
  const { call, enter } = start(t);
  const a = await enter({ id: 'default' }),
    b = await enter({ name: '另一个文库' });
  const task = await call(a, 'writing/tasks', { topic: '修订隔离', assistance: 'draft' });
  const make = (body) => call(a, 'writing/import', { task: task.id, revision: 1, body });
  const d = await make('甲的原始记录。');
  await make('乙的原始记录。');
  const path = 'revisions/' + d.id;
  const stamp = { base: d.version, revision: 1 };
  await call(b, path, undefined, 400);
  await call(b, path, { ...stamp, action: 'edit', body: '更改' }, 400);
  await call(b, path + '/preview', { ...stamp, start: 0, end: 1, instruction: '更改' }, 400);
  await call(a, path, { ...stamp, action: 'edit', body: '我的原始记录。' });
  const event = (await call(a, path)).edits[0];
  await call(b, path + '/feedback', { event: event.id, decision: 'ignore', revision: 2 }, 400);
  const runs = await call(a, 'writing/' + task.id + '/history');
  const pair = await call(a, 'pairs/start', { a: runs[0].id, b: runs[1].id });
  assert.deepEqual(await call(b, 'pairs/' + task.id), []);
  await call(b, 'pairs/start', { id: pair.id }, 400);
  assert.equal((await call(a, path)).version.body, '我的原始记录。');
});

test('只删除当前用户，拒绝错误昵称和旧确认，保留其他文库，最后一个用户不复活', async (t) => {
  const { dir, call, enter, restart } = start(t);
  const a = await enter({ id: 'default' });
  const a2 = await enter({ id: 'default' });
  const b = await enter({ name: '乙' });
  const bid = (await call(b, 'session')).current;
  const file = { name: '文件.txt', bytes: Buffer.from('原件一').toString('base64') };
  for (const token of [a, b]) await call(token, 'documents', { body: '原件一', file });
  await call(a, 'materials', { statement: '个人事实', verification: 'verified' });
  const task = await call(a, 'writing/tasks', { topic: '测试任务' });
  await call(a, 'writing/import', { task: task.id, revision: task.revision, body: '历史稿。' });
  const preview = (token) => call(token, 'session/deletion');
  const remove = (token, data, status = 200) => call(token, 'session', data, status, 'DELETE');
  const first = await preview(a);
  assert.deepEqual(
    [first.articles, first.files, first.materials, first.tasks, first.drafts],
    [2, 1, 1, 1, 1],
  );
  await remove(b, first, 400);
  await remove(a, { ...first, name: '乙' }, 400);
  await remove(a2, first, 400);
  await remove((await call(null, 'session')).token, first, 400);
  await call(a2, 'documents', { body: '新加入的文稿。' });
  await remove(a, first, 400);
  assert.equal((await preview(a)).articles, 3);
  const extra = path.join(dir, 'originals', 'unmanaged.txt');
  fs.writeFileSync(extra, '保留');
  assert.equal((await remove(a, await preview(a))).pending, 0);
  assert.equal(fs.existsSync(path.join(dir, 'writing-lab.sqlite')), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'originals')), ['unmanaged.txt']);
  assert.equal(fs.readFileSync(extra, 'utf8'), '保留');
  for (const old of [a, a2]) await call(old, 'library', undefined, 401);
  await call((await call(null, 'session')).token, 'session', { id: 'default' }, 400);
  assert.equal((await call(b, 'library')).documents.length, 1);
  const folder = path.join(dir, 'identities', bid);
  assert.equal(fs.readdirSync(path.join(folder, 'originals')).length, 1);
  await restart();
  assert.deepEqual(
    (await call(null, 'session')).identities.map((x) => x.id),
    [bid],
  );
  const last = await enter({ id: bid });
  assert.equal((await remove(last, await preview(last))).pending, 0);
  assert.equal(fs.existsSync(folder), false);
  await restart();
  assert.deepEqual((await call(null, 'session')).identities, []);
  assert.equal(fs.existsSync(path.join(dir, 'writing-lab.sqlite')), false);
  const reborn = await enter({ name: '乙' });
  assert.notEqual((await call(reborn, 'session')).current, bid);
  assert.equal((await call(reborn, 'library')).documents.length, 0);
});
test('文件清理失败不恢复身份，重启后可继续清理', async (t) => {
  const { dir, call, enter, restart } = start(t);
  const token = await enter({ name: '占用测试' });
  const { id } = await call(token, 'session/deletion');
  await call(token, 'documents', {
    body: '测试原件。',
    file: { name: '文章.txt', bytes: Buffer.from('测试原件。').toString('base64') },
  });
  const home = path.join(dir, 'identities', id);
  const originals = path.join(home, 'originals');
  const file = path.join(originals, fs.readdirSync(originals)[0]);
  // A directory where a managed file should be cannot be removed recursively.
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  fs.writeFileSync(path.join(file, 'keep.txt'), '保留');
  const preview = await call(token, 'session/deletion');
  assert.equal((await call(token, 'session', preview, 200, 'DELETE')).pending, 1);
  await call(token, 'library', undefined, 401);
  await restart();
  const session = await call(null, 'session');
  assert.equal(session.pending, 1);
  assert.ok(!session.identities.some((x) => x.id === id));
  assert.equal(fs.readFileSync(path.join(file, 'keep.txt'), 'utf8'), '保留');
  fs.unlinkSync(path.join(file, 'keep.txt'));
  fs.rmdirSync(file);
  assert.equal((await call(session.token, 'session/cleanup', {})).pending, 0);
  assert.equal(fs.existsSync(home), false);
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
  await call(a, 'session/deletion', undefined, 400);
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
    // 后台标签页的动画帧会被限速，先切到前台再操作。
    await page.bringToFront();
    await page.locator('#identity').click();
    await shot('identity-desktop');
    for (const width of [820, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await shot('identity-' + width);
    }
    await option(page, '默认用户');
    await see(page, '既有文库');
    await clone.bringToFront();
    await clone.getByText('乙的散文').click();
    await clone.locator('dialog .prose').getByText('我记得那天下了很大的雪。').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /乙的散文/);
    await page.bringToFront();
    await page.locator('#identity').click();
    await option(page, '第二位作者');
    await see(page, '乙的散文');
    await second.reload();
    await see(second, '既有文库');
    await page.locator('#identity').click();
    await page.getByRole('button', { name: '删除当前用户' }).click();
    await page.getByRole('button', { name: '取消' }).click();
    await page.getByRole('button', { name: '删除当前用户' }).click();
    const confirm = page.getByRole('button', { name: '永久删除用户' });
    await page.fill('[name=confirmation]', '默认用户');
    assert.equal(await confirm.isDisabled(), true);
    await page.fill('[name=confirmation]', '第二位作者');
    await shot('identity-delete-narrow');
    await page.setViewportSize({ width: 1280, height: 850 });
    await shot('identity-delete-desktop');
    await confirm.click();
    await see(page, '选择本机身份');
    await see(clone, '选择本机身份');
    for (const p of [page, clone])
      assert.doesNotMatch(await p.locator('body').innerText(), /乙的散文|第二位作者/);
    await second.bringToFront();
    await second.reload();
    await see(second, '既有文库');
    await second.locator('#identity').click();
    await second.getByRole('button', { name: '删除当前用户' }).click();
    await second.fill('[name=confirmation]', '默认用户');
    await second.getByRole('button', { name: '永久删除用户' }).click();
    await see(second, '目前没有本机用户，请创建一个新身份。');
    await second.fill('#new-alias', '测试新身份');
    await second.getByText('创建并进入').click();
    await see(second, '从一篇原稿开始');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
