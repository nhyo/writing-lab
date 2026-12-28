const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
const { genres, changeGenre, genreImpact } = require('../dist/services/genres');
const { changeMembers } = require('../dist/services/profiles');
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
test('F04 逐项改类和撤销，过期、归档和重复操作不覆盖新选择', (t) => {
  const { docs, db, genre } = setup(t);
  const add = (title, name) => docs.import({ title, body: title + '的正文。', genre: name });
  const a = add('甲', '散文随笔'),
    b = add('乙'),
    c = add('丙', '技术笔记');
  const state = (id) => {
    const { doc } = docs.detail(id);
    return [doc.genre, doc.genre_basis, doc.revision];
  };
  const updated = docs.detail(a.id).doc.updated_at;
  const diary = genre('个人日记');
  // 丙在另一页面已经改过，revision 过期，其余两篇照常生效。
  docs.change(c.id, { action: 'edit', revision: 1, title: '丙二' });
  const { results } = docs.classify({ items: [a, b, c].map((d) => ({ id: d.id, revision: 1, genreId: diary })) });
  assert.deepEqual(results.map((r) => r.ok), [true, true, false]);
  assert.match(results[2].error, /丙二.*别处更新/);
  assert.deepEqual([a, b, c].map((d) => state(d.id)), [['个人日记', 'user', 2], ['个人日记', 'user', 2], ['技术笔记', 'user', 2]]);
  assert.equal(docs.detail(a.id).doc.updated_at, updated);
  // 同一次点击重复提交，不再产生修订。
  const again = docs.classify({ items: [{ id: a.id, revision: 1, genreId: diary }] }).results[0];
  assert.deepEqual([again.ok, again.changed, again.revision], [true, false, 2]);
  const back = (r) => ({ id: r.id, revision: r.revision, genreId: r.previous.genreId ?? '', basis: r.previous.basis, undo: true });
  docs.classify({ items: results.slice(0, 2).map(back) });
  assert.deepEqual([a, b].map((d) => state(d.id)), [['散文随笔', 'user', 3], ['', null, 3]]);
  // 撤销之后又被改过的文章保留新选择。
  docs.classify({ items: [{ id: a.id, revision: 3, genreId: genre('读书笔记') }] });
  assert.equal(docs.classify({ items: [back(results[0])] }).results[0].ok, false);
  assert.equal(state(a.id)[0], '读书笔记');
  assert.equal(docs.classify({ items: [{ id: b.id, revision: 3 }] }).results[0].ok, false);
  assert.equal(docs.classify({ items: [{ id: 'none', revision: 1, genreId: diary }] }).results[0].ok, false);
  assert.throws(() => docs.classify({ items: [] }));
});
test('F04 旧分类确认沿用后可撤回到待复核', (t) => {
  const { docs, db, genre } = setup(t);
  const d = docs.import({ title: '旧稿', body: '旧稿的正文。' });
  docs.setGenre(d.id, genre('实验报告'), 'legacy');
  const basis = () => docs.detail(d.id).doc.genre_basis;
  const [r] = docs.classify({ items: [{ id: d.id, revision: 1 }] }).results;
  assert.equal(r.changed, true);
  assert.equal(basis(), 'user');
  docs.classify({ items: [{ id: d.id, revision: 2, ...r.previous, undo: true }] });
  assert.equal(basis(), 'legacy');
  // 选择同一体裁也是作者的确认。
  docs.classify({ items: [{ id: d.id, revision: 3, genreId: genre('实验报告') }] });
  assert.equal(basis(), 'user');
});
test('F04 体裁改名与归档不改变文章、偏好和草稿', (t) => {
  const { docs, db, genre } = setup(t);
  const id = genre('技术笔记');
  const d = docs.import({ title: '相机', body: '先取出电池。', genreId: id });
  const style = join(db, '克制', d.id);
  styleChange(db, { profile: style, token: styleView(db, { profile: style }).token, action: 'preference', scope: 'genre', genre: id, topic: '开头', advice: '先写现象', reason: '决定', active: true });
  const writing = new Writing(docs, { name: '替身', model: 'mock', configured: true });
  t.after(() => writing.close());
  const task = writing.save({ topic: '题目', genreId: id });
  assert.deepEqual([genreImpact(db, id)].map((x) => [x.documents, x.preferences, x.tasks]), [[1, 1, 1]]);
  changeGenre(db, { action: 'rename', id, revision: 1, name: '开发笔记' });
  assert.throws(() => changeGenre(db, { action: 'rename', id, revision: 1, name: '覆盖' }), /刷新/);
  assert.throws(() => changeGenre(db, { action: 'rename', id, revision: 2, name: '散文 随笔'.replace(' ', '') }), /已有体裁/);
  assert.throws(() => changeGenre(db, { action: 'create', name: '未分类' }), /固定入口/);
  changeGenre(db, { action: 'archive', id, revision: 2 });
  assert.equal(docs.detail(d.id).doc.genre, '开发笔记');
  assert.throws(() => docs.import({ body: '另一篇。', genreId: id }), /已归档/);
  const other = docs.import({ title: '乙', body: '乙的正文。' });
  assert.match(docs.classify({ items: [{ id: other.id, revision: 1, genreId: id }] }).results[0].error, /已归档/);
  const { sources } = writing.options({ task: task.id, revision: 1, purpose: 'draft' });
  assert.ok(sources.some((s) => /先写现象/.test(s.text)));
  assert.ok(sources.some((s) => s.document === d.id));
  changeGenre(db, { action: 'restore', id, revision: 3 });
  assert.equal(docs.classify({ items: [{ id: other.id, revision: 1, genreId: id }] }).results[0].ok, true);
});
test('F04 批量加入和移出风格只影响所选成员，跳过其他语言', (t) => {
  const { docs, db } = setup(t);
  const [a, b] = ['甲', '乙'].map((title) => docs.import({ title, body: title + '的正文。' }).id);
  const en = docs.import({ body: 'An English note.' }).id;
  const one = join(db, '一', a),
    two = join(db, '二', a, b);
  const members = () => Object.fromEntries(docs.list().map((d) => [d.id, d.styles.sort()]));
  const result = changeMembers(db, { documents: [a, b, en], add: [one] });
  assert.deepEqual([result.added, result.skipped], [[[one, b]], 1]);
  assert.deepEqual(members(), { [a]: [one, two].sort(), [b]: [one, two].sort(), [en]: [] });
  const out = changeMembers(db, { documents: [a, b], remove: [one] });
  assert.equal(out.removed.length, 2);
  assert.deepEqual(members(), { [a]: [two], [b]: [two], [en]: [] });
  assert.throws(() => changeMembers(db, { documents: [a], add: [one], remove: [one] }));
  assert.throws(() => changeMembers(db, { documents: [a, 'none'], add: [one] }));
  assert.deepEqual(members()[a], [two]);
});
