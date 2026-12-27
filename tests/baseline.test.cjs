const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { baseline, record } = require('../dist/services/baseline');
const { remove, impact } = require('../dist/services/cleanup');
test('G00 版本、同日复测、空置信度、纠错、重启及级联清理', (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/check-test-'));
  let docs = new Documents(openStore(dir));
  t.after(() => {
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const a = docs.import({ body: '一篇合成稿。', origin: 'ai' });
  const read = () => baseline(docs.db).find((d) => d.version === a.version);
  const save = (x) =>
    record(docs.db, {
      version: a.version,
      revision: read().revision ?? 0,
      action: 'log',
      cohort: 'plain',
      batch: '合成试验',
      date: '2024-02-29',
      label: 'Human',
      ...x,
    });
  assert.throws(() => save({ cohort: 'original' }));
  for (const values of [
    { confidence: -1 },
    { confidence: 101 },
    { confidence: '0' },
    { date: '2025-02-29' },
    { date: '9999-10-31' },
    { label: 'invalid' },
  ])
    assert.throws(() => save(values));
  assert.equal(read().revision, null);
  save({ action: 'group' });
  assert.equal(read().latest, null);
  save({ confidence: 0 });
  const check = impact(docs, a.id);
  assert.throws(() => save({ revision: 0 }));
  save({ label: 'Mixed', confidence: null });
  save({ date: '2024-02-01', confidence: 90 });
  assert.throws(() => remove(docs, a.id, check.key));
  docs.change(a.id, { action: 'edit', revision: 1, body: '修订后的合成稿。' });
  docs.db.close();
  docs = new Documents(openStore(dir));
  assert.equal(baseline(docs.db)[0].latest, null);
  assert.equal(read().latest.label, 'Mixed');
  assert.equal(read().latest.confidence, null);
  assert.equal(read().history.length, 3);
  save({ action: 'remove', id: read().latest.id });
  assert.equal(read().latest.confidence, 0);
  assert.equal(docs.list()[0].origin, 'ai');
  assert.equal(docs.db.prepare('SELECT count(*) n FROM style_observations').get().n, 0);
  remove(docs, a.id, impact(docs, a.id).key);
  assert.equal(docs.db.prepare('SELECT count(*) n FROM external_checks').get().n, 0);
});
