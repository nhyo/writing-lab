import { lstatSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ensure, rows } from './services/common';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function directory(parent: string, child: string) {
  const path = join(parent, child);
  const info = lstatSync(path, { throwIfNoEntry: false });
  ensure(!info || (info.isDirectory() && !info.isSymbolicLink()), '文库目录异常，已停止清理');
  return path;
}

export function identityFolder(root: string, id: string) {
  if (id === 'default') return root;
  ensure(uuid.test(id), '身份目录无效');
  return directory(directory(root, 'identities'), id);
}

export function deletionFiles(root: string, id: string, db: DatabaseSync) {
  directory(identityFolder(root, id), 'originals');
  const files = rows<{ id: string }>(db, 'SELECT id FROM source_files ORDER BY id').map((r) => r.id);
  ensure(
    files.every((file) => uuid.test(file)),
    '原件编号异常，已停止清理',
  );
  return files;
}

function removeEmpty(path: string) {
  try {
    rmdirSync(path);
  } catch (err) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((err as NodeJS.ErrnoException).code ?? ''))
      throw err;
  }
}

// The default identity shares its parent with the index and other identities.
// Remove only the database and original files tracked at confirmation time.
export function cleanDeleted(index: DatabaseSync, root: string, only?: string) {
  const list = rows<{ id: string; files: string }>(index, 'SELECT id,files FROM pending_deletions');
  for (const entry of list) {
    if (only && only !== entry.id) continue;
    try {
      ensure(!index.prepare('SELECT 1 FROM identities WHERE id=?').get(entry.id));
      const dir = identityFolder(root, entry.id);
      const originals = directory(dir, 'originals');
      const files: unknown = JSON.parse(entry.files);
      ensure(Array.isArray(files) && files.every((file) => typeof file === 'string' && uuid.test(file)));
      for (const file of files) rmSync(join(originals, file), { force: true });
      rmSync(join(dir, 'writing-lab.sqlite'), { force: true });
      removeEmpty(originals);
      if (entry.id !== 'default') removeEmpty(dir);
      index.prepare('DELETE FROM pending_deletions WHERE id=?').run(entry.id);
    } catch {
      // A locked file or unsafe path keeps this identity inaccessible until cleanup succeeds.
    }
  }
  return { pending: Number(index.prepare('SELECT COUNT(*) n FROM pending_deletions').get()?.n) };
}
