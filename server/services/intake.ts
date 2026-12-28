import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { rejectedTemplates } from './audit';
import { baseline, enough } from './baseline';
import { appendRule, judge, type Decisions, type Profile } from './decisions';
import type { Sample } from './statistics';
import { findTemplate, templateId } from './templates';

// Decides what becomes of a rule that a model proposed. Whatever this machine can count is counted
// here, and articles that were not sent serve as the check.
export type Intake = { db: DatabaseSync; run: string; p: Profile; view: () => Decisions; samples: Sample[]; drafts: Sample[] };
export type Outcome = 'added' | 'known' | 'refused' | 'failed';
type Item = {
  topic: string;
  statement: string;
  advice: string;
  habit: unknown;
  evidence: { segment: string; verdict: string; document: string }[];
};

const filler = /作者|文章|文中|本文|通常|经常|常常|往往|总是|喜欢|习惯|倾向于?|会|常|的|地|得|了|用|使用|采用|以/gu;
const less = /少|不|避免|没有|无|回避|减|删/u;
function grams(text: string) {
  const s = [...text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(filler, '')];
  return new Set(s.length < 2 ? s : s.slice(1).map((c, i) => s[i] + c));
}
// How much two observations share, from 0 to 1. "多用短句" and "少用短句" are opposites, not duplicates.
export function alike(a: string, b: string) {
  if (less.test(a) !== less.test(b)) return 0;
  const [x, y] = [grams(a), grams(b)];
  if (!x.size || !y.size) return Number(a === b);
  return (2 * [...x].filter((g) => y.has(g)).length) / (x.size + y.size);
}
export const same = 0.8;
export const close = 0.4;

export function admit({ db, run, p, view: read, samples, drafts }: Intake, item: Item): Outcome {
  const view = read();
  const template = typeof item.habit === 'string' ? findTemplate(item.habit) : undefined;
  if (template) {
    const id = templateId(template);
    const own = view.rules.find((r) => r.template === id || r.learned === id || (id === 'openQuestion:high' && r.method === 'question'));
    if (own) return own.status === 'disabled' ? 'refused' : 'known';
    if (rejectedTemplates(db, p).includes(id)) return 'refused';
  }
  const text = template ?? item;
  const twin = view.rules
    .map((r) => ({ r, score: alike(r.statement, text.statement) }))
    .filter((x) => x.score >= same)
    .sort((a, b) => b.score - a.score)[0]?.r;
  if (twin) {
    if (twin.status !== 'disabled') return 'known';
    // A rule the author turned down comes back only with clearly more articles behind it.
    const fresh = new Set(item.evidence.filter((e) => e.verdict === 'support').map((e) => e.document)).size;
    if (template || fresh < twin.counts.support + 3) return 'refused';
  }
  const trait = template && baseline(samples, drafts).find((x) => x.feature.key === template.trait);
  const bound = trait?.feature.flag ? 0.5 : drafts.length >= enough.reference ? (trait?.usual ?? null) : null;
  const rule_id = randomUUID();
  db.prepare("INSERT INTO style_rules VALUES(?,?,'manual')").run(rule_id, p.id);
  const { topic, statement, advice } = text;
  appendRule(db, { rule_id, topic, statement, advice, status: 'candidate' }, 1);
  db.prepare('INSERT INTO extracted_rules VALUES(?,?)').run(rule_id, run);
  if (template && bound !== null) {
    db.prepare('INSERT INTO rule_templates VALUES(?,?,?)').run(rule_id, templateId(template), bound);
    const { counts, held } = judge(db, read().rules.find((r) => r.rule_id === rule_id)!, samples);
    // The articles that were not sent decide, as long as there are any.
    const test = held && held.support + held.counter ? held : counts;
    if (test.support <= test.counter) {
      db.prepare('DELETE FROM style_rules WHERE id=?').run(rule_id);
      return 'failed';
    }
    return 'added';
  }
  for (const e of item.evidence)
    db.prepare('INSERT INTO style_rule_evidence VALUES(?,1,?,?,?)').run(rule_id, e.segment, e.verdict, '模型候选，待作者复核');
  return 'added';
}
// Pairs the author may want to merge. Nothing is merged without being asked.
export function resembling(view: Decisions) {
  const open = view.rules.filter((r) => r.status !== 'disabled');
  return open
    .filter((r) => r.status === 'candidate' && (r.extracted || r.imported))
    .flatMap((r) => {
      const best = open
        .filter((x) => x !== r)
        .map((x) => ({ id: x.rule_id, score: alike(x.statement, r.statement) }))
        .sort((a, b) => b.score - a.score)[0];
      return best && best.score >= close ? [{ rule: r.rule_id, other: best.id }] : [];
    });
}
