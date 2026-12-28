import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { ensure, rows, string, type Fields } from './common';
import { locked, whole } from './protect';
import { readDraft } from './tasks';

export const draftLocks = (db: DatabaseSync, task: string) =>
  rows<{ id: string; text: string }>(db, 'SELECT id,text FROM draft_locks WHERE task_id=? ORDER BY rowid', task);

export function setDraftLock(db: DatabaseSync, task: string, data: Fields) {
  return transaction(db, () => {
    const draft = readDraft(db, task);
    if (data.action === 'remove') {
      const { changes } = db.prepare('DELETE FROM draft_locks WHERE task_id=? AND id=?').run(draft.id, string(data.id));
      ensure(changes, '这条锁定已不存在，请刷新');
      return { locks: draftLocks(db, draft.id) };
    }
    ensure(data.action === 'add');
    ensure(data.edit === draft.edit, '正文已变化，请重新选择');
    const { start, end } = data;
    ensure(
      Number.isInteger(start) && Number.isInteger(end) && Number(start) >= 0 && Number(end) <= draft.body.length && Number(start) < Number(end),
      '请先在正文中选中要锁定的文字',
    );
    const text = draft.body.slice(Number(start), Number(end)).trim();
    const at = draft.body.indexOf(text, Number(start));
    ensure(text.length >= 2 && text.length <= 500, '请选中 2 到 500 个字符');
    ensure(whole(draft.body, at) && whole(draft.body, at + text.length), '请勿拆开表情或组合字符');
    const locks = draftLocks(db, draft.id);
    ensure(!locks.some((l) => l.text === text), '这段文字已经锁定');
    ensure(locks.length < 100, '每篇草稿最多锁定 100 处');
    db.prepare('INSERT INTO draft_locks(id,task_id,text) VALUES(?,?,?)').run(randomUUID(), draft.id, text);
    return { total: locked(draft.body, [text]).length, locks: draftLocks(db, draft.id) };
  });
}
