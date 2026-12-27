const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Materials } = require('../dist/services/materials');
const { Writing } = require('../dist/services/writing');
const { DeepSeek } = require('../dist/services/provider');
const { styleView, styleChange } = require('../dist/services/style');
const { impact, remove } = require('../dist/services/cleanup');
const { baseline } = require('../dist/services/baseline');
const { rank } = require('../dist/services/matching');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/write-test-'));
  const docs = new Documents(openStore(dir)),
    db = docs.db;
  const materials = new Materials(docs);
  const sent = [];
  const mock = {
    name: '本机替身',
    configured: true,
    model: 'fixture',
    reply: () => '第一份中文测试稿。',
    async complete(request, signal) {
      sent.push(request);
      return { content: await this.reply(request, signal), model: 'fixture-v1', usage: null };
    },
  };
  const writing = new Writing(docs, mock, 500);
  const card = writing.save({ topic: '校园地图', assistance: 'both' });
  const query = (purpose = 'draft') => ({ task: card.id, revision: 1, purpose });
  const options = (purpose) => writing.options(query(purpose)).sources;
  const preview = (purpose = 'draft', keys = options(purpose).map((s) => s.key)) =>
    writing.preview({ ...query(purpose), keys });
  const send = (p) => writing.send({ purpose: p.purpose, confirm: true, ticket: p.ticket });
  const add = (body, genre = '技术随笔') => docs.import({ body, language: 'zh-CN', genre });
  const change = (id, x) => docs.change(id, { revision: docs.detail(id).doc.revision, ...x });
  t.after(() => {
    writing.close();
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db, docs, mock, writing, materials, add, change, sent, card, options, preview, send };
}
test('G01–04 任务版本、自动匹配、体裁与用途隔离、事实歧义', (t) => {
  const { add, change, options, writing, materials, card, docs } = setup(t);
  const a = add('校园地图让我想到寻路。'),
    b = add('校园地图实验有三组。');
  add('课程报告。', '课程报告');
  change(a.id, { action: 'exclude', purpose: 'material', excluded: true });
  change(b.id, { action: 'exclude', purpose: 'style', excluded: true });
  const fact = materials.save({
    segment: docs.detail(b.id).materialIds[0],
    statement: '校园地图实验三组',
    verification: 'verified',
  });
  materials.save({ statement: '校园地图冲突', verification: 'conflict' });
  assert.deepEqual(
    options('rules').map((x) => x.document),
    [a.id],
  );
  assert.deepEqual(
    options('facts')
      .map((x) => x.document)
      .includes(a.id),
    false,
  );
  assert.deepEqual(
    options().map((x) => x.kind),
    ['example', 'fact'],
  );
  assert.equal(options()[1].material, fact.id);
  assert.equal(options()[1].chosen, true);
  materials.save({ statement: '校园地图实验四组', verification: 'verified' });
  assert.equal(
    options()
      .filter((x) => x.kind === 'fact')
      .some((x) => x.chosen),
    false,
  );
  assert.ok(rank('地图 API', ['无关', '地图 API'], (x) => x)[0].score > 0);
  const newTask = writing.save({ ...card.card, id: card.id, revision: 1, outline: '第一段\n第二段' });
  assert.equal(newTask.revision, 2);
  assert.throws(() => options(), /任务已变化/);
  assert.throws(() => writing.save({ id: card.id, topic: '过期', revision: 1 }));
});
test('G05–06 证据校验、整批回滚、分用途确认、真实零候选和删除', async (t) => {
  const { docs, add, db, preview, mock, send, materials, card, writing } = setup(t);
  const quote = '我整理了三组地图数据。';
  const a = add(quote);
  const evidence = [{ slot: 'S1', quote, verdict: 'support' }];
  const rule = { topic: '开头', statement: '给出数量', advice: '开篇提到数量', evidence };
  const fact = { owner: '本人', statement: '整理三组数据', evidence };
  const respond = (items) => (mock.reply = () => JSON.stringify({ items }));
  respond([rule, { ...rule, evidence: [{ ...evidence[0], slot: 'S2' }] }]);
  await assert.rejects(send(preview('rules')), /编号/);
  assert.equal(db.prepare('SELECT count(*) n FROM extracted_rules').get().n, 0);
  respond([rule]);
  await send(preview('rules'));
  const profile = db.prepare('SELECT id FROM style_profiles').get().id;
  const result = styleView(db, { profile });
  assert.equal(result.rules.find((x) => x.extracted).counts.support, 1);
  assert.equal(result.choices.length, 0);
  const p = preview('facts');
  await assert.rejects(writing.send({ ticket: p.ticket, confirm: true, purpose: 'rules' }));
  respond([fact, { ...fact, evidence: [{ slot: 'S1', quote: '被篡改的原句' }] }]);
  await assert.rejects(send(preview('facts')), /引句/);
  assert.equal(materials.list().length, 0);
  respond([fact]);
  await send(preview('facts'));
  assert.equal(materials.list()[0].available, false);
  assert.equal(materials.list()[0].refs[0].document_id, a.id);
  const b = add('另一个短句。');
  respond([]);
  const sample = docs.detail(b.id).materialIds[0];
  await send(preview('facts', [sample]));
  assert.match(writing.history(card.id)[0].summary, /0 条/);
  remove(docs, a.id, impact(docs, a.id).key);
  assert.equal(materials.list().length, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM extracted_rules').get().n, 0);
});
test('G07–08 一次授权、过期、撤回、迟到结果、取消、超预算', async (t) => {
  const { docs, add, change, preview, send, mock, writing, sent, card } = setup(t);
  const a = add('私有原文。');
  const p = preview();
  await assert.rejects(writing.send({ ticket: p.ticket, purpose: 'draft', confirm: false }));
  await assert.rejects(send(p));
  const stale = preview();
  change(a.id, { action: 'enable', enabled: false });
  await assert.rejects(send(stale));
  assert.equal(sent.length, 0);
  assert.ok(!JSON.stringify(preview().request).includes('私有原文'));
  change(a.id, { action: 'enable', enabled: true });
  mock.reply = () => {
    change(a.id, { action: 'enable', enabled: false });
    return '迟到的结果。';
  };
  await assert.rejects(send(preview()));
  assert.equal(docs.list().length, 1);
  mock.reply = () => new Promise(() => {});
  const next = preview();
  const request = send(next);
  writing.cancel(next.ticket);
  await assert.rejects(request, /取消/);
  assert.equal(writing.history(card.id)[0].state, 'cancelled');
  const huge = writing.save({
    topic: '很长',
    outline: '长'.repeat(10000),
    facts: '甲'.repeat(5000),
    constraints: '乙'.repeat(3000),
    assistance: 'draft',
  });
  assert.throws(
    () => writing.preview({ task: huge.id, revision: 1, purpose: 'draft', keys: [] }),
    /预算/,
  );
  const offline = writing.save({ topic: '离线' });
  assert.throws(
    () => writing.preview({ task: offline.id, revision: 1, purpose: 'draft', keys: [] }),
    /未允许/,
  );
});
test('G02 DeepSeek 协议、密钥边界和错误映射，不连接外网', async () => {
  const signal = new AbortController().signal;
  const fake = (code, payload) =>
    new DeepSeek('hidden', 'demo', async (url, opts) => {
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(opts.headers.Authorization, 'Bearer hidden');
      assert.equal(opts.redirect, 'error');
      return Response.json(payload, { status: code });
    });
  for (const [code, pattern] of [
    [401, /认证/],
    [402, /余额/],
    [408, /超时/],
    [429, /受限/],
    [503, /繁忙/],
  ])
    await assert.rejects(fake(code, {}).complete({}, signal), pattern);
  await assert.rejects(
    fake(200, { choices: [{ finish_reason: 'length' }] }).complete({}, signal),
    /截断/,
  );
  await assert.rejects(fake(200, {}).complete({}, signal), /格式/);
  const result = await fake(200, {
    choices: [{ finish_reason: 'stop', message: { content: '首稿' } }],
  }).complete({}, signal);
  assert.equal(result.usage, null);
  await assert.rejects(new DeepSeek('').complete({}, signal), /未配置/);
});
test('G09–10 同题范例和档案对照、用量与历史隔离', async (t) => {
  const { db, add, preview, send, docs, writing, card, options } = setup(t);
  add('如何开发校园地图？');
  const profile = db.prepare('SELECT id FROM style_profiles').get().id;
  styleChange(db, {
    profile,
    token: styleView(db, { profile }).token,
    action: 'status',
    rule: profile,
    status: 'confirmed',
  });
  const example = options().find((x) => x.kind === 'example');
  const first = preview('draft', [example.key]),
    second = preview();
  assert.equal(first.condition, 'example');
  assert.equal(second.condition, 'combined');
  assert.ok(!JSON.stringify(first.request).includes(example.document));
  await send(first);
  await assert.rejects(send(first));
  await send(second);
  const runs = writing.history(card.id);
  assert.equal(runs[0].settings.comparison, runs[1].settings.comparison);
  assert.equal(runs[0].usage, null);
  assert.equal(runs[0].sources.length, 2);
  assert.equal(runs[0].sources.find((x) => x.kind === 'advice').rule_revision, 2);
  assert.equal(baseline(db).filter((x) => x.area === 'history').length, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM style_observations').get().n, 1);
  assert.equal(options('facts').length, 1);
  const manual = writing.manual({ task: card.id, revision: 1, body: '外部成稿。' });
  assert.equal(docs.detail(manual.id).doc.area, 'history');
  assert.throws(() => docs.change(manual.id, { revision: 1, action: 'edit', origin: 'original' }));
  assert.equal(docs.import({ body: '外部成稿。' }).duplicate, true);
});
