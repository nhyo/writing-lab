const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
const { review } = require('../dist/services/review');
const { revisionView, reviseDraft } = require('../dist/services/revisions');
const { impact, remove } = require('../dist/services/cleanup');
const original = '我参与了三组实验。\r\n\r\n后来，我才发现问题。👩🏽‍💻';
function setup(t, body = original) {
  const dir = fs.mkdtempSync(path.resolve('private/revision-'));
  const docs = new Documents(openStore(dir)),
    db = docs.db;
  const sent = [];
  const provider = {
    name: '本机替身',
    model: 'mock',
    configured: true,
    revision: 1,
    async complete(body, signal, check) {
      check?.();
      sent.push(body);
      return { content: await this.reply(body, signal), model: this.model, usage: null };
    },
  };
  const writing = new Writing(docs, provider, 1000);
  const card = writing.save({ topic: '开发日志', genre: '技术随笔', assistance: 'draft' });
  const manual = (body) => writing.manual({ task: card.id, revision: 1, body });
  const { id, version } = manual(body);
  const view = () => revisionView(docs, id);
  const stamp = () => ({ base: view().doc.current_id, revision: view().doc.revision });
  const save = (input) => reviseDraft(docs, id, { ...stamp(), ...input });
  t.after(() => {
    writing.close();
    if (db.isOpen) {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      db.close();
    }
    fs.rmSync(dir, { force: true, recursive: true });
  });
  return { dir, docs, db, writing, card, id, version, manual, view, stamp, save, sent, provider };
}
test('R01 历史稿追加、过期写入、恢复、跨文章隔离和重启', (t) => {
  const { dir, docs, db, writing, card, id, version, manual, view, save, stamp } = setup(t);
  const stale = stamp(),
    other = manual('另一篇稿件。');
  const next = save({ action: 'edit', body: '修改后的第二版。' });
  assert.throws(() => reviseDraft(docs, id, { ...stale, action: 'edit', body: '并行稿' }), /更新/);
  assert.throws(() => save({ action: 'restore', version: other.version }));
  assert.throws(() => revisionView(docs, id, other.version));
  assert.throws(() => save({ action: 'edit', body: ' ' }));
  assert.throws(() => revisionView(docs, docs.import({ body: '普通文章。' }).id));
  const run = writing.history(card.id).find((r) => r.document_id === id);
  assert.equal(run.output, version);
  assert.equal(review(docs, run.id).body, original);
  assert.equal(review(docs, run.id, next.version).body, '修改后的第二版。');
  assert.throws(() => review(docs, run.id, other.version));
  const third = save({ action: 'restore', version });
  assert.equal(view().version.body, original);
  assert.equal(view().version.parent_id, next.version);
  assert.equal(view().version.restored_from, version);
  assert.equal(view().versions.length, 3);
  assert.equal(
    db.prepare('SELECT count(*) n FROM style_memberships WHERE document_id=?').get(id).n,
    0,
  );
  assert.equal(db.prepare('SELECT count(*) n FROM material_evidence').get().n, 0);
  db.close();
  const reopened = new Documents(openStore(dir));
  try {
    assert.equal(revisionView(reopened, id).version.id, third.version);
    assert.equal(revisionView(reopened, id, next.version).version.body, '修改后的第二版。');
    assert.equal(revisionView(reopened, id).version.body, original);
  } finally {
    reopened.db.close();
  }
});
test('R10 恢复不能越过字素边界，历史稿不会继承报告资格', (t) => {
  const { docs, id, version, save, view } = setup(t, 'e\u0301原文。');
  docs.setReport(id, { revision: view().doc.revision, version, gptzero: 'Human', turnitin: '' });
  assert.equal(docs.detail(id).report.passed, 1);
  save({ action: 'edit', body: 'e正文。' });
  assert.equal(docs.detail(id).report, undefined);
  save({ action: 'lock', start: 0, end: 1 });
  assert.throws(() => save({ action: 'restore', version }), /解锁/);
  assert.equal(view().version.body, 'e正文。');
});
test('R10 局部调用用量、待采纳版本、删除影响和过期授权', async (t) => {
  const { db, docs, writing, provider, id, stamp, view } = setup(t, '第一句。第二句。');
  const m = writing.revisions;
  provider.complete = async () => ({
    content: '{"edits":[{"id":"E1","text":"新句。"}]}',
    usage: { input: 100, output: 12 },
    model: 'real-name',
  });
  const p = m.preview(id, { ...stamp(), start: 0, end: 4, instruction: '缩写' });
  const stale = impact(docs, id).key;
  await m.send({ ticket: p.ticket, confirm: true });
  assert.throws(() => remove(docs, id, stale), /变化/);
  assert.equal(view().calls[0].usage.output, 12);
  assert.equal(impact(docs, id).revisions, 1);
  remove(docs, id, impact(docs, id).key);
  m.forget(id);
  assert.throws(() => m.apply({ ticket: p.ticket, accepted: ['E1'] }), /失效/);
  for (const table of ['revision_runs', 'revision_proposals'])
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
});
test('R09 确认每次采样、能力分流、参数指纹与关键句保护', async (t) => {
  const { provider, db, docs, card, writing, sent } = setup(t);
  const query = { task: card.id, revision: 1, purpose: 'draft', keys: [] };
  const preview = (experiment) => writing.preview({ ...query, experiment });
  assert.throws(() => preview('cold'));
  Object.assign(provider, {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    thinking: 'disabled',
    reply: () => '我发现了问题。',
  });
  assert.throws(() => preview('full'));
  provider.thinking = 'enabled';
  assert.throws(() => preview('cold'));
  provider.thinking = 'disabled';
  const a = preview('cold'),
    b = preview('warm');
  assert.deepEqual({ ...a.request, temperature: 0.9 }, b.request);
  assert.equal(a.request.temperature, 0.3);
  const send = (p) => writing.send({ ticket: p.ticket, confirm: true, purpose: 'draft' });
  await send(a);
  await assert.rejects(() => send(a));
  await send(b);
  assert.equal(sent.length, 2);
  const runs = writing.history(card.id);
  assert.notEqual(runs[0].settings.comparison, runs[1].settings.comparison);
  const pair = startPair(db, { a: runs[0].id, b: runs[1].id });
  const arm = { text: '完成', ms: 30, complete: true, errors: 0, actions: 2 };
  assert.equal(finishPair(db, { id: pair.id, vote: 'left', arms: [arm, arm] }).sampling, 'temperature');
  provider.model = 'deepseek-v4-pro';
  assert.equal(preview('full').request.top_p, 1);
  assert.equal(preview('narrow').request.top_p, 0.9);
  assert.throws(() => writing.manual({ ...query, anchors: true, body: '没有空缺。' }));
  const anchor = writing.manual({ ...query, anchors: true, body: '开始。 【补写】结束。' });
  const v = revisionView(docs, anchor.id);
  const key = writing.history(card.id)[0].id;
  assert.equal(v.locks.length, 2);
  assert.throws(() => startPair(db, { a: key, b: runs[0].id }), /补写/);
  reviseDraft(docs, anchor.id, {
    base: v.version.id,
    revision: v.doc.revision,
    action: 'patch',
    start: 0,
    end: v.version.body.length,
    values: ['过程。'],
  });
  const final = revisionView(docs, anchor.id).version.body;
  assert.equal(final, '开始。 过程。结束。');
  assert.ok(startPair(db, { a: key, b: runs[0].id }).arms.some((a) => a.body === final));
  assert.equal(sent.length, 2);
});
const { burden, startPair, finishPair, pairsFor } = require('../dist/services/pairs');
test('R08 盲评位置固定、首稿冻结、揭晓一次、删除联动', (t) => {
  const { db, manual, writing, card, save, id, docs } = setup(t);
  manual('另一份初稿');
  const [a, b] = writing.history(card.id).map((x) => x.id);
  const p = startPair(db, { a, b });
  assert.equal(impact(docs, id).pairs, 1);
  assert.deepEqual(Object.keys(p.arms[0]), ['body']);
  save({ action: 'edit', body: '后来的改稿' });
  assert.deepEqual(startPair(db, { a: b, b: a }), p);
  const arm = { ms: 100, errors: 1, actions: 2, text: '手改稿', complete: true };
  const form = {
    id: p.id,
    vote: 'neither',
    notes: '风格有差距',
    arms: [arm, { ...arm, complete: false }],
  };
  const pending = impact(docs, id).key;
  const done = finishPair(db, form);
  assert.throws(() => remove(docs, id, pending), /变化/);
  assert.equal(done.strict, false);
  assert.equal(done.result.arms[1].burden, null);
  assert.deepEqual(startPair(db, { id: p.id }), done);
  assert.equal(burden('甲👩🏽‍💻', '甲乙'), 50);
  assert.equal(burden(original, original.replaceAll('\r', '')), 0);
  assert.throws(() => finishPair(db, form));
  remove(docs, id, impact(docs, id).key);
  assert.equal(pairsFor(db, card.id).length, 0);
});
const { feedback } = require('../dist/services/feedback');
test('R05–R06 人工事实分流、确认体裁偏好、撤回、粘贴、撤销、删除', (t) => {
  const { save, view, docs, db, card, writing, id, stamp, version } = setup(
    t,
    '我主导了五组实验。\n深刻认识。',
  );
  save({ action: 'edit', body: '我参与了三组实验。\n后来发现。' });
  const edits = view().edits;
  const fact = edits.find((x) => x.kind === 'fact'),
    words = edits.find((x) => x.kind === 'wording');
  assert.ok(fact && words);
  const act = (e, decision, extra = {}) =>
    feedback(docs, id, { event: e.id, decision, ...stamp(), ...extra });
  const advice = { topic: '转折', advice: '先写观察' };
  assert.throws(() => act(fact, 'preference', advice));
  act(fact, 'fact', { statement: '我参与了三组实验。', confirm: true });
  assert.equal(db.prepare('SELECT count(*) n FROM material_evidence').get().n, 1);
  const opts = (c) =>
    writing
      .options({ task: c.id, revision: 1, purpose: 'draft' })
      .sources.some((s) => s.text.includes('先写观察'));
  assert.equal(opts(card), false);
  act(words, 'preference', advice);
  assert.equal(opts(card), true);
  assert.equal(opts(writing.save({ topic: '课程', genre: '报告' })), false);
  assert.throws(() => act(words, 'preference', advice));
  act(words, 'disable');
  assert.equal(opts(card), false);
  save({ action: 'edit', pasted: true, body: '粘贴的段落。' });
  assert.ok(view().edits.every((x) => x.actor === 'paste'));
  assert.throws(() => act(view().edits[0], 'preference', advice));
  save({ action: 'edit', body: '待撤销。' });
  const gone = view().edits[0];
  save({ action: 'restore', version });
  assert.throws(() => act(gone, 'preference', advice));
  assert.ok(view().edits.every((x) => x.actor === 'restore'));
  remove(docs, id, impact(docs, id).key);
  assert.equal(db.prepare('SELECT count(*) n FROM edit_events').get().n, 0);
});
test('R04 只发选中片段、逐项采纳，确认唯一，拒绝无效或过期响应', async (t) => {
  const { id, stamp, writing, save, provider, sent, view } = setup(t, '私人甲。固定。私人乙。');
  const m = writing.revisions;
  save({ action: 'lock', start: 4, end: 7 });
  const preview = () => m.preview(id, { ...stamp(), start: 2, end: 9, instruction: '精简' });
  const send = (p) => m.send({ ticket: p.ticket, confirm: true });
  const p = preview();
  assert.ok(!JSON.stringify(p.request).includes('固定'));
  assert.ok(!JSON.stringify(p.request).includes('私人甲'));
  await assert.rejects(() => m.send({ ticket: p.ticket }));
  assert.equal(sent.length, 0);
  for (const edits of [
    [],
    [
      { id: 'E1', text: 'a' },
      { id: 'E1', text: 'b' },
    ],
    [
      { id: 'E3', text: 'a' },
      { id: 'E2', text: 'b' },
    ],
    [
      { id: 'E1', text: '' },
      { id: 'E2', text: 'b' },
    ],
  ]) {
    provider.reply = () => JSON.stringify({ edits });
    await assert.rejects(() => send(preview()), /编号/);
  }
  provider.reply = () =>
    JSON.stringify({
      edits: [
        { id: 'E2', text: '新' },
        { id: 'E1', text: '甲乙。' },
      ],
    });
  const stale = preview();
  await send(stale);
  provider.revision++;
  assert.throws(() => m.apply({ ticket: stale.ticket, accepted: ['E1'] }), /变化/);
  await assert.rejects(() => send(p), /变化/);
  const q = preview();
  await send(q);
  assert.deepEqual(sent.at(-1), q.request);
  await assert.rejects(() => send(q));
  assert.equal(view().versions.length, 1);
  const apply = () => m.apply({ ticket: q.ticket, accepted: ['E1'] });
  apply();
  assert.equal(view().version.body, '私人甲乙。固定。私人乙。');
  assert.throws(apply);
  const late = preview();
  provider.reply = () => {
    save({ action: 'unlock', start: 5, end: 8 });
    return '{"edits":[]}';
  };
  await assert.rejects(() => send(late), /更新/);
  const stop = preview();
  provider.reply = () => new Promise(() => {});
  const result = send(stop);
  m.cancel(stop.ticket);
  await assert.rejects(() => result, /取消/);
  assert.equal(view().versions.length, 2);
});
const { changes, fromTextarea } = require('../dist/services/changes');
test('R02 差异可逆、移动歧义、长文降级和 CRLF', () => {
  for (const [a, b] of [
    [original, original.replace('👩🏽‍💻', '👨‍💻')],
    ['甲\n乙\n丙\n', '乙\n甲\n丙\n'],
    ['甲\n乙\n甲\n', '乙\n甲\n甲\n'],
    ['长'.repeat(16000), '短'.repeat(16000)],
  ]) {
    const { pieces, coarse } = changes(a, b);
    assert.equal(
      pieces
        .filter((x) => x.kind !== 'add')
        .map((x) => x.text)
        .join(''),
      a,
    );
    assert.equal(
      pieces
        .filter((x) => x.kind !== 'remove')
        .map((x) => x.text)
        .join(''),
      b,
    );
    if (a === original) assert.equal(pieces.find((x) => x.kind === 'remove').text, '👩🏽‍💻');
    if (a === '甲\n乙\n丙\n') assert.ok(pieces.some((x) => x.move));
    if (a === '甲\n乙\n甲\n') assert.ok(!pieces.some((x) => x.text === '甲\n' && x.move));
    if (a.length > 1000) assert.equal(coarse, true);
  }
  assert.equal(
    fromTextarea(original, original.replaceAll('\r', '').replace('三', '四')),
    original.replace('三', '四'),
  );
});
test('R03 保护锁句、移动锁、选区外原文与并发冲突', (t) => {
  const { save, stamp, docs, view, id, version } = setup(t);
  const stale = stamp();
  assert.throws(() => save({ action: 'lock', start: 0, end: original.length - 2 }));
  assert.throws(() => save({ action: 'lock', start: 0, end: original.indexOf('\n') }));
  const lock = { start: 1, end: 8 };
  save({ action: 'lock', ...lock });
  assert.throws(() => reviseDraft(docs, id, { ...stale, action: 'edit', body: '非法覆盖' }));
  assert.throws(() => save({ action: 'edit', body: '非法覆盖' }));
  assert.throws(() => save({ action: 'slots', ...lock }));
  const range = { start: 0, end: original.indexOf('问题') };
  const { slots } = save({ action: 'slots', ...range });
  assert.equal(slots.length, 2);
  save({ action: 'patch', ...range, values: ['我们', '。'] });
  assert.equal(view().version.body, '我们' + original.slice(1, 8) + '。' + original.slice(range.end));
  assert.deepEqual({ ...view().locks[0] }, { start: 2, end: 9 });
  assert.throws(() => save({ action: 'restore', version }));
  save({ action: 'unlock', start: 2, end: 9 });
  save({ action: 'restore', version });
  assert.equal(view().version.body, original);
});
