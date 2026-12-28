import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { choice, digest, ensure, rows, type Fields } from './common';
import { appendRule, judge, required, sourceOf, type Decisions, type Profile } from './decisions';
import { learn, manuscripts, reviewEdits } from './learned';
import { recent } from './votes';
import type { Sample } from './statistics';
import { findTemplate, suggest } from './templates';
import { nearTopic, sameTopic } from './topics';

// The author's decisions about rules: confirm, rewrite, merge, reject, disable and undo.
type Change = [rule: string, before: number, after: number];
type Entry = {
  id: number;
  action: 'confirm' | 'edit' | 'adopt' | 'disable' | 'reopen' | 'merge' | 'reject';
  changes: string;
  template: string | null;
  support: number | null;
  compared: number | null;
  created: string;
};
const entries = (db: DatabaseSync, p: Profile) =>
  rows<Entry>(
    db,
    'SELECT id,action,changes,template,support,compared,created FROM rule_reviews WHERE profile_id=? AND undone=0 ORDER BY id DESC',
    p.id,
  );
// Proposals from edits carry a prefix, because their evidence is counted in manuscripts.
const base = (id: string) => id.replace(/^edit\//u, '');
const changesOf = (e: Entry) => JSON.parse(e.changes) as Change[];
const current = (view: Decisions, id: string) => view.rules.find((r) => r.rule_id === id);

export const rejectedTemplates = (db: DatabaseSync, p: Profile) =>
  entries(db, p).flatMap((e) => (e.action === 'reject' ? [base(e.template!)] : []));

// Only the newest decision can be undone, and only while its rules are as it left them.
export function log(db: DatabaseSync, p: Profile, view: Decisions) {
  return entries(db, p)
    .map((e, i) => {
      const changes = changesOf(e);
      const names = e.template
        ? [findTemplate(base(e.template))?.statement]
        : changes.map(([id]) => current(view, id)?.statement);
      return {
        id: e.id,
        action: e.action,
        created: e.created,
        names: names.filter((x) => x !== undefined),
        undoable: i === 0 && changes.every(([id, , after]) => current(view, id)?.revision === after),
      };
    })
    .filter((e) => e.names.length)
    .slice(0, 10);
}
function record(db: DatabaseSync, p: Profile, action: Entry['action'], changes: Change[], rejected?: Proposal) {
  db.prepare('INSERT INTO rule_reviews(profile_id,action,changes,template,support,compared) VALUES(?,?,?,?,?,?)').run(
    p.id,
    action,
    JSON.stringify(changes),
    rejected?.id ?? null,
    rejected?.counts.support ?? null,
    rejected ? Number(rejected.distinct) : null,
  );
}

// What the current articles suggest, judged the same way as a saved rule. Nothing is stored until the
// author decides. A template that already has a rule is not proposed again, even if it was disabled.
export function proposals(db: DatabaseSync, p: Profile, view: Decisions, samples: Sample[], drafts: Sample[]) {
  const rejected = entries(db, p).filter((e) => e.action === 'reject');
  const taken = (id: string) => view.rules.some((r) => r.template === id || r.learned === id);
  const refused = (id: string) => rejected.find((e) => base(e.template!) === id);
  const list = manuscripts(db, p.id);
  // Changing what the model wrote says more than how the articles look, so edits come first.
  const edits = learn(list).flatMap((id) => {
    if (taken(id)) return [];
    const { counts, reviews } = reviewEdits(list.slice(-recent.size), id);
    const last = refused(id);
    const since = last ? reviews.filter((r, i) => r.verdict === 'support' && list.slice(-recent.size)[i].last > last.created).length : 0;
    if (last && since < recent.need) return [];
    const s = { ...findTemplate(id)!, id: 'edit/' + id, source: 'edit' as const, distinct: true, firm: true, limit: 0 };
    return [{ ...s, counts, reviews, rule: null, again: !!last, seal: digest(JSON.stringify([s, counts, reviews])) }];
  });
  const articles = suggest(samples, drafts).flatMap((x) => {
    const s = { ...x, source: 'article' as const };
    if (taken(s.id) || edits.some((e) => base(e.id) === s.id)) return [];
    // Every style starts with a rule about opening questions, which covers this template.
    const own = s.id === 'openQuestion:high' ? view.rules.find((r) => r.method === 'question') : undefined;
    if (own && own.status !== 'candidate') return [];
    const { counts, reviews } = judge(
      db,
      { ...s, rule_id: '', method: 'manual', extracted: 0, template: s.id, bound: s.limit, learned: null, run: null, revision: 0, status: 'candidate', created: '' },
      samples,
    );
    // A rejected proposal returns only with clearly more evidence than the author has already seen.
    const last = refused(s.id);
    const more =
      last?.template === s.id &&
      ((s.distinct && !last.compared) || (counts.support >= last.support! + 3 && counts.support >= last.support! * 1.5));
    if (last && !more) return [];
    const seal = digest(JSON.stringify([s, counts, reviews]));
    return [{ ...s, counts, reviews, rule: own?.rule_id ?? null, again: more, seal }];
  });
  return [...edits, ...articles];
}
type Proposal = ReturnType<typeof proposals>[number];

// Instructions that would reach the model together with this one although they cover the same thing.
// An identical preference topic is not listed, because preferences already take precedence there.
function overlaps(view: Decisions, p: Profile, topic: string, self?: string) {
  return [
    ...view.rules
      .filter((r) => r.active && r.rule_id !== self && nearTopic(r.topic, topic))
      .map((r) => ({ rule: r.rule_id as string | null, from: '规则', topic: r.topic, advice: r.advice, same: sameTopic(r.topic, topic) })),
    ...view.current
      .filter((v) => v.active && (v.scope !== 'style' || v.target === p.id) && v.topic !== topic && nearTopic(v.topic, topic))
      .map((v) => ({ rule: null, from: `${sourceOf[v.scope]} · ${v.label}`, topic: v.topic, advice: v.advice, same: false })),
  ];
}
export type Overlap = ReturnType<typeof overlaps>[number];

function undo(db: DatabaseSync, p: Profile, view: Decisions, id: unknown) {
  const list = entries(db, p);
  const e = list[0];
  ensure(e && e.id === id, '只能撤销最近一次处理');
  for (const [rule, before, after] of changesOf(e)) {
    const now = current(view, rule);
    ensure(now?.revision === after, '规则之后又有改动，无法撤销');
    if (!before) {
      // Drafts and snapshots keep pointing at the rules they used.
      const used = db
        .prepare('SELECT 1 FROM writing_sources WHERE rule_id=? UNION ALL SELECT 1 FROM snapshot_rules WHERE rule_id=? LIMIT 1')
        .get(rule, rule);
      ensure(!used, '这条规则已用于起草或保存在快照中，请改为停用');
      db.prepare('DELETE FROM style_rules WHERE id=?').run(rule);
      continue;
    }
    const old = view.versions.find((v) => v.rule_id === rule && v.revision === before)!;
    appendRule(db, old, after + 1, before);
    // The restored version has a new number, which earlier decisions must follow to stay undoable.
    for (const x of list.slice(1)) {
      const changes = changesOf(x);
      const c = changes.find(([r, , to]) => r === rule && to === before);
      if (!c) continue;
      c[2] = after + 1;
      db.prepare('UPDATE rule_reviews SET changes=? WHERE id=?').run(JSON.stringify(changes), x.id);
    }
  }
  db.prepare('UPDATE rule_reviews SET undone=1 WHERE id=?').run(e.id);
}

function merge(db: DatabaseSync, p: Profile, view: Decisions, samples: Sample[], data: Fields) {
  const from = current(view, required(data.rule)),
    into = current(view, required(data.into));
  ensure(from && into && from !== into && from.status !== 'disabled' && into.status !== 'disabled', '请选择两条未停用的规则');
  const [a, b] = [from, into].map((r) => {
    const id = r.template ?? r.learned;
    return id ? findTemplate(id) : undefined;
  });
  ensure(!(a && b && a.trait === b.trait && a.direction !== b.direction), '两条规则方向相反，不能合并');
  const marks = rows<{ segment: string; verdict: string; reason: string }>(
    db,
    'SELECT segment,verdict,reason FROM style_rule_evidence WHERE rule_id=? AND revision=?',
    from.rule_id,
    from.revision,
  );
  ensure(!into.learned || !marks.length, '从修改中归纳的规则不能接收文章证据，请反过来合并');
  const next = into.revision + 1;
  appendRule(db, { ...into, topic: required(data.topic), advice: required(data.advice), status: 'candidate' }, next, into.revision);
  // Marks made by the author move along. Where both rules have one for a sentence, the target keeps its own.
  const firsts = samples.flatMap((s) => (s.obs[0]?.ordinal === 0 ? [s.obs[0].segment] : []));
  for (const e of marks)
    if (into.method !== 'question' || firsts.includes(e.segment))
      db.prepare('INSERT OR IGNORE INTO style_rule_evidence VALUES(?,?,?,?,?)').run(into.rule_id, next, e.segment, e.verdict, e.reason);
  appendRule(db, { ...from, status: 'disabled' }, from.revision + 1, from.revision);
  record(db, p, 'merge', [
    [from.rule_id, from.revision, from.revision + 1],
    [into.rule_id, into.revision, next],
  ]);
}

// Returns the overlapping instructions, and changes nothing, when the author still has to choose.
export function decide(
  db: DatabaseSync,
  p: Profile,
  view: Decisions,
  samples: Sample[],
  drafts: () => Sample[],
  data: Fields,
): { near?: Overlap[]; unproven?: { articles: number } } | undefined {
  if (data.action === 'undo') return void undo(db, p, view, data.decision);
  if (data.action === 'merge') return void merge(db, p, view, samples, data);
  const fresh = data.action === 'adopt' || data.action === 'reject';
  const offer = fresh
    ? proposals(db, p, view, samples, drafts()).find((x) => x.id === data.template && x.seal === data.seal)
    : undefined;
  if (fresh) ensure(offer, '依据已变化，请刷新后重试');
  if (data.action === 'reject') return void record(db, p, 'reject', [], offer);
  ensure(!offer?.rule, '请处理已有的对应规则');
  const r = fresh ? undefined : current(view, required(data.rule));
  if (!offer) ensure(r, '找不到该风格的规则');
  const old = (offer ?? r)!;
  const from = r?.revision ?? 0;

  if (data.action === 'status') {
    const status = choice(data.status, ['confirmed', 'disabled', 'candidate'] as const);
    if (status !== 'confirmed') {
      appendRule(db, { ...r!, status }, from + 1, from);
      return void record(db, p, status === 'disabled' ? 'disable' : 'reopen', [[r!.rule_id, from, from + 1]]);
    }
  }
  const rewrite = data.action === 'edit' || data.topic !== undefined;
  const text = {
    topic: rewrite ? required(data.topic) : old.topic,
    advice: rewrite ? required(data.advice) : old.advice,
    statement: data.action === 'edit' ? required(data.statement) : old.statement,
  };
  const kept = text.statement === old.statement;
  if (r) ensure((r.method === 'manual' && !r.template && !r.learned) || kept, '自动观察的定义固定，可另建手工归纳');
  const confirm = data.action === 'status' || data.confirm === true;
  const changes: Change[] = [];
  if (confirm) {
    ensure(kept, '观察描述已改，请先保存为候选并核对证据');
    ensure(old.counts.support > 0, '至少需要一篇支持文章或稿件');
    // The sentences a model quoted always fit its own rule. Only other articles can test it.
    if (r?.held && !r.held.support && data.accept !== true) return { unproven: { articles: samples.length - r.reviews.filter((x) => x.sent).length } };
    const found = overlaps(view, p, text.topic, r?.rule_id);
    const replace = Array.isArray(data.replace) ? data.replace : [];
    ensure(replace.every((id) => found.some((x) => x.rule === id)), '相近的规则已变化，请刷新后重试');
    const open = found.filter((x) => !x.rule || !replace.includes(x.rule));
    // Two rules under one name cannot both apply, so keeping both is not offered for them.
    if (open.length && (data.keep !== true || open.some((x) => x.same))) return { near: open };
    for (const id of replace as string[]) {
      const other = current(view, id)!;
      appendRule(db, { ...other, status: 'disabled' }, other.revision + 1, other.revision);
      changes.push([id, other.revision, other.revision + 1]);
    }
  }
  const status = confirm ? 'confirmed' : 'candidate';
  const rule_id = r?.rule_id ?? randomUUID();
  if (offer) {
    db.prepare("INSERT INTO style_rules VALUES(?,?,'manual')").run(rule_id, p.id);
    if (offer.source === 'edit') db.prepare('INSERT INTO rule_edits VALUES(?,?)').run(rule_id, base(offer.id));
    else db.prepare('INSERT INTO rule_templates VALUES(?,?,?)').run(rule_id, offer.id, offer.limit);
  }
  // A new statement needs new evidence. New advice for the same observation does not.
  appendRule(db, { ...text, rule_id, status }, from + 1, kept ? from : 0);
  changes.unshift([rule_id, from, from + 1]);
  record(db, p, offer ? 'adopt' : data.action === 'edit' ? 'edit' : 'confirm', changes);
}
