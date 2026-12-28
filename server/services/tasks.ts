import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { string, choice, ensure, one, rows, type Fields } from './common';
import { required } from './decisions';

function card(data: Fields) {
  const length = data.length ?? 1000;
  ensure(
    typeof length === 'number' && Number.isInteger(length) && length >= 50 && length <= 4000,
    '篇幅须为 50 到 4000 字',
  );
  return {
    topic: required(data.topic),
    genre: string(data.genre, '技术随笔', 120),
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
  };
}
export type Card = ReturnType<typeof card>;
export type Task = { id: string; revision: number; card: Card };
type Saved = { id: string; revision: number; card: string };
const decode = (v: Saved): Task => ({ ...v, card: JSON.parse(v.card) });
export const task = (db: DatabaseSync, id: string) =>
  decode(
    one<Saved>(db, 'SELECT * FROM writing_tasks WHERE id=? ORDER BY revision DESC LIMIT 1', id),
  );
export function tasks(db: DatabaseSync) {
  return rows<Saved>(
    db,
    `SELECT w.* FROM writing_tasks w LEFT JOIN writing_drafts d ON d.task_id=w.id
    WHERE w.revision=(SELECT MAX(revision) FROM writing_tasks WHERE id=w.id)
    ORDER BY max(w.saved,coalesce(d.updated,'')) DESC,w.rowid DESC`,
  ).map(decode);
}
function appendCard(db: DatabaseSync, data: Fields, reuse: boolean) {
  const id = string(data.id) || randomUUID();
  const current = data.id ? task(db, id) : null;
  ensure(!current || data.revision === current.revision, '写作设置已更新，请先导出正文再刷新');
  const json = JSON.stringify(card(data));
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

export function readDraft(db: DatabaseSync, id: string) {
  const current = task(db, id);
  const draft = db.prepare('SELECT body,edit FROM writing_drafts WHERE task_id=?').get(id) as
    { body: string; edit: number } | undefined;
  return { ...current, body: draft?.body ?? '', edit: draft?.edit ?? 0 };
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
