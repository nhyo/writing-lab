import { randomUUID as uuid } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { root } from '../db/connection';
import { getDoc, getVersion, rows, purposes, type Purpose, type Segment, type Doc } from './common';

interface Sentence {
  start: number;
  text: string;
  words: string[];
  para: number;
  id: number;
}
export const lab: {
  parse(body: string): { sentences: Sentence[]; lines: Sentence[][]; count: number; lang: string };
  profile(sentences: Sentence[], lang: string): number[] | null;
  features: [string, string, number, number][];
} = require(root + '/web/engine.js');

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
  if (!doc.enabled || doc.area !== 'library' || doc.origin !== 'original') return [];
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
      WHERE v.id=analysis_jobs.version_id AND d.enabled=1 AND d.origin='original' AND d.area='library'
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
      db.prepare('DELETE FROM style_profile_sources WHERE document_id=?').run(id);
      db.prepare(
        "DELETE FROM style_observations WHERE job_id IN (SELECT id FROM analysis_jobs WHERE status='invalid')",
      ).run();
    }
    if (doc.area !== 'library') continue;
    const input = eligible(db, doc, purpose);
    const job = uuid();
    db.prepare(
      'INSERT INTO analysis_jobs(id,version_id,purpose,revision,method,status) VALUES(?,?,?,?,?,?)',
    ).run(
      job,
      version.id,
      purpose,
      version[col],
      purpose === 'style' ? 'lab-2.0' : 'pending',
      input.length ? 'waiting' : 'excluded',
    );
    if (!input.length || purpose !== 'style') continue;
    db.prepare('INSERT OR IGNORE INTO style_profiles VALUES(?,?,?)').run(
      uuid(),
      doc.language,
      doc.genre,
    );
    db.prepare(
      'INSERT INTO style_profile_sources SELECT id,?,?,? FROM style_profiles WHERE language=? AND genre=?',
    ).run(id, version.id, job, doc.language, doc.genre);
    if (doc.language !== 'zh-CN') continue;
    if (version.body.length > 100000) continue;
    const parsed = lab.parse(version.body);
    if (parsed.count > 6000) continue;
    // A different ICU version can change segmentation. Never apply a saved
    // exclusion to a new sentence just because it occupies the old index.
    const selected = input.map((s) => parsed.sentences[s.ordinal]);
    if (
      selected.some(
        (s, i) => !s || s.start !== input[i].start || s.start + s.text.length !== input[i].end,
      )
    )
      continue;
    const metrics = lab.profile(selected, 'zh');
    if (metrics && finishJob(db, job, metrics.length)) {
      db.prepare('INSERT INTO style_observations VALUES(?,?,?,?)').run(
        job,
        JSON.stringify(metrics),
        selected.length,
        selected.reduce((n, s) => n + s.words.length, 0),
      );
    }
  }
}

export function profiles(db: DatabaseSync) {
  const groups = rows<{ id: string; language: string; genre: string }>(
    db,
    'SELECT * FROM style_profiles ORDER BY genre',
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
      `SELECT d.id,d.title,o.metrics,o.sentence_count,o.units FROM style_profile_sources s
       JOIN documents d ON d.id=s.document_id AND d.current_id=s.version_id
       JOIN style_observations o ON o.job_id=s.job_id WHERE s.profile_id=? ORDER BY d.title`,
      p.id,
    ).map((r) => ({ ...r, metrics: JSON.parse(r.metrics) as number[] }));
    const metrics = lab.features.map(([name, unit], i) => ({
      name,
      unit,
      value: samples.length ? samples.reduce((n, s) => n + s.metrics[i], 0) / samples.length : null,
    }));
    return { ...p, samples, metrics };
  });
}
