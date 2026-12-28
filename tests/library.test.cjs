const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Materials } = require('../dist/services/materials');
const { finishJob, profiles } = require('../dist/services/analysis');
const { join } = require('./fixtures/styles.cjs');
const { importLegacy, experiments } = require('../dist/services/legacy');
test('导入后补录译文来源，拒绝循环且不覆盖旧关联', (t) => {
  const { docs, change } = setup(t);
  const a = docs.import({ body: '这是第一篇。' });
  const b = docs.import({ body: 'First article.' });
  change(b.id, { action: 'edit', origin: 'translated', source: a.id });
  assert.equal(docs.detail(b.id).relations[0].source_version, a.version);
  assert.throws(() => change(a.id, { action: 'edit', origin: 'translated', source: b.id }), /循环/);
  assert.equal(docs.detail(a.id).doc.origin, 'original');
});
const { remove, impact, cleanFiles } = require('../dist/services/cleanup');
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/library-test-'));
  const docs = new Documents(openStore(dir)),
    db = docs.db;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const change = (id, data) => docs.change(id, { revision: docs.detail(id).doc.revision, ...data });
  return { docs, db, change, materials: new Materials(docs), dir };
}
test('DB-01/02/03 同名、重复、AI、跨语言来源、回退追加和并发保护', (t) => {
  const { docs, db, change } = setup(t);
  const d = docs.import({ title: '记录', body: '用 Node.js 写 REST API。' });
  assert.equal(docs.detail(d.id).doc.language, 'zh-CN');
  assert.equal(docs.import({ body: '用 Node.js 写 REST API。' }).duplicate, true);
  docs.import({ title: '记录', body: 'Coding a new API.' });
  const tr = docs.import({ source: d.id, origin: 'translated', body: 'Using Node.js for REST.' });
  assert.equal(docs.detail(tr.id).relations[0].source_version, d.version);
  change(d.id, { action: 'edit', body: '用新的方法完成开发。' });
  assert.equal(docs.list().length, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM document_versions').get().n, 4);
  assert.throws(() => docs.change(d.id, { action: 'edit', revision: 1 }), /刷新/);
  change(d.id, { action: 'restore', version: d.version });
  assert.equal(docs.detail(d.id).version.number, 3);
  assert.equal(docs.detail(d.id).version.body, '用 Node.js 写 REST API。');
  assert.throws(() => change(d.id, { action: 'restore', version: tr.version }));
  const ai = docs.import({ body: '另一份自动生成文稿。', origin: 'ai' });
  assert.equal(docs.import({ body: '另一份自动生成文稿。' }).id, ai.id);
  assert.equal(docs.list().find((r) => r.id === ai.id).material, 'excluded');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM style_observations').get().n, 1);
  assert.throws(() => db.prepare('UPDATE documents SET current_id=? WHERE id=?').run(tr.version, d.id));
  remove(docs, d.id, impact(docs, d.id).key);
  assert.equal(docs.detail(tr.id).relations.length, 0);
});
test('DB-04/09 片段范围、用途隔离与更新后排除', (t) => {
  const { docs, materials, change, db } = setup(t);
  const body = '  第一段。\r\n\r\n  🧪 我帮忙整理了三组 API 实验结果。暂时还不能确定。';
  const { id } = docs.import({ body });
  join(db, '个人', id);
  const s = docs.detail(id).segments.find((s) => s.kind === 'sentence' && s.ordinal === 1);
  assert.equal(body.slice(s.start, s.end), '🧪 我帮忙整理了三组 API 实验结果。');
  for (const statement of ['三组实验', '协助整理'])
    materials.save({ statement, segment: s.id, verification: 'verified' });
  change(id, { action: 'exclude', purpose: 'style', segment: s.id, excluded: true });
  assert.equal(profiles(db)[0].samples[0].sentence_count, 2);
  assert.equal(materials.list().filter((m) => m.available).length, 2);
  change(id, { action: 'exclude', purpose: 'material', segment: s.id, excluded: true });
  assert.equal(materials.list().filter((m) => m.available).length, 0);
  assert.throws(() => materials.save({ statement: '其他', segment: s.id }));
  change(id, { action: 'edit', body: '改写正文。' });
  assert.equal(docs.list()[0].style, 'excluded');
  assert.equal(docs.list()[0].material, 'excluded');
  assert.notEqual(docs.detail(id).segments[0].id, s.id);
});
test('DB-05/07 未分析、零结果、重复提交、撤权后迟到结果', (t) => {
  const { docs, db, change } = setup(t);
  const { id } = docs.import({ body: '没有素材的随笔。' });
  const job = (purpose) =>
    db.prepare('SELECT * FROM analysis_jobs WHERE purpose=? ORDER BY rowid DESC').get(purpose);
  assert.equal(job('material').result_count, null);
  assert.equal(finishJob(db, job('material').id, 0), true);
  assert.equal(job('material').result_count, 0);
  assert.equal(finishJob(db, job('material').id, 1), false);
  const style = job('style').id;
  const exclude = (excluded) => change(id, { action: 'exclude', purpose: 'material', excluded });
  exclude(true);
  exclude(false);
  const pending = job('material').id;
  exclude(true);
  assert.equal(finishJob(db, pending, 2), false);
  assert.equal(job('style').id, style);
  assert.equal(job('style').status, 'done');
});
test('DB-06 实验迁移保持独立字段、重复、空项和越界信息', (t) => {
  const { docs } = setup(t);
  const v1 = {
    version: 1,
    data: { meta: '实验', textA: '模型初稿', facts: '三组', skill: '先提问', notes: '备注' },
  };
  importLegacy(docs, v1);
  assert.equal(importLegacy(docs, v1).duplicate, true);
  const old = experiments(docs)[0];
  assert.equal(old.details.facts, '三组');
  assert.equal(old.details.skill, '先提问');
  assert.equal(old.items.length, 4);
  assert.equal(old.items[0].version_id, null);
  assert.equal(old.items[1].details.role, 'AI');
  const v2 = {
    version: 2,
    data: {
      refs: [{ text: '历史参考。' }],
      drafts: [{ text: '模型初稿', role: '人工', verdict: 'Human' }],
      current: 0,
      base: 19,
    },
  };
  importLegacy(docs, v2);
  const latest = experiments(docs)[0];
  assert.equal(latest.items[1].version_id, old.items[1].version_id);
  assert.equal(latest.items[1].details.verdict, 'Human');
  assert.equal(latest.details.current, 0);
  assert.equal(latest.details.base, null);
  assert.throws(() => importLegacy(docs, { version: 2, data: { refs: [], drafts: [] } }));
  assert.equal(docs.list().length, 2);
  assert.ok(docs.list().every((d) => d.area === 'legacy' && !d.style));
});
test('DB-08 导入失败回滚原件，长文不截断', (t) => {
  const { docs } = setup(t);
  const file = { name: 'sample.txt', bytes: 'YWJj' };
  assert.throws(() => docs.import({ body: '测试', file, origin: 'invalid' }));
  assert.deepEqual(fs.readdirSync(docs.store.originals), []);
  const body = '我'.repeat(6001);
  const { id } = docs.import({ body });
  assert.equal(docs.detail(id).version.body, body);
  assert.equal(docs.list()[0].style, 'waiting');
});
test('DB-10 共享证据、过期删除确认、原件清理失败和重试', (t) => {
  const { docs, db, materials } = setup(t);
  const a = docs.import({
    body: '三组数据。',
    file: { name: 'a.txt', bytes: Buffer.from('三组数据。').toString('base64') },
  });
  const b = docs.import({ body: '另一篇也写了三组数据。' });
  const key = impact(docs, a.id).key;
  const m = materials.save({ statement: '三组', segment: docs.detail(a.id).materialIds[0] });
  materials.save({ id: m.id, segment: docs.detail(b.id).materialIds[0], verification: 'verified' });
  assert.throws(() => remove(docs, a.id, key));
  const file = path.join(docs.store.originals, fs.readdirSync(docs.store.originals)[0]);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.equal(remove(docs, a.id, impact(docs, a.id).key).pending, 1);
  assert.throws(() => docs.detail(a.id));
  fs.rmdirSync(file);
  assert.equal(cleanFiles(docs).pending, 0);
  assert.equal(materials.list()[0].refs.length, 1);
  assert.equal(materials.list()[0].verification, 'candidate');
  remove(docs, b.id, impact(docs, b.id).key);
  assert.deepEqual(materials.list(), []);
  assert.equal(db.prepare('SELECT * FROM document_versions').get(), undefined);
});
test('AC-05 文章等权、禁用、恢复和删除', (t) => {
  const { docs, db, change } = setup(t);
  const articles = [23, 28, 19, 15, 21].map((n) => docs.import({ body: '甲'.repeat(n) + '。' }));
  join(db, '个人', ...articles.map((a) => a.id));
  const { id } = articles[1];
  const avg = () => profiles(db)[0].metrics[0].value;
  assert.equal(avg(), 21.2);
  change(id, { action: 'enable', enabled: false });
  assert.equal(avg(), 19.5);
  change(id, { action: 'enable', enabled: true });
  assert.equal(avg(), 21.2);
  remove(docs, id, impact(docs, id).key);
  assert.equal(avg(), 19.5);
});
test('标签、完整正文搜索、来源纠错、禁用同时影响两个用途', (t) => {
  const { docs, materials, change, db } = setup(t);
  const body = '背景。'.repeat(60) + '关键词在结尾。';
  const { id } = docs.import({ body, tags: '写作，测试，写作', audience: '同学', purpose: '观察' });
  join(db, '个人', id);
  assert.deepEqual(docs.search('关键词在结尾'), [id]);
  assert.equal(docs.list()[0].tags.split('，').length, 2);
  assert.equal(JSON.parse(docs.detail(id).doc.metadata).audience, '同学');
  const segment = docs.detail(id).materialIds[0];
  materials.save({ segment, statement: '背景', verification: 'verified' });
  change(id, { action: 'enable', enabled: false });
  assert.equal(materials.list()[0].available, false);
  change(id, { action: 'enable', enabled: true });
  assert.equal(materials.list()[0].available, true);
  change(id, { action: 'edit', origin: 'ai' });
  assert.equal(materials.list()[0].available, false);
  assert.equal(profiles(db)[0].metrics[0].value, null);
});
test('跨版本恢复时旧片段排除仍需复核，不能通过回退放开', (t) => {
  const { docs, change } = setup(t);
  const { id, version } = docs.import({ body: '第一个版本。' });
  change(id, {
    action: 'exclude',
    purpose: 'material',
    segment: docs.detail(id).materialIds[0],
    excluded: true,
  });
  change(id, { action: 'edit', body: '第二个版本。' });
  change(id, { action: 'exclude', purpose: 'material', excluded: false });
  assert.equal(docs.list()[0].material, 'waiting');
  change(id, { action: 'restore', version });
  assert.equal(docs.list()[0].material, 'excluded');
  assert.equal(docs.list()[0].style, 'done');
});
