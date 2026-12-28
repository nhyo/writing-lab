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
const { rank } = require('../dist/services/matching');
const { saveDraft, readDraft } = require('../dist/services/tasks');
const { mergeDraft } = require('../dist/services/draft-merge');

test('正文合并 · 只接受指定改动，拒绝过期，保留撤销前后的记录', (t) => {
  const { db, writing, card, docs } = setup(t);
  const info = { task: card.id, revision: 1 };
  const save = (body, edit) =>
    saveDraft(db, { ...card.card, id: card.id, revision: 1, body, edit });
  const original = '甲。\n我的手写段落 👩‍💻。\n乙。\n';
  save(original, 0);
  const source = writing.manual({ ...info, body: '丙。\n我的手写段落 👩‍💻。\n丁。\n新增一句。\n' });
  const oldImpact = impact(docs, source.id);
  const run = writing.history(card.id)[0].id;
  const merge = (action, extra = {}) => mergeDraft(db, { ...info, action, run, ...extra });
  const read = () => readDraft(db, card.id).body;
  const { patches, token } = merge('preview');
  assert.equal(patches.length, 3);
  assert.equal(read(), original);
  for (const selected of [[], [3], [-1], [1, 1]])
    assert.throws(() => merge('apply', { token, selected }));
  assert.throws(() => merge('apply', { token, append: true, selected: [0] }));
  const { edit } = merge('apply', { token, selected: [2, 0] });
  assert.equal(read(), '丙。\n我的手写段落 👩‍💻。\n乙。\n新增一句。\n');
  assert.throws(() => merge('apply', { token, selected: [0] }), /变化/);
  assert.equal(merge('log')[0].patches.length, 2);
  merge('undo', { edit });
  assert.equal(read(), original);
  assert.ok(merge('log')[0].undone);
  const appended = merge('preview', { append: true });
  const updated = merge('apply', { append: true, token: appended.token, selected: [0] });
  assert.ok(read().startsWith(original));
  save('我又改了一次。', updated.edit);
  assert.throws(() => merge('undo', { edit: updated.edit }), /已编辑/);
  assert.equal(read(), '我又改了一次。');
  const other = writing.save({ topic: '其他草稿' });
  assert.throws(() => merge('preview', { task: other.id }));
  assert.throws(() => remove(docs, source.id, oldImpact.key), /变化/);
  const check = impact(docs, source.id);
  assert.equal(check.merges, 2);
  remove(docs, source.id, check.key);
  assert.deepEqual(merge('log'), []);
  assert.equal(read(), '我又改了一次。');
});

test('正文辅写 · 限定选区或光标，保留手改、空白和表情，阻止过期预览', async (t) => {
  const { db, writing, card, mock, send } = setup(t);
  const info = { task: card.id, revision: 1 };
  const original = '私密开头👩‍💻\n\n天气很好。\n  我的结尾';
  const save = (body, edit) =>
    saveDraft(db, { ...card.card, id: card.id, revision: 1, body, edit });
  save(original, 0);
  const read = () => readDraft(db, card.id).body;
  const start = original.indexOf('天气');
  const preview = (start, end, edit) =>
    writing.preview({ ...info, purpose: 'draft', keys: [], span: { start, end, edit } });
  assert.throws(() => preview(5, 6, 1), /表情/);
  const candidate = preview(start, start + 5, 1);
  assert.match(JSON.stringify(candidate.request), /天气很好/);
  assert.doesNotMatch(JSON.stringify(candidate.request), /私密开头|我的结尾/);
  mock.reply = () => '天气真好。';
  await send(candidate);
  const merge = (ticket, action, extra = {}) =>
    mergeDraft(db, { ...info, run: ticket, action, ...extra });
  assert.equal(read(), original);
  const suggestion = merge(candidate.ticket, 'preview');
  assert.deepEqual(suggestion.patches, [{ at: start + 2, before: '很', after: '真' }]);
  merge(candidate.ticket, 'apply', { token: suggestion.token, selected: [0] });
  assert.equal(read(), original.replace('很', '真'));
  const insert = preview(start, start, 2);
  assert.doesNotMatch(JSON.stringify(insert.request), /我的结尾/);
  mock.reply = () => '走到窗边。';
  await send(insert);
  const patch = merge(insert.ticket, 'preview');
  assert.deepEqual(patch.patches, [{ at: start, before: '', after: '走到窗边。' }]);
  const late = preview(start, start, 2);
  save('用户更新的版本。', 2);
  await assert.rejects(send(late), /正文已变化/);
  assert.throws(
    () => merge(insert.ticket, 'apply', { token: patch.token, selected: [0] }),
    /正文已变动/,
  );
  assert.equal(read(), '用户更新的版本。');
});

const { join } = require('./fixtures/styles.cjs');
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
  const card = writing.save({
    topic: '校园地图',
    genre: '技术随笔',
    style: join(db, '开发手记'),
    assistance: 'both',
  });
  const query = (purpose = 'draft') => ({ task: card.id, revision: 1, purpose });
  const options = (purpose) => writing.options(query(purpose)).sources;
  const preview = (purpose = 'draft', keys = options(purpose).map((s) => s.key)) =>
    writing.preview({ ...query(purpose), keys });
  const send = (p) => writing.send({ purpose: p.purpose, confirm: true, ticket: p.ticket });
  const add = (body, genre = '技术随笔') => {
    const d = docs.import({ body, language: 'zh-CN', genre });
    if (genre === '技术随笔') join(db, '开发手记', d.id);
    return d;
  };
  const change = (id, x) => docs.change(id, { revision: docs.detail(id).doc.revision, ...x });
  t.after(() => {
    writing.close();
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    db,
    docs,
    mock,
    writing,
    materials,
    add,
    change,
    sent,
    card,
    options,
    preview,
    send,
  };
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
  const newTask = writing.save({
    ...card.card,
    id: card.id,
    revision: 1,
    outline: '第一段\n第二段',
  });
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
  const { startPair } = require('../dist/services/pairs');
  const pair = startPair(db, { a: runs[0].id, b: runs[1].id });
  assert.equal(db.prepare('SELECT strict FROM experiment_pairs WHERE id=?').get(pair.id).strict, 1);
  assert.equal(runs[0].usage, null);
  assert.equal(runs[0].sources.length, 2);
  assert.equal(runs[0].sources.find((x) => x.kind === 'advice').rule_revision, 2);
  assert.equal(docs.list().filter((x) => x.area === 'history').length, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM style_observations').get().n, 1);
  assert.equal(options('facts').length, 1);
  const manual = writing.manual({ task: card.id, revision: 1, body: '外部成稿。' });
  assert.equal(docs.detail(manual.id).doc.area, 'history');
  assert.throws(() => docs.change(manual.id, { revision: 1, action: 'edit', origin: 'original' }));
  assert.equal(docs.import({ body: '外部成稿。' }).duplicate, true);
});

test('G06 部分提取、整篇零条、重复提取和服务重开', async (t) => {
  const { docs, writing, card, db, add, preview, send, mock, options, sent, dir } = setup(t);
  const a = add('先确定目标。再准备三组素材。');
  mock.reply = () => JSON.stringify({ items: [] });
  await send(preview('facts', [options('facts')[0].key]));
  assert.equal(docs.list()[0].material, 'waiting');
  await send(preview('facts'));
  assert.equal(docs.list()[0].material, 'done');
  assert.equal(
    db
      .prepare(
        "SELECT result_count n FROM analysis_jobs WHERE status='done' AND purpose='material'",
      )
      .get().n,
    0,
  );
  await assert.rejects(send(preview('facts')), /重复提取/);
  assert.equal(sent.length, 2);
  const second = openStore(dir);
  try {
    const read = new Writing(new Documents(second), mock);
    assert.equal(read.list().tasks[0].id, card.id);
    assert.equal(read.history(card.id).length, 2);
    assert.equal(read.history(card.id)[0].sources[0].document_id, a.id);
  } finally {
    second.db.close();
  }
});
test('G08 未配置、超时和规则用途撤回不发送旧预览', async (t) => {
  const { docs, writing, card, db, add, preview, send, mock, change, sent } = setup(t);
  const a = add('怎样比较校园地图？');
  const profile = db.prepare('SELECT id FROM style_profiles').get().id;
  styleChange(db, {
    profile,
    token: styleView(db, { profile }).token,
    rule: profile,
    action: 'status',
    status: 'confirmed',
  });
  const stale = preview();
  change(a.id, { action: 'exclude', purpose: 'style', excluded: true });
  await assert.rejects(send(stale));
  assert.equal(sent.length, 0);
  assert.ok(!JSON.stringify(preview().request).includes('用问题开篇'));
  mock.configured = false;
  await assert.rejects(send(preview()), /尚未配置/);
  assert.equal(sent.length, 0);
  mock.configured = true;
  const short = new Writing(docs, mock, 10);
  mock.reply = () => new Promise((resolve) => setTimeout(() => resolve('迟到'), 50));
  const request = short.preview({ task: card.id, revision: 1, purpose: 'draft', keys: [] });
  await assert.rejects(
    short.send({ ticket: request.ticket, purpose: 'draft', confirm: true }),
    /超时/,
  );
  assert.equal(writing.history(card.id)[0].state, 'failed');
  assert.equal(sent.length, 1);
});
test('G09 原句重合与角色数字复核、撤销用途和删除历史', async (t) => {
  const { db, docs, add, preview, send, change, writing, card, mock } = setup(t);
  const { review } = require('../dist/services/review');
  const d = add('先核对地图数据。');
  mock.reply = () => '先核对地图数据。我主导了五组实验。';
  const { output } = await send(preview());
  const id = writing.history(card.id)[0].id;
  assert.deepEqual(review(docs, id).lines[0].overlap, ['S1']);
  assert.deepEqual(review(docs, id).lines[1].markers, ['主导', '五组']);
  change(d.id, { action: 'enable', enabled: false });
  assert.equal(review(docs, id).sources[0].text, '');
  remove(docs, d.id, impact(docs, d.id).key);
  assert.equal(writing.history(card.id)[0].sources.length, 0);
  remove(docs, output.id, impact(docs, output.id).key);
  assert.equal(writing.history(card.id)[0].output, null);
  assert.equal(docs.list().length, 0);
});

test('历史稿按 GPTZero Human 选为范例，撤回外检后旧预览失效', async (t) => {
  const { docs, writing, card, options, preview, send, sent } = setup(t);
  const { localReview } = require('../dist/services/local-review');
  const check = localReview(docs, async () => ({ model: 'fixture', scores: [0.94], tokens: 8 }));
  const out = writing.manual({
    task: card.id,
    revision: 1,
    condition: 'edited',
    body: '校园地图怎么走？',
  });
  await check(out);
  assert.equal(options().length, 0);
  join(docs.db, '开发手记', out.id);
  assert.equal(options().length, 0);
  docs.setReport(out.id, { version: out.version, revision: 1, gptzero: 'Human', turnitin: '' });
  const ex = options().find((s) => s.kind === 'example');
  assert.equal(ex.version, out.version);
  const ticket = preview('draft', [ex.key]);
  await check({ ...out, clear: true });
  assert.equal(options().length, 1);
  docs.setReport(out.id, { version: out.version, revision: 2, gptzero: '', turnitin: '' });
  await assert.rejects(send(ticket));
  assert.equal(sent.length, 0);
  assert.equal(options().length, 0);
});

test('G03 统计可独立使用，文库变化后核对页不伪造历史数值', async (t) => {
  const { docs, add, writing, preview, send, card } = setup(t);
  const a = add('从这里开始。');
  add('另一个例子有多长？');
  const p = preview('draft', ['statistics']);
  const payload = JSON.parse(p.request.messages[1].content);
  assert.equal(payload.范例.length, 0);
  assert.match(payload.写法[0], /平均句长/);
  assert.ok(!JSON.stringify(payload).includes('从这里'));
  await send(p);
  const { review } = require('../dist/services/review');
  const run = writing.history(card.id)[0];
  assert.equal(run.statistics.length, 2);
  assert.equal(review(docs, run.id).sources[0].text, payload.写法[0]);
  const info = impact(docs, a.id);
  assert.equal(info.runs, 1);
  remove(docs, a.id, info.key);
  assert.equal(review(docs, run.id).sources[0].text, '');
});

test('目标字数 · 只要求整篇起草，明确写出范围，并报告实际字数', async (t) => {
  const { writing, db, docs } = setup(t);
  const card = writing.save({ topic: '夜跑', length: 1000, assistance: 'draft' });
  const info = { task: card.id, revision: card.revision, purpose: 'draft', keys: [] };
  const { edit } = saveDraft(db, { ...card.card, id: card.id, revision: card.revision, body: '我先绕着操场走了一圈。风很大。', edit: 0 });
  const whole = writing.preview(info).request;
  assert.match(whole.messages[0].content, /正文约 1000 字，写到 900 至 1100 字之间/);
  assert.equal(JSON.parse(whole.messages[1].content)['要求']['目标字数'], 1000);
  assert.equal(whole.max_tokens, 2256);
  // 润色和续写都不带整篇的字数。
  for (const span of [{ start: 0, end: 11 }, { start: 11, end: 11 }]) {
    const { request } = writing.preview({ ...info, span: { ...span, edit } });
    assert.doesNotMatch(JSON.stringify(request.messages), /1000|目标字数|length/);
  }
  for (const [size, text] of [[451, /共 451 字，目标 1000 字，明显偏短/], [950, /共 950 字，目标 1000 字$/], [1300, /明显偏长$/]]) {
    const model = new Writing(docs, {
      name: '替身',
      model: 'fixture',
      configured: true,
      complete: async () => ({ content: '字'.repeat(size - 1) + '\n 。', model: 'fixture', usage: null }),
    });
    const { ticket } = model.preview(info);
    assert.match((await model.send({ ticket, purpose: 'draft', confirm: true })).summary, text);
    model.close();
  }
});
