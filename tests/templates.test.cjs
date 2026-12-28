const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
const { saveTask } = require('../dist/services/tasks');
const { templates, templateId, check, suggest } = require('../dist/services/templates');
const { features } = require('../dist/services/features');
const { styleView, styleChange } = require('../dist/services/style');
const { join } = require('./fixtures/styles.cjs');
const { sample } = require('../experiments/style/baseline-eval.cjs');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (n, body) => docs.import({ title: '文章' + n, genre: '随笔', language: 'zh-CN', body }).id;
  const writing = new Writing(docs, { configured: true, name: '替身', model: 'fixture', complete: async () => assert.fail('不应调用模型') });
  // 借用导入流程保存稿件，再改为无规则起草，相当于起草成功。
  const draft = (n) => {
    const task = saveTask(db, { topic: '主题' + n }).id;
    writing.manual({ task, revision: 1, body: Array.from({ length: 8 }, (_, i) => `第${n}份初稿写到了第${i}个方面——包括人员的安排，并且说明了完成的时间。`).join('') });
    db.prepare("UPDATE writing_runs SET purpose='draft',condition='plain',settings='{}' WHERE task_id=?").run(task);
  };
  const open = (profile) => {
    const view = () => styleView(db, { profile });
    return {
      view,
      found: () => styleView(db, { profile, suggest: '1' }),
      act: (data, token = view().token) => styleChange(db, { profile, token, ...data }),
      // 按作者看到的候选提交。
      take: (template, extra = {}, seal = styleView(db, { profile, suggest: '1' }).list.find((x) => x.id === template)?.seal) =>
        styleChange(db, { profile, token: view().token, action: 'adopt', template, seal, ...extra }),
    };
  };
  return { docs, db, add, draft, open, writing };
}

test('H05 模板都有对应的特征，编号不重复，逐篇给出支持、反例和不适用', () => {
  assert.equal(new Set(templates.map(templateId)).size, templates.length);
  for (const x of templates) assert.ok(features.some((f) => f.key === x.trait), x.trait);
  const s = sample({ genre: '', body: '雨停了——风还在吹。大家慢慢走回家，路上没有说话。' });
  let r = check('dash:high', 20, s);
  assert.equal(r.verdict, 'support');
  assert.deepEqual(r.lines.map((l) => l.text), ['雨停了——风还在吹。']);
  r = check('dash:low', 20, s);
  assert.equal(r.verdict, 'counter');
  assert.equal(r.lines.length, 1);
  r = check('dash:low', 60, s);
  assert.deepEqual([r.verdict, r.lines.length], ['support', 0]);
  // 末句未获准使用时不下结论。
  assert.equal(check('closeQuestion:low', 0.5, { ...s, closes: false }).verdict, 'unknown');
  assert.equal(check('已移除的模板:high', 1, s).verdict, 'unknown');
  assert.deepEqual(suggest([s, s, s, s], []), []);
});

test('H05 候选不自动保存，加入后逐篇判断，确认后才生效，来源变化后重算', (t) => {
  const { docs, db, add, draft, open } = setup(t);
  const ids = [1, 2, 3, 4, 5].map((n) => add(n, `第${n}次整理时雨已经停了。大家把记录重新看了一遍，又补上了缺少的部分。谁还记得第${n}次的结果？`));
  const profile = join(db, '随笔', ...ids);
  const { view, found, act, take } = open(profile);
  const names = () => found().list.map((x) => x.id);
  // 没有初稿时只提出每篇都一样的开头或结尾，频率类不下结论。
  assert.deepEqual(names(), ['closeQuestion:high']);
  assert.equal(found().list[0].distinct, false);
  assert.equal(view().rules.length, 1);
  for (let n = 1; n <= 5; n++) draft(n);
  const first = found().list;
  assert.ok(first.every((x) => x.distinct));
  assert.ok(names().includes('dash:low') && names().includes('closeQuestion:high'));
  assert.deepEqual(first.find((x) => x.id === 'dash:low').counts, { support: 5, counter: 0, unknown: 0 });
  assert.equal(view().rules.length, 1, '查看候选不写入数据');

  take('closeQuestion:high');
  assert.throws(() => take('closeQuestion:high'), /依据已变化/);
  assert.throws(() => take('link:high'), /依据已变化/);
  const rule = () => view().rules.find((r) => r.template === 'closeQuestion:high');
  assert.ok(!names().includes('closeQuestion:high'));
  assert.deepEqual([rule().status, rule().active, rule().counts.support], ['candidate', false, 5]);
  assert.ok(!view().choices.some((c) => c.topic === '结尾'));
  assert.throws(() => act({ action: 'edit', rule: rule().rule_id, topic: '结尾', statement: '改写观察', advice: '用问题收尾' }), /定义固定/);
  act({ action: 'status', rule: rule().rule_id, status: 'confirmed' });
  assert.equal(view().choices.find((c) => c.topic === '结尾').advice, '用一个问题结尾');

  // 人工标注优先于自动判断。
  const mark = rule().reviews[0].marks[0].segment;
  act({ action: 'evidence', rule: rule().rule_id, segment: mark, verdict: 'counter', reason: '这里只是引用' });
  assert.deepEqual([rule().counts.support, rule().counts.counter, rule().status], [4, 1, 'candidate']);

  // 旧页面的令牌不能加入候选，文章不足后候选消失。
  const old = view().token;
  docs.change(ids[4], { revision: docs.detail(ids[4]).doc.revision, action: 'enable', enabled: false });
  assert.throws(() => act({ action: 'adopt', template: 'dash:low', seal: 'x' }, old), /档案已变化/);
  assert.deepEqual(names(), []);
  assert.throws(() => take('dash:low'), /依据已变化/);
  assert.equal(rule().counts.support + rule().counts.counter, 4);

  // 停用后不再重复提出。
  docs.change(ids[4], { revision: docs.detail(ids[4]).doc.revision, action: 'enable', enabled: true });
  act({ action: 'status', rule: rule().rule_id, status: 'disabled' });
  assert.ok(!names().includes('closeQuestion:high') && names().includes('dash:low'));
});

test('H05 提问开头指向每个风格自带的规则，不重复新建，快照可回退', (t) => {
  const { db, add, open } = setup(t);
  const profile = join(db, '随笔', ...[1, 2, 3, 4, 5].map((n) => add(n, `为什么第${n}次还要核对？大家把第${n}份记录重新看了一遍，又补上了缺少的部分。`)));
  const { view, found, act, take } = open(profile);
  const own = view().rules[0].rule_id;
  assert.deepEqual(found().list.map((x) => [x.id, x.rule]), [['openQuestion:high', own]]);
  assert.throws(() => take('openQuestion:high'), /已有的对应规则/);
  act({ action: 'snapshot' });
  act({ action: 'status', rule: own, status: 'confirmed' });
  assert.deepEqual(found().list, []);
  act({ action: 'restore', snapshot: view().snapshots[0].id });
  assert.equal(found().list.length, 1);
});

test('H05 开发集候选成绩不倒退', () => {
  const { run } = require('../experiments/style/candidates.cjs');
  const { score } = require('../experiments/style/score.cjs');
  const list = run('dev', '没有初稿', 0);
  assert.equal(list.length, 5);
  for (const x of list) assert.equal(score(x.rows).precision, 1);
});
