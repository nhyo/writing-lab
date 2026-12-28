import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { digest, string, choice, ensure, one, rows, type Fields } from './common';
import { required } from './decisions';
import { pickGenre } from './genres';
import { getStyle } from './profiles';
import { tracePaste } from './traces';

// Names are what the author saw when saving. Ids find the current genre and style after renames.
type Kept = { genreId: string | null; style: string | null } | null;
function card(db: DatabaseSync, data: Fields, last: Kept, create: boolean) {
  const length = data.length ?? 1000;
  ensure(
    typeof length === 'number' && Number.isInteger(length) && length >= 50 && length <= 4000,
    '篇幅须为 50 到 4000 字',
  );
  const genre = pickGenre(db, data, last?.genreId, create);
  const style = string(data.style) ? getStyle(db, string(data.style)) : null;
  ensure(!style?.archived || style.id === last?.style, `风格「${style?.name}」已归档，请重新选择`);
  return {
    topic: required(data.topic),
    genre: genre?.name ?? '',
    audience: string(data.audience),
    purpose: string(data.purpose),
    length,
    outline: string(data.outline, '', 10000),
    facts: string(data.facts, '', 5000),
    constraints: string(data.constraints, '', 3000),
    references: string(data.references),
    assistance: choice(data.assistance ?? 'offline', [
      'offline',
      'extract',
      'draft',
      'both',
    ] as const),
    genreId: genre?.id ?? null,
    style: style?.id ?? null,
    styleName: style?.name ?? '',
  };
}
export type Card = ReturnType<typeof card>;
export type Task = { id: string; revision: number; card: Card };
type Saved = { id: string; revision: number; card: string };
// Cards saved before styles existed hold a genre name. It selected both the genre and the profile.
export function readCard(db: DatabaseSync, json: string): Card {
  const saved = JSON.parse(json);
  if (saved.genreId !== undefined) return saved;
  const genre = db.prepare('SELECT id FROM genres WHERE former=?').get(saved.genre);
  const style = db
    .prepare("SELECT id,name FROM style_profiles WHERE language='zh-CN' AND former=?")
    .get(saved.genre) as { id: string; name: string } | undefined;
  return {
    ...saved,
    genre: genre ? saved.genre : '',
    genreId: genre ? String(genre.id) : null,
    style: style?.id ?? null,
    styleName: style?.name ?? '',
  };
}
const decode = (db: DatabaseSync, v: Saved): Task => ({ ...v, card: readCard(db, v.card) });
export const task = (db: DatabaseSync, id: string) =>
  decode(
    db,
    one<Saved>(db, 'SELECT * FROM writing_tasks WHERE id=? ORDER BY revision DESC LIMIT 1', id),
  );
export function tasks(db: DatabaseSync) {
  return rows<Saved>(
    db,
    `SELECT w.* FROM writing_tasks w LEFT JOIN writing_drafts d ON d.task_id=w.id
    WHERE w.revision=(SELECT MAX(revision) FROM writing_tasks WHERE id=w.id)
    ORDER BY max(w.saved,coalesce(d.updated,'')) DESC,w.rowid DESC`,
  ).map((v) => decode(db, v));
}
function appendCard(db: DatabaseSync, data: Fields, reuse: boolean) {
  const id = string(data.id) || randomUUID();
  const current = data.id ? task(db, id) : null;
  ensure(!current || data.revision === current.revision, '写作设置已更新，请先导出正文再刷新');
  // Autosave runs while a name is being typed, so only an explicit save may add a genre.
  const json = JSON.stringify(card(db, data, current?.card ?? null, !reuse));
  if (reuse && current && JSON.stringify(current.card) === json) return current;
  db.prepare('INSERT INTO writing_tasks(id,revision,card) VALUES(?,?,?)').run(
    id,
    (current?.revision ?? 0) + 1,
    json,
  );
  return task(db, id);
}
export function saveTask(db: DatabaseSync, data: Fields) {
  return transaction(db, () => appendCard(db, data, false));
}

// `fresh` tells whether the stored result is about exactly this text.
export function draftCheck(db: DatabaseSync, id: string, body: string) {
  const row = db.prepare('SELECT * FROM draft_checks WHERE task_id=?').get(id) as
    | { digest: string; tokens: number; scores: string; human: number; previous: number | null }
    | undefined;
  if (!row) return null;
  const { tokens, human, previous } = row;
  const label = human >= 0.5 ? 'Human' : 'AI';
  return { tokens, human, previous, label, windows: JSON.parse(row.scores).length, fresh: row.digest === digest(body) };
}
export function readDraft(db: DatabaseSync, id: string) {
  const current = task(db, id);
  const draft = db.prepare('SELECT body,edit FROM writing_drafts WHERE task_id=?').get(id) as
    { body: string; edit: number } | undefined;
  const body = draft?.body ?? '';
  return { ...current, body, edit: draft?.edit ?? 0, check: draftCheck(db, id, body) };
}

export function saveDraft(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const { body } = data;
    ensure(
      typeof body === 'string' && !body.includes('\0') && body.length <= 2000000,
      '草稿正文无效或超过 200 万个 UTF-16 单位',
    );
    const current = appendCard(db, data, true);
    const edit = writeBody(db, current, data.edit, body);
    tracePaste(db, current.id, data.pasted);
    return { ...current, edit };
  });
}

// Caller owns the transaction, including any merge record or task card change.
export function writeBody(db: DatabaseSync, current: Task, expected: unknown, body: string) {
  ensure(body.length <= 2000000, '合并后正文超过 200 万个 UTF-16 单位');
  const edit =
    db.prepare('SELECT edit FROM writing_drafts WHERE task_id=?').get(current.id)?.edit ?? 0;
  ensure(expected === edit, '草稿已在其他页面修改，请先导出正文再刷新');
  const next = Number(edit) + 1;
  db.prepare(
    `INSERT INTO writing_drafts(task_id,revision,edit,body) VALUES(?,?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision, edit=excluded.edit,
      updated=excluded.updated, body=excluded.body`,
  ).run(current.id, current.revision, next, body);
  return next;
}
