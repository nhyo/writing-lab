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
const { carry, changeTrace, draftEdits, setRecording } = require('../dist/services/traces');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/traces-test-'));
  const docs = new Documents(openStore(dir));
  const { db } = docs;
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const task = saveTask(db, { topic: '合成草稿' });
  const read = () => readDraft(db, task.id);
  const save = (body, extra = {}) => saveDraft(db, { ...task.card, id: task.id, revision: 1, body, edit: read().edit, ...extra });
  // 借用导入流程保存稿件，再改为起草用途，相当于起草成功。
  const writing = new Writing(docs, { configured: true, name: '替身', model: 'fixture', complete: async () => assert.fail('不应调用模型') });
  const model = (body, purpose = 'draft') => {
    const { id: doc } = writing.manual({ task: task.id, revision: 1, body });
    const { id: run } = writing.history(task.id)[0];
    db.prepare('UPDATE writing_runs SET purpose=? WHERE id=?').run(purpose, run);
    return { run, doc };
  };
  const merge = (run, append = true) => {
    const info = { task: task.id, revision: 1, run, append };
    const { token, patches } = mergeDraft(db, { ...info, action: 'preview' });
    return mergeDraft(db, { ...info, action: 'apply', token, selected: patches.map((_, i) => i) });
  };
  const view = () => draftEdits(db, task.id);
  const act = (action, extra = {}) => changeTrace(db, task.id, { action, edit: read().edit, ...extra });
  return { db, docs, task, read, save, model, merge, view, act };
}
const own = '这一段是我自己写的，讲早上出门。\n';
const generated = '首先，窗外的雨停了。其次，路边的树长高了。总之，值得一提的是，这是一个安静的早晨。';
const pairs = (list) => list.map((e) => [e.before, e.after]);

test('H03 只记录对模型文字的修改，自动保存多次仍只比较一次', (t) => {
  const { save, model, merge, view, act, read } = setup(t);
  save(own);
  assert.equal(view().open, null);
  merge(model(generated).run);
  assert.equal(read().body, own + generated);
  assert.deepEqual(view().open.edits, []);
  // 逐步保存，中间状态不计入。
  for (const step of ['总之，', '总之', '总', '']) save(own.replace('早上', '清晨') + generated.replace('总之，', step));
  const { open } = view();
  assert.deepEqual(pairs(open.edits), [['总之，', '']]);
  assert.equal(open.edits[0].kind, 'delete');
  act('finish');
  assert.equal(view().rounds.length, 1);
  assert.deepEqual(view().open.edits, []);
  assert.equal(view().open.reviewed, true);
  act('finish');
  assert.equal(view().rounds.length, 1, '重复整理不增加空记录');
  // 整理后继续修改，只记新增部分。
  save(read().body.replace('值得一提的是，', ''));
  assert.deepEqual(pairs(view().open.edits), [['值得一提的是，', '']]);
  assert.throws(() => act('finish', { edit: 1 }), /其他页面/);
});
test('H03 没有改动也能整理，作者插入的文字之后再改不算模型文字', (t) => {
  const { save, model, merge, view, act, read } = setup(t);
  merge(model(generated).run);
  act('finish');
  assert.deepEqual(view().rounds.map((r) => r.edits.length), [0]);
  save(read().body.replace('路边的树', '我家门口那排槐树'));
  act('finish');
  save(read().body.replace('我家门口那排', '巷口'));
  assert.ok(view().open.edits.every((e) => !/家门|巷口/.test(e.before + e.after)), JSON.stringify(view().open.edits));
});
test('H03 撤销合并、再次合并和导入的成稿', (t) => {
  const { save, model, merge, view, act, read, db, task } = setup(t);
  save(own);
  const { edit } = merge(model(generated).run);
  const undo = (n) => mergeDraft(db, { task: task.id, revision: 1, action: 'undo', edit: n });
  undo(edit);
  assert.equal(view().open, null);
  assert.equal(view().rounds.length, 0);
  // 导入的成稿可能是作者自己写的。
  merge(model('这是手动导入的另一段。', 'import').run);
  save(read().body.replace('手动', ''));
  assert.equal(view().open, null);
  save(own);
  merge(model(generated).run);
  save(read().body.replace('首先，', ''));
  // 第二次合并先保存已有修改，再跟踪两份模型文字。撤销后回到合并前。
  const second = merge(model('水壶已经烧开，屋里很暖。').run);
  assert.deepEqual(view().rounds.map((r) => pairs(r.edits)), [[['首先，', '']]]);
  undo(second.edit);
  assert.deepEqual(view().open.edits, []);
  save(read().body.replace('其次，', ''));
  assert.deepEqual(pairs(view().open.edits), [['其次，', '']]);
});
test('H03 粘贴的外来文字单独标出，剪切后贴回原文不算', (t) => {
  const { save, model, merge, view, read } = setup(t);
  merge(model(generated).run);
  const clip = '渔网晾在栏杆上。码头堆着木箱。';
  save(read().body.replace('路边的树长高了。', clip), { pasted: [clip] });
  assert.ok(view().open.edits.length && view().open.edits.every((e) => e.kind === 'paste'));
  const again = setup(t);
  again.merge(again.model(generated).run);
  again.save(generated.replace('首先，', ''), { pasted: ['窗外的雨停了。'] });
  assert.deepEqual(again.view().open.edits.map((e) => e.kind), ['delete']);
  assert.throws(() => again.save('甲', { pasted: '甲' }), /粘贴/);
});
test('H03 关闭后不再记录，删除模型稿或记录后不留文字', (t) => {
  const { save, model, merge, view, act, read, db, docs } = setup(t);
  const first = model(generated);
  merge(first.run);
  save(read().body.replace('首先，', ''));
  setRecording(db, { record: false });
  assert.deepEqual([view().record, view().open, view().rounds.length], [false, null, 1]);
  save(read().body.replace('其次，', ''));
  merge(model('屋里很暖。').run);
  assert.equal(view().open, null);
  setRecording(db, { record: true });
  assert.equal(view().open, null);
  assert.deepEqual(pairs(view().rounds[0].edits), [['首先，', '']]);
  remove(docs, first.doc, impact(docs, first.doc).key);
  assert.equal(view().rounds.length, 0);
  const next = model('水壶已经烧开。');
  merge(next.run);
  assert.ok(view().open);
  assert.throws(() => act('clear'));
  const body = read().body;
  act('clear', { confirm: true });
  assert.equal(view().open, null);
  assert.equal(read().body, body);
});
test('H03 未改动的模型文字随正文准确移动', () => {
  const body = '甲乙丙丁戊己庚辛', next = '新甲乙丁X戊庚辛';
  const list = [
    { start: 0, end: 0, size: 1 },
    { start: 2, end: 3, size: 0 },
    { start: 4, end: 4, size: 1 },
    { start: 5, end: 6, size: 0 },
  ];
  const kept = carry([[1, 7, 's']], list);
  assert.equal(kept.map(([a, b]) => next.slice(a, b)).join('|'), '乙|丁|戊|庚');
  assert.equal(body.slice(1, 7), '乙丙丁戊己庚');
});
