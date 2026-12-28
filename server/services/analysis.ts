import { randomUUID as uuid } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { lab, measure, definition } from './statistics';
export { lab };
import { getDoc, getVersion, rows, purposes, type Purpose, type Segment, type Doc } from './common';
import type { Style } from './profiles';

export function segment(db: DatabaseSync, version: string, body: string) {
  const statement = db.prepare(
    'INSERT INTO document_segments(id,version_id,parent_id,kind,ordinal,start,end,origin) VALUES(?,?,?,?,?,?,?,?)',
  );
  lab.parse(body).lines.forEach((line, i) => {
    const id = uuid(),
      first = line[0],
      last = line[line.length - 1];
    const end = last.start + last.text.length;
    const raw = body.slice(body.lastIndexOf('\n', first.start) + 1, first.start + 1).trimStart();
    statement.run(
      id,
      version,
      null,
      'paragraph',
      i,
      first.start,
      end,
      /^>/.test(raw) ? 'quote' : 'inherit',
    );
    for (const s of line)
      statement.run(uuid(), version, id, 'sentence', s.id, s.start, s.start + s.text.length, 'inherit');
  });
}

export function eligible(db: DatabaseSync, doc: Doc, purpose: Purpose) {
  if (purpose === 'style') {
    if (!db.prepare('SELECT 1 FROM style_candidates WHERE version_id=?').get(doc.current_id)) return [];
  } else if (!doc.enabled || doc.area !== 'library' || doc.origin !== 'original') return [];
  const exclusions = rows<{ segment_id: string | null }>(
    db,
    'SELECT segment_id FROM source_permissions WHERE document_id=? AND purpose=? AND (version_id IS NULL OR version_id=?)',
    doc.id,
    purpose,
    doc.current_id,
  );
  const banned = new Set(exclusions.map((r) => r.segment_id));
  if (banned.has(null)) return [];
  const all = rows<Segment>(
    db,
    'SELECT * FROM document_segments WHERE version_id=? ORDER BY ordinal',
    doc.current_id,
  );
  for (const s of all) if (s.origin !== 'inherit') banned.add(s.id);
  return all.filter((s) => s.kind === 'sentence' && !banned.has(s.id) && !banned.has(s.parent_id));
}

// A late task may publish only once, for the same version and purpose revision.
// Both the result and its evidence must be written inside the caller's transaction.
export function finishJob(db: DatabaseSync, id: string, count: number) {
  return (
    db
      .prepare(
        `UPDATE analysis_jobs SET status='done',result_count=?
    WHERE id=? AND status='waiting' AND EXISTS (
      SELECT 1 FROM document_versions v JOIN documents d ON d.current_id=v.id
      WHERE v.id=analysis_jobs.version_id AND d.enabled=1 AND (
        (analysis_jobs.purpose='style' AND v.id IN (SELECT version_id FROM style_candidates)) OR
        (analysis_jobs.purpose='material' AND d.origin='original' AND d.area='library'))
      AND (CASE analysis_jobs.purpose WHEN 'style' THEN v.style_rev ELSE v.material_rev END)=analysis_jobs.revision)`,
      )
      .run(count, id).changes === 1
  );
}

export function refresh(db: DatabaseSync, id: string, targets: readonly Purpose[] = purposes) {
  const doc = getDoc(db, id);
  for (const purpose of targets) {
    const col = purpose === 'style' ? 'style_rev' : 'material_rev';
    db.prepare(
      `UPDATE analysis_jobs SET status='invalid',result_count=NULL WHERE purpose=? AND status<>'invalid'
      AND version_id IN (SELECT id FROM document_versions WHERE document_id=?)`,
    ).run(purpose, id);
    db.prepare(`UPDATE document_versions SET ${col}=${col}+1 WHERE id=?`).run(doc.current_id);
    const version = getVersion(db, doc.current_id);
    if (purpose === 'style') {
      db.prepare(
        "DELETE FROM style_observations WHERE job_id IN (SELECT id FROM analysis_jobs WHERE status='invalid')",
      ).run();
    }
    const input = eligible(db, doc, purpose);
    if (doc.area !== 'library' && !input.length) continue;
    const job = uuid();
    db.prepare(
      'INSERT INTO analysis_jobs(id,version_id,purpose,revision,method,status) VALUES(?,?,?,?,?,?)',
    ).run(
      job,
      version.id,
      purpose,
      version[col],
      purpose === 'style' ? definition : 'pending',
      input.length ? 'waiting' : 'excluded',
    );
    if (!input.length || purpose !== 'style') continue;
    // One observation per version. Any number of styles read it through their members.
    if (doc.language !== 'zh-CN') continue;
    const result = measure(version.body, input);
    if (!result) continue;
    const { metrics, observations } = result;
    if (finishJob(db, job, metrics.length)) {
      db.prepare('INSERT INTO style_observations VALUES(?,?,?,?)').run(
        job,
        JSON.stringify(metrics),
        observations.length,
        observations.reduce((n, s) => n + s.length, 0),
      );
      db.prepare('INSERT INTO analysis_inputs VALUES(?,?,?)').run(
        job,
        definition,
        JSON.stringify(observations),
      );
    }
  }
}

export function upgradeStatistics(db: DatabaseSync) {
  transaction(db, () => {
    for (const row of rows<{ document_id: string }>(
      db,
      `SELECT v.document_id FROM analysis_jobs j JOIN document_versions v ON v.id=j.version_id
 JOIN documents d ON d.current_id=v.id LEFT JOIN style_observations o ON o.job_id=j.id
 LEFT JOIN analysis_inputs i ON i.job_id=j.id
 WHERE j.purpose='style' AND j.revision=v.style_rev AND j.status IN ('waiting','done')
 AND (v.id NOT IN (SELECT version_id FROM style_candidates)
 OR (o.job_id IS NOT NULL AND (i.definition IS NULL OR i.definition<>?)))`,
      definition,
    ))
      refresh(db, row.document_id, ['style']);
  });
}

export function profiles(db: DatabaseSync) {
  const groups = rows<Style>(
    db,
    'SELECT id,language,name,note,archived,revision FROM style_profiles ORDER BY archived,name',
  );
  return groups.map((p) => {
    const samples = rows<{
      id: string;
      title: string;
      metrics: string;
      sentence_count: number;
      units: number;
    }>(
      db,
      `SELECT d.id,d.title,o.metrics,o.sentence_count,o.units FROM style_memberships s
       JOIN style_profiles p ON p.id=s.profile_id JOIN documents d ON d.id=s.document_id AND d.language=p.language
       JOIN document_versions v ON v.id=d.current_id JOIN analysis_jobs j ON j.version_id=v.id
       AND j.purpose='style' AND j.revision=v.style_rev AND j.status='done'
       JOIN style_observations o ON o.job_id=j.id WHERE p.id=? AND NOT EXISTS (SELECT 1 FROM style_omissions x WHERE x.profile_id=p.id AND x.document_id=d.id) ORDER BY d.title`,
      p.id,
    ).map((r) => ({ ...r, metrics: JSON.parse(r.metrics) as number[] }));
    const metrics = lab.features.map(([name, unit], i) => ({
      name,
      unit,
      value: samples.length ? samples.reduce((n, s) => n + s.metrics[i], 0) / samples.length : null,
    }));
    const members = Number(
      db.prepare('SELECT count(*) n FROM style_memberships WHERE profile_id=?').get(p.id)?.n,
    );
    return { ...p, members, samples, metrics };
  });
}
