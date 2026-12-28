const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Writing } = require('../dist/services/writing');
const { Documents } = require('../dist/services/documents');
const { impact, remove } = require('../dist/services/cleanup');
const { saveTask, saveDraft, readDraft } = require('../dist/services/tasks');
const { mergeDraft } = require('../dist/services/draft-merge');
const { changeTrace } = require('../dist/services/traces');
const { styleView, styleChange } = require('../dist/services/style');
const { join } = require('./fixtures/styles.cjs');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const mock = { configured: true, name: '替身', model: 'fixture', reply: '', complete: async () => ({ content: mock.reply, model: 'fixture', usage: null }) };
  const writing = new Writing(docs, mock);
  const ids = [1, 2, 3, 4, 5].map((n) => docs.import({ title: '文章' + n, genre: '随笔', body: `第${n}次整理时雨已经停了。大家把记录重新看了一遍。谁还记得第${n}次的结果？` }).id);
  const profile = join(db, '随笔', ...ids);
  const view = () => styleView(db, { profile });
  const act = (action, data = {}) => styleChange(db, { profile, token: view().token, action, ...data });
  // 模板规则由自动发现采用，手工规则由作者归纳。
  const adopt = (id) => {
    const x = styleView(db, { profile, suggest: '1' }).list.find((x) => x.id === id);
    act('adopt', { template: id, seal: x.seal, confirm: true });
    return view().rules.find((r) => r.template === id || r.learned === id.replace('edit/', '')).rule_id;
  };
  let n = 0;
  const start = () => saveTask(db, { topic: '稿件' + ++n, assistance: 'both', style: profile }).id;
  // 走完预览、授权、起草、合并、修改和整理的真实流程。
  const draft = async (reply, { task = start(), edit, finish = true, merge = true } = {}) => {
    mock.reply = reply;
    const query = { task, revision: 1, purpose: 'draft' };
    const keys = writing.options(query).sources.filter((s) => s.rule).map((s) => s.key);
    const plan = writing.preview({ ...query, keys });
    const { output } = await writing.send({ ticket: plan.ticket, purpose: 'draft', confirm: true });
    const run = writing.history(task)[0].id;
    if (merge) {
      const info = { task, revision: 1, run, append: true };
      const { token, patches } = mergeDraft(db, { ...info, action: 'preview' });
      mergeDraft(db, { ...info, action: 'apply', token, selected: patches.map((_, i) => i) });
      const saved = readDraft(db, task);
      if (edit) saveDraft(db, { topic: '稿件', assistance: 'both', style: profile, id: task, revision: 1, body: edit(saved.body), edit: saved.edit });
      if (finish) changeTrace(db, task, { action: 'finish', edit: readDraft(db, task).edit });
    }
    return { task, run, output };
  };
  const usage = (rule) => styleView(db, { profile, usage: '1' }).list.find((x) => x.rule === rule);
  const states = (rule) => usage(rule).items.map((x) => [x.followed, x.changed]);
  return { db, docs, profile, view, act, adopt, draft, start, usage, states };
}
const asks = '早上雨停了。大家把灯关上。谁会先出门？';
const tells = '早上雨停了。大家把灯关上。他们一起出门。';

test('H09 列出规则用于哪些稿件、初稿是否遵守、之后是否被改掉', async (t) => {
  const { adopt, draft, usage, states, act, docs, start } = setup(t);
  const rule = adopt('closeQuestion:high');
  assert.equal(usage(rule), undefined);
  const a = await draft(asks);
  await draft(tells);
  await draft(asks, { edit: (s) => s.replace('谁会先出门？', '他们先后出门。') });
  await draft(tells, { edit: (s) => s.replace('他们一起出门。', '谁会先出门？') });
  await draft(asks, { finish: false });
  await draft(asks, { merge: false });
  // 新稿件在前。
  assert.deepEqual(states(rule), [['yes', 'none'], ['yes', 'open'], ['no', 'more'], ['yes', 'back'], ['no', 'same'], ['yes', 'same']]);
  const u = usage(rule);
  assert.deepEqual([u.total, u.yes, u.no, u.back, u.hints], [6, 4, 2, 1, []]);
  assert.deepEqual(u.items[3].pairs.map((x) => [x.before, x.after]), [['谁会先出门？', '他们先后出门。']]);
  // 同一稿件多次起草只算一份，以最近一次为准。
  await draft(tells, { task: a.task, merge: false });
  assert.deepEqual([usage(rule).total, usage(rule).items[0].runs, usage(rule).items[0].followed], [6, 2, 'no']);
  // 删除模型初稿后，相关判断一起消失。
  const third = usage(rule).items.find((x) => x.changed === 'back');
  remove(docs, third.document, impact(docs, third.document).key);
  const left = usage(rule).items.find((x) => x.task === third.task);
  assert.ok(!left || (left.followed === 'unknown' && left.changed === 'none'));
  // 停用不影响已有记录，之后的稿件不再使用。
  act('status', { rule, status: 'disabled' });
  const total = usage(rule).total;
  await draft(asks, { task: start() });
  assert.equal(usage(rule).total, total);
});

test('H09 多次改掉或没有遵守时只提示，不改变规则', async (t) => {
  const { adopt, draft, usage, view } = setup(t);
  const rule = adopt('closeQuestion:high');
  const undo = { edit: (s) => s.replace('谁会先出门？', '他们先后出门。') };
  await draft(asks, undo);
  await draft(asks, undo);
  assert.deepEqual(usage(rule).hints, []);
  await draft(asks, undo);
  assert.deepEqual(usage(rule).hints, [{ kind: 'back', of: 3, count: 3 }]);
  for (let i = 0; i < 3; i++) await draft(tells);
  // 六份中三份没有遵守，未过半。
  assert.deepEqual(usage(rule).hints.map((h) => h.kind), ['back']);
  await draft(tells);
  assert.deepEqual(usage(rule).hints, [{ kind: 'missed', of: 6, count: 4 }]);
  const r = view().rules.find((x) => x.rule_id === rule);
  assert.deepEqual([r.status, r.active, r.revision], ['confirmed', true, 1]);
});

test('H09 手工规则只列出修改，不下判断。作者自己写的部分不计', async (t) => {
  const { db, profile, view, act, draft, usage, states } = setup(t);
  act('create', { topic: '结构', statement: '先叙述经过', advice: '先写经过' });
  const rule = view().rules.find((r) => r.statement === '先叙述经过').rule_id;
  const lines = styleView(db, { profile, document: view().samples[0].id }).lines;
  act('evidence', { rule, segment: lines[0].segment, verdict: 'support', reason: '核对' });
  act('status', { rule, status: 'confirmed' });
  await draft(tells, { edit: (s) => s.replace('大家把灯关上', '大家关了灯') });
  await draft(tells);
  assert.deepEqual(states(rule), [['unknown', 'same'], ['unknown', 'unknown']]);
  assert.deepEqual([usage(rule).checkable, usage(rule).items[1].edits > 0, usage(rule).hints], [false, true, []]);
});

test('H09 从修改中学来的规则，起效后长期不改也不会退出', async (t) => {
  const { db, view, adopt, draft, usage, states } = setup(t);
  const dash = { edit: (s) => s.replace('——', '，') };
  for (let i = 0; i < 3; i++) await draft('早上雨停了——灯还亮着。大家出门了。', dash);
  const rule = adopt('edit/dash:low');
  assert.equal(usage(rule), undefined, '采用前的稿件没有使用它');
  await draft('早上雨停了，灯还亮着。大家出门了。');
  await draft('早上雨停了——灯还亮着。大家出门了。', dash);
  // 没有对比稿时，完全没有就算遵守，出现过则无法比较多少。
  assert.deepEqual(states(rule), [['unknown', 'more'], ['yes', 'same']]);
  await draft('早上雨停了，灯还亮着。大家出门了。', { edit: (s) => s.replace('，', '——') });
  assert.deepEqual(states(rule)[0], ['yes', 'back']);
  for (let i = 0; i < 32; i++) await draft('早上雨停了，灯还亮着。大家出门了。');
  const r = view().rules.find((x) => x.rule_id === rule);
  assert.deepEqual([r.active, r.counts.support, r.counts.counter], [true, 4, 1]);
  const started = performance.now();
  assert.deepEqual([usage(rule).total, usage(rule).items.length], [35, 30]);
  assert.ok(performance.now() - started < 1500);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_rounds').get().n, 38);
});

test('H09 依据里没有原句可引用的规则也能用于起草', async (t) => {
  const { db, profile, view, act, draft, usage } = setup(t);
  // 句中没有破折号就是依据，无法指向某一句。
  act('create', { topic: '破折号', statement: '少用破折号', advice: '尽量不用破折号' });
  const rule = view().rules.find((r) => r.statement === '少用破折号').rule_id;
  db.prepare('INSERT INTO rule_templates VALUES(?,?,?)').run(rule, 'dash:low', 10);
  act('status', { rule, status: 'confirmed' });
  assert.equal(view().rules.find((r) => r.rule_id === rule).reviews[0].marks.length, 0);
  await draft('早上雨停了，灯还亮着。大家出门了。');
  await draft('早上雨停了——灯还亮着。大家出门了。');
  assert.deepEqual(usage(rule).items.map((x) => x.followed), ['no', 'yes']);
  assert.ok(profile);
});
