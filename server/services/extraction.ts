import { randomUUID } from 'node:crypto';
import { choice, ensure, fields, InputError } from './common';
import { decisions, required } from './decisions';
import { admit, type Outcome } from './intake';
import { comparable, context } from './style';
import { templateId, templates } from './templates';
import { Documents } from './documents';
import { Materials } from './materials';
import { eligible, finishJob } from './analysis';
import { getDoc } from './common';
import type { Source } from './matching';

export const prompts = {
  rules:
    '分析以下中文原句的写法。避免推断身份、事实和意图。只输出 JSON，格式为 {"items":[{"topic":"主题","statement":"观察","advice":"建议","evidence":[{"slot":"S1","quote":"完整原句","verdict":"support"}]}]}。verdict 可用 support、counter、unknown。每条归纳至少有一处支持。不要复制原文到观察和建议。归纳与下列写法之一相同时，另加字段 "habit"，填写其编号，不相同时不加。' +
    templates.map((t) => templateId(t) + ' ' + t.statement).join('；') +
    '。',
  facts:
    '提取作者叙述的具体事实，保留否定、归属和不确定性，不要猜测。只输出 JSON，格式为 {"items":[{"statement":"简要陈述","owner":"本人或实际主体","evidence":[{"slot":"S1","quote":"完整原句"}]}]}。每条必须提供证据。',
};
export function extract(
  docs: Documents,
  run: string,
  style: string | null,
  kind: 'rules' | 'facts',
  sources: Source[],
  content: string,
) {
  const db = docs.db;
  ensure(db.isTransaction);
  let result;
  try {
    result = JSON.parse(content);
  } catch {
    throw new InputError('候选 JSON 格式错误');
  }
  const items = fields(result).items;
  ensure(Array.isArray(items) && items.length <= 30, '候选列表格式异常');
  const tally: Record<Outcome, number> = { added: 0, known: 0, refused: 0, failed: 0 };
  const base = kind === 'rules' ? context(db, style ?? '') : null;
  const intake = base && {
    db,
    run,
    p: base.p,
    view: () => decisions(db, base.p, base.current),
    samples: base.current,
    drafts: comparable(db, base.current),
  };
  for (const raw of items) {
    const item = fields(raw);
    const statement = required(item.statement);
    ensure(
      Array.isArray(item.evidence) && item.evidence.length && item.evidence.length <= sources.length,
      '候选缺少有效证据',
    );
    const seen = new Set();
    const evidence = item.evidence.map((v: unknown) => {
      const e = fields(v);
      const slot = required(e.slot);
      const source = sources.find((_, i) => slot === 'S' + (i + 1));
      ensure(
        source?.segment && source.text === e.quote && !seen.has(slot),
        '证据编号重复、无效或引句不一致',
      );
      seen.add(slot);
      return {
        segment: source.segment,
        document: source.document!,
        verdict:
          kind === 'rules' ? choice(e.verdict, ['support', 'counter', 'unknown'] as const) : 'support',
      };
    });
    if (intake) {
      ensure(
        evidence.some((e) => e.verdict === 'support'),
        '归纳缺少支持证据',
      );
      const { habit } = item;
      const outcome = admit(intake, { topic: required(item.topic), statement, advice: required(item.advice), habit, evidence });
      tally[outcome]++;
    } else {
      const materials = new Materials(docs);
      const { id } = materials.insert({
        owner: required(item.owner),
        statement,
        segment: evidence[0].segment,
      });
      for (const e of evidence.slice(1)) materials.insert({ id, segment: e.segment });
      db.prepare('INSERT INTO extracted_materials VALUES(?,?)').run(id, run);
    }
  }
  // A batch of selected sentences must not mark a whole document complete.
  if (kind === 'facts') {
    const selected = new Set(sources.map((s) => s.segment));
    for (const id of new Set(sources.map((s) => s.document!))) {
      const doc = getDoc(db, id);
      if (!eligible(db, doc, 'material').every((s) => selected.has(s.id))) continue;
      const job = db
        .prepare(
          `SELECT j.id FROM analysis_jobs j JOIN document_versions v ON v.id=j.version_id
        WHERE v.id=? AND j.revision=v.material_rev AND j.purpose='material' AND j.status='waiting'`,
        )
        .get(doc.current_id);
      if (!job) continue;
      const count = db
        .prepare(
          `SELECT count(DISTINCT e.material_id) n FROM material_evidence e
        JOIN extracted_materials m ON m.material_id=e.material_id JOIN document_segments s ON s.id=e.segment_id
        WHERE s.version_id=? AND m.run_id=?`,
        )
        .get(doc.current_id, run);
      db.prepare('UPDATE analysis_jobs SET method=? WHERE id=?').run('writing/' + run, job.id);
      ensure(finishJob(db, String(job.id), Number(count?.n)), '素材来源已变化');
    }
  }
  const left = [
    ['与已有规则重复', tally.known],
    ['曾停用或拒绝', tally.refused],
    ['在其他文章中不成立', tally.failed],
  ].filter(([, n]) => n);
  const kept = kind === 'rules' ? tally.added : items.length;
  return `已提取 ${kept} 条候选` + (left.length ? '。未保存　' + left.map(([why, n]) => `${why} ${n} 条`).join('，') : '');
}
