import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { rows, digest, ensure } from './common';
import { appendRule, judge, type Decisions, type Profile } from './decisions';
import { definition, type Sample } from './statistics';

const fingerprint = (s: Sample) => digest(JSON.stringify(s.obs.map((o) => o.segment)));
export function snapshots(db: DatabaseSync, p: Profile) {
  return rows<{ id: string; created: string; size: number; preferences: string; definition: string }>(
    db,
    'SELECT * FROM style_profile_snapshots WHERE profile_id=? ORDER BY rowid DESC',
    p.id,
  );
}
export function saveSnapshot(db: DatabaseSync, p: Profile, current: Sample[], view: Decisions) {
  const id = randomUUID();
  const prefs = view.current
    .filter((v) => v.active)
    .map(({ topic, scope, target, revision }) => ({ topic, scope, target, revision }));
  db.prepare(
    'INSERT INTO style_profile_snapshots(id,profile_id,size,preferences,definition) VALUES(?,?,?,?,?)',
  ).run(id, p.id, current.length, JSON.stringify(prefs), definition);
  for (const s of current)
    db.prepare('INSERT INTO snapshot_sources VALUES(?,?,?)').run(id, s.version, fingerprint(s));
  for (const r of view.rules)
    db.prepare('INSERT INTO snapshot_rules VALUES(?,?,?)').run(id, r.rule_id, r.revision);
}
export function previous(db: DatabaseSync, p: Profile, all: Sample[], view: Decisions, id: string) {
  const snap = snapshots(db, p).find((s) => s.id === id);
  ensure(snap && snap.definition === definition, '该快照不可用');
  const refs = rows<{ version_id: string; selection: string }>(
    db,
    'SELECT * FROM snapshot_sources WHERE snapshot=?',
    id,
  );
  const samples = all.filter((s) =>
    refs.some((r) => r.version_id === s.version && r.selection === fingerprint(s)),
  );
  const rules = rows<{ rule_id: string; revision: number }>(
    db,
    'SELECT * FROM snapshot_rules WHERE snapshot=?',
    id,
  ).map((r) =>
    judge(
      db,
      view.versions.find((v) => v.rule_id === r.rule_id && v.revision === r.revision)!,
      samples,
      p.id,
    ),
  );
  return { samples, rules, lost: snap.size - samples.length };
}
export function restore(db: DatabaseSync, p: Profile, all: Sample[], view: Decisions, id: string) {
  const old = previous(db, p, all, view, id);
  db.prepare('DELETE FROM style_omissions WHERE profile_id=?').run(p.id);
  for (const s of all)
    if (!old.samples.includes(s)) db.prepare('INSERT INTO style_omissions VALUES(?,?)').run(p.id, s.id);
  for (const r of [...view.rules].reverse()) {
    const source = old.rules.find((v) => v.rule_id === r.rule_id);
    // Newer rules remain auditable. Only eligible evidence can substantiate a restored rule.
    if (!source) appendRule(db, { ...r, status: 'disabled' }, r.revision + 1, r.revision);
    else
      appendRule(
        db,
        {
          ...source,
          status: source.status === 'confirmed' && !source.active ? 'candidate' : source.status,
        },
        r.revision + 1,
        source.revision,
      );
  }
}
