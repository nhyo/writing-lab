const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
const { genres } = require('../dist/services/genres');
const { styleView, styleChange } = require('../dist/services/style');
const { samplesFor } = require('../dist/services/samples');
const { impact, remove } = require('../dist/services/cleanup');
const { join } = require('./fixtures/styles.cjs');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/genres-test-'));
  const docs = new Documents(openStore(dir)),
    { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const change = (id, data) => docs.change(id, { revision: docs.detail(id).doc.revision, ...data });
  const genre = (name) => genres(db).find((g) => g.name === name).id;
  const count = (table) => db.prepare('SELECT count(*) n FROM ' + table).get().n;
  return { docs, db, change, genre, count };
}

test('F02 改体裁不移除风格，两个风格共用一次分析，撤权后两边同时失效', (t) => {
  const { docs, db, change, genre, count } = setup(t);
  const d = docs.import({ title: '第一次修相机', body: '快门卡住了。我慢慢拆开它。', genreId: genre('散文随笔') });
  const a = join(db, '第一人称叙事', d.id),
    b = join(db, '从细节开篇', d.id);
  const ids = () => [a, b].map((s) => samplesFor(db, s).map((x) => x.id));
  assert.deepEqual(ids(), [[d.id], [d.id]]);
  assert.equal(count('style_observations'), 1);
  assert.equal(samplesFor(db, a)[0].job, samplesFor(db, b)[0].job);
  const job = samplesFor(db, a)[0].job;
  change(d.id, { action: 'edit', genreId: genre('个人日记') });
  assert.equal(docs.detail(d.id).doc.genre, '个人日记');
  assert.deepEqual(ids(), [[d.id], [d.id]]);
  // 体裁不影响统计，没有重新分析。
  assert.equal(samplesFor(db, a)[0].job, job);
  for (const [off, on] of [
    [{ action: 'exclude', purpose: 'style', excluded: true }, { action: 'exclude', purpose: 'style', excluded: false }],
    [{ action: 'enable', enabled: false }, { action: 'enable', enabled: true }],
    [{ action: 'edit', origin: 'external' }, { action: 'edit', origin: 'original' }],
  ]) {
    change(d.id, off);
    assert.deepEqual(ids(), [[], []]);
    change(d.id, on);
    assert.deepEqual(ids(), [[d.id], [d.id]]);
  }
  assert.equal(count('style_memberships'), 2);
  remove(docs, d.id, impact(docs, d.id).key);
  assert.equal(count('style_memberships'), 0);
  assert.equal(genres(db).find((g) => g.name === '个人日记').count, 0);
});
test('F02 未分配风格仍完成单篇分析，留空体裁不自动判断', (t) => {
  const { docs, db, count } = setup(t);
  const d = docs.import({ title: '随想', body: '我偶尔觉得人生像一场实验。' });
  assert.equal(docs.detail(d.id).doc.genre_id, null);
  assert.equal(docs.detail(d.id).doc.genre, '');
  assert.equal(docs.list()[0].style, 'done');
  assert.equal(count('style_observations'), 1);
  assert.equal(count('style_profiles'), 0);
  assert.equal(docs.import({ body: '我偶尔觉得人生像一场实验。', genre: '散文随笔' }).duplicate, true);
  assert.equal(docs.detail(d.id).doc.genre_id, null);
});
test('F02 草稿分别按风格或体裁选材，其他体裁的例句默认不选也不进入请求', (t) => {
  const { docs, db, genre } = setup(t);
  const essay = docs.import({ title: '雨', body: '雨落在铁皮棚上。', genre: '散文随笔' });
  const note = docs.import({ title: '修相机', body: '先取出电池再测电压。', genre: '技术笔记' });
  const loose = docs.import({ title: '未分', body: '这一篇还没有分类。' });
  const style = join(db, '短句', essay.id, note.id, loose.id);
  const writing = new Writing(docs, { name: '替身', model: 'mock', configured: true });
  t.after(() => writing.close());
  const examples = (card) => {
    const task = writing.save({ topic: '相机与雨', assistance: 'both', ...card });
    const query = { task: task.id, revision: 1, purpose: 'draft' };
    const { sources } = writing.options(query);
    return { query, list: sources.filter((s) => s.kind === 'example') };
  };
  const chosen = ({ list }) => list.filter((s) => s.chosen).map((s) => s.document);
  assert.deepEqual(examples({ genreId: genre('散文随笔') }).list.map((s) => s.document), [essay.id]);
  assert.deepEqual(examples({}).list, []);
  const both = examples({ genreId: genre('散文随笔'), style });
  assert.equal(both.list.length, 3);
  assert.deepEqual(chosen(both), [essay.id]);
  assert.deepEqual(chosen(examples({ style })), []);
  const sent = writing.preview({ ...both.query, keys: both.list.filter((s) => s.chosen).map((s) => s.key) });
  const text = JSON.stringify(sent.request);
  assert.match(text, /铁皮棚/);
  assert.doesNotMatch(text, /取出电池|还没有分类|短句/);
  assert.equal(text.includes(style), false);
});
test('F02 风格偏好高于体裁偏好，全局偏好适用于没有风格的草稿', (t) => {
  const { docs, db, genre } = setup(t);
  const id = join(db, '克制');
  const write = (data) => styleChange(db, { profile: id, token: styleView(db, { profile: id }).token, ...data });
  const save = (scope, extra) =>
    write({ action: 'preference', scope, topic: '开头', advice: scope, reason: '决定', active: true, ...extra });
  save('global');
  save('genre', { genre: genre('技术笔记') });
  save('style');
  assert.throws(() => save('genre', { genre: 'missing' }));
  const writing = new Writing(docs, { name: '替身', model: 'mock', configured: true });
  t.after(() => writing.close());
  const advice = (card) => {
    const task = writing.save({ topic: '题目', ...card });
    return writing.options({ task: task.id, revision: 1, purpose: 'draft' }).sources[0];
  };
  assert.match(advice({}).text, /global/);
  assert.match(advice({ genreId: genre('技术笔记') }).text, /genre/);
  assert.match(advice({ genreId: genre('散文随笔') }).text, /global/);
  const best = advice({ genreId: genre('技术笔记'), style: id });
  assert.match(best.text, /style/);
  assert.match(best.reason, /优先于全局偏好、体裁偏好/);
});
