import type { DatabaseSync } from 'node:sqlite';
import { classifierVersion, classify, type Candidate, type Outcome } from './classifier';
import { digest, ensure, rows, string } from './common';
import { genres } from './genres';

type State = Outcome['state'] | 'language' | 'failed';
type Row = { document_id: string; input: string; method: string; state: State; candidates: string };
type Waiting = { id: string; revision: number; title: string; language: string; version: string; body: string };

const inputKey = (version: string, title: string) => digest(JSON.stringify([version, title]));
const stored = (db: DatabaseSync, id: string) =>
  rows<Row>(db, 'SELECT * FROM genre_suggestions WHERE document_id=?', id)[0];

// Computed on demand, outside the import, so a failure here can never lose an article.
// Each call works for a limited time and reports how many articles are still waiting.
export function suggestions(db: DatabaseSync, budget = 250) {
  const method = classifierVersion;
  const catalogue = new Map(genres(db).map((g) => [g.id, g]));
  const list = rows<Omit<Waiting, 'body'>>(
    db,
    `SELECT d.id,d.revision,d.title,d.language,d.current_id version FROM documents d
     WHERE d.area='library' AND d.genre_id IS NULL ORDER BY d.updated_at DESC,d.rowid DESC`,
  );
  const until = performance.now() + budget;
  let pending = 0;
  const items = list.flatMap((d) => {
    const key = inputKey(d.version, d.title);
    let row = stored(db, d.id);
    if (row?.input !== key || row.method !== method) {
      if (performance.now() > until) {
        pending++;
        return [];
      }
      row = compute(db, d, key, method);
    }
    // An archived genre stays in the record but is no longer offered.
    const all = JSON.parse(row.candidates) as Candidate[];
    const usable = all.filter((c) => catalogue.get(c.genre)?.archived === 0);
    const state = row.state === 'clear' && usable[0] !== all[0] ? (usable.length ? 'close' : 'weak') : row.state;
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
          evidence: c.evidence.slice(0, 3).map(({ kind, where, text, points }) => ({ kind, where, text, against: points < 0 })),
        })),
      },
    ];
  });
  return { items, pending };
}
function compute(db: DatabaseSync, d: Omit<Waiting, 'body'>, key: string, method: string): Row {
  let state: State, candidates: Candidate[] = [];
  if (d.language !== 'zh-CN') state = 'language';
  else
    try {
      const { body } = rows<{ body: string }>(db, 'SELECT body FROM document_versions WHERE id=?', d.version)[0];
      ({ state, candidates } = classify(d.title, body));
    } catch {
      state = 'failed';
    }
  const row = { document_id: d.id, input: key, method, state, candidates: JSON.stringify(candidates) };
  db.prepare(
    `INSERT OR REPLACE INTO genre_suggestions(document_id,version_id,input,method,state,candidates) VALUES(?,?,?,?,?,?)`,
  ).run(d.id, d.version, key, method, state, row.candidates);
  return row;
}

// A confirmation names the suggestion the author saw. Anything recomputed since then is refused.
export function checkSuggestion(
  db: DatabaseSync,
  doc: { id: string; current_id: string; title: string },
  key: unknown,
  genre: string | null,
) {
  const row = stored(db, doc.id);
  const valid =
    row &&
    row.input === string(key) &&
    row.input === inputKey(doc.current_id, doc.title) &&
    (JSON.parse(row.candidates) as Candidate[]).some((c) => c.genre === genre);
  ensure(valid, `《${doc.title}》的建议已更新，请核对后再确认`);
}
