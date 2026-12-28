const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { castVotes, tally } = require('../dist/services/votes');
const { templates, templateId, learnable } = require('../dist/services/templates');
const { saveTask, saveDraft, readDraft } = require('../dist/services/tasks');
const { changeTrace } = require('../dist/services/traces');
const { styleView, styleChange } = require('../dist/services/style');
const { createStyle } = require('../dist/services/profiles');

const round = (before, after, ranges = [[0, before.length, 'x']], pasted = []) => ({ before, after, ranges, pasted });
const values = (...rounds) => Object.fromEntries(Object.entries(castVotes(rounds)).map(([k, v]) => [k, v.value]));

test('H07 只有表达修改计票，每份稿件每种写法最多一票', () => {
  const text = '因为下雨，大家留在屋里——谁也没有出门。但是灯还亮着，因此屋里不冷。';
  let v = castVotes([round(text, '下雨了，大家留在屋里，谁也没有出门。灯还亮着，屋里不冷。')]);
  assert.deepEqual([v.link.value, v.dash.value, v.self.value], [-1, -1, 0]);
  assert.ok(v.link.pairs.length >= 1 && v.dash.pairs.length === 1);
  // 分几次整理仍是一票。
  assert.equal(values(round('先说结果——很好。', '先说结果，很好。'), round('再说原因——下雨。', '再说原因，下雨。')).dash, -1);
  // 先改掉又加回，互相抵消。
  assert.equal(values(round('先说结果——很好。', '先说结果，很好。'), round('再说原因，下雨。', '再说原因——下雨。')).dash, 0);
  // 作者自己写的部分、粘贴的文字、整句增删都不算。
  const own = '我自己写的——这一段。';
  assert.equal(values(round(own + '模型写的一段话。', '我自己写的，这一段。模型写的一段话。', [[own.length, own.length + 8, 'x']])).dash, 0);
  assert.equal(values(round('雨停了。灯还亮着。', '雨停了。我看见他们走回来了。灯还亮着。')).self, 0);
  assert.equal(values(round('雨停了。因为天黑了，所以大家回家。灯还亮着。', '雨停了。灯还亮着。')).link, 0);
  assert.equal(values(round('雨停了——灯亮着。', '雨停了，没有灯亮着。')).dash, 0, '改动了事实');
  // 删去结尾提问是整句删除，但影响结尾写法。
  v = values(round('雨停了。灯还亮着。谁还会记得这些？', '雨停了。灯还亮着。'));
  assert.deepEqual([v.closeQuestion, v.sentence], [-1, 0]);
  v = values(round('雨停了，灯还亮着，路上没有人，风也小了。', '雨停了。灯还亮着。路上没有人。风也小了。'));
  assert.deepEqual([v.sentence, v.link, v.self], [-1, 0, 0]);
});
test('H07 最近六稿净三票，没有改动的稿件占位，反向相抵', () => {
  const list = (...n) => n.map((value) => ({ dash: { value, pairs: [] } }));
  assert.equal(tally(list(-1), 'dash', 'low'), 1);
  assert.equal(tally(list(-1, -1, -1), 'dash', 'low'), 3);
  assert.equal(tally(list(-1, -1, -1, 0, 0, 0, 0), 'dash', 'low'), 2);
  assert.equal(tally(list(-1, -1, -1, 1), 'dash', 'low'), 2);
  assert.equal(tally(list(-1, -1, -1, 1, 1, 1), 'dash', 'high'), 0);
  assert.ok(learnable.every((id) => templates.some((t) => templateId(t) === id)));
});

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const profile = createStyle(db, { name: '随笔' }).id;
  let n = 0;
  // 直接写入整理后的记录，前后文字与真实流程的格式相同。
  const add = (from, to, { style = profile, task, created } = {}) => {
    const text = `第${++n}份稿件讲早上的事。`;
    if (!task) {
      const saved = saveTask(db, { topic: '稿件' + n, ...(style ? { style } : {}) });
      task = saved.id;
      saveDraft(db, { ...saved.card, id: task, revision: 1, body: text + to, edit: readDraft(db, task).edit });
    }
    const before = text + from;
    db.prepare('INSERT INTO draft_rounds(id,task_id,before,after,ranges,pasted) VALUES(?,?,?,?,?,?)').run(randomUUID(), task, before, text + to, JSON.stringify([[0, before.length, 'x']]), '[]');
    if (created) db.prepare('UPDATE draft_rounds SET created=? WHERE task_id=?').run(created, task);
    return task;
  };
  const drop = (o) => add('雨停了——灯还亮着。', '雨停了，灯还亮着。', o);
  const back = (o) => add('雨停了，灯还亮着。', '雨停了——灯还亮着。', o);
  const same = (o) => add('雨停了，灯还亮着。', '雨停了，灯还亮着。', o);
  const view = () => styleView(db, { profile });
  const found = () => styleView(db, { profile, suggest: '1' });
  const act = (action, data = {}) => styleChange(db, { profile, token: view().token, action, ...data });
  const offer = (id) => ({ template: id, seal: found().list.find((x) => x.id === id)?.seal });
  const clear = (task) => changeTrace(db, task, { action: 'clear', confirm: true, edit: readDraft(db, task).edit });
  return { db, profile, add, drop, back, same, view, found, act, offer, clear };
}
const low = 'edit/dash:low';

test('H07 多份稿件才形成候选，反向计为反例，撤回来源后随之更新', (t) => {
  const { db, drop, back, same, view, found, act, offer, clear } = setup(t);
  const names = () => found().list.map((x) => x.id);
  const first = drop();
  for (let i = 0; i < 4; i++) drop({ task: first });
  assert.deepEqual(names(), [], '一份稿件改多次仍是一票');
  assert.equal(found().edits.count, 1);
  drop({ style: '' });
  assert.equal(found().edits.unassigned, 1);
  drop();
  const third = drop();
  assert.deepEqual(names(), [low], '不需要文章样本');
  back();
  assert.deepEqual(names(), []);
  drop();
  let x = found().list[0];
  assert.deepEqual(x.counts, { support: 4, counter: 1, unknown: 0 });
  assert.equal(x.reviews.find((r) => r.verdict === 'counter').pairs[0].after, '——');

  const old = offer(low);
  same();
  assert.throws(() => act('adopt', { ...old, confirm: true }), /依据已变化/);
  act('adopt', { ...offer(low), confirm: true });
  const rule = () => view().rules.find((r) => r.learned === 'dash:low');
  assert.deepEqual([rule().active, rule().counts.support, rule().counts.counter], [true, 4, 1]);
  assert.equal(view().choices[0].advice, '尽量不用破折号');
  assert.deepEqual(names(), []);
  assert.throws(() => act('evidence', { rule: rule().rule_id, segment: 'x', verdict: 'support', reason: '试' }), /不能标注/);
  // 删除修改记录后支持减少，全部删除后规则退出。
  clear(third);
  assert.equal(rule().counts.support, 3);
  for (const { id } of [...rule().reviews]) clear(id);
  assert.deepEqual([rule().active, view().choices.length], [false, 0]);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_rounds').get().n, 1);
});

test('H07 改主意后提出相反的候选，与旧规则先处理再启用', (t) => {
  const { drop, back, view, found, act, offer } = setup(t);
  for (let i = 0; i < 3; i++) drop();
  act('adopt', { ...offer(low), confirm: true });
  for (let i = 0; i < 5; i++) back();
  assert.deepEqual(found().list.map((x) => x.id), ['edit/dash:high']);
  const rule = view().rules.find((r) => r.learned === 'dash:low');
  const data = { ...offer('edit/dash:high'), confirm: true };
  assert.equal(act('adopt', data).near[0].rule, rule.rule_id);
  act('adopt', { ...data, replace: [rule.rule_id] });
  assert.deepEqual(view().choices.map((c) => c.advice), ['适当使用破折号补充说明']);
  act('undo', { decision: view().decided[0].id });
  assert.deepEqual(view().choices.map((c) => c.advice), ['尽量不用破折号']);
});

test('H07 拒绝后需要三份新的稿件才重新提出', (t) => {
  const { db, drop, view, found, act, offer } = setup(t);
  for (let i = 0; i < 4; i++) drop({ created: '2026-01-01 00:00:00' });
  act('reject', offer(low));
  assert.deepEqual(found().list, []);
  assert.deepEqual(view().decided[0].names, ['少用破折号']);
  db.prepare("UPDATE rule_reviews SET created='2026-01-02 00:00:00'").run();
  drop();
  drop();
  assert.deepEqual(found().list, []);
  drop();
  assert.equal(found().list[0].again, true);
});

test('H07 开发集成绩不倒退', () => {
  const { run } = require('../experiments/style/learning-eval.cjs');
  const { score } = require('../experiments/style/score.cjs');
  for (const reverse of [false, true]) {
    const s = score(run('dev', reverse, [10])[0].rows);
    assert.ok(s.precision >= 0.87 && s.recall >= 0.79 && s.falsePerBlank <= 0.1, JSON.stringify(s));
  }
});
