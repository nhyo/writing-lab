import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { choice, ensure, rows, getDoc, getVersion, string, type Fields } from './common';

export const cohorts = [
  'original',
  'plain',
  'example',
  'profile',
  'combined',
  'edited',
  'unknown',
] as const;
const labels = ['Human', 'AI Polished', 'Mixed', 'AI', '其他'] as const;
type Entry = {
  id: string;
  version_id: string;
  label: (typeof labels)[number];
  confidence: number | null;
  checked_on: string;
};
type Draft = {
  version: string;
  document: string;
  title: string;
  number: number;
  current: number;
  origin: string;
  area: string;
  language: string;
  genre: string;
  size: number;
  canOriginal: number;
  cohort: string | null;
  batch: string | null;
  revision: number | null;
};

export function baseline(db: DatabaseSync) {
  const logs = new Map<string, Entry[]>();
  for (const entry of rows<Entry>(
    db,
    'SELECT * FROM external_checks ORDER BY checked_on DESC,rowid DESC',
  )) {
    const list = logs.get(entry.version_id) ?? [];
    list.push(entry);
    logs.set(entry.version_id, list);
  }
  return rows<Draft>(
    db,
    `SELECT v.id version,d.id document,d.title,v.number,d.current_id=v.id AS current,
 CASE WHEN d.current_id=v.id THEN d.origin ELSE v.origin END origin,d.area,d.language,d.genre,length(v.body) size,
 (d.area='library' AND d.origin='original' AND v.origin='original') canOriginal,
 b.cohort,b.batch,b.revision FROM document_versions v JOIN documents d ON d.id=v.document_id
 LEFT JOIN baseline_samples b ON b.version_id=v.id ORDER BY v.rowid DESC`,
  ).map((d) => {
    const history = logs.get(d.version) ?? [];
    return { ...d, history, latest: history[0] ?? null };
  });
}

export function record(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const version = getVersion(db, string(data.version)),
      doc = getDoc(db, version.document_id);
    const old = db.prepare('SELECT * FROM baseline_samples WHERE version_id=?').get(version.id);
    ensure((old?.revision ?? 0) === data.revision, '检测记录已变化，请刷新');
    const action = choice(data.action, ['group', 'log', 'remove', 'unlist'] as const);
    if (action === 'unlist') {
      ensure(
        !db.prepare('SELECT 1 FROM external_checks WHERE version_id=?').get(version.id),
        '请先移除该版本的检测记录',
      );
      db.prepare('DELETE FROM baseline_samples WHERE version_id=?').run(version.id);
      return { ok: true };
    }
    if (action === 'remove') {
      ensure(
        db
          .prepare('DELETE FROM external_checks WHERE version_id=? AND id=?')
          .run(version.id, string(data.id)).changes === 1,
      );
      db.prepare('UPDATE baseline_samples SET revision=revision+1 WHERE version_id=?').run(version.id);
      return { ok: true };
    }
    const cohort = choice(data.cohort, cohorts);
    if (cohort === 'original')
      ensure(
        doc.area === 'library' && doc.origin === 'original' && version.origin === 'original',
        '独立原稿组只允许本人原稿',
      );
    db.prepare(
      `INSERT INTO baseline_samples(version_id,cohort,batch) VALUES(?,?,?) ON CONFLICT(version_id)
 DO UPDATE SET cohort=excluded.cohort,batch=excluded.batch,revision=revision+1`,
    ).run(version.id, cohort, string(data.batch, '', 120));
    if (action === 'log') {
      const date = string(data.date);
      const day = new Date(date + 'T00:00:00Z');
      const now = new Date();
      const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      ensure(
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          day.getTime() <= today &&
          day.toISOString().slice(0, 10) === date,
        '请填写有效的检测日期，不能晚于今天',
      );
      const score = data.confidence ?? null;
      ensure(
        score === null ||
          (typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100),
        '分类置信度应为 0 至 100 或留空',
      );
      db.prepare(
        `INSERT INTO external_checks(id,version_id,checked_on,tool_version,mode,label,confidence,language,genre,note)
 VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        randomUUID(),
        version.id,
        date,
        string(data.toolVersion, '未知', 100),
        string(data.mode, '未知', 100),
        choice(data.label, labels),
        score,
        doc.language,
        doc.genre,
        string(data.note, '', 1000),
      );
    }
    return { ok: true };
  });
}
