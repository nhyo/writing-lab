import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { changes } from './changes';
import {
  getDoc,
  getVersion,
  rows,
  one,
  string,
  choice,
  ensure,
  type Version,
  type Fields,
} from './common';
import { latestPreference, required, savePreference, scopes, type Scope } from './decisions';
import { getGenre } from './genres';
import { getStyle } from './profiles';
import { Materials } from './materials';
import type { Documents } from './documents';

const facts =
  /\d|[零一二两三四五六七八九十百千万亿]|负责|主导|协助|参与|独立|导致|因此|证明|未|无|没|不|否|可能|因果|仅|参加|完成|改为|担任|任职|增加|减少/u;
type Edit = {
  id: string;
  actor: string;
  kind: string;
  decision: string;
  version: string;
  topic: string;
  preference_revision: number;
  preference_scope: string | null;
  material: string | null;
};

export function recordEdits(
  docs: Documents,
  base: Version,
  version: string,
  body: string,
  actor: string,
) {
  const { pieces, coarse } = changes(base.body, body);
  const add = docs.db.prepare(
    'INSERT INTO edit_events(id,base,version,old_start,old_end,new_start,new_end,actor,kind) VALUES(?,?,?,?,?,?,?,?,?)',
  );
  let a = 0,
    b = 0,
    startA = 0,
    startB = 0;
  function emit(moved = false) {
    const prev = base.body.slice(startA, a),
      next = body.slice(startB, b);
    if (!prev && !next) return;
    const kind =
      actor === 'restore'
        ? 'restore'
        : moved
          ? 'move'
          : coarse
            ? 'unknown'
            : !(prev + next).trim()
              ? 'format'
              : facts.test(prev + next)
                ? 'fact'
                : !next
                  ? 'delete'
                  : 'wording';
    add.run(randomUUID(), base.id, version, startA, a, startB, b, actor, kind);
    startA = a;
    startB = b;
  }
  for (const p of pieces) {
    if (p.kind === 'same' || p.move) emit();
    if (p.kind !== 'add') a += p.text.length;
    if (p.kind !== 'remove') b += p.text.length;
    if (p.kind === 'same') {
      startA = a;
      startB = b;
    }
    if (p.move) emit(true);
  }
  emit();
  // A later version supersedes all unconfirmed candidates, including undone edits.
  docs.db
    .prepare("UPDATE edit_events SET decision='superseded' WHERE version=? AND decision='pending'")
    .run(base.id);
}
export function editsFor(docs: Documents, v: Version) {
  const events = rows<
    Edit & { base: string; old_start: number; old_end: number; new_start: number; new_end: number }
  >(docs.db, 'SELECT * FROM edit_events WHERE version=? ORDER BY rowid', v.id);
  if (!events.length) return [];
  const old = getVersion(docs.db, events[0].base).body;
  return events.map((e) => ({
    ...e,
    before: old.slice(e.old_start, e.old_end),
    after: v.body.slice(e.new_start, e.new_end),
  }));
}
// Before scopes existed a confirmation always applied to the genre text of the draft.
function recordedScope(docs: Documents, e: Edit, genre: string): [Scope, string] {
  if (e.preference_scope) return JSON.parse(e.preference_scope);
  const { db } = docs;
  const id = db.prepare('SELECT id FROM genres WHERE former=?').get(genre)?.id;
  if (id) return ['genre', String(id)];
  const style = db.prepare("SELECT id FROM style_profiles WHERE language='zh-CN' AND former=?").get(genre);
  return ['style', String(style?.id ?? '')];
}
export function feedback(docs: Documents, id: string, data: Fields) {
  const db = docs.db;
  return transaction(db, () => {
    const doc = getDoc(db, id);
    const e = one<Edit>(db, 'SELECT * FROM edit_events WHERE id=?', required(data.event));
    const v = getVersion(db, e.version);
    ensure(
      doc.area === 'history' && v.document_id === id && doc.revision === data.revision,
      '稿件已变化，请重新打开',
    );
    const decision = choice(data.decision, ['preference', 'disable', 'fact', 'once', 'ignore'] as const);
    const disable = decision === 'disable';
    ensure(
      disable ? e.decision === 'preference' : e.decision === 'pending' && v.id === doc.current_id,
      '修改已处理或不再属于当前版本',
    );
    let topic = null,
      rev = null,
      saved: string | null = e.preference_scope,
      material = null;
    if (decision === 'preference' || disable) {
      ensure(e.actor === 'author' && ['wording', 'delete'].includes(e.kind), '仅人工表达修改可确认偏好');
      topic = disable ? e.topic : required(data.topic);
      const stored = one<{ genre: string }>(db, 'SELECT genre FROM documents WHERE id=?', id).genre;
      let scope: Scope, target: string;
      if (disable) [scope, target] = recordedScope(docs, e, stored);
      else {
        ensure(data.scope || doc.genre_id, '这篇稿件没有体裁，请选择偏好的适用范围');
        scope = choice(data.scope ?? 'genre', scopes);
        target =
          scope === 'global'
            ? ''
            : scope === 'genre'
              ? getGenre(db, string(data.target) || (doc.genre_id ?? '')).id
              : getStyle(db, string(data.target)).id;
      }
      const prior = latestPreference(db, scope, target, topic);
      if (disable)
        ensure(
          prior?.revision === e.preference_revision && prior.active,
          '偏好已有新版，请在写作风格中管理',
        );
      else ensure(!prior?.active, '已有同名偏好，请在写作风格中核对');
      rev = savePreference(db, scope, target, {
        topic,
        advice: disable ? prior!.advice : required(data.advice),
        reason: disable ? '撤回编辑偏好' : '作者从修订记录独立确认',
        active: !disable,
      });
      saved = JSON.stringify([scope, target]);
    } else if (decision === 'fact') {
      ensure(
        e.actor === 'author' && data.confirm === true && ['wording', 'fact'].includes(e.kind),
        '仅核实后的人工修改可关联素材',
      );
      const materials = new Materials(docs);
      const existing = string(data.material);
      if (existing) {
        ensure(
          materials.list().some((x) => x.id === existing && x.available),
          '请选择已核实素材',
        );
        material = existing;
      } else {
        const statement = required(data.statement);
        ensure(
          !materials.list().some((x) => x.statement === statement),
          '存在相同素材，请先核实并关联已有记录',
        );
        material = materials.insert({ statement, verification: 'verified' }).id;
      }
    }
    db.prepare(
      'UPDATE edit_events SET decision=?,topic=?,preference_revision=?,preference_scope=?,material=? WHERE id=?',
    ).run(decision, topic, rev, saved, material, e.id);
    db.prepare('UPDATE documents SET revision=revision+1 WHERE id=?').run(id);
    docs.event(id, 'feedback-' + decision);
    return { ok: true };
  });
}
