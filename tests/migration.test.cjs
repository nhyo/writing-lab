const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { buildApp } = require('../dist/app');
const { legacyLibrary, fingerprint } = require('./fixtures/legacy-library.cjs');

const latest = fs.readdirSync('server/db/migrations').filter((f) => f.endsWith('.sql')).length;
function temporary(t, name, before = () => {}) {
  const dir = fs.mkdtempSync(path.resolve('private/' + name));
  t.after(() => {
    before();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
async function enter(app, id) {
  const headers = { host: '127.0.0.1', origin: 'http://127.0.0.1' };
  const first = (await app.inject({ url: '/api/session', headers })).json();
  const login = await app.inject({
    method: 'POST',
    url: '/api/session',
    headers: { ...headers, 'x-lab-token': first.token },
    payload: { id },
  });
  assert.equal(login.statusCode, 200, login.body);
  headers['x-lab-token'] = login.json().token;
  return async (url, payload, status = 200) => {
    const res = await app.inject({ method: payload ? 'POST' : 'GET', url: '/api/' + url, headers, payload });
    assert.equal(res.statusCode, status, url + ' ' + res.body.slice(0, 200));
    return res.json();
  };
}

for (const version of [16, 17, 18])
  test(`F01 版本 ${version} 的两个身份升级后，正文、规则、快照、历史与草稿逐表一致`, async (t) => {
    const dir = temporary(t, 'legacy-' + version + '-');
    const { homes, second } = legacyLibrary(dir, version);
    const before = homes.map(fingerprint);
    assert.notEqual(before[0].document_versions, before[1].document_versions);
    // 第二次打开验证升级只执行一次。
    for (let i = 0; i < 2; i++) {
      const app = buildApp(dir);
      try {
        for (const [n, id] of ['default', second].entries()) {
          const call = await enter(app, id);
          const mark = n ? '乙' : '甲';
          const { documents } = await call('library');
          assert.equal(documents.length, 6);
          assert.ok(documents.filter((d) => d.area === 'library').every((d) => d.preview.includes(mark)));
          const list = await call('writing');
          assert.deepEqual(list.tasks.map((x) => x.id).sort(), ['t1', 't2']);
          const draft = await call('writing/t1/draft');
          assert.equal(draft.body.startsWith(version >= 17 ? '手写正文' + mark : ''), true);
          const history = await call('writing/t1/history');
          assert.equal(history[0].sources.length, 5);
        }
      } finally {
        await app.close();
      }
      homes.forEach((home, n) => {
        const now = fingerprint(home);
        for (const [table, hash] of Object.entries(before[n])) assert.equal(now[table], hash, table);
        const db = new DatabaseSync(path.join(home, 'writing-lab.sqlite'), { readOnly: true });
        assert.equal(db.prepare('PRAGMA user_version').get().user_version, latest);
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        db.close();
      });
    }
  });

test('F02 升级后体裁、风格成员、偏好作用域与旧引用各归其位', (t) => {
  const { openStore } = require('../dist/db/connection');
  const { Documents } = require('../dist/services/documents');
  const { styleView } = require('../dist/services/style');
  const { task } = require('../dist/services/tasks');
  const { match } = require('../dist/services/matching');
  const { review } = require('../dist/services/review');
  const { changeGenre } = require('../dist/services/genres');
  const { changeStyle } = require('../dist/services/profiles');
  const { upgradeStatistics } = require('../dist/services/analysis');
  let docs;
  const dir = temporary(t, 'legacy-map-', () => docs?.db.close());
  legacyLibrary(dir, 18);
  docs = new Documents(openStore(dir));
  const { db } = docs;
  upgradeStatistics(db);
  const doc = (id) => docs.detail(id).doc;
  // 旧名称原样保留，不并入新的十类。
  assert.equal(doc('a').genre, '技术随笔');
  assert.equal(doc('c').genre, '课程报告');
  assert.equal(doc('c').genre_basis, 'legacy');
  assert.equal(db.prepare("SELECT count(*) n FROM genres WHERE name IN ('课程报告','实验报告')").get().n, 2);
  // 「待分类」是未分类，不是体裁，它的旧档案仍在。
  assert.deepEqual([doc('d').genre_id, doc('d').genre, doc('d').genre_basis], [null, '', null]);
  assert.equal(db.prepare("SELECT 1 FROM genres WHERE name='待分类'").get(), undefined);
  const members = (id) =>
    db.prepare('SELECT document_id FROM style_memberships WHERE profile_id=? ORDER BY document_id').all(id).map((r) => r.document_id);
  assert.deepEqual(members('p-技术随笔'), ['a', 'b']);
  assert.deepEqual(members('p-课程报告'), ['c', 'off']);
  assert.deepEqual(members('p-待分类'), ['d']);
  // 快照排除、首句排除、规则与快照沿用原 ID。
  const view = styleView(db, { profile: 'p-技术随笔', genre: doc('a').genre_id });
  assert.deepEqual(view.samples.map((s) => s.id), ['a']);
  assert.equal(view.omitted, 1);
  assert.equal(view.snapshots[0].id, 'snap');
  assert.equal(styleView(db, { profile: 'p-技术随笔', snapshot: 'snap' }).lost, 0);
  assert.equal(view.rules.find((r) => r.rule_id === 'r1').active, true);
  assert.equal(view.choices.find((c) => c.topic === '开头').advice, '先说明背景');
  const waiting = styleView(db, { profile: 'p-待分类' });
  assert.equal(waiting.samples[0].count, 1);
  assert.deepEqual(waiting.choices.map((c) => [c.topic, c.source]).sort(), [['篇幅', '全局偏好'], ['语气', '风格偏好']]);
  assert.equal(view.current.some((p) => p.topic === '语气'), false);
  // 旧任务找回同一档案，旧「待分类」任务也一样。
  const card = task(db, 't1').card;
  assert.deepEqual([card.genre, card.style], ['技术随笔', 'p-技术随笔']);
  assert.deepEqual([task(db, 't2').card.genreId, task(db, 't2').card.style], [null, 'p-待分类']);
  assert.ok(match(docs, card, 'draft').sources.some((s) => s.text === '开头 · 先说明背景'));
  // 改名以后，旧任务、偏好引用和历史核对仍能找到原对象。
  const old = review(docs, 'run').sources.map((s) => s.text);
  assert.deepEqual(old.slice(0, 4), ['为什么要修改甲？', '结构 · 说明原因', '开头 · 先说明背景', '篇幅 · 尽量简短']);
  changeGenre(db, { action: 'rename', id: card.genreId, revision: 1, name: '开发记录' });
  changeStyle(db, { action: 'rename', id: 'p-技术随笔', revision: 1, name: '边做边写' });
  assert.equal(task(db, 't1').card.style, 'p-技术随笔');
  assert.deepEqual(review(docs, 'run').sources.map((s) => s.text), old);
  assert.equal(doc('a').genre, '开发记录');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('F02 迁移中途失败时回到原版本，数据与外键设置不变', (t) => {
  const { migrate } = require('../dist/db/connection');
  const dir = temporary(t, 'legacy-rollback-');
  const { homes } = legacyLibrary(dir, 18);
  const before = fingerprint(homes[0]);
  const folder = path.join(dir, 'broken');
  fs.cpSync('server/db/migrations', folder, { recursive: true });
  fs.appendFileSync(path.join(folder, '019-genres-styles.sql'), '\nINSERT INTO missing_table VALUES(1);');
  const db = new DatabaseSync(path.join(homes[0], 'writing-lab.sqlite'));
  try {
    db.exec('PRAGMA foreign_keys=ON');
    assert.throws(() => migrate(db, folder), /missing_table/);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 18);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM style_profile_sources").get().n, 4);
  } finally {
    db.close();
  }
  assert.deepEqual(fingerprint(homes[0]), before);
});

test('F08 旧任务升级后仍能打开、选材、提取规则和导入成稿', async (t) => {
  for (const version of [16, 18]) {
    const dir = temporary(t, 'legacy-tasks-');
    legacyLibrary(dir, version);
    const app = buildApp(dir);
    try {
      const call = await enter(app, 'default');
      const { tasks } = await call('writing');
      const { profiles, genres } = await call('library');
      const style = (name) => profiles.find((p) => p.name === name).id;
      const [one, two] = ['t1', 't2'].map((id) => tasks.find((x) => x.id === id));
      assert.deepEqual([one.card.genreId, one.card.style], [genres.find((g) => g.name === '技术随笔').id, style('技术随笔')]);
      // 「待分类」变成未指定体裁，但仍找回原来的档案和它的偏好。
      assert.deepEqual([two.card.genreId, two.card.style], [null, style('待分类')]);
      for (const x of [one, two]) {
        const query = { task: x.id, revision: x.revision };
        const { sources } = await call('writing/options', { ...query, purpose: 'draft' });
        assert.ok(sources.some((s) => s.kind === 'advice' && (x === two ? /风格偏好/ : /体裁偏好/).test(s.reason)));
        const rules = await call('writing/options', { ...query, purpose: 'rules' });
        assert.ok(rules.sources.length);
        await call('writing/import', { ...query, body: `旧任务的新成稿 ${x.id}。` });
      }
      const history = await call('writing/t1/history');
      assert.deepEqual(history.at(-1).card.genre, '技术随笔');
    } finally {
      await app.close();
    }
  }
});

test('H10 第 21 版起每个迁移中途失败时都回到原版本，去掉故障后可继续升级', (t) => {
  const { migrate } = require('../dist/db/connection');
  const names = fs.readdirSync('server/db/migrations').filter((f) => f >= '021').sort();
  assert.equal(names.length, latest - 20);
  for (const [i, broken] of names.entries()) {
    const dir = temporary(t, 'phase6-rollback-');
    // 停在前一版本，与已部署过中间版本的文库相同。
    for (const version of new Set([20, 20 + i])) {
      const home = path.join(dir, String(version));
      fs.mkdirSync(home);
      const { homes } = legacyLibrary(home, version);
      const folder = path.join(home, 'broken');
      fs.cpSync('server/db/migrations', folder, { recursive: true });
      fs.appendFileSync(path.join(folder, broken), '\nINSERT INTO missing_table VALUES(1);');
      for (const one of homes) {
        const before = fingerprint(one);
        const db = new DatabaseSync(path.join(one, 'writing-lab.sqlite'));
        try {
          const tables = () => db.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all();
          const schema = tables();
          assert.throws(() => migrate(db, folder), /missing_table/);
          assert.equal(db.prepare('PRAGMA user_version').get().user_version, version);
          assert.deepEqual(tables(), schema);
          assert.deepEqual(fingerprint(one), before);
          migrate(db);
          assert.equal(db.prepare('PRAGMA user_version').get().user_version, latest);
          assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        } finally {
          db.close();
        }
        assert.deepEqual(fingerprint(one), before);
      }
    }
  }
});
