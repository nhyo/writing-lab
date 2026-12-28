import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { transaction } from '../db/connection';
import { choice, ensure, genreName, one, rows, string, type Fields } from './common';
import { displayName, normalize } from './genres';

export type Style = {
  id: string;
  language: string;
  name: string;
  note: string;
  archived: number;
  revision: number;
};
const columns = 'id,language,name,note,archived,revision';
export const getStyle = (db: DatabaseSync, id: string) =>
  one<Style>(db, `SELECT ${columns} FROM style_profiles WHERE id=? AND language='zh-CN'`, id);

export function createStyle(db: DatabaseSync, data: Fields) {
  const name = freeName(db, data.name);
  const id = randomUUID();
  db.prepare("INSERT INTO style_profiles(id,language,name,note) VALUES(?,'zh-CN',?,?)").run(
    id,
    name,
    string(data.note, '', 500),
  );
  return getStyle(db, id);
}
function freeName(db: DatabaseSync, value: unknown, self = '') {
  const name = displayName(value);
  const other = rows<Style>(db, `SELECT ${columns} FROM style_profiles WHERE language='zh-CN'`).find(
    (s) => s.id !== self && normalize(s.name) === normalize(name),
  );
  ensure(!other, `已有风格「${other?.name}」${other?.archived ? '，可在已归档中恢复' : ''}`);
  return name;
}

// Membership is the author's choice and never touches permissions or analysis.
export function addMember(db: DatabaseSync, style: Style, document: string) {
  const doc = one<{ area: string; language: string }>(
    db,
    'SELECT area,language FROM documents WHERE id=?',
    document,
  );
  ensure(doc.area !== 'legacy' && doc.language === style.language, '仅中文文章可以加入中文风格');
  return (
    db
      .prepare('INSERT OR IGNORE INTO style_memberships(profile_id,document_id) VALUES(?,?)')
      .run(style.id, document).changes === 1
  );
}
export function removeMember(db: DatabaseSync, style: string, document: string) {
  db.prepare('DELETE FROM style_omissions WHERE profile_id=? AND document_id=?').run(style, document);
  return (
    db
      .prepare('DELETE FROM style_memberships WHERE profile_id=? AND document_id=?')
      .run(style, document).changes === 1
  );
}

// Adding and removing are separate, so a batch never disturbs the other memberships of an article.
export function changeMembers(db: DatabaseSync, data: Fields) {
  const list = (value: unknown, limit: number) => {
    ensure(value === undefined || (Array.isArray(value) && value.length <= limit), '所选内容过多');
    return [...new Set(((value ?? []) as unknown[]).map((v) => string(v)))];
  };
  const documents = list(data.documents, 2000),
    add = list(data.add, 100),
    remove = list(data.remove, 100);
  ensure(documents.length && (add.length || remove.length), '请选择文章和写作风格');
  ensure(!add.some((id) => remove.includes(id)), '同一风格不能同时加入和移出');
  return transaction(db, () => {
    const added: [string, string][] = [],
      removed: [string, string][] = [];
    // Texts in other languages are reported and skipped, the rest of the batch still applies.
    const usable = documents.filter((id) => {
      const doc = one<{ area: string; language: string }>(db, 'SELECT area,language FROM documents WHERE id=?', id);
      return doc.area !== 'legacy' && doc.language === 'zh-CN';
    });
    for (const id of add) {
      const style = getStyle(db, id);
      ensure(!style.archived, `风格「${style.name}」已归档，请先恢复`);
      for (const document of usable) if (addMember(db, style, document)) added.push([id, document]);
    }
    for (const id of remove)
      for (const document of documents) if (removeMember(db, id, document)) removed.push([id, document]);
    return { added, removed, skipped: add.length ? documents.length - usable.length : 0 };
  });
}

export function changeStyle(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const action = choice(data.action, ['create', 'rename', 'archive', 'restore'] as const);
    if (action === 'create') return createStyle(db, data);
    const style = getStyle(db, string(data.id));
    ensure(style.revision === data.revision, '风格已变化，请刷新后重试');
    if (action === 'rename')
      db.prepare('UPDATE style_profiles SET name=?,note=? WHERE id=?').run(
        freeName(db, data.name, style.id),
        string(data.note, '', 500),
        style.id,
      );
    else
      db.prepare('UPDATE style_profiles SET archived=? WHERE id=?').run(
        Number(action === 'archive'),
        style.id,
      );
    db.prepare('UPDATE style_profiles SET revision=revision+1 WHERE id=?').run(style.id);
    db.prepare('INSERT INTO change_events(target,action) VALUES(?,?)').run(style.id, 'style-' + action);
    return getStyle(db, style.id);
  });
}

// Why a member does or does not contribute at the moment. Order follows what to fix first.
export type Member = { id: string; title: string; genre: string; state: string; ready: boolean };
export function memberStates(db: DatabaseSync, style: string): Member[] {
  return rows<{
    id: string;
    title: string;
    genre: string;
    enabled: number;
    language: string;
    origin: string;
    candidate: number;
    job: string | null;
    omitted: number;
  }>(
    db,
    `SELECT d.id,d.title,${genreName} AS genre,d.enabled,d.language,d.origin,
      d.current_id IN (SELECT version_id FROM style_candidates) candidate,
      (SELECT j.status FROM analysis_jobs j WHERE j.version_id=v.id AND j.purpose='style' AND j.revision=v.style_rev) job,
      EXISTS(SELECT 1 FROM style_omissions o WHERE o.profile_id=m.profile_id AND o.document_id=d.id) omitted
     FROM style_memberships m JOIN documents d ON d.id=m.document_id JOIN document_versions v ON v.id=d.current_id
     LEFT JOIN genres g ON g.id=d.genre_id WHERE m.profile_id=? ORDER BY d.title,d.id`,
    style,
  ).map(({ id, title, genre, ...d }) => {
    const state = !d.enabled
      ? '文章已禁用'
      : d.language !== 'zh-CN'
        ? '语言不是中文'
        : !d.candidate
          ? ['ai', 'unknown'].includes(d.origin)
            ? '当前版本未通过外检'
            : '来源不是本人原稿'
          : d.job === 'excluded'
            ? '已排除风格用途'
            : d.job !== 'done'
              ? '尚未完成分析'
              : d.omitted
                ? '当前组合未使用'
                : '';
    return { id, title, genre, state, ready: !state };
  });
}

// Archiving keeps every record. Drafts that already use the style keep working.
export function styleImpact(db: DatabaseSync, id: string) {
  const style = getStyle(db, id);
  const n = (sql: string) => Number(db.prepare(sql).get(id)!.n);
  return {
    ...style,
    members: n('SELECT count(*) n FROM style_memberships WHERE profile_id=?'),
    rules: n('SELECT count(*) n FROM style_rules WHERE profile_id=?'),
    snapshots: n('SELECT count(*) n FROM style_profile_snapshots WHERE profile_id=?'),
    preferences: n(`SELECT count(*) n FROM style_preferences p WHERE profile_id=? AND active=1 AND revision=(
      SELECT max(revision) FROM style_preferences q
      WHERE q.language=p.language AND q.profile_id=p.profile_id AND q.topic=p.topic)`),
    tasks: n(`SELECT count(*) n FROM writing_tasks t WHERE json_extract(card,'$.style')=? AND revision=(
      SELECT max(revision) FROM writing_tasks u WHERE u.id=t.id)`),
  };
}
