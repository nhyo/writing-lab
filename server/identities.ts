import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, type Store } from './db/connection';
import { ensure, string, type Fields } from './services/common';
import { Documents } from './services/documents';
import { Writing } from './services/writing';
import { Materials } from './services/materials';
import { localReview, type Detector } from './services/local-review';
import type { Provider } from './services/provider';
import { upgradeStatistics } from './services/analysis';
import { cleanFiles } from './services/cleanup';

type Identity = { id: string; name: string };

function workspace(store: Store, provider?: Provider, detector?: Detector) {
  const docs = new Documents(store);
  try {
    upgradeStatistics(store.db);
    cleanFiles(docs);
    return {
      db: store.db,
      docs,
      writing: new Writing(docs, provider),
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
    const primary = workspace(openStore(folder), provider, detector);
    this.spaces.set('default', primary);
    try {
      this.index = new DatabaseSync(join(folder, 'identity-index.sqlite'));
      this.index.exec(`CREATE TABLE IF NOT EXISTS identities (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO identities VALUES ('default','默认用户','默认用户');`);
    } catch (error) {
      primary.db.close();
      throw error;
    }
  }

  session(token: string) {
    const current = this.sessions.get(token);
    const identities = this.index
      .prepare('SELECT id,name FROM identities ORDER BY rowid')
      .all() as Identity[];
    return { identities, current: current ?? null, token: current ? token : this.bootstrap };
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
      // Never use a client-provided name or unvalidated id as a path.
      ensure(/^[a-f0-9-]{36}$/.test(id));
      const store = openStore(join(this.folder, 'identities', id));
      this.spaces.set(id, workspace(store, this.provider, this.detector));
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
