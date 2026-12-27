const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { buildApp } = require('../dist/app');
const { chromium } = require('playwright-core');

const primary = 'https://api.deepseek.com';
const synthetic = 'sk-TEST-DO-NOT-USE-112233';
const config = {
  revision: 0,
  baseUrl: primary,
  model: 'deepseek-v4-pro',
  thinking: 'enabled',
  action: 'replace',
  key: synthetic,
};
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/settings-'));
  const calls = [];
  const old = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'fixture-environment';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options });
    if (options.headers.Authorization === 'Bearer reject')
      return Response.json({ error: synthetic }, { status: 401 });
    if (url.endsWith('/models')) return Response.json({ data: [{ id: config.model }] });
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '模拟写作结果。' } }],
      model: config.model,
    });
  });
  let app = buildApp(dir);
  t.after(async () => {
    await app.close();
    if (old === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function api(token, resource, payload, status = 200) {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + resource,
      payload,
      headers: {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        ...(token ? { 'x-lab-token': token } : {}),
      },
    });
    assert.equal(res.statusCode, status, res.body.slice(0, 180));
    assert.ok(!res.body.includes(synthetic) && !res.body.includes('fixture-environment'));
    return res.json();
  }
  async function enter(data = { id: 'default' }) {
    return (await api((await api(null, 'session')).token, 'session', data)).token;
  }
  return {
    dir,
    api,
    enter,
    app,
    calls,
    async restart() {
      await app.close();
      app = buildApp(dir);
    },
  };
}

test('模型设置按身份隔离，连接测试要确认，仅请求模型列表，禁止转发到未知地址', async (t) => {
  const { api, enter, calls } = setup(t);
  const a = await enter(),
    b = await enter({ name: '作者二' });
  const path = 'model-settings',
    probe = path + '/test';
  const first = await api(a, path);
  assert.equal(first.source, 'environment');
  assert.equal((await api(b, path)).configured, false);
  await api(null, path, undefined, 401);
  await api(b, path, { ...config, key: '', action: 'environment' }, 400);
  await api(a, probe, config, 400);
  const keep = { ...config, action: 'keep', key: '', confirm: true };
  await api(a, probe, { ...keep, baseUrl: first.urls[1] }, 400);
  await api(
    a,
    probe,
    { ...config, confirm: true, baseUrl: 'https://api.deepseek.com.example.org' },
    400,
  );
  assert.equal(calls.length, 0);
  assert.equal((await api(a, probe, { ...config, confirm: true })).available, true);
  assert.equal(calls[0].url, primary + '/models');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, undefined);
  assert.equal(calls[0].redirect, 'error');
  assert.equal(calls[0].headers.Authorization, 'Bearer ' + synthetic);
  assert.deepEqual(await api(a, path), first);
  assert.match((await api(a, probe, { ...config, confirm: true, key: 'reject' }, 400)).error, /认证/);
  assert.equal((await api(a, probe, { ...keep, model: 'unknown' })).available, false);
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer fixture-environment');
  await api(a, path, { ...keep, action: 'clear' });
  assert.equal((await api(a, path)).configured, false);
  await api(a, path, keep, 400);
  await api(a, path, { ...keep, revision: 1, action: 'environment' });
  assert.equal((await api(a, path)).configured, true);
});

test(
  'Windows 真实 DPAPI 存取、服务重启、更换密钥撤回预览、请求参数与日志隔离',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { api, enter, dir, calls, restart } = setup(t);
    let a = await enter();
    const save = 'model-settings';
    const result = await api(a, save, config);
    assert.equal(result.source, 'personal');
    assert.equal(result.configured, true);
    assert.equal(calls.length, 0);
    const file = path.join(dir, 'writing-lab.sqlite');
    assert.ok(!fs.readFileSync(file).includes(Buffer.from(synthetic)));
    await restart();
    a = await enter();
    const b = await enter({ name: '新身份' });
    assert.equal((await api(b, save)).configured, false);
    assert.deepEqual(await api(a, save), result);
    const task = await api(a, 'writing/tasks', { topic: '只发给写作接口', assistance: 'draft' });
    const preview = () =>
      api(a, 'writing/preview', { task: task.id, revision: 1, purpose: 'draft', keys: [] });
    const send = (p, status = 200) =>
      api(a, 'writing/send', { ticket: p.ticket, confirm: true, purpose: 'draft' }, status);
    const first = await preview();
    assert.equal(first.request.thinking.type, 'enabled');
    assert.equal(first.baseUrl, primary);
    await send(first);
    assert.equal(calls.at(-1).headers.Authorization, 'Bearer ' + synthetic);
    assert.deepEqual(JSON.parse(calls.at(-1).body), first.request);
    const history = await api(a, 'writing/' + task.id + '/history');
    assert.equal(history[0].settings.thinking, 'enabled');
    const old = await preview();
    const changed = await api(a, save, { ...config, revision: 1, key: 'key-rotated' });
    await send(old, 400);
    assert.equal(calls.length, 1);
    const other = {
      ...config,
      revision: changed.revision,
      baseUrl: result.urls[1],
      thinking: 'disabled',
      model: 'test/text-1',
      key: 'compatible-test',
    };
    await api(a, save, { ...other, key: '', action: 'keep' }, 400);
    await api(a, save, other);
    const p = await preview();
    assert.equal(p.request.thinking, undefined);
    await send(p);
    assert.equal(calls[1].url, other.baseUrl + '/chat/completions');
    assert.equal(calls[1].headers.Authorization, 'Bearer compatible-test');
    assert.equal(
      (await api(a, save, { ...other, revision: 3, key: '', action: 'clear' })).configured,
      false,
    );
    assert.equal((await api(a, 'writing')).provider.configured, false);
    assert.ok(!fs.readFileSync(file).includes(Buffer.from(synthetic)));
  },
);

test(
  'Chrome 模型设置，两处入口、取消测试、保存、重开和窄屏',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { app, calls } = setup(t);
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    const browser = await chromium.launch(
      process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('request', (req) => {
      if (!req.url().startsWith(url + '/')) errors.push(req.url());
    });
    const click = (name) => page.getByRole('button', { name, exact: true }).click();
    const field = (name) => page.locator('#model-form [name=' + name + ']');
    async function shot(file) {
      assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
      if (process.env.LAB_SCREENSHOTS) await page.screenshot({ path: 'private/' + file + '.png' });
    }
    try {
      await page.goto(url);
      await page.getByText('从一篇原稿开始').waitFor();
      await page.locator('#identity').click();
      await click('模型设置');
      await field('model').selectOption(config.model);
      await field('thinking').selectOption('enabled');
      await field('key').fill(synthetic);
      await shot('settings-desktop');
      page.once('dialog', (dialog) => dialog.dismiss());
      await click('测试连接');
      assert.equal(calls.length, 0);
      page.once('dialog', (dialog) => dialog.accept());
      await click('测试连接');
      await page.getByText('连接成功，列表包含所选模型。', { exact: false }).waitFor();
      await click('保存设置');
      await page.locator('dialog').waitFor({ state: 'hidden' });
      await click('写作台');
      await click('模型设置');
      await page.getByText('个人密钥已加密保存').waitFor();
      assert.equal(await field('key').inputValue(), '');
      assert.equal(await field('model').inputValue(), config.model);
      assert.equal(await field('thinking').inputValue(), 'enabled');
      await page.setViewportSize({ width: 320, height: 820 });
      await shot('settings-narrow');
      await field('service').selectOption('compatible');
      await field('model').fill('test/text-1');
      await click('保存设置');
      await page.getByText('请为新地址输入对应的密钥', { exact: false }).waitFor();
      await click('清除密钥');
      await click('保存设置');
      await page.locator('dialog').waitFor({ state: 'hidden' });
      assert.equal(calls.length, 1);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
