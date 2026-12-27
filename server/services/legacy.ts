import { randomUUID as uuid } from 'node:crypto';
import { transaction } from '../db/connection';
import { fields, string, ensure, digest, rows, type Fields } from './common';
import type { Documents } from './documents';

function parse(raw: Fields) {
  const data = fields(raw.data),
    format = raw.version;
  ensure(format === 1 || format === 2, '只支持 v1 和 v2 实验');
  const v1 = format === 1;
  if (v1) ensure(typeof data.textA === 'string');
  const refs = v1 ? [{ name: '原始范文', text: data.example ?? '' }] : data.refs;
  const drafts = v1
    ? ['A', 'B', 'C'].map((k, i) => ({
        name: ['原始 AI 稿', '普通润色', '按范文与规则重写'][i],
        role: 'AI',
        text: data['text' + k] ?? '',
        verdict: data['verdict' + k],
        review: data['check' + k],
      }))
    : data.drafts;
  ensure(Array.isArray(refs) && refs.length && Array.isArray(drafts) && drafts.length);
  const items = Object.entries({ refs, drafts }).flatMap(([list, entries]) =>
    entries.map((raw, ordinal) => {
      const row = fields(raw);
      ensure(typeof row.text === 'string', '实验正文缺失');
      return {
        list,
        ordinal,
        body: row.text,
        details: {
          name: string(row.name),
          role: string(row.role),
          verdict: string(row.verdict),
          review: string(row.review),
        },
      };
    }),
  );
  const position = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < drafts.length ? v : null;
  const details = {
    title: string(v1 ? data.meta : data.title, '旧实验'),
    notes: string(data.notes, '', 2000000),
    facts: string(data.facts, '', 2000000),
    skill: string(data.skill, '', 2000000),
    current: position(data.current),
    base: position(data.base),
  };
  return { format, details, items };
}

export function importLegacy(docs: Documents, raw: Fields) {
  const parsed = parse(raw),
    hash = digest(JSON.stringify(parsed));
  const { format, details, items } = parsed,
    db = docs.db;
  return transaction(db, () => {
    const seen = db.prepare('SELECT id FROM import_sessions WHERE digest=?').get(hash);
    if (seen) return { id: seen.id, duplicate: true };
    const id = uuid();
    db.prepare('INSERT INTO import_sessions(id,digest,format,details) VALUES(?,?,?,?)').run(
      id,
      hash,
      format,
      JSON.stringify(details),
    );
    for (const item of items) {
      const { name, role } = item.details;
      let version = null;
      if (item.body.trim()) {
        const match = docs.duplicate(item.body);
        version =
          match?.id ||
          docs.create(
            { title: name, body: item.body, origin: role.includes('AI') ? 'ai' : 'unknown' },
            'legacy',
          ).version;
      }
      db.prepare('INSERT INTO import_items VALUES(?,?,?,?,?)').run(
        id,
        item.list,
        item.ordinal,
        JSON.stringify(item.details),
        version,
      );
    }
    return { id, duplicate: false };
  });
}

export function experiments(docs: Documents) {
  const db = docs.db;
  return rows<{ id: string; details: string }>(
    db,
    'SELECT * FROM import_sessions WHERE format>0 ORDER BY rowid DESC',
  ).map((s) => ({
    ...s,
    details: JSON.parse(s.details),
    items: rows<{ details: string }>(
      db,
      `SELECT i.*, v.document_id FROM import_items i LEFT JOIN document_versions v
      ON v.id=i.version_id WHERE session_id=? ORDER BY i.rowid`,
      s.id,
    ).map((i) => ({ ...i, details: JSON.parse(i.details) })),
  }));
}
