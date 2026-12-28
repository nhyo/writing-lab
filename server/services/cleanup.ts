import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { transaction } from '../db/connection';
import { Documents } from './documents';
import { forget } from './suggestions';
import { rows, getDoc, ensure, digest } from './common';

export function pending(docs: Documents) {
  return rows<{ id: string }>(docs.db, "SELECT id FROM source_files WHERE status='pending'");
}

export function cleanFiles(docs: Documents) {
  for (const { id } of pending(docs)) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    try {
      rmSync(join(docs.store.originals, id), { force: true });
      docs.db.prepare("DELETE FROM source_files WHERE status='pending' AND id=?").run(id);
    } catch {
      /* retain pending status for the next startup */
    }
  }
  return { pending: pending(docs).length };
}

export function impact(docs: Documents, id: string) {
  const db = docs.db,
    doc = getDoc(db, id);
  const versions = rows<{ id: string; file_id: string }>(
    db,
    'SELECT id,file_id FROM document_versions WHERE document_id=?',
    id,
  );
  const materials = rows<{ id: string; title: string }>(
    db,
    `SELECT DISTINCT m.id,m.title FROM materials m JOIN material_evidence e ON m.id=e.material_id
    JOIN document_segments s ON s.id=e.segment_id JOIN document_versions v ON v.id=s.version_id WHERE v.document_id=?`,
    id,
  );
  const related = db
    .prepare('SELECT * FROM document_relations WHERE source_id=? OR target_id=?')
    .all(id, id);
  const imports = db
    .prepare(
      `SELECT DISTINCT session_id FROM import_items JOIN import_sessions ON session_id=import_sessions.id WHERE format>0 AND version_id IN
    (SELECT id FROM document_versions WHERE document_id=?)`,
    )
    .all(id);
  const refs = db
    .prepare(
      `SELECT id,material_id,segment_id,input_id FROM material_evidence WHERE material_id IN
      (SELECT e.material_id FROM material_evidence e JOIN document_segments s ON e.segment_id=s.id
       JOIN document_versions v ON v.id=s.version_id WHERE v.document_id=?) ORDER BY id`,
    )
    .all(id);
  const snapshots = db
    .prepare(
      'SELECT snapshot FROM snapshot_sources JOIN document_versions ON version_id=id WHERE document_id=? ORDER BY snapshot',
    )
    .all(id);
  const reviews = db
    .prepare(
      `SELECT DISTINCT rule_id,revision FROM style_rule_evidence e JOIN document_segments s ON s.id=e.segment
 JOIN document_versions v ON v.id=s.version_id WHERE v.document_id=? ORDER BY rule_id,revision`,
    )
    .all(id);
  const checks = db
    .prepare(
      'SELECT c.* FROM local_reviews c JOIN document_versions v ON c.version_id=v.id WHERE v.document_id=? ORDER BY v.id',
    )
    .all(id);
  const reports = db
    .prepare(
      'SELECT r.* FROM version_reports r JOIN document_versions v ON r.version_id=v.id WHERE v.document_id=? ORDER BY v.id',
    )
    .all(id);
  const runs = db
    .prepare(
      `SELECT run_id FROM writing_sources s JOIN document_versions v ON s.version_id=v.id WHERE v.document_id=?
      UNION SELECT w.run_id FROM writing_statistics w JOIN analysis_jobs j ON j.id=w.job_id
      JOIN document_versions v ON v.id=j.version_id WHERE v.document_id=? ORDER BY run_id`,
    )
    .all(id, id);
  const pairs = db
    .prepare(
      `SELECT DISTINCT p.id,p.revealed FROM experiment_pairs p JOIN document_versions v
    ON v.id IN (p.first_version,p.second_version) WHERE v.document_id=? ORDER BY p.id`,
    )
    .all(id);
  const revisions = db
    .prepare(
      `SELECT r.id,r.state FROM revision_runs r JOIN document_versions v
    ON r.base=v.id WHERE v.document_id=? ORDER BY r.id`,
    )
    .all(id);
  const merges = db.prepare(
    `SELECT m.task_id,m.edit,m.undone FROM draft_merges m JOIN document_versions v
    ON v.id=m.source WHERE v.document_id=? ORDER BY m.task_id,m.edit`,
  ).all(id);
  const styles = rows<{ name: string }>(
    db,
    `SELECT p.id,p.name FROM style_memberships m JOIN style_profiles p ON p.id=m.profile_id
    WHERE m.document_id=? ORDER BY p.id`,
    id,
  );
  const key = digest(
    JSON.stringify([
      doc.revision,
      versions,
      materials,
      related,
      imports,
      refs,
      snapshots,
      reviews,
      checks,
      reports,
      runs,
      pairs,
      revisions,
      merges,
      styles,
    ]),
  );
  return {
    key,
    title: doc.title,
    preview: db
      .prepare('SELECT substr(body,1,70) AS preview FROM document_versions WHERE id=?')
      .get(doc.current_id)?.preview,
    styles: styles.map((s) => s.name),
    runs: runs.length,
    pairs: pairs.length,
    revisions: revisions.length,
    merges: merges.length,
    checks: checks.length,
    reports: reports.length,
    versions: versions.length,
    snapshots: snapshots.length,
    reviews: reviews.length,
    files: versions.filter((v) => v.file_id).length,
    materials,
    related,
    imports: imports.length,
  };
}

export function remove(docs: Documents, id: string, key: string) {
  const db = docs.db;
  transaction(db, () => {
    const check = impact(docs, id);
    ensure(key === check.key, '受影响内容已变化，请重新检查');
    db.prepare(
      `UPDATE import_sessions SET details='{"title":"部分来源已删除"}',digest=NULL WHERE id IN
      (SELECT session_id FROM import_items WHERE version_id IN (SELECT id FROM document_versions WHERE document_id=?))`,
    ).run(id);
    db.prepare(
      `UPDATE import_items SET details='{}' WHERE version_id IN (SELECT id FROM document_versions WHERE document_id=?)`,
    ).run(id);
    const affected = rows<{ rule_id: string }>(
      db,
      `SELECT DISTINCT rule_id FROM style_rule_evidence e JOIN document_segments s ON s.id=e.segment JOIN document_versions v ON v.id=s.version_id WHERE v.document_id=?`,
      id,
    );
    db.prepare('DELETE FROM documents WHERE id=?').run(id);
    forget(db);
    const dropOrphan =
      db.prepare(`DELETE FROM style_rules WHERE id=? AND id IN (SELECT rule_id FROM extracted_rules UNION SELECT rule_id FROM imported_rules)
      AND NOT EXISTS (SELECT 1 FROM style_rule_evidence e WHERE e.rule_id=style_rules.id)`);
    for (const rule of affected) dropOrphan.run(rule.rule_id);
    for (const m of check.materials) {
      if (db.prepare('SELECT 1 FROM material_evidence WHERE material_id=?').get(m.id)) {
        db.prepare(
          "UPDATE materials SET verification='candidate' WHERE id=? AND verification='verified'",
        ).run(m.id);
      } else db.prepare('DELETE FROM materials WHERE id=?').run(m.id);
    }
    db.exec(`DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM document_tags);
      UPDATE source_files SET status='pending',name='' WHERE NOT EXISTS (SELECT 1 FROM document_versions v WHERE v.file_id=source_files.id);`);
    docs.event(id, 'deleted');
  });
  return cleanFiles(docs);
}
