import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { root, transaction } from '../db/connection';
import { ensure, getDoc, getVersion, InputError, string, type Fields } from './common';
import { refresh } from './analysis';
import type { Documents } from './documents';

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

export function localReview(docs: Documents, detect: Detector = predict) {
  const { db } = docs;
  let busy = false;
  return async (data: Fields) => {
    ensure(!busy, '本机正在自检，请稍后再试');
    const version = getVersion(db, string(data.version));
    const doc = getDoc(db, version.document_id);
    ensure(doc.language === 'zh-CN' && doc.area !== 'legacy', '仅支持中文文库和写作历史');
    const clear = data.clear === true;
    busy = true;
    try {
      const result = clear ? null : await detect(version.body);
      transaction(db, () => {
        const latest = getDoc(db, doc.id);
        ensure(latest.revision === doc.revision, '文章已更新，请重新自检');
        const prior = db.prepare('SELECT label FROM local_reviews WHERE version_id=?').get(version.id);
        let label;
        if (!clear) {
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
          label = human >= 0.5 ? 'Human' : 'AI';
          db.prepare('INSERT OR REPLACE INTO local_reviews VALUES(?,?,?,?,?,?)').run(
            version.id,
            model,
            tokens,
            JSON.stringify(scores),
            human,
            label,
          );
        } else {
          db.prepare('DELETE FROM local_reviews WHERE version_id=?').run(version.id);
        }
        if (
          version.id === latest.current_id &&
          ['ai', 'unknown'].includes(latest.origin) &&
          (prior?.label === 'Human') !== (label === 'Human')
        )
          refresh(db, doc.id, ['style']);
        docs.event(doc.id, clear ? 'review-cleared' : 'reviewed');
      });
      return { ok: true };
    } finally {
      busy = false;
    }
  };
}
