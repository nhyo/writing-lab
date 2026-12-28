import { randomUUID, randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { choice, ensure, fields, getVersion, one, rows, string, type Fields } from './common';
import { glyphs } from './changes';

type Arm = {
  id: string;
  task_id: string;
  revision: number;
  purpose: string;
  condition: string;
  output: string;
  settings: string;
  model: string;
  returned_model: string | null;
  usage: string | null;
};
type Pair = {
  id: string;
  first_version: string;
  second_version: string;
  strict: number;
  result: string | null;
  created: string;
};
function arm(db: DatabaseSync, id: string) {
  return one<Arm>(
    db,
    "SELECT * FROM writing_runs WHERE id=? AND output IS NOT NULL AND state='done'",
    id,
  );
}
function strict(a: Arm, b: Arm) {
  const x = JSON.parse(a.settings),
    y = JSON.parse(b.settings);
  return (
    a.purpose === 'draft' &&
    b.purpose === 'draft' &&
    [a.condition, b.condition].sort().join(',') === 'combined,example' &&
    !!a.returned_model &&
    a.returned_model === b.returned_model &&
    !!x.comparison &&
    x.comparison === y.comparison &&
    x.promptVersion === y.promptVersion
  );
}
export function pairsFor(db: DatabaseSync, task: string) {
  return rows(
    db,
    `SELECT p.id,p.created,p.revealed FROM experiment_pairs p JOIN document_versions v ON v.id=p.first_version
    JOIN document_versions f ON f.document_id=v.document_id AND f.number=1 JOIN writing_runs r ON r.output=f.id WHERE r.task_id=? ORDER BY p.rowid DESC`,
    task,
  );
}
function pair(db: DatabaseSync, id: string) {
  return one<Pair>(db, 'SELECT * FROM experiment_pairs WHERE id=?', id);
}
function present(db: DatabaseSync, p: Pair) {
  const result = p.result ? JSON.parse(p.result) : null;
  const arms = [p.first_version, p.second_version].map((version) => {
    const body = getVersion(db, version).body;
    if (!result) return { body };
    const a = one<Arm>(
      db,
      'SELECT r.* FROM writing_runs r JOIN document_versions f ON r.output=f.id JOIN document_versions v ON v.document_id=f.document_id WHERE v.id=?',
      version,
    );
    return {
      body,
      version,
      run: a.id,
      model: a.returned_model || a.model,
      condition: a.condition,
      settings: JSON.parse(a.settings),
      usage: a.usage ? JSON.parse(a.usage) : null,
    };
  });
  let sampling = '';
  if (result) {
    const [a, b] = arms;
    if (a.settings.control && a.settings.control === b.settings.control && a.model === b.model) {
      const values = [a.settings.experiment, b.settings.experiment].sort().join();
      if (values === 'cold,warm') sampling = 'temperature';
      if (values === 'full,narrow') sampling = 'top_p';
    }
  }
  return { id: p.id, arms, result, ...(result ? { strict: !!p.strict, sampling } : {}) };
}
export function startPair(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    if (data.id) return present(db, pair(db, string(data.id)));
    const a = arm(db, string(data.a)),
      b = arm(db, string(data.b));
    ensure(
      a.id !== b.id && a.task_id === b.task_id && a.revision === b.revision,
      '请选择同一任务版本的两份不同首稿',
    );
    for (const r of [a, b]) {
      ensure(!JSON.parse(r.settings).span, '局部建议不能作为完整首稿参加盲评');
      if (JSON.parse(r.settings).workflow === 'anchors') {
        const current = one<{ current_id: string; body: string }>(
          db,
          'SELECT d.current_id,v.body FROM documents d JOIN document_versions v ON v.id=d.current_id JOIN document_versions f ON f.document_id=d.id WHERE f.id=?',
          r.output,
        );
        ensure(!current.body.includes('【补写】'), '请先完成关键句补写');
        r.output = current.current_id;
      }
    }
    const key = [a.output, b.output].sort().join('/');
    const [left, right] = randomInt(2) ? [a, b] : [b, a];
    db.prepare(
      'INSERT OR IGNORE INTO experiment_pairs(id,pair_key,first_version,second_version,strict) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), key, left.output, right.output, Number(strict(a, b)));
    return present(db, one<Pair>(db, 'SELECT * FROM experiment_pairs WHERE pair_key=?', key));
  });
}
// Levenshtein distance in grapheme clusters, two rows of working memory.
// A large unbounded comparison would stall the local server.
export function burden(before: string, after: string) {
  // Browsers normalize CRLF in a textarea, even when the author makes no edit.
  before = before.replace(/\r\n?/g, '\n');
  after = after.replace(/\r\n?/g, '\n');
  const a = glyphs(before),
    b = glyphs(after);
  if (!a.length) return null;
  if (before === after) return 0;
  if (a.length * b.length > 12000000) return null;
  let prev = Uint32Array.from({ length: b.length + 1 }, (_, i) => i),
    curr = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++)
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
    [prev, curr] = [curr, prev];
  }
  return Math.round((1000 * prev[b.length]) / a.length) / 10;
}
export function finishPair(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const p = pair(db, string(data.id));
    ensure(!p.result, '已经揭晓，不能重复评分');
    const vote = choice(data.vote, ['left', 'right', 'tie', 'neither'] as const);
    const arms = data.arms;
    ensure(Array.isArray(arms) && arms.length === 2);
    const records = [p.first_version, p.second_version].map((version, i) => {
      const { text, ms, complete, errors, actions } = fields(arms[i]);
      ensure(
        typeof text === 'string' &&
          text.length <= 100000 &&
          !text.includes('\0') &&
          typeof complete === 'boolean',
      );
      ensure(
        typeof ms === 'number' &&
          Number.isSafeInteger(ms) &&
          ms >= 0 &&
          typeof actions === 'number' &&
          Number.isSafeInteger(actions) &&
          actions >= 0,
      );
      ensure(typeof errors === 'number' && Number.isSafeInteger(errors) && errors >= 0);
      const body = getVersion(db, version).body;
      ensure(!complete || text.trim(), '完成的稿件不能为空');
      return { text, ms, complete, errors, actions, burden: complete ? burden(body, text) : null };
    });
    const notes = string(data.notes, '', 2000);
    ensure(records.every((r) => r.complete) || notes, '请记录未完成的原因');
    db.prepare('UPDATE experiment_pairs SET result=?,revealed=CURRENT_TIMESTAMP WHERE id=?').run(
      JSON.stringify({ vote, notes, arms: records }),
      p.id,
    );
    return present(db, pair(db, p.id));
  });
}
