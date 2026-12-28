import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { root, transaction } from '../db/connection';
import { digest, ensure, getDoc, getVersion, InputError, string, type Fields } from './common';
import type { Documents } from './documents';
import { draftCheck, readDraft } from './tasks';

type Output = { model: string; scores: number[]; tokens: number; error?: string };
export type Detector = (body: string) => Promise<Output>;
export const predict: Detector = (body) =>
  new Promise((resolve, reject) => {
    const error = new InputError('本机自检不可用，请检查 Python 环境并运行 npm run model:install。');
    const env = { ...process.env };
    delete env.DEEPSEEK_API_KEY;
    const child = execFile(
      process.env.WRITING_LAB_PYTHON || 'python',
      ['-I', join(root, 'scripts/local_review.py')],
      { env, windowsHide: true, timeout: 90000, maxBuffer: 32768, encoding: 'utf8' },
      (err, stdout) => {
        if (err) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(error);
        }
      },
    );
    child.stdin?.on('error', () => reject(error));
    child.stdin?.end(body, 'utf8');
  });

function assess(result: Output | null) {
  ensure(result, '模型未返回结果');
  ensure(result.error !== 'length', '可处理 1 至 16,320 个词元，请分篇检查');
  const { scores, tokens, model } = result;
  ensure(
    Number.isInteger(tokens) &&
      tokens > 0 &&
      tokens <= 16320 &&
      Array.isArray(scores) &&
      scores.length === Math.ceil(tokens / 510) &&
      scores.every((s) => Number.isFinite(s) && s >= 0 && s <= 1) &&
      string(model),
    '模型返回值异常',
  );
  // Match the exact token boundaries used by the Python worker.
  const boundary = (i: number) => Math.floor((i * tokens) / scores.length);
  const human = scores.reduce((n, s, i) => n + s * (boundary(i + 1) - boundary(i)), 0) / tokens;
  return { model, tokens, scores: JSON.stringify(scores), human };
}

export function localReview(docs: Documents, detect: Detector = predict) {
  const { db } = docs;
  let busy = false;
  async function article(data: Fields) {
    const version = getVersion(db, string(data.version));
    const doc = getDoc(db, version.document_id);
    ensure(doc.language === 'zh-CN' && doc.area !== 'legacy', '仅支持中文文库和写作历史');
    const clear = data.clear === true;
    const result = clear ? null : await detect(version.body);
    transaction(db, () => {
      const latest = getDoc(db, doc.id);
      ensure(latest.revision === doc.revision, '文章已更新，请重新自检');
      if (!clear) {
        const { model, tokens, scores, human } = assess(result);
        const label = human >= 0.5 ? 'Human' : 'AI';
        db.prepare('INSERT OR REPLACE INTO local_reviews VALUES(?,?,?,?,?,?)').run(
          version.id,
          model,
          tokens,
          scores,
          human,
          label,
        );
      } else {
        db.prepare('DELETE FROM local_reviews WHERE version_id=?').run(version.id);
      }
      docs.event(doc.id, clear ? 'review-cleared' : 'reviewed');
    });
    return { ok: true };
  }
  // The author may keep typing meanwhile. The result stays tied to the text that was read here.
  async function draft(data: Fields) {
    const { id, body, edit } = readDraft(db, string(data.task));
    if (data.clear === true) {
      db.prepare('DELETE FROM draft_checks WHERE task_id=?').run(id);
      return { check: null };
    }
    ensure(edit === data.edit, '正文已变化，请重新检测');
    ensure(body.trim(), '正文还是空的，写一些再检测');
    const { model, tokens, scores, human } = assess(await detect(body));
    transaction(db, () => {
      ensure(db.prepare('SELECT 1 FROM writing_drafts WHERE task_id=?').get(id), '草稿已删除');
      // Checking the same text again keeps the score of the wording before it.
      db.prepare(
        `INSERT INTO draft_checks(task_id,digest,model,tokens,scores,human) VALUES(?,?,?,?,?,?)
 ON CONFLICT(task_id) DO UPDATE SET previous=CASE WHEN digest=excluded.digest THEN previous ELSE human END,
 digest=excluded.digest,model=excluded.model,tokens=excluded.tokens,scores=excluded.scores,human=excluded.human`,
      ).run(id, digest(body), model, tokens, scores, human);
    });
    return { check: draftCheck(db, id, body) };
  }
  return async (data: Fields) => {
    ensure(!busy, '本机正在自检，请稍后再试');
    busy = true;
    try {
      return await (data.task === undefined ? article(data) : draft(data));
    } finally {
      busy = false;
    }
  };
}
