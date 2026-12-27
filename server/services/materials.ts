import { randomUUID as uuid } from 'node:crypto';
import { transaction } from '../db/connection';
import { Documents } from './documents';
import { eligible } from './analysis';
import { string, ensure, choice, rows, one, getDoc, type Fields } from './common';

interface Ref {
  id: string;
  input_id: string | null;
  segment_id: string | null;
  document_id: string | null;
  version_id: string | null;
  title: string | null;
  ordinal: number | null;
}
export class Materials {
  constructor(private docs: Documents) {}
  get db() {
    return this.docs.db;
  }
  refs(id: string) {
    return rows<Ref>(
      this.db,
      `SELECT e.*,v.document_id,s.version_id,s.ordinal,d.title FROM material_evidence e
      LEFT JOIN document_segments s ON e.segment_id=s.id LEFT JOIN document_versions v ON v.id=s.version_id
      LEFT JOIN documents d ON d.id=v.document_id WHERE e.material_id=?`,
      id,
    );
  }
  list() {
    const cache = new Map<string, Set<string>>();
    return rows<{
      id: string;
      verification: string;
      title: string;
      statement: string;
      owner: string;
      event_date: string;
      kind: string;
    }>(
      this.db,
      'SELECT *,EXISTS(SELECT 1 FROM extracted_materials e WHERE e.material_id=materials.id) extracted FROM materials ORDER BY rowid DESC',
    ).map((m) => {
      const refs = this.refs(m.id).map((r) => {
        if (r.input_id) return { ...r, active: true };
        const docId = r.document_id!;
        if (!cache.has(docId))
          cache.set(
            docId,
            new Set(eligible(this.db, getDoc(this.db, docId), 'material').map((s) => s.id)),
          );
        return { ...r, active: cache.get(docId)!.has(r.segment_id!) };
      });
      return { ...m, refs, available: refs.some((r) => r.active) && m.verification === 'verified' };
    });
  }
  save(data: Fields) {
    return transaction(this.db, () => this.insert(data));
  }
  insert(data: Fields) {
    ensure(this.db.isTransaction);
    const db = this.db;
    const existing = string(data.id),
      id = existing || uuid();
    if (existing) one(db, 'SELECT id FROM materials WHERE id=?', id);
    const segment = string(data.segment);
    if (!existing) {
      const statement = string(data.statement, '', 5000);
      ensure(statement, '请填写素材内容');
      db.prepare(
        'INSERT INTO materials(id,title,statement,owner,event_date,kind,verification) VALUES(?,?,?,?,?,?,?)',
      ).run(
        id,
        string(data.title, statement.slice(0, 25)),
        statement,
        string(data.owner, '本人'),
        string(data.date),
        string(data.kind, '事实'),
        'candidate',
      );
    }
    if (segment) {
      const { document_id } = one<{ document_id: string }>(
        db,
        `SELECT v.document_id FROM document_versions v
          JOIN document_segments s ON s.version_id=v.id WHERE s.id=?`,
        segment,
      );
      ensure(
        eligible(db, getDoc(db, document_id), 'material').some((s) => s.id === segment),
        '该句不允许提供素材',
      );
      db.prepare('INSERT OR IGNORE INTO material_evidence(id,material_id,segment_id) VALUES(?,?,?)').run(
        uuid(),
        id,
        segment,
      );
    } else if (!existing) {
      const input = uuid();
      db.prepare('INSERT INTO user_inputs(id,statement) VALUES(?,?)').run(
        input,
        string(data.statement, '', 5000),
      );
      db.prepare('INSERT INTO material_evidence(id,material_id,input_id) VALUES(?,?,?)').run(
        uuid(),
        id,
        input,
      );
    }
    if (data.verification) {
      const state = choice(data.verification, ['verified', 'candidate', 'conflict']);
      if (state === 'verified')
        ensure(
          this.list()
            .find((m) => m.id === id)
            ?.refs.some((r) => r.active),
          '缺少可用证据',
        );
      db.prepare('UPDATE materials SET verification=? WHERE id=?').run(state, id);
    }
    this.docs.event(id, existing ? 'material-updated' : 'material-added');
    return { id };
  }
  remove(id: string) {
    return transaction(this.db, () => {
      this.db.prepare('DELETE FROM materials WHERE id=?').run(id);
      this.db.exec(
        'DELETE FROM user_inputs WHERE NOT EXISTS (SELECT 1 FROM material_evidence e WHERE e.input_id=user_inputs.id)',
      );
      return { id };
    });
  }
}
