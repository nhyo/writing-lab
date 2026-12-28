import { transaction } from '../db/connection';
import { choice, ensure, getDoc, getVersion, one, rows, string, type Fields } from './common';
import type { Documents } from './documents';
import { assemble, boundaries, locksFor, setLock, slotsFor } from './locks';
import { fromTextarea } from './changes';
import { editsFor, recordEdits } from './feedback';

export function historyDoc(docs: Documents, id: string) {
  const doc = getDoc(docs.db, id);
  ensure(doc.area === 'history', '仅支持写作历史中的稿件');
  return doc;
}

export function currentDraft(docs: Documents, id: string, data: Fields) {
  const doc = historyDoc(docs, id);
  ensure(
    doc.current_id === data.base && doc.revision === data.revision,
    '稿件已更新，请复制尚未保存的修改后重新打开',
  );
  return { doc, base: getVersion(docs.db, doc.current_id) };
}

export function revisionView(docs: Documents, id: string, version?: string) {
  const doc = historyDoc(docs, id),
    v = getVersion(docs.db, version || doc.current_id);
  ensure(v.document_id === id, '版本不属于这篇稿件');
  const versions = rows<{ id: string; number: number }>(
    docs.db,
    'SELECT id,number,parent_id,restored_from,created_at FROM document_versions WHERE document_id=? ORDER BY number DESC',
    id,
  );
  const run = one<{ id: string; task_id: string; output: string }>(
    docs.db,
    'SELECT r.id,r.task_id,r.output FROM writing_runs r JOIN document_versions v ON r.output=v.id WHERE v.document_id=?',
    id,
  );
  const calls = rows<{ usage: string | null }>(
    docs.db,
    `SELECT b.number AS base,o.number AS output,r.provider,r.model,r.returned_model,r.usage,r.state,r.created,
    (SELECT COUNT(*) FROM revision_proposals p WHERE p.run_id=r.id AND p.accepted=1) accepted
    FROM revision_runs r JOIN document_versions b ON b.id=r.base LEFT JOIN document_versions o ON o.id=r.output
    WHERE b.document_id=? ORDER BY r.rowid DESC`,
    id,
  ).map((r) => ({ ...r, usage: r.usage ? JSON.parse(r.usage) : null }));
  return { doc, version: v, versions, run, locks: locksFor(docs, v), edits: editsFor(docs, v), calls };
}

export function reviseDraft(docs: Documents, id: string, data: Fields) {
  return transaction(docs.db, () => commitDraft(docs, id, data));
}
export function commitDraft(
  docs: Documents,
  id: string,
  data: Fields,
  actor: 'model' | 'author' = 'author',
) {
  ensure(docs.db.isTransaction);
  const { doc, base } = currentDraft(docs, id, data);
  const action = choice(data.action, ['edit', 'restore', 'lock', 'unlock', 'slots', 'patch'] as const);
  if (action === 'lock' || action === 'unlock') return setLock(docs, base, data);
  if (action === 'slots') return { slots: slotsFor(docs, base, data) };
  const patch = action === 'patch' ? assemble(docs, base, data) : null;
  const prior = action === 'restore' ? getVersion(docs.db, string(data.version)) : null;
  if (prior) ensure(prior.document_id === id && prior.id !== base.id, '请选择本篇的其他版本');
  const locks = patch?.locks ?? locksFor(docs, base);
  let body = prior?.body ?? patch?.body ?? data.body;
  if (!patch && locks.length) {
    const points = prior && boundaries(prior.body);
    ensure(
      prior &&
        points &&
        locks.every(
          (l) =>
            points.has(l.start) &&
            points.has(l.end) &&
            prior.body.slice(l.start, l.end) === base.body.slice(l.start, l.end),
        ),
      '请先解锁，或使用选区修改',
    );
  }
  if (action === 'edit' && data.textarea && typeof body === 'string') {
    ensure(body.length <= 100000);
    body = fromTextarea(base.body, body);
  }
  ensure(
    typeof body === 'string' &&
      body.trim() &&
      body.length <= 100000 &&
      !body.includes('\0') &&
      !/[\uD800-\uDFFF]/u.test(body),
    '正文不能为空、含无效字符或超过 10 万个 UTF-16 单位',
  );
  ensure(prior || body !== base.body, '正文没有变化');
  const version = docs.append(id, body, doc.origin, null, prior?.id ?? null);
  recordEdits(
    docs,
    base,
    version,
    body,
    prior ? 'restore' : actor === 'model' ? 'model' : data.pasted ? 'paste' : 'author',
  );
  for (const l of locks)
    docs.db.prepare('INSERT INTO locked_ranges VALUES(?,?,?)').run(version, l.start, l.end);
  docs.db
    .prepare('UPDATE documents SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?')
    .run(id);
  docs.event(id, 'history-' + (actor === 'model' ? 'model' : action));
  return { id, version };
}
