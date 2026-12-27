import { randomUUID } from 'node:crypto';
import { choice, ensure, fields, one, InputError } from './common';
import { required, appendRule, type Profile } from './decisions';
import { Documents } from './documents';
import { Materials } from './materials';
import type { Source } from './matching';

export const prompts = {
  rules:
    '分析以下中文原句的写法。避免推断身份、事实和意图。只输出 JSON，格式为 {"items":[{"topic":"主题","statement":"观察","advice":"建议","evidence":[{"slot":"S1","quote":"完整原句","verdict":"support"}]}]}。verdict 可用 support、counter、unknown。每条归纳至少有一处支持。不要复制原文到观察和建议。',
  facts:
    '提取作者叙述的具体事实，保留否定、归属和不确定性，不要猜测。只输出 JSON，格式为 {"items":[{"statement":"简要陈述","owner":"本人或实际主体","evidence":[{"slot":"S1","quote":"完整原句"}]}]}。每条必须提供证据。',
};
export function extract(
  docs: Documents,
  run: string,
  genre: string,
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
        verdict:
          kind === 'rules' ? choice(e.verdict, ['support', 'counter', 'unknown'] as const) : 'support',
      };
    });
    if (kind === 'rules') {
      ensure(
        evidence.some((e) => e.verdict === 'support'),
        '归纳缺少支持证据',
      );
      const p = one<Profile>(
        db,
        "SELECT * FROM style_profiles WHERE language='zh-CN' AND genre=?",
        genre,
      );
      const rule_id = randomUUID();
      db.prepare("INSERT INTO style_rules VALUES(?,?,'manual')").run(rule_id, p.id);
      appendRule(
        db,
        {
          rule_id,
          statement,
          topic: required(item.topic),
          advice: required(item.advice),
          status: 'candidate',
        },
        1,
      );
      for (const e of evidence)
        db.prepare('INSERT INTO style_rule_evidence VALUES(?,1,?,?,?)').run(
          rule_id,
          e.segment,
          e.verdict,
          '模型候选，待作者复核',
        );
      db.prepare('INSERT INTO extracted_rules VALUES(?,?)').run(rule_id, run);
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
  return items.length;
}
