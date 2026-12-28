const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore, migrate } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { localReview } = require('../dist/services/local-review');
const { impact, remove } = require('../dist/services/cleanup');
const { match } = require('../dist/services/matching');
const { findGenre } = require('../dist/services/genres');
const { join } = require('./fixtures/styles.cjs');
const { DatabaseSync } = require('node:sqlite');

function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/check-'));
  const store = openStore(dir);
  const docs = new Documents(store);
  const { db } = store;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const info = {
    language: 'zh-CN',
    genre: '技术随笔',
    origin: 'ai',
    title: '冬季',
    body: '记录校园地图。核对楼层。',
  };
  const change = (id, fields) => docs.change(id, { revision: docs.detail(id).doc.revision, ...fields });
  const run = (score) =>
    localReview(docs, async () => ({ model: 'fixture', scores: [score], tokens: 11 }));
  const sources = (purpose = 'draft') =>
    match(
      docs,
      {
        genreId: findGenre(db, info.genre)?.id ?? null,
        style: purpose === 'rules' ? join(db, '冬季', ...docs.list().map((d) => d.id)) : null,
        topic: '校园地图',
      },
      purpose,
    ).sources;
  return { db, store, docs, info, change, run, sources };
}
function report(docs, d, gptzero = '', turnitin = '') {
  return docs.setReport(d.id, {
    version: d.version,
    revision: docs.detail(d.id).doc.revision,
    gptzero,
    turnitin,
  });
}
test('仅外检通过在风格和范例中生效，逐句排除、禁用和撤回均有效，不授权事实', async (t) => {
  const { docs, info, run, sources, change } = setup(t);
  const d = docs.import(info);
  assert.equal(sources().length, 0);
  await run(0.9)(d);
  assert.equal(sources().length, 0);
  report(docs, d, 'Mixed');
  assert.equal(sources().length, 0);
  report(docs, d, 'Human', 'fail');
  assert.equal(docs.detail(d.id).doc.origin, 'ai');
  assert.equal(sources()[0].document, d.id);
  assert.equal(sources('facts').length, 0);
  assert.equal(sources('rules').length, 2);
  change(d.id, { action: 'exclude', purpose: 'style', excluded: true, segment: sources()[0].segment });
  assert.equal(sources('rules').length, 1);
  change(d.id, { action: 'enable', enabled: false });
  assert.equal(sources().length, 0);
  change(d.id, { action: 'enable', enabled: true });
  assert.equal(sources().length, 1);
  await run(0.1)(d);
  assert.equal(sources().length, 1);
  report(docs, d, 'AI', 'pass');
  assert.equal(sources().length, 1);
  report(docs, d, 'AI', 'fail');
  assert.equal(sources().length, 0);
  const h = docs.create({ ...info, body: '另一份历史稿。' }, 'history');
  await run(0.6)(h);
  assert.equal(sources().length, 0);
  report(docs, h, '', 'pass');
  assert.equal(sources()[0].document, h.id);
  assert.equal(sources('facts').length, 0);
  await run(0.9)({ ...h, clear: true });
  assert.equal(sources().length, 1);
  report(docs, h);
  assert.equal(sources().length, 0);
  const other = docs.import({ ...info, origin: 'external', body: '其他人的作品。' });
  await run(0.9)(other);
  report(docs, other, 'Human');
  assert.equal(sources().length, 0);
});
test('多版、恢复、原件、自检、失效预览与同名文章隔离', async (t) => {
  const { db, store, docs, info, run, change, sources } = setup(t);
  const d = docs.import({
    ...info,
    file: { name: 'test.txt', bytes: Buffer.from(info.body).toString('base64') },
  });
  const sibling = docs.import({ ...info, body: '另一篇同名文章。' });
  const first = impact(docs, d.id);
  await run(0.8)(d);
  assert.throws(() => remove(docs, d.id, first.key), /变化/);
  report(docs, d, 'Human');
  assert.equal(sources().length, 1);
  change(d.id, { action: 'edit', body: '下雪了。核对楼层。' });
  assert.equal(sources().length, 0);
  const second = docs.detail(d.id).version.id;
  await run(0.8)({ version: second });
  report(docs, { ...d, version: second }, '', 'pass');
  assert.equal(sources().length, 1);
  change(d.id, { action: 'restore', version: d.version });
  assert.equal(sources().length, 0);
  assert.equal(docs.detail(d.id, d.version).review.label, 'Human');
  const last = impact(docs, d.id);
  assert.equal(last.reports, 2);
  assert.deepEqual([last.versions, last.checks, last.files], [3, 2, 1]);
  assert.equal(fs.readdirSync(store.originals).length, 1);
  assert.equal(remove(docs, d.id, last.key).pending, 0);
  assert.equal(fs.readdirSync(store.originals).length, 0);
  assert.equal(docs.list()[0].id, sibling.id);
  assert.equal(db.prepare('SELECT count(*) n FROM version_reports').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM local_reviews').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM document_versions').get().n, 1);
});
test('外检按版本核对，拒绝过期、跨文章、缺失及无效平台结果', (t) => {
  const { docs, info, sources } = setup(t);
  const first = docs.import(info);
  const second = docs.import({ ...info, body: '另一篇生成稿。' });
  const data = { version: first.version, revision: 1, gptzero: 'Human', turnitin: '' };
  assert.throws(() => docs.setReport(second.id, data));
  assert.throws(() => docs.setReport(first.id, { ...data, gptzero: 'pass' }));
  assert.throws(() => docs.setReport(first.id, { ...data, turnitin: 'Human' }));
  assert.throws(() => docs.setReport(first.id, { ...data, turnitin: undefined }));
  docs.setReport(first.id, data);
  assert.throws(() => docs.setReport(first.id, data), /变化/);
  assert.equal(sources().length, 1);
  assert.equal(docs.detail(first.id).report.passed, 1);
  assert.equal(docs.detail(second.id).report, undefined);
});
test('升级第 10 版文库撤下仅由本机 Human 纳入的样本，保留原稿与自检', (t) => {
  const { open, article } = require('./fixtures/legacy-library.cjs');
  const { upgradeStatistics } = require('../dist/services/analysis');
  const dir = fs.mkdtempSync(path.resolve('private/check-v10-'));
  const old = open(dir, 10);
  old.exec("BEGIN; INSERT INTO users(user_id) VALUES('author')");
  article(old, 'own', '技术随笔', '作者记录校园地图。');
  article(old, 'machine', '技术随笔', '记录校园地图。核对楼层。', { origin: 'ai', sample: true });
  old.exec("INSERT INTO local_reviews VALUES('machine-v1','fixture',11,'[0.95]',0.95,'Human'); COMMIT");
  assert.equal(old.prepare('SELECT count(*) n FROM style_candidates').get().n, 2);
  old.close();
  const docs = new Documents(openStore(dir));
  t.after(() => {
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  upgradeStatistics(docs.db);
  const { genre_id: genreId } = docs.detail('own').doc;
  const examples = (card) => match(docs, { topic: '校园地图', ...card }, 'draft').sources;
  assert.deepEqual(examples({ genreId, style: null }).map((s) => s.document), ['own']);
  assert.deepEqual(examples({ genreId, style: 'p-技术随笔' }).map((s) => s.document), ['own']);
  assert.equal(docs.detail('machine').review.label, 'Human');
  assert.equal(docs.detail('machine').report, undefined);
});
test('自检失败不覆盖，过期异步结果不写入，窗口按词元加权', async (t) => {
  const { docs, info, run, change } = setup(t);
  const d = docs.import(info);
  await localReview(docs, async () => ({ scores: [0, 1], tokens: 511, model: 'fixture' }))(d);
  assert.equal(docs.detail(d.id).review.human, 256 / 511);
  await assert.rejects(run(1.5)(d), /异常/);
  let done;
  const check = localReview(
    docs,
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const work = check(d);
  await assert.rejects(check(d), /正在/);
  change(d.id, { action: 'edit', body: '这是一篇修改过的文章。' });
  done({ scores: [0], tokens: 5, model: 'fixture' });
  await assert.rejects(work, /更新/);
  assert.equal(docs.detail(d.id, d.version).review.label, 'Human');
  assert.equal(docs.detail(d.id).review, undefined);
});
test('迁移 9 → 10 保存旧注释，清理旧接口表，随版本一并删除', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const folder = 'server/db/migrations';
    for (const f of fs
      .readdirSync(folder)
      .filter((x) => x.endsWith('.sql'))
      .sort()
      .slice(0, 9))
      db.exec(fs.readFileSync(path.join(folder, f), 'utf8'));
    db.exec("PRAGMA user_version=9;INSERT INTO users(user_id) VALUES('test')");
    const d = { id: 'doc', version: 'version' };
    db.exec(`INSERT INTO documents(id,user_id,title,language,genre,metadata,area,origin,basis)
         VALUES('doc','test','旧稿','zh-CN','随笔','{}','history','ai','user');
      INSERT INTO document_versions(id,document_id,number,body,digest,origin,parser)
         VALUES('version','doc',1,'合成迁移样例。','test','ai','old');
      UPDATE documents SET current_id='version';`);
    db.prepare("INSERT INTO baseline_samples(version_id,cohort,batch) VALUES(?,'edited','测试')").run(
      d.version,
    );
    db.prepare(
      "INSERT INTO external_checks(id,version_id,checked_on,tool_version,mode,label,language,genre,note) VALUES('1',?,'2025-01-01','v','m','Human','zh-CN','随笔','旧注释')",
    ).run(d.version);
    migrate(db);
    assert.equal(
      JSON.parse(db.prepare('SELECT data FROM archived_annotations').get().data).reports[0].note,
      '旧注释',
    );
    assert.throws(() => db.prepare('SELECT * FROM external_checks'));
    db.prepare('DELETE FROM documents WHERE id=?').run(d.id);
    assert.equal(db.prepare('SELECT count(*) n FROM archived_annotations').get().n, 0);
  } finally {
    db.close();
  }
});
test('写作台草稿自检只认当时的正文，记住上次得分，不建文章版本', async (t) => {
  const { docs, db } = setup(t);
  const { saveDraft, readDraft } = require('../dist/services/tasks');
  const save = (body, last) => saveDraft(db, { ...last?.card, topic: '草稿', ...(last ? { id: last.id, revision: last.revision, edit: last.edit } : { edit: 0 }), body });
  let score = 0.8;
  const check = localReview(docs, async (body) => {
    assert.equal(body, readDraft(db, draft.id).body);
    return { model: 'fixture', scores: [score], tokens: 11 };
  });
  let draft = save('下雪了。\n我去看车。');
  const ask = (extra) => check({ task: draft.id, edit: draft.edit, ...extra });
  assert.equal(readDraft(db, draft.id).check, null);
  let r = (await ask()).check;
  assert.deepEqual([r.human, r.label, r.previous, r.fresh, r.windows], [0.8, 'Human', null, true, 1]);
  // 同一正文重测不改变“上次”。
  score = 0.7;
  assert.equal((await ask()).check.previous, null);
  await assert.rejects(ask({ edit: 99 }), /已变化/);
  draft = save('雪停了。', draft);
  assert.equal(readDraft(db, draft.id).check.fresh, false);
  score = 0.2;
  r = (await ask()).check;
  assert.deepEqual([r.label, r.previous, r.fresh], ['AI', 0.7, true]);
  // 检测途中继续写，结果仍属于检测时的正文。失败不覆盖。
  let done;
  const slow = localReview(docs, () => new Promise((resolve) => (done = resolve)));
  const work = slow({ task: draft.id, edit: draft.edit });
  await assert.rejects(slow({ task: draft.id, edit: draft.edit }), /正在/);
  draft = save('雪停了。又写一句。', draft);
  done({ model: 'fixture', scores: [0.6], tokens: 11 });
  assert.equal((await work).check.fresh, true);
  assert.equal(readDraft(db, draft.id).check.fresh, false);
  score = 7;
  await assert.rejects(ask(), /异常/);
  assert.equal(readDraft(db, draft.id).check.human, 0.6);
  assert.equal((await ask({ clear: true })).check, null);
  assert.equal(readDraft(db, draft.id).check, null);
  draft = save(' ', draft);
  await assert.rejects(ask(), /空的/);
  assert.equal(db.prepare('SELECT count(*) n FROM documents').get().n, 0);
  // 删除草稿时一并删除结果。
  draft = save('留一句。', draft);
  score = 0.5;
  await ask();
  db.prepare('DELETE FROM writing_drafts WHERE task_id=?').run(draft.id);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_checks').get().n, 0);
});
if (process.env.LAB_MODEL_TEST === '1')
  test('真实中文 ONNX CPU，跨窗口并保留尾段', async (t) => {
    const { docs, info } = setup(t);
    const d = docs.import({
      ...info,
      body: '下雪以后，大家都绕到图书馆门口等车。我数了数，还有六个人。'.repeat(21),
    });
    await localReview(docs)(d);
    const r = docs.detail(d.id).review;
    t.diagnostic(JSON.stringify(r));
    assert.equal(JSON.parse(r.scores).length, 2);
    assert.ok(r.tokens > 510 && r.human >= 0 && r.human <= 1);
  });
