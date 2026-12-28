const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { buildApp } = require('../dist/app');
const { legacyLibrary, fingerprint } = require('./fixtures/legacy-library.cjs');

const latest = fs.readdirSync('server/db/migrations').filter((f) => f.endsWith('.sql')).length;
function temporary(t, name) {
  const dir = fs.mkdtempSync(path.resolve('private/' + name));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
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
