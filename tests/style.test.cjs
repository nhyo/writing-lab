const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { upgradeStatistics } = require('../dist/services/analysis');
const { describe } = require('../dist/services/statistics');
const { samplesFor } = require('../dist/services/samples');
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)),
    db = docs.db;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (body, genre = '随笔') => docs.import({ body, genre, language: 'zh-CN' });
  const change = (id, data) => docs.change(id, { revision: docs.detail(id).doc.revision, ...data });
  const profile = () => db.prepare('SELECT id FROM style_profiles WHERE genre=?').get('随笔').id;
  const read = () => samplesFor(db, profile());
  return { dir, docs, db, add, change, profile, read };
}
const metric = (view, key) => view.metrics.find((x) => x.key === key);
test('S01 分桶、引用、等权与空值', (t) => {
  const { add, read } = setup(t);
  add([15, 16, 30, 31].map((n) => '甲'.repeat(n) + '。').join('') + '\n\n> 排除。');
  const view = describe(read());
  assert.deepEqual(
    view.metrics.filter((x) => x.group === '句长').map((x) => x.total),
    [1, 2, 1],
  );
  assert.equal(metric(view, '基础/平均段长').value, 92);
  assert.equal(metric(view, '标点/。').total, 4);
  add('好！');
  assert.equal(metric(describe(read()), '句长/1–15').value, 62.5);
  assert.equal(metric(describe([]), '基础/平均段长').value, null);
});
test('S02–03 词表、连续片段与非连续原句，撤回后重建', (t) => {
  const { db, add, read, change } = setup(t);
  const d = add('🧪 我们为什么这样写呢？因为反复观察记录，所以反复观察记录。这里有什么？');
  assert.equal(
    describe(read()).metrics.some((x) => x.group === '重复表达'),
    false,
  );
  add('再反复观察记录吧。反复，观察。');
  let view = describe(read(), '连接词/因为');
  assert.equal(metric(view, '重复表达/反复观察记录').total, 3);
  assert.equal(metric(view, '语气词/呢').total, 1);
  assert.equal(metric(view, '基础/第一人称').total, 1);
  const source = view.sources.find((x) => x.id === d.id);
  assert.equal(source.top, 1);
  assert.equal(source.lines[1].hits, 1);
  assert.equal(source.lines[0].text, '🧪 我们为什么这样写呢？');
  change(d.id, {
    action: 'exclude',
    purpose: 'style',
    segment: source.lines[1].segment,
    excluded: true,
  });
  view = describe(read(), '基础/句长标准差');
  assert.equal(metric(view, '重复表达/反复观察记录'), undefined);
  const trace = view.sources.find((x) => x.id === d.id);
  assert.equal(trace.lines[1].segment, source.lines[2].segment);
  assert.equal(Math.sqrt(trace.top / trace.bottom), trace.value);
  const before = describe(read());
  db.exec('DELETE FROM analysis_inputs');
  upgradeStatistics(db);
  assert.deepEqual(describe(read()), before);
  assert.equal(read().length, 2);
});
