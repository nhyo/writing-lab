const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openStore, migrate } = require('../dist/db/connection');
const { buildApp } = require('../dist/app');

function temporary(t) {
  const dir = fs.mkdtempSync(path.resolve('private/test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('回环监听、拒绝跨站和私有路径、关闭', async (t) => {
  const app = buildApp(temporary(t));
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    assert.equal(app.server.address().address, '127.0.0.1');
    assert.deepEqual(await (await fetch(url + '/api/health')).json(), { ok: true });
    assert.equal((await fetch(url + '/private/data/writing-lab.sqlite')).status, 404);
    assert.equal(
      (await fetch(url + '/api/session', { headers: { Origin: 'https://example.org' } })).status,
      403,
    );
    assert.equal(
      (await app.inject({ url: '/api/session', headers: { host: 'example.org' } })).statusCode,
      403,
    );
    assert.equal((await fetch(url + '/api/documents', { method: 'POST' })).status, 403);
  } finally {
    await app.close();
  }
  assert.equal(app.server.listening, false);
});
test('单用户、数据库重开、外键检查、拒绝未来版本', (t) => {
  const dir = temporary(t);
  const first = openStore(dir);
  assert.equal(first.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  first.db.close();
  const next = openStore(dir);
  assert.equal(next.user, first.user);
  next.db.exec('PRAGMA user_version=888');
  next.db.close();
  assert.throws(() => openStore(dir), /较新/);
});
test('多步升级失败时回滚整个迁移和版本号', (t) => {
  const db = new DatabaseSync(':memory:');
  const dir = temporary(t);
  fs.writeFileSync(path.join(dir, '001-create.sql'), 'CREATE TABLE trial(x);');
  fs.writeFileSync(path.join(dir, '002-fail.sql'), 'invalid syntax');
  assert.throws(() => migrate(db, dir));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='trial'").get(), undefined);
  db.close();
});
