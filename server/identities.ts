import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { cleanDeleted, deletionFiles, identityFolder } from './identity-cleanup';
import { DatabaseSync } from 'node:sqlite';
import { openStore, transaction, type Store } from './db/connection';
import { ensure, string, digest, one, type Fields } from './services/common';
import { Documents } from './services/documents';
import { Writing } from './services/writing';
import { Materials } from './services/materials';
import { localReview, type Detector } from './services/local-review';
import { ModelSettings } from './services/model-settings';
import type { Provider } from './services/provider';
import { upgradeStatistics } from './services/analysis';
import { cleanFiles } from './services/cleanup';

type Identity = { id: string; name: string };

function workspace(store: Store, primary: boolean, provider?: Provider, detector?: Detector) {
  const docs = new Documents(store);
  try {
    upgradeStatistics(store.db);
    cleanFiles(docs);
    const settings = new ModelSettings(store, primary);
    return {
      settings,
      db: store.db,
      active: 0,
      docs,
      writing: new Writing(docs, provider ?? settings),
      materials: new Materials(docs),
      selfCheck: localReview(docs, detector),
    };
  } catch (error) {
    store.db.close();
    throw error;
  }
}
export type Workspace = ReturnType<typeof workspace>;

// Local simulation only. The picker can list aliases, never user content.
// Each token is scoped to one workspace. Switching never retargets an existing token.
export class Identities {
  private readonly bootstrap = randomUUID();
  private readonly sessions = new Map<string, string>();
  private readonly spaces = new Map<string, Workspace>();
  private readonly index: DatabaseSync;

  constructor(
    private folder: string,
    private provider?: Provider,
    private detector?: Detector,
  ) {
    mkdirSync(folder, { recursive: true });
    this.index = new DatabaseSync(join(folder, 'identity-index.sqlite'));
    try {
      this.index.exec('PRAGMA secure_delete=ON');
      transaction(this.index, () => {
        // Seed only a new index. An empty existing list means the last user was deleted.
        if (
          !this.index
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='identities'")
            .get()
        ) {
          this.index.exec(`CREATE TABLE identities (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL
          ) STRICT;
          INSERT INTO identities VALUES ('default','默认用户','默认用户');`);
        }
        this.index.exec(
          'CREATE TABLE IF NOT EXISTS pending_deletions(id TEXT PRIMARY KEY,files TEXT NOT NULL) STRICT',
        );
      });
      this.retryCleanup();
      if (this.index.prepare("SELECT 1 FROM identities WHERE id='default'").get())
        this.spaces.set('default', workspace(openStore(folder), true, provider, detector));
    } catch (error) {
      this.index.close();
      throw error;
    }
  }

  retryCleanup() {
    return cleanDeleted(this.index, this.folder);
  }

  deletionPreview(token: string) {
    const id = this.sessions.get(token),
      space = this.resolve(token);
    ensure(id && space, '请先进入要删除的用户');
    ensure(space.active === 0, '该用户还有请求正在处理，请等待完成或取消后重试');
    const { name } = one<Identity>(this.index, 'SELECT id,name FROM identities WHERE id=?', id);
    const { db } = space;
    const stats = db
      .prepare(
        `SELECT
      (SELECT count(*) FROM documents WHERE area='library') articles,
      (SELECT count(*) FROM document_versions) versions,
      (SELECT count(*) FROM source_files) files,
      (SELECT count(*) FROM materials) materials,
      (SELECT count(DISTINCT id) FROM writing_tasks) tasks,
      (SELECT count(*) FROM documents WHERE area='history') drafts,
      (SELECT count(*) FROM import_sessions WHERE format>0) experiments`,
      )
      .get();
    // Detect changes in this connection and changes committed by other connections.
    const key = digest(
      JSON.stringify([
        token,
        id,
        name,
        stats,
        db.prepare('SELECT total_changes()').get(),
        db.prepare('PRAGMA data_version').get(),
      ]),
    );
    return { id, name, key, ...stats };
  }

  remove(token: string, data: Fields) {
    const { id, name, key } = this.deletionPreview(token);
    ensure(data.id === id && data.name === name, '请准确输入当前用户的昵称');
    ensure(data.key === key, '文库内容已变化，请重新核对删除范围');
    const space = this.spaces.get(id)!;
    const files = deletionFiles(this.folder, id, space.db);
    // Commit revocation and durable cleanup intent together before removing any files.
    transaction(this.index, () => {
      ensure(
        this.index.prepare('DELETE FROM identities WHERE id=? AND name=?').run(id, name).changes === 1,
      );
      this.index.prepare('INSERT INTO pending_deletions VALUES(?,?)').run(id, JSON.stringify(files));
    });
    for (const [session, user] of this.sessions) if (user === id) this.sessions.delete(session);
    this.spaces.delete(id);
    space.writing.close();
    space.db.close();
    return cleanDeleted(this.index, this.folder, id);
  }

  session(token: string) {
    const current = this.sessions.get(token);
    const identities = this.index
      .prepare('SELECT id,name FROM identities ORDER BY rowid')
      .all() as Identity[];
    const pending = Number(this.index.prepare('SELECT count(*) n FROM pending_deletions').get()?.n);
    return { identities, pending, current: current ?? null, token: current ? token : this.bootstrap };
  }
  accepts(token: string) {
    return token === this.bootstrap || this.sessions.has(token);
  }
  resolve(token: string) {
    const id = this.sessions.get(token);
    return id ? this.spaces.get(id) : undefined;
  }
  select(previous: string, data: Fields) {
    ensure(this.accepts(previous), '会话已失效，请刷新页面');
    ensure((data.name === undefined) !== (data.id === undefined), '请选择身份或填写新昵称');
    let id: string;
    if (data.name !== undefined) {
      const name = string(data.name, '', 24);
      ensure(name && !/[\p{Cc}\p{Cf}]/u.test(name), '请输入有效的本机昵称');
      const normalized = name.normalize('NFKC').toLowerCase();
      ensure(
        !this.index.prepare('SELECT 1 FROM identities WHERE normalized=?').get(normalized),
        '昵称已存在，请直接切换',
      );
      id = randomUUID();
      this.index.prepare('INSERT INTO identities VALUES (?,?,?)').run(id, name, normalized);
    } else {
      id = string(data.id);
      ensure(this.index.prepare('SELECT 1 FROM identities WHERE id=?').get(id), '找不到该身份');
    }
    if (!this.spaces.has(id)) {
      const store = openStore(identityFolder(this.folder, id));
      this.spaces.set(id, workspace(store, false, this.provider, this.detector));
    }
    this.sessions.delete(previous);
    // The browser discards its old page on switch. The new page gets a fresh token.
    if (data.openOnReload === true) return { id };
    const token = randomUUID();
    this.sessions.set(token, id);
    // Bound abandoned tabs. An expired token fails closed and cannot read the primary store.
    if (this.sessions.size > 256) this.sessions.delete(this.sessions.keys().next().value!);
    return { token };
  }

  stop() {
    for (const space of this.spaces.values()) space.writing.close();
  }
  close() {
    for (const space of this.spaces.values()) space.db.close();
    this.index.close();
    this.sessions.clear();
    this.spaces.clear();
  }
}
