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
    assistance: choice(data.assistance ?? 'offline', ['offline', 'extract', 'draft', 'both'] as const),
  };
}
export type Card = ReturnType<typeof card>;
export type Task = { id: string; revision: number; card: Card };
type Saved = { id: string; revision: number; card: string };
const decode = (v: Saved): Task => ({ ...v, card: JSON.parse(v.card) });
export const task = (db: DatabaseSync, id: string) =>
  decode(one<Saved>(db, 'SELECT * FROM writing_tasks WHERE id=? ORDER BY revision DESC LIMIT 1', id));
export function tasks(db: DatabaseSync) {
  return rows<Saved>(
    db,
    `SELECT * FROM writing_tasks w WHERE revision=(SELECT MAX(revision) FROM writing_tasks WHERE id=w.id) ORDER BY rowid DESC`,
  ).map(decode);
}
export function saveTask(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const id = string(data.id) || randomUUID();
    const revision = data.id ? task(db, id).revision : 0;
    ensure(!revision || data.revision === revision, '任务已更新，请刷新后重试');
    db.prepare('INSERT INTO writing_tasks(id,revision,card) VALUES(?,?,?)').run(
      id,
      revision + 1,
      JSON.stringify(card(data)),
    );
    return task(db, id);
  });
}
