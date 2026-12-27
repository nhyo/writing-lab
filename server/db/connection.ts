import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';

export const root = resolve(__dirname, '../..');

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db: DatabaseSync, folder = join(root, 'server/db/migrations')) {
  const files = readdirSync(folder)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  transaction(db, () => {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > files.length) throw Error('文库版本较新，请升级应用');
    files.forEach((file, i) => {
      if (!file.startsWith(String(i + 1).padStart(3, '0') + '-')) throw Error('迁移编号不连续');
      if (i < version) return;
      db.exec(readFileSync(join(folder, file), 'utf8'));
      db.exec('PRAGMA user_version = ' + (i + 1));
    });
    if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('文库引用检查失败');
  });
}

export function dataFolder() {
  return process.env.WRITING_LAB_DATA || join(root, 'private/data');
}

export function openStore(folder = dataFolder()) {
  const dir = resolve(folder);
  const originals = join(dir, 'originals');
  mkdirSync(originals, { recursive: true });
  const db = new DatabaseSync(join(dir, 'writing-lab.sqlite'));
  try {
    db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000',
    );
    migrate(db);
    const user = transaction(db, () => {
      const row = db.prepare('SELECT user_id FROM users LIMIT 1').get();
      if (row) return String(row.user_id);
      const id = randomUUID();
      db.prepare('INSERT INTO users(user_id) VALUES (?)').run(id);
      return id;
    });
    return { db, user, originals };
  } catch (error) {
    db.close();
    throw error;
  }
}
export type Store = ReturnType<typeof openStore>;
