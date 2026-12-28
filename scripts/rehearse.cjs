// 升级演练。只读打开指定数据目录，在副本上升级并核对，结束后删除副本。
// node scripts/rehearse.cjs 数据目录     先编译服务端。只输出计数，不输出昵称、标题或正文。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../dist/db/connection');
const { fingerprint } = require('../tests/fixtures/legacy-library.cjs');

const source = path.resolve(process.argv[2] ?? '');
const file = 'writing-lab.sqlite';
if (!process.argv[2] || !fs.existsSync(path.join(source, file))) throw Error('请指定包含 writing-lab.sqlite 的目录');
const others = path.join(source, 'identities');
const homes = [source, ...(fs.existsSync(others) ? fs.readdirSync(others).map((d) => path.join(others, d)) : [])];
const work = fs.mkdtempSync(path.resolve(__dirname, '../private/rehearsal-'));
// 主要表按规范化后的内容核对。其余旧表只要列没有变，就逐行核对。
const rest = (db, tables) =>
  Object.fromEntries(
    (tables ?? db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((x) => x.name)).map((name) => {
      const list = db.prepare(`SELECT * FROM "${name}"`).all().map((x) => JSON.stringify(x)).sort();
      return [name, db.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name).join() + createHash('sha256').update(list.join('\n')).digest('hex')];
    }),
  );
const value = (db, sql) => Object.values(db.prepare(sql).get())[0];
let failed = false;
try {
  for (const [i, home] of homes.entries()) {
    if (!fs.existsSync(path.join(home, file))) continue;
    const copy = path.join(work, String(i));
    fs.mkdirSync(copy);
    const live = new DatabaseSync(path.join(home, file), { readOnly: true });
    live.prepare('VACUUM INTO ?').run(path.join(copy, file));
    const from = value(live, 'PRAGMA user_version');
    const all = rest(live);
    live.close();
    const before = fingerprint(copy);
    openStore(copy).db.close();
    const after = fingerprint(copy);
    const changed = Object.keys(before).filter((t) => before[t] !== after[t]);
    const db = new DatabaseSync(path.join(copy, file), { readOnly: true });
    const now = rest(db, Object.keys(all).filter((t) => db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(t)));
    const moved = Object.keys(all).filter((t) => all[t] !== now[t]);
    const count = (sql) => value(db, 'SELECT count(*) FROM ' + sql);
    const broken = value(db, 'PRAGMA integrity_check') !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length > 0;
    console.log(
      `文库 ${i + 1}　版本 ${from} → ${value(db, 'PRAGMA user_version')}　核对 ${Object.keys(before).length} 张主要表，变化 ${changed.length}　全部旧表 ${Object.keys(all).length} 张，逐行不同或改列 ${moved.length}${moved.length ? '（' + moved.join('、') + '）' : ''}　` +
        `${broken ? '完整性或外键异常' : '完整性与外键正常'}　文章 ${count('documents')}，未分类 ${count("documents WHERE area='library' AND genre_id IS NULL")}，` +
        `待复核旧分类 ${count("documents WHERE genre_basis='legacy'")}，风格 ${count('style_profiles')}，成员 ${count('style_memberships')}，草稿 ${count('writing_drafts')}`,
    );
    db.close();
    // 版本 20 以后的迁移只新增表，旧表应逐行相同。
    failed ||= broken || changed.length > 0 || (from >= 20 && moved.length > 0);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
