const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { upgradeStatistics } = require('../dist/services/analysis');
const { describe } = require('../dist/services/statistics');
const { samplesFor } = require('../dist/services/samples');
const { join } = require('./fixtures/styles.cjs');
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)),
    db = docs.db;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (body, genre = '随笔') => {
    const d = docs.import({ body, genre, language: 'zh-CN' });
    join(db, '随笔', d.id);
    return d;
  };
  const change = (id, data) => docs.change(id, { revision: docs.detail(id).doc.revision, ...data });
  const profile = () => db.prepare('SELECT id FROM style_profiles WHERE name=?').get('随笔').id;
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

const { styleChange, styleView } = require('../dist/services/style');
const { impact, remove } = require('../dist/services/cleanup');
function actions(db, profile) {
  const show = (data = {}) => styleView(db, { profile, ...data });
  const write = (data) => styleChange(db, { profile, token: show().token, ...data });
  return { show, write };
}
test('S04–05 12 篇的支持、反例、首句缺失、矛盾和版本', (t) => {
  const { add, db, profile, read, change } = setup(t);
  for (let i = 0; i < 12; i++) {
    const d = add(`第${i}次尝试${i < 8 ? '？' : '。'}还有问题吗？`);
    if (i >= 10)
      change(d.id, {
        action: 'exclude',
        purpose: 'style',
        excluded: true,
        segment: read().find((x) => x.id === d.id).obs[0].segment,
      });
  }
  const rule = profile(),
    { show, write } = actions(db, rule);
  const first = show();
  assert.deepEqual(first.rules[0].counts, { support: 8, counter: 2, unknown: 2 });
  assert.equal(first.choices.length, 0);
  write({ action: 'status', rule, status: 'confirmed' });
  assert.equal(show().choices[0].source, '归纳');
  assert.throws(() => write({ action: 'status', rule, status: 'disabled', token: first.token }), /刷新/);
  write({ action: 'create', topic: '结构', advice: '交代经过', statement: '以经历开篇' });
  const manual = show().rules.find((x) => x.method === 'manual').rule_id;
  // Equal titles are sorted by UUID. Two of the twelve samples have an excluded opening.
  const target = read().find((sample) => sample.obs.length === 2);
  assert.ok(target);
  const mark = (i, verdict) =>
    write({
      action: 'evidence',
      rule: manual,
      segment: target.obs[i].segment,
      verdict,
      reason: '作者复核',
    });
  mark(0, 'support');
  mark(1, 'counter');
  const latest = () => show().rules.find((x) => x.rule_id === manual);
  assert.equal(latest().counts.unknown, 12);
  assert.equal(latest().reviews.find((review) => review.id === target.id).marks.length, 2);
  assert.throws(() => write({ action: 'status', rule: manual, status: 'confirmed' }), /支持/);
  mark(1, 'clear');
  assert.equal(latest().counts.support, 1);
  write({ action: 'edit', rule: manual, statement: '换个判断', topic: '结构', advice: '先叙述' });
  assert.equal(latest().revision, 5);
  assert.equal(latest().counts.support, 0);
  assert.equal(latest().status, 'candidate');
});
test('S06–07 优先级、跨体裁隔离、独立选择和删除唯一支持来源', (t) => {
  const { add, db, profile, docs } = setup(t);
  const a = add('要试试吗？');
  const rule = profile(),
    { show, write } = actions(db, rule);
  write({ action: 'status', rule, status: 'confirmed' });
  const pref = (scope, active = true) =>
    write({ action: 'preference', topic: '开头', scope, active, advice: scope, reason: '本人决定', genre });
  const genre = docs.detail(a.id).doc.genre_id;
  pref('global');
  pref('genre');
  // 体裁偏好只在指定体裁时生效，风格偏好优先于它。
  assert.equal(show().choices[0].source, '全局偏好');
  assert.equal(show({ genre }).choices[0].source, '体裁偏好');
  pref('style');
  assert.equal(show({ genre }).choices[0].source, '风格偏好');
  assert.deepEqual(show({ genre }).choices[0].over, ['归纳', '全局偏好', '体裁偏好']);
  assert.equal(show({ topic: '开头', advice: '直接进入正文' }).choices[0].source, '本次');
  assert.equal(show().choices[0].source, '风格偏好');
  pref('style', false);
  assert.equal(show({ genre }).choices[0].source, '体裁偏好');
  pref('genre', false);
  assert.equal(show({ genre }).choices[0].source, '全局偏好');
  const scene = write({ action: 'scene', name: '技术随笔' });
  const target = actions(db, scene.id);
  assert.equal(target.show().samples.length, 0);
  assert.equal(target.show({ other: rule }).samples.length, 1);
  assert.equal(target.show().rules[0].counts.support, 0);
  assert.equal(target.show().choices[0].source, '全局偏好');
  assert.throws(() => target.write({ action: 'status', rule, status: 'confirmed' }));
  docs.import({ body: 'This is English.', language: 'en' });
  assert.throws(() =>
    target.show({ other: 'missing' }),
  );
  remove(docs, a.id, impact(docs, a.id).key);
  assert.equal(show().rules[0].active, false);
  assert.equal(show().choices[0].source, '全局偏好');
  pref('global', false);
  assert.equal(show().choices.length, 0);
});
test('S08–09 移除预览、完整重算、快照与当前授权', (t) => {
  const { add, db, profile, docs, change } = setup(t);
  const articles = [23, 28, 19, 15, 21].map((n) => add('甲'.repeat(n) + '。'));
  const { show, write } = actions(db, profile());
  const id = articles[1].id;
  const avg = (data) => metric(show(data), '基础/平均句长').value;
  assert.equal(avg(), 21.2);
  write({ action: 'snapshot' });
  const snapshot = show().snapshots[0].id;
  const before = db.prepare('SELECT total_changes() n').get().n;
  assert.equal(avg({ without: id }), 19.5);
  assert.equal(show({ without: id }).verified, true);
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  change(id, { action: 'enable', enabled: false });
  assert.equal(avg(), 19.5);
  assert.equal(show({ snapshot }).lost, 1);
  change(id, { action: 'enable', enabled: true });
  assert.equal(avg(), 21.2);
  assert.equal(show({ snapshot }).lost, 0);
  remove(docs, id, impact(docs, id).key);
  assert.equal(avg(), 19.5);
  add('新写的文章。');
  assert.equal(show({ snapshot }).lost, 1);
  assert.equal(avg({ snapshot }), 19.5);
  write({ action: 'restore', snapshot });
  assert.equal(avg(), 19.5);
  assert.equal(show().omitted, 1);
  assert.equal(JSON.stringify(show()).includes(id), false);
  write({ action: 'reset' });
  assert.equal(show().samples.length, 5);
  db.prepare("UPDATE style_observations SET metrics=json_set(metrics,'$[0]',999)").run();
  assert.equal(show({ without: articles[0].id }).verified, false);
});

test('S10 从第二版数据库直接升级，保留首句排除、素材修订号和本机用户', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { buildApp } = require('../dist/app');
  const dir = fs.mkdtempSync(path.resolve('private/v2-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, 'writing-lab.sqlite'));
  for (const file of ['001-users.sql', '002-library.sql'])
    db.exec(fs.readFileSync(path.join('server/db/migrations', file), 'utf8'));
  db.exec(`PRAGMA user_version=2; BEGIN;
 INSERT INTO users(user_id) VALUES('author');
 INSERT INTO documents(id,user_id,title,language,genre,metadata,area,origin,basis,current_id)
 VALUES('d','author','原稿','zh-CN','记录','{}','library','original','user','v');
 INSERT INTO document_versions(id,document_id,number,body,digest,origin,parser,style_rev,material_rev)
 VALUES('v','d',1,'谁？我。','digest','original','old',1,3);
 INSERT INTO document_segments VALUES('p','v',NULL,'paragraph',0,0,4,'inherit'),
 ('a','v','p','sentence',0,0,2,'inherit'),('b','v','p','sentence',1,2,4,'inherit');
 INSERT INTO source_permissions(document_id,version_id,segment_id,purpose) VALUES('d','v','a','style');
 INSERT INTO analysis_jobs VALUES('j','v','style',1,'lab-2.0','done',8);
 INSERT INTO style_profiles VALUES('profile','zh-CN','记录');
 INSERT INTO style_profile_sources VALUES('profile','d','v','j');
 INSERT INTO style_observations VALUES('j','[1,0,100,1,0,100,0,0]',1,1); COMMIT;`);
  db.close();
  for (let i = 0; i < 2; i++) {
    const app = buildApp(dir);
    await app.close();
    const store = openStore(dir);
    try {
      assert.equal(store.user, 'author');
      assert.equal(
        store.db.prepare('PRAGMA user_version').get().user_version,
        fs.readdirSync('server/db/migrations').filter((f) => f.endsWith('.sql')).length,
      );
      const version = store.db.prepare('SELECT * FROM document_versions').get();
      assert.equal(version.style_rev, 2);
      assert.equal(version.material_rev, 3);
      const view = styleView(store.db, { profile: 'profile', focus: '基础/第一人称' });
      assert.equal(view.sources[0].lines[0].text, '我。');
      assert.equal(view.rules[0].counts.unknown, 1);
      assert.equal(view.rules[0].revision, 1);
    } finally {
      store.db.close();
    }
  }
});
test('S09 快照无法恢复被排除的句子及其人工判断', (t) => {
  const { db, docs, add, read, profile, change } = setup(t);
  const a = add('甲。私有证据内容。');
  const { show, write } = actions(db, profile());
  write({ action: 'create', topic: '结尾', statement: '结尾引用例子', advice: '考虑举例' });
  const rule = show().rules.find((r) => r.method === 'manual').rule_id;
  const segment = read()[0].obs[1].segment;
  write({ action: 'evidence', rule, segment, verdict: 'support', reason: '待撤回的标注' });
  write({ action: 'status', rule, status: 'confirmed' });
  write({ action: 'snapshot' });
  const snapshot = show().snapshots[0].id;
  change(a.id, { action: 'exclude', purpose: 'style', segment, excluded: true });
  assert.equal(show({ snapshot }).lost, 1);
  write({ action: 'restore', snapshot });
  assert.equal(show().samples.length, 0);
  write({ action: 'reset' });
  assert.equal(show().choices.length, 0);
  assert.equal(show({ focus: '基础/平均句长' }).sources[0].lines.length, 1);
  assert.equal(JSON.stringify(show()).includes('待撤回的标注'), false);
  change(a.id, { action: 'exclude', purpose: 'style', segment, excluded: false });
  write({ action: 'restore', snapshot });
  assert.equal(show().choices[0].source, '归纳');
  change(a.id, { action: 'enable', enabled: false });
  assert.equal(show().choices.length, 0);
  change(a.id, { action: 'enable', enabled: true });
  assert.equal(show().choices[0].source, '归纳');
  remove(docs, a.id, impact(docs, a.id).key);
  assert.equal(db.prepare('SELECT count(*) n FROM style_rule_evidence').get().n, 0);
});
