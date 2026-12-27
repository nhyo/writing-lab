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
  const card = writing.save({ topic: '开发日志', assistance: 'draft' });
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
    db.prepare('SELECT count(*) n FROM style_profile_sources WHERE document_id=?').get(id).n,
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
