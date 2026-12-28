const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { rankTest, adjust, median } = require('../dist/services/ranks');
const { baseline } = require('../dist/services/baseline');
const { references } = require('../dist/services/references');
const { styleView } = require('../dist/services/style');
const { sample } = require('../experiments/style/baseline-eval.cjs');
const { Writing } = require('../dist/services/writing');
const { saveTask } = require('../dist/services/tasks');
const { join } = require('./fixtures/styles.cjs');

test('H04 秩检验与校正符合手算结果', () => {
  const near = (a, b, d = 1e-9) => assert.ok(Math.abs(a - b) < d, a + ' ≠ ' + b);
  // 完全分开时，C(10,5)=252 种分法里只有两端各一种。
  near(rankTest([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]), 2 / 252);
  near(rankTest([1, 2], [3, 4]), 1 / 3);
  near(rankTest([1, 1, 1], [1, 1, 1]), 1);
  // 有并列时与逐一枚举一致。
  const x = [1, 2, 2, 5], y = [2, 3, 5, 6, 7], all = [...x, ...y];
  const rank = (v) => all.filter((a) => a < v).length + (all.filter((a) => a === v).length + 1) / 2;
  const mean = (4 * 10) / 2, gap = Math.abs(x.reduce((n, v) => n + rank(v), 0) - mean);
  let hit = 0, total = 0;
  for (let m = 0; m < 512; m++) {
    const pick = all.filter((_, i) => m & (1 << i));
    if (pick.length !== 4) continue;
    total++;
    if (Math.abs(pick.reduce((n, v) => n + rank(v), 0) - mean) >= gap - 1e-9) hit++;
  }
  near(rankTest(x, y), hit / total);
  // 大样本近似与精确计算接近。
  const a = Array.from({ length: 21 }, (_, i) => i), b = Array.from({ length: 20 }, (_, i) => i + 6.5);
  near(rankTest(a, b), rankTest(a.slice(0, 20), b), 0.02);
  assert.deepEqual(adjust([0.01, 0.04, 0.03, 0.5]).map((v) => +v.toFixed(4)), [0.04, 0.0533, 0.0533, 0.5]);
  assert.equal(median([3, 1, 2, 10]), 2.5);
});

const plain = (n, genre = '随笔') =>
  sample({ genre, body: Array.from({ length: 6 }, (_, i) => `团队在第${n + i}周整理了会议记录并核对了相关的数据来源。大家随后讨论了下一步的安排，也确认了负责的人员。`).join('\n') });
const asking = (n, genre = '随笔') => {
  const s = plain(n, genre);
  return sample({ genre, body: '这件事到底该怎么做？\n' + s.obs.map((o) => o.text).join('') });
};
const trait = (list, key) => list.find((r) => r.feature.key === key);
test('H04 稳定、体裁差异与样本门槛', () => {
  const drafts = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => plain(n));
  const five = [1, 2, 3, 4, 5].map((n) => asking(n));
  let r = trait(baseline(five, drafts), 'openQuestion');
  assert.equal(r.direction, 'high');
  assert.ok(r.steady && r.known && !r.firm);
  // 四篇只列数值。没有对比稿时只判断是否稳定。
  r = trait(baseline(five.slice(1), drafts), 'openQuestion');
  assert.ok(!r.known && !r.steady && !r.direction);
  r = trait(baseline(five, drafts.slice(4)), 'openQuestion');
  assert.ok(r.steady && !r.direction && r.q === null);
  // 与对比稿相同的写法不算个人特点。
  assert.ok(baseline([11, 12, 13, 14, 15].map((n) => plain(n)), drafts).every((x) => !x.direction));
  // 只在一种体裁里出现。
  r = trait(baseline([...five, ...[1, 2, 3, 4].map((n) => plain(n, '报告'))], drafts), 'openQuestion');
  assert.ok(r.mixed && !r.steady && !r.direction);
  assert.ok(baseline([], []).every((x) => !x.known && !x.steady && !x.direction));
});

test('H04 只用无规则完整初稿对比，停用一篇后立即重算', (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), db = docs.db;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ids = [1, 2, 3, 4, 5].map((n) => docs.import({ title: '文章' + n, genre: '随笔', language: 'zh-CN', body: `为什么第${n}次还要核对？我们把记录重新看了一遍。` }).id);
  const profile = join(db, '随笔', ...ids);
  const view = (extra = {}) => styleView(db, { profile, habits: '1', ...extra });
  let v = view({ focus: 'openQuestion' });
  const open = (x) => x.traits.find((r) => r.key === 'openQuestion');
  assert.ok(open(v).steady);
  assert.equal(v.drafts.count, 0);
  assert.equal(open(v).usual, null);
  assert.match(open(v).values[0].lines[0].text, /^为什么第1次/);
  assert.equal(v.traits.find((r) => r.key === 'link').values[0].lines, undefined);
  docs.change(ids[0], { revision: docs.detail(ids[0]).doc.revision, action: 'enable', enabled: false });
  v = view();
  assert.equal(v.articles, 4);
  assert.ok(!open(v).known && !open(v).steady);
  assert.deepEqual(references(db), []);

  // 借用导入流程保存稿件，再改为起草用途，相当于起草成功。
  const writing = new Writing(docs, { configured: true, name: '替身', model: 'fixture', complete: async () => assert.fail('不应调用模型') });
  const long = (n) => Array.from({ length: 8 }, (_, i) => `模型初稿第${n}份写到了第${i}个方面的安排，并且说明了负责人员和完成时间。`).join('');
  const add = (n, set = {}, task = saveTask(db, { topic: '主题' + n }).id, body = long(n)) => {
    writing.manual({ task, revision: 1, body });
    const run = writing.history(task)[0].id;
    const all = { purpose: 'draft', condition: 'plain', settings: '{}', ...set };
    db.prepare('UPDATE writing_runs SET purpose=?,condition=?,settings=? WHERE id=?').run(all.purpose, all.condition, all.settings, run);
    return task;
  };
  const task = add(1);
  add(2, {}, task);
  add(3, { condition: 'combined' });
  add(4, { purpose: 'import' });
  add(5, { settings: '{"span":{"start":0,"end":3}}' });
  add(6, {}, undefined, '太短的初稿不参与对比。');
  // 同一草稿只取最近一份，用过规则、导入、局部修改和过短的都排除。
  const used = references(db);
  assert.equal(used.length, 1);
  assert.match(used[0].obs[0].text, /第2份/);
  assert.equal(view().drafts.count, 1);
  for (let n = 7; n < 11; n++) add(n);
  docs.change(ids[0], { revision: docs.detail(ids[0]).doc.revision, action: 'enable', enabled: true });
  assert.equal(view().drafts.count, 5);
  assert.equal(open(view()).direction, 'high');
});

test('H04 开发集成绩不倒退', () => {
  const { run } = require('../experiments/style/baseline-eval.cjs');
  const r = run('dev', 0.05, 10, 6);
  assert.ok(r.precision >= 0.93 && r.recall >= 0.56, JSON.stringify(r));
});
