const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { styleView, styleChange } = require('../dist/services/style');
const { nearTopic } = require('../dist/services/topics');
const { join } = require('./fixtures/styles.cjs');

function setup(t, count = 5) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (n) => docs.import({ title: '文章' + n, genre: '随笔', language: 'zh-CN', body: `第${n}次整理时雨已经停了。大家把记录重新看了一遍。谁还记得第${n}次的结果？` }).id;
  const ids = Array.from({ length: count }, (_, i) => add(i + 1));
  const profile = join(db, '随笔', ...ids);
  const view = () => styleView(db, { profile });
  const act = (action, data = {}, token = view().token) => styleChange(db, { profile, token, action, ...data });
  const found = () => styleView(db, { profile, suggest: '1' }).list;
  const seal = (template) => found().find((x) => x.id === template)?.seal;
  const rule = (statement) => view().rules.find((r) => r.statement === statement);
  // 手工归纳一条规则，并在第 n 篇标注支持。
  const manual = (topic, statement, advice, n = 0) => {
    act('create', { topic, statement, advice });
    const r = rule(statement);
    act('evidence', { rule: r.rule_id, segment: r.reviews.length && styleView(db, { profile, document: ids[n] }).lines[1].segment, verdict: 'support', reason: '人工核对' });
    return r.rule_id;
  };
  const status = (id) => view().rules.find((r) => r.rule_id === id)?.status;
  const undo = (decision = view().decided[0].id) => act('undo', { decision });
  return { docs, db, add, ids, profile, view, act, found, seal, rule, manual, status, undo };
}
const end = 'closeQuestion:high';

test('H06 相近主题的判断', () => {
  for (const [a, b] of [['开头', '开篇方式'], ['结尾', '收尾'], ['句子长度', '短句'], ['开头', '开头方式'], ['人称', '自称']]) assert.ok(nearTopic(a, b), a + b);
  for (const [a, b] of [['开头', '结尾'], ['破折号', '省略号'], ['段落', '人称'], ['主题', '语气词']]) assert.ok(!nearTopic(a, b), a + b);
});

test('H06 确认、改写后确认，旧页面和已变化的依据被拒绝', (t) => {
  const { docs, ids, view, act, seal, rule, manual, undo, found } = setup(t);
  const old = { token: view().token, seal: seal(end) };
  // 文章变化后，旧令牌与旧依据都不能用。
  docs.change(ids[0], { revision: docs.detail(ids[0]).doc.revision, action: 'edit', body: '第一次整理时换了一间屋子。大家把记录看完了。谁还记得第一次的结果？' });
  assert.throws(() => act('adopt', { template: end, seal: old.seal, confirm: true }, old.token), /档案已变化/);
  assert.throws(() => act('adopt', { template: end, seal: old.seal, confirm: true }), /依据已变化/);
  assert.equal(view().rules.length, 1);
  act('adopt', { template: end, seal: seal(end), confirm: true, topic: '收尾方式', advice: '用读者关心的问题收尾' });
  let r = rule('末句是提问');
  assert.deepEqual([r.active, r.topic, r.advice, r.counts.support], [true, '收尾方式', '用读者关心的问题收尾', 5]);
  assert.equal(found().length, 0);
  // 新采用的规则可整条撤销，候选随即回来。
  undo();
  assert.equal(rule('末句是提问'), undefined);
  assert.equal(found()[0].id, end);

  const id = manual('结构', '先叙述后说明', '先写经过');
  act('edit', { rule: id, statement: '先叙述后说明', topic: '结构', advice: '先写经过再解释', confirm: true });
  r = rule('先叙述后说明');
  assert.deepEqual([r.active, r.counts.support], [true, 1], '观察不变时保留证据');
  assert.throws(() => act('edit', { rule: id, statement: '换个观察', topic: '结构', advice: '先写经过', confirm: true }), /先保存为候选/);
  act('edit', { rule: id, statement: '换个观察', topic: '结构', advice: '先写经过' });
  assert.deepEqual([rule('换个观察').status, rule('换个观察').counts.support], ['candidate', 0]);
  undo();
  assert.deepEqual([rule('先叙述后说明').active, rule('先叙述后说明').counts.support], [true, 1]);
});

test('H06 相近主题先处理再启用，按顺序撤销', (t) => {
  const { view, act, seal, rule, manual, status, undo } = setup(t);
  const a = manual('收尾方式', '最后点题', '结尾回到主题');
  act('status', { rule: a, status: 'confirmed' });
  const rules = view().rules.length;
  const offer = () => ({ template: end, seal: seal(end), confirm: true });
  // 未选择前不改变任何数据。
  let r = act('adopt', offer());
  assert.deepEqual(r.near.map((x) => [x.rule, x.same]), [[a, false]]);
  assert.equal(view().rules.length, rules);
  assert.throws(() => act('adopt', { ...offer(), replace: ['其他规则'] }), /相近的规则已变化/);
  act('adopt', { ...offer(), replace: [a] });
  assert.deepEqual([status(a), rule('末句是提问').status], ['disabled', 'confirmed']);
  assert.equal(view().choices.length, 1);
  // 一次撤销同时恢复两条规则，再撤销更早的确认。
  undo();
  assert.deepEqual([status(a), rule('末句是提问')], ['confirmed', undefined]);
  undo();
  assert.equal(status(a), 'candidate');
  assert.equal(view().decided.length, 0);

  act('status', { rule: a, status: 'confirmed' });
  act('adopt', { ...offer(), keep: true });
  assert.equal(view().choices.length, 2);
  // 主题相同时不能都保留。
  const b = rule('末句是提问').rule_id;
  act('status', { rule: b, status: 'disabled' });
  const same = { rule: b, statement: '末句是提问', topic: '收尾方式', advice: '用问题收尾', confirm: true };
  r = act('edit', { ...same, keep: true });
  assert.ok(r.near[0].same);
  act('edit', { ...same, replace: [a] });
  assert.deepEqual([status(a), status(b)], ['disabled', 'confirmed']);
  // 名称不同的独立偏好也要先提示，同名偏好本来就优先。
  act('preference', { scope: 'global', topic: '开篇', advice: '先交代背景', reason: '个人选择', active: true });
  const own = view().rules.find((x) => x.method === 'question');
  assert.equal(own.counts.support, 0);
  const c = manual('开头', '先写场景', '从场景写起');
  r = act('status', { rule: c, status: 'confirmed' });
  assert.match(r.near[0].from, /全局偏好/);
  assert.equal(status(c), 'candidate');
  assert.equal(act('status', { rule: c, status: 'confirmed', keep: true }).near, undefined);
});

test('H06 合并时转移人工证据，方向相反的规则不能合并', (t) => {
  const { db, ids, profile, act, rule, manual, status, undo, view } = setup(t);
  const a = manual('结构', '先叙述后说明', '先写经过', 0);
  const b = manual('写法', '叙述在前', '先叙述', 1);
  act('status', { rule: b, status: 'confirmed' });
  assert.throws(() => act('merge', { rule: a, into: a, topic: '结构', advice: '先写经过' }), /两条/);
  act('merge', { rule: a, into: b, topic: '结构', advice: '先写经过，再说明原因' });
  let r = rule('叙述在前');
  assert.deepEqual([status(a), r.status, r.topic, r.counts.support], ['disabled', 'candidate', '结构', 2]);
  assert.throws(() => act('merge', { rule: a, into: b, topic: '结构', advice: '先写经过' }), /未停用/);
  undo();
  r = rule('叙述在前');
  assert.deepEqual([status(a), r.status, r.topic, r.counts.support], ['candidate', 'confirmed', '写法', 1]);
  // 处理之后又标注了证据，不能再撤销，以免丢掉新标注。
  const segment = styleView(db, { profile, document: ids[2] }).lines[1].segment;
  act('evidence', { rule: b, segment, verdict: 'support', reason: '补充' });
  assert.equal(view().decided[0].undoable, false);
  assert.throws(() => undo(), /又有改动/);
  for (const [id, template] of [[a, 'dash:high'], [b, 'dash:low']]) db.prepare('INSERT INTO rule_templates VALUES(?,?,1)').run(id, template);
  assert.throws(() => act('merge', { rule: a, into: b, topic: '标点', advice: '少用' }), /方向相反/);
});

test('H06 拒绝后不再出现，依据明显增加才重新提出，可撤销', (t) => {
  const { docs, db, add, ids, profile, view, act, found, seal, undo } = setup(t);
  const before = view().token;
  act('reject', { template: end, seal: seal(end) });
  assert.notEqual(view().token, before, '其他窗口需要刷新');
  assert.deepEqual(found(), []);
  assert.deepEqual([view().decided[0].action, view().decided[0].names], ['reject', ['末句是提问']]);
  assert.equal(view().rules.length, 1, '拒绝不新建规则');
  undo();
  assert.equal(found().length, 1);
  assert.equal(found()[0].again, false);
  act('reject', { template: end, seal: seal(end) });
  join(db, '随笔', add(6), add(7));
  assert.deepEqual(found(), [], '多两篇不够');
  join(db, '随笔', add(8));
  assert.equal(found()[0].again, true);
  assert.throws(() => act('undo', { decision: 999 }), /最近一次/);
  // 其他风格不受影响。
  const other = join(db, '另一个', ...ids);
  assert.equal(styleView(db, { profile: other, suggest: '1' }).list.length, 1);
  assert.equal(styleView(db, { profile: other }).decided.length, 0);
  // 用过的规则不能靠撤销删除。
  act('adopt', { template: end, seal: seal(end), confirm: true });
  act('snapshot');
  assert.throws(() => undo(), /改为停用/);
  assert.equal(view().rules.length, 2);
  assert.ok(docs && profile);
});
