import type { DatabaseSync } from 'node:sqlite';
import { classifierVersion, classify, type Candidate, type Outcome } from './classifier';
import { digest, ensure, getDoc, rows, string, type Doc } from './common';
import { eligible } from './analysis';
import { genres } from './genres';
import { combine, similarityVersion, train, type Model } from './similarity';

type State = Outcome['state'] | 'language' | 'failed';
type Row = { document_id: string; input: string; method: string; state: State; candidates: string };
type Waiting = { id: string; revision: number; title: string; language: string; version: string; body: string };

const inputKey = (version: string, title: string) => digest(JSON.stringify([version, title]));
const stored = (db: DatabaseSync, id: string) =>
  rows<Row>(db, 'SELECT * FROM genre_suggestions WHERE document_id=?', id)[0];

// Labels are choices the author made for articles in the library. Suggestions, genres carried over
// from the old profiles and drafts from the history never count. Recent choices come first.
type Learned = { key: string; model: Model | null };
// One index per open library, kept in memory only and never shared between identities.
const learned = new WeakMap<DatabaseSync, Learned>();
function personal(db: DatabaseSync): Model | null {
  const labels = rows<{ id: string; genre: string; title: string; version: string }>(
    db,
    `SELECT id,genre,title,version FROM (
       SELECT d.id,d.genre_id genre,d.title,v.id version,v.style_rev,
         row_number() OVER (PARTITION BY d.genre_id ORDER BY d.genre_set DESC,d.rowid DESC) n
       FROM documents d JOIN genres g ON g.id=d.genre_id AND g.archived=0
       JOIN document_versions v ON v.id=d.current_id
       WHERE d.area='library' AND d.genre_basis='user' AND d.enabled=1 AND d.language='zh-CN'
         AND v.id IN (SELECT version_id FROM style_candidates)
     ) WHERE n<=20 ORDER BY genre,n`,
  );
  const allowed = rows(
    db,
    "SELECT document_id,version_id,segment_id FROM source_permissions WHERE purpose='style' ORDER BY 1,2,3",
  );
  const key = digest(JSON.stringify([similarityVersion, labels, allowed]));
  const known = learned.get(db);
  if (known?.key === key) return known.model;
  const model = train(
    labels.flatMap(({ id, genre, title, version }) => {
      const parts = eligible(db, getDoc(db, id), 'style');
      if (!parts.length) return [];
      const { body } = rows<{ body: string }>(db, 'SELECT body FROM document_versions WHERE id=?', version)[0];
      return [{ id, genre, title, body: parts.map((s) => body.slice(s.start, s.end)).join('\n') }];
    }),
  );
  learned.set(db, { key, model });
  return model;
}
// A deleted article must not survive in memory until the next visit.
export const forget = (db: DatabaseSync) => learned.delete(db);
const methodOf = (db: DatabaseSync, model: Model | null) =>
  model ? classifierVersion + '+' + learned.get(db)!.key.slice(0, 24) : classifierVersion;

// Computed on demand, outside the import, so a failure here can never lose an article.
// Each call works for a limited time and reports how many articles are still waiting.
export function suggestions(db: DatabaseSync, budget = 250) {
  const model = personal(db),
    method = methodOf(db, model);
  const titles = new Map<string, string>();
  const named = (ids: string[]) =>
    ids
      .map((id) => {
        if (!titles.has(id))
          titles.set(id, rows<{ title: string }>(db, 'SELECT title FROM documents WHERE id=?', id)[0]?.title ?? '');
        return '《' + titles.get(id) + '》';
      })
      .join('、');
  const catalogue = catalogueOf(db);
  const list = rows<Omit<Waiting, 'body'>>(
    db,
    `SELECT d.id,d.revision,d.title,d.language,d.current_id version FROM documents d
     WHERE d.area='library' AND d.genre_id IS NULL ORDER BY d.updated_at DESC,d.rowid DESC`,
  );
  const until = performance.now() + budget;
  let pending = 0;
  const items = list.flatMap((d) => {
    const row = latest(db, d, method, model, performance.now() <= until);
    if (!row) {
      pending++;
      return [];
    }
    const { state, usable, key } = offer(row, catalogue);
    return [
      {
        id: d.id,
        revision: d.revision,
        key,
        state,
        candidates: usable.map((c) => ({
          genreId: c.genre,
          name: catalogue.get(c.genre)!.name,
          // Scores stay here. The page shows reasons, not numbers that look like probabilities.
          evidence: c.evidence.slice(0, 3).map(({ kind, where, text, points, samples }) => ({
            kind,
            where,
            text: samples ? '与你归入此类的' + named(samples) + '相近' : text,
            against: points < 0,
          })),
        })),
      },
    ];
  });
  return { items, pending };
}
type Catalogue = Map<string, { archived: number }>;
const catalogueOf = (db: DatabaseSync) => new Map(genres(db).map((g) => [g.id, g]));
// The stored row if it still matches the text and the samples, otherwise a new one if allowed.
function latest(db: DatabaseSync, d: Omit<Waiting, 'body'>, method: string, model: Model | null, allowed: boolean) {
  const input = inputKey(d.version, d.title),
    row = stored(db, d.id);
  if (row?.input === input && row.method === method) return row;
  return allowed ? compute(db, d, input, method, model) : null;
}
// What the author is shown. The key stands for this result, so it changes when a suggestion loses
// its lead, a candidate appears, disappears or moves, or the text changes.
function offer(row: Row, catalogue: Catalogue) {
  // An archived genre stays in the record but is no longer offered.
  const all = JSON.parse(row.candidates) as Candidate[];
  const usable = all.filter((c) => catalogue.get(c.genre)?.archived === 0);
  const state = row.state === 'clear' && usable[0] !== all[0] ? (usable.length ? 'close' : 'weak') : row.state;
  return { state, usable, key: digest(JSON.stringify([row.input, state, usable.map((c) => c.genre)])) };
}
function compute(db: DatabaseSync, d: Omit<Waiting, 'body'>, key: string, method: string, model: Model | null): Row {
  let state: State, candidates: Candidate[] = [];
  if (d.language !== 'zh-CN') state = 'language';
  else
    try {
      const { body } = rows<{ body: string }>(db, 'SELECT body FROM document_versions WHERE id=?', d.version)[0];
      const outcome = classify(d.title, body);
      ({ state, candidates } = model && !outcome.short ? combine(outcome, model.score(d.title, body)) : outcome);
    } catch {
      state = 'failed';
    }
  const row = { document_id: d.id, input: key, method, state, candidates: JSON.stringify(candidates) };
  db.prepare(
    `INSERT OR REPLACE INTO genre_suggestions(document_id,version_id,input,method,state,candidates) VALUES(?,?,?,?,?,?)`,
  ).run(d.id, d.version, key, method, state, row.candidates);
  return row;
}

// A confirmation names the suggestion the author saw. It is compared with what the current text and
// samples give, whether or not any page has asked for suggestions since they changed.
// The samples are read once, so confirming one article in a batch cannot outdate the next.
export function suggestionCheck(db: DatabaseSync, budget = 3000) {
  let now: { model: Model | null; method: string; catalogue: Catalogue; until: number } | undefined;
  const prepare = () => {
    if (now) return now;
    const model = personal(db);
    return (now = { model, method: methodOf(db, model), catalogue: catalogueOf(db), until: performance.now() + budget });
  };
  return {
    prepare,
    check(doc: Doc, key: unknown, genre: string | null) {
      const { model, method, catalogue, until } = prepare();
      const d = { ...doc, version: doc.current_id };
      const row = doc.genre_id ? null : latest(db, d, method, model, performance.now() <= until);
      const now = row && offer(row, catalogue);
      ensure(
        now && now.key === string(key) && now.usable.some((c) => c.genre === genre),
        `《${doc.title}》的建议已更新，请核对后再确认`,
      );
    },
  };
}
