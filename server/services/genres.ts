import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { choice, ensure, one, rows, string, type Fields } from './common';

export type Genre = { id: string; name: string; archived: number; revision: number };
export const unclassified = '未分类';

// Shared by genre and style names. Display text is kept, comparison ignores width and case.
export const normalize = (name: string) => name.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
export function displayName(value: unknown) {
  const name = string(value, '', 40).replace(/\s+/gu, ' ');
  ensure(name && !/[\p{Cc}\p{Cf}]/u.test(name), '名称需为 1 到 40 个字');
  return name;
}
const reserved = [unclassified, '待分类'];

export function genres(db: DatabaseSync) {
  return rows<Genre & { count: number }>(
    db,
    `SELECT g.id,g.name,g.archived,g.revision,
      (SELECT count(*) FROM documents d WHERE d.genre_id=g.id AND d.area='library') count
      FROM genres g ORDER BY g.rowid`,
  );
}
export const getGenre = (db: DatabaseSync, id: string) =>
  one<Genre>(db, 'SELECT id,name,archived,revision FROM genres WHERE id=?', id);
export const findGenre = (db: DatabaseSync, name: string) =>
  rows<Genre>(db, 'SELECT id,name,archived,revision FROM genres').find(
    (g) => normalize(g.name) === normalize(name),
  );

export function createGenre(db: DatabaseSync, value: unknown) {
  const name = displayName(value);
  ensure(!reserved.includes(name), '「未分类」是固定入口，请换一个名称');
  const existing = findGenre(db, name);
  ensure(!existing?.archived, `「${name}」已归档，请先恢复`);
  if (existing) return existing;
  const id = randomUUID();
  db.prepare('INSERT INTO genres(id,name) VALUES(?,?)').run(id, name);
  return getGenre(db, id);
}

// `genreId` is a selection from the catalogue. `genre` is typed text. Blank means unclassified.
// Returns undefined when the caller did not mention a genre at all.
export function pickGenre(db: DatabaseSync, data: Fields, keep?: string | null, create = true) {
  if (data.genreId !== undefined) {
    const id = string(data.genreId);
    if (!id) return null;
    const genre = getGenre(db, id);
    ensure(!genre.archived || id === keep, `「${genre.name}」已归档，请重新选择体裁`);
    return genre;
  }
  if (data.genre === undefined) return undefined;
  const name = string(data.genre);
  if (!name || reserved.includes(name)) return null;
  if (create) return createGenre(db, name);
  const genre = findGenre(db, name);
  ensure(genre && !genre.archived, `请先新建体裁「${name}」`);
  return genre;
}

// Archiving only removes a genre from the lists of choices. Shown before the author decides.
export function genreImpact(db: DatabaseSync, id: string) {
  const genre = getGenre(db, id);
  const n = (sql: string) => Number(db.prepare(sql).get(id)!.n);
  return {
    ...genre,
    documents: n("SELECT count(*) n FROM documents WHERE genre_id=? AND area='library'"),
    preferences: n(`SELECT count(*) n FROM style_preferences p WHERE genre_id=? AND active=1 AND revision=(
      SELECT max(revision) FROM style_preferences q
      WHERE q.language=p.language AND q.genre_id=p.genre_id AND q.topic=p.topic)`),
    tasks: n(`SELECT count(*) n FROM writing_tasks t WHERE coalesce(json_extract(card,'$.genreId'),
      (SELECT id FROM genres WHERE former=json_extract(card,'$.genre')))=? AND revision=(
      SELECT max(revision) FROM writing_tasks u WHERE u.id=t.id)`),
  };
}

export function changeGenre(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const action = choice(data.action, ['create', 'rename', 'archive', 'restore'] as const);
    if (action === 'create') return createGenre(db, data.name);
    const genre = getGenre(db, string(data.id));
    ensure(genre.revision === data.revision, '体裁已变化，请刷新后重试');
    if (action === 'rename') {
      const name = displayName(data.name);
      ensure(!reserved.includes(name), '「未分类」是固定入口，请换一个名称');
      const other = findGenre(db, name);
      ensure(!other || other.id === genre.id, `已有体裁「${other?.name}」`);
      db.prepare('UPDATE genres SET name=? WHERE id=?').run(name, genre.id);
    } else db.prepare('UPDATE genres SET archived=? WHERE id=?').run(Number(action === 'archive'), genre.id);
    db.prepare('UPDATE genres SET revision=revision+1 WHERE id=?').run(genre.id);
    db.prepare('INSERT INTO change_events(target,action) VALUES(?,?)').run(genre.id, 'genre-' + action);
    return getGenre(db, genre.id);
  });
}
