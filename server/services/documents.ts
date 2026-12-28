import { randomUUID as uuid } from 'node:crypto';
import { join } from 'node:path';
import { unlinkSync, writeFileSync } from 'node:fs';
import type { Store } from '../db/connection';
import { transaction } from '../db/connection';
import {
  InputError,
  getDoc,
  getVersion,
  ensure,
  choice,
  digest,
  string,
  docColumns,
  fields,
  rows,
  one,
  purposes,
  type Fields,
  type Doc,
} from './common';
import { segment, refresh, eligible } from './analysis';
import { getGenre, pickGenre } from './genres';
import { suggestionCheck } from './suggestions';
import { addMember, getStyle } from './profiles';

const origins = ['original', 'ai', 'translated', 'excerpt', 'external', 'unknown'] as const;
const languages = ['zh-CN', 'en', 'und'] as const;
function detectLanguage(body: string) {
  const han = (body.match(/\p{Script=Han}/gu) || []).length;
  const words = (body.match(/[A-Za-z]+/g) || []).length;
  return han && (han >= words || /[。！？]/u.test(body)) ? 'zh-CN' : words ? 'en' : 'und';
}
function text(raw: unknown) {
  ensure(
    typeof raw === 'string' && raw.trim() && !raw.includes('\0') && raw.length <= 2000000,
    '需要有效正文，每篇最多 200 万个 UTF-16 单位',
  );
  return raw;
}

export class Documents {
  constructor(readonly store: Store) {}
  get db() {
    return this.store.db;
  }
  event(id: string, action: string) {
    this.db.prepare('INSERT INTO change_events(target,action) VALUES(?,?)').run(id, action);
  }
  duplicate(body: string) {
    return this.db
      .prepare('SELECT id,document_id FROM document_versions WHERE digest=? AND body=? LIMIT 1')
      .get(digest(body), body) as { id: string; document_id: string } | undefined;
  }
  setTags(id: string, value: unknown) {
    const names = string(value, '', 1000)
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean);
    this.db.prepare('DELETE FROM document_tags WHERE document_id=?').run(id);
    for (const name of new Set(names)) {
      this.db.prepare('INSERT OR IGNORE INTO tags VALUES(?,?)').run(uuid(), name);
      this.db.prepare('INSERT INTO document_tags SELECT ?,id FROM tags WHERE name=?').run(id, name);
    }
    this.db.exec('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM document_tags)');
  }
  append(
    id: string,
    body: string,
    origin: string,
    fileId: string | null = null,
    restore: string | null = null,
  ) {
    const doc = getDoc(this.db, id);
    const previous = doc.current_id ? getVersion(this.db, doc.current_id) : null;
    const version = uuid();
    this.db
      .prepare(
        `INSERT INTO document_versions(id,document_id,number,parent_id,restored_from,file_id,body,digest,origin,parser)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        version,
        id,
        (previous?.number || 0) + 1,
        previous?.id || null,
        restore,
        fileId,
        body,
        digest(body),
        origin,
        'lab-2.0/icu-' + process.versions.icu,
      );
    segment(this.db, version, body);
    if (previous) {
      // Unmapped exclusions cannot silently disappear when text moves.
      for (const purpose of purposes) {
        const restricted = this.db
          .prepare(
            `SELECT 1 FROM source_permissions WHERE version_id IN (?,?) AND purpose=?
          UNION ALL SELECT 1 FROM document_segments WHERE version_id IN (?,?) AND origin<>'inherit' LIMIT 1`,
          )
          .get(previous.id, restore, purpose, previous.id, restore);
        if (restricted)
          this.db
            .prepare('INSERT OR IGNORE INTO source_permissions(document_id,purpose) VALUES(?,?)')
            .run(id, purpose);
      }
    }
    this.db.prepare('UPDATE documents SET current_id=? WHERE id=?').run(version, id);
    refresh(this.db, id);
    return version;
  }
  create(data: Fields, area = 'library', fileId: string | null = null) {
    const body = text(data.body),
      id = uuid(),
      auto = { language: detectLanguage(body) };
    const origin = choice(data.origin ?? 'original', origins);
    const language = choice(data.language || auto.language, languages);
    // Old experiments are archives and never join the catalogue. A finished draft keeps the genre
    // of its task even if that genre was archived meanwhile.
    const genre = area === 'legacy' ? null : (pickGenre(this.db, data, area === 'history' ? string(data.genreId) : null) ?? null);
    this.db
      .prepare(
        `INSERT INTO documents(id,user_id,title,language,genre,metadata,area,origin,basis,genre_id,genre_basis,genre_set)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
      )
      .run(
        id,
        this.store.user,
        string(data.title, '未命名文章'),
        language,
        area === 'library' ? '' : (genre?.name ?? ''),
        JSON.stringify({ ...this.metadata(data), auto }),
        area,
        origin,
        area === 'legacy' ? 'legacy' : data.origin ? 'user' : 'default',
        genre?.id ?? null,
        genre && (area === 'library' ? 'user' : 'task'),
      );
    this.setTags(id, data.tags);
    const version = this.append(id, body, origin, fileId);
    if (data.source) this.link(id, string(data.source));
    if (data.styles !== undefined) {
      ensure(Array.isArray(data.styles) && data.styles.length <= 100);
      for (const style of data.styles) addMember(this.db, getStyle(this.db, string(style)), id);
    }
    this.event(id, 'created');
    return { id, version, duplicate: false };
  }
  // Classification is separate from the text. No analysis, permission or style is touched here.
  setGenre(id: string, genre: string | null, basis: 'user' | 'legacy' = 'user') {
    this.db
      .prepare('UPDATE documents SET genre_id=?,genre_basis=?,genre_set=CURRENT_TIMESTAMP WHERE id=?')
      .run(genre, genre && basis, id);
    this.db.prepare('DELETE FROM genre_suggestions WHERE document_id=?').run(id);
  }
  // Every row reports its own result, so one stale article never blocks or overwrites the others.
  // Leaving `genreId` out confirms the genre the article already has.
  classify(data: Fields) {
    const items = data.items;
    ensure(Array.isArray(items) && items.length > 0 && items.length <= 2000, '请选择文章');
    return transaction(this.db, () => {
      const suggested = suggestionCheck(this.db);
      if (items.some((raw) => fields(raw).suggestion !== undefined)) suggested.prepare();
      const results = items.map((raw) => {
        const item = fields(raw);
        try {
          return this.classifyOne(item, suggested);
        } catch (err) {
          if (!(err instanceof InputError)) throw err;
          return { id: string(item.id), ok: false as const, error: err.message };
        }
      });
      return { results };
    });
  }
  private classifyOne(item: Fields, suggested: ReturnType<typeof suggestionCheck>) {
    const doc = getDoc(this.db, string(item.id));
    ensure(doc.area === 'library', '历史稿仅供查阅');
    const undo = item.undo === true;
    ensure(item.genreId !== undefined || doc.genre_id, '请选择体裁');
    const target = item.genreId === undefined ? doc.genre_id : string(item.genreId) || null;
    const basis = undo && item.basis === 'legacy' ? 'legacy' : 'user';
    const previous = { genreId: doc.genre_id, basis: doc.genre_basis };
    // A repeated click finds its own result and changes nothing.
    if (target === doc.genre_id && (!target || basis === doc.genre_basis))
      return { id: doc.id, ok: true as const, changed: false, revision: doc.revision, previous };
    if (target) {
      const genre = getGenre(this.db, target);
      ensure(undo || !genre.archived || target === doc.genre_id, `体裁「${genre.name}」已归档，请重新选择`);
    }
    if (item.suggestion !== undefined) suggested.check(doc, item.suggestion, target);
    ensure(doc.revision === item.revision, `《${doc.title}》已在别处更新，未做修改`);
    this.setGenre(doc.id, target, basis);
    this.db.prepare('UPDATE documents SET revision=revision+1 WHERE id=?').run(doc.id);
    this.event(doc.id, 'genre');
    return { id: doc.id, ok: true as const, changed: true, revision: doc.revision + 1, previous };
  }
  private link(targetId: string, sourceId: string) {
    const source = getDoc(this.db, sourceId);
    const target = getDoc(this.db, targetId);
    ensure(source.area === 'library' && sourceId !== targetId, '请选择另一篇原稿');
    ensure(['translated', 'excerpt', 'ai'].includes(target.origin), '只有译文、节选或改稿可以关联原文');
    const cycle = this.db
      .prepare(
        `WITH RECURSIVE descendants(id) AS (
      SELECT target_id FROM document_relations WHERE source_id=?
      UNION SELECT r.target_id FROM document_relations r JOIN descendants d ON d.id=r.source_id
    ) SELECT 1 FROM descendants WHERE id=?`,
      )
      .get(targetId, sourceId);
    ensure(!cycle, '该关联会导致来源循环');
    this.db
      .prepare('INSERT OR IGNORE INTO document_relations VALUES(?,?,?,?,?)')
      .run(sourceId, source.current_id, targetId, target.current_id, target.origin);
  }
  metadata(data: Fields) {
    return Object.fromEntries(
      [
        'purpose',
        'audience',
        'domain',
        'written',
        'formality',
        'owner',
        'perspective',
        'density',
        'nativeLanguage',
      ].map((key) => [key, string(data[key], key === 'nativeLanguage' ? 'zh-CN' : '')]),
    );
  }
  import(data: Fields) {
    const body = text(data.body);
    let staged: string | undefined;
    try {
      return transaction(this.db, () => {
        const match = this.duplicate(body);
        let fileId = null;
        if (!match && data.file) {
          const file = fields(data.file);
          const name = string(file.name);
          ensure(/\.(txt|md|docx)$/i.test(name));
          const bytes = Buffer.from(string(file.bytes, '', 27000000), 'base64');
          ensure(bytes.length && bytes.length <= 20000000);
          const hash = digest(bytes);
          const found = this.db
            .prepare("SELECT id FROM source_files WHERE digest=? AND status='ready'")
            .get(hash);
          fileId = found ? String(found.id) : uuid();
          if (found) {
            const previous = this.db
              .prepare('SELECT body FROM document_versions WHERE file_id=? LIMIT 1')
              .get(fileId);
            ensure(!previous || previous.body === body, '相同原件已有不同解析内容，请核查正文');
          } else {
            const path = join(this.store.originals, fileId);
            writeFileSync(path, bytes, { flag: 'wx' });
            staged = path;
            this.db
              .prepare('INSERT INTO source_files(id,name,size,digest) VALUES(?,?,?,?)')
              .run(fileId, name, bytes.length, hash);
          }
        }
        const result = match
          ? { id: match.document_id, version: match.id, duplicate: true }
          : this.create(data, 'library', fileId);
        const session = uuid();
        this.db.prepare("INSERT INTO import_sessions(id,format,details) VALUES(?,0,'{}')").run(session);
        this.db
          .prepare("INSERT INTO import_items VALUES(?,'article',0,?,?)")
          .run(session, JSON.stringify({ duplicate: !!match }), result.version);
        return result;
      });
    } catch (error) {
      if (staged) unlinkSync(staged);
      throw error;
    }
  }
  search(q: string) {
    return rows<{ id: string }>(
      this.db,
      `SELECT d.id FROM documents d JOIN document_versions v
      ON d.current_id=v.id WHERE d.area='library' AND instr(lower(v.body),lower(?))>0`,
      q,
    ).map((r) => r.id);
  }
  list() {
    return rows<Doc & { styles: string }>(
      this.db,
      `SELECT ${docColumns},v.number,(SELECT json_group_array(m.profile_id) FROM style_memberships m WHERE m.document_id=d.id) styles,r.gptzero,r.turnitin,r.passed,(SELECT label FROM local_reviews WHERE version_id=v.id) label,substr(v.body,1,95) preview,
      (SELECT group_concat(t.name,'，' ORDER BY dt.rowid) FROM tags t JOIN document_tags dt ON t.id=dt.tag_id WHERE dt.document_id=d.id) tags,
      (SELECT status FROM analysis_jobs WHERE version_id=v.id AND purpose='style' AND revision=v.style_rev) style,
      (SELECT status FROM analysis_jobs WHERE version_id=v.id AND purpose='material' AND revision=v.material_rev) material
      FROM documents d JOIN document_versions v ON v.id=d.current_id LEFT JOIN genres g ON g.id=d.genre_id
      LEFT JOIN version_reports r ON r.version_id=v.id ORDER BY d.updated_at DESC,d.rowid DESC`,
    ).map((d) => ({ ...d, styles: JSON.parse(d.styles) as string[] }));
  }
  setReport(id: string, data: Fields) {
    const db = this.db;
    return transaction(db, () => {
      const doc = getDoc(db, id);
      ensure(doc.area !== 'legacy' && doc.revision === data.revision, '文章或报告已变化，请重新打开');
      const v = getVersion(db, string(data.version));
      ensure(v.document_id === doc.id, '报告与文章版本不匹配');
      const gptzero = choice(data.gptzero, ['', 'Human', 'AI', 'Mixed'] as const) || null;
      const turnitin = choice(data.turnitin, ['', 'pass', 'fail'] as const) || null;
      const eligibleNow = () =>
        !!db.prepare('SELECT 1 FROM style_candidates WHERE version_id=?').get(v.id);
      const before = eligibleNow();
      if (gptzero || turnitin)
        db.prepare(
          'INSERT OR REPLACE INTO version_reports(version_id,gptzero,turnitin) VALUES(?,?,?)',
        ).run(v.id, gptzero, turnitin);
      else db.prepare('DELETE FROM version_reports WHERE version_id=?').run(v.id);
      if (before !== eligibleNow()) refresh(db, doc.id, ['style']);
      db.prepare('UPDATE documents SET revision=revision+1 WHERE id=?').run(doc.id);
      this.event(id, 'report');
      return { ok: true };
    });
  }
  detail(id: string, versionId?: string) {
    const db = this.db,
      doc = getDoc(db, id),
      version = getVersion(db, versionId || doc.current_id);
    ensure(version.document_id === id);
    return {
      doc,
      version,
      report: db
        .prepare('SELECT gptzero,turnitin,passed FROM version_reports WHERE version_id=?')
        .get(version.id),
      review: db
        .prepare('SELECT label,human,tokens,model,scores FROM local_reviews WHERE version_id=?')
        .get(version.id),
      segments: db
        .prepare('SELECT * FROM document_segments WHERE version_id=? ORDER BY start,kind')
        .all(version.id),
      restrictions: db
        .prepare(
          'SELECT * FROM source_permissions WHERE document_id=? AND (version_id IS NULL OR version_id=?)',
        )
        .all(id, version.id),
      versions: db
        .prepare(
          'SELECT v.id,number,parent_id,restored_from,created_at,origin,c.label,r.gptzero,r.turnitin,r.passed FROM document_versions v LEFT JOIN local_reviews c ON c.version_id=v.id LEFT JOIN version_reports r ON r.version_id=v.id WHERE document_id=? ORDER BY number DESC',
        )
        .all(id),
      relations: db
        .prepare('SELECT * FROM document_relations WHERE source_id=? OR target_id=?')
        .all(id, id),
      attachments: db
        .prepare(
          `SELECT id,name,size FROM source_files WHERE id=(SELECT file_id FROM document_versions WHERE id=?) AND status='ready'`,
        )
        .all(version.id),
      materialIds: eligible(db, doc, 'material').map((s) => s.id),
    };
  }
  change(id: string, data: Fields) {
    return transaction(this.db, () => {
      const db = this.db,
        doc = getDoc(db, id);
      ensure(doc.revision === data.revision, '文档已更新，请刷新后重试');
      ensure(doc.area === 'library', '历史稿仅供查阅');
      const old = getVersion(db, doc.current_id);
      const action = choice(data.action, ['edit', 'restore', 'enable', 'exclude', 'segment'] as const);
      if (action === 'edit') {
        const body = text(data.body ?? old.body);
        const origin = choice(data.origin ?? doc.origin, origins);
        const lang = choice(data.language ?? doc.language, languages);
        const genre = pickGenre(db, data, doc.genre_id);
        const meta = { ...JSON.parse(doc.metadata), ...data };
        const title = string(data.title, doc.title);
        db.prepare(
          `UPDATE documents SET title=?,language=?,metadata=?,origin=?,basis=CASE WHEN origin<>? THEN 'user' ELSE basis END WHERE id=?`,
        ).run(
          title,
          lang,
          JSON.stringify({ ...this.metadata(meta), auto: JSON.parse(doc.metadata).auto }),
          origin,
          origin,
          id,
        );
        if (genre !== undefined && (genre?.id ?? null) !== doc.genre_id) this.setGenre(id, genre?.id ?? null);
        if (data.tags !== undefined) this.setTags(id, data.tags);
        if (body !== old.body) {
          const existing = this.duplicate(body);
          ensure(!existing || existing.document_id === id, '正文已在其他文章或历史中，不能重复计入');
          this.append(id, body, origin);
        } else if (origin !== doc.origin || lang !== doc.language) refresh(db, id);
        if (data.source) this.link(id, string(data.source));
      } else if (action === 'restore') {
        const prior = getVersion(db, string(data.version));
        ensure(prior.document_id === id && prior.id !== old.id);
        const origin = prior.origin === 'original' ? doc.origin : prior.origin;
        db.prepare('UPDATE documents SET origin=? WHERE id=?').run(origin, id);
        this.append(id, prior.body, origin, null, prior.id);
      } else if (action === 'enable') {
        ensure(typeof data.enabled === 'boolean');
        db.prepare('UPDATE documents SET enabled=? WHERE id=?').run(Number(data.enabled), id);
        refresh(db, id);
      } else {
        const seg = string(data.segment) || null;
        if (seg) one(db, 'SELECT id FROM document_segments WHERE id=? AND version_id=?', seg, old.id);
        if (action === 'segment') {
          ensure(seg);
          db.prepare('UPDATE document_segments SET origin=? WHERE id=?').run(
            choice(data.origin, ['inherit', 'quote', 'other', 'unknown']),
            seg,
          );
          refresh(db, id);
        } else {
          const purpose = choice(data.purpose, purposes);
          ensure(typeof data.excluded === 'boolean');
          if (data.excluded)
            db.prepare(
              'INSERT OR IGNORE INTO source_permissions(document_id,version_id,segment_id,purpose) VALUES(?,?,?,?)',
            ).run(id, seg ? old.id : null, seg, purpose);
          else
            db.prepare(
              'DELETE FROM source_permissions WHERE document_id=? AND segment_id IS ? AND purpose=?',
            ).run(id, seg, purpose);
          refresh(db, id, [purpose]);
        }
      }
      db.prepare('UPDATE documents SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(
        id,
      );
      this.event(id, action);
      return { id };
    });
  }
}
