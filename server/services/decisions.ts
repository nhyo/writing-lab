import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { choice, ensure, rows, string, type Fields } from './common';
import type { Sample } from './statistics';
import { check, suggest } from './templates';
import { getGenre } from './genres';

// An empty id stands for a draft without a style. It still has genre and global preferences.
export type Profile = { id: string; language: string; name: string };
export const scopes = ['global', 'genre', 'style'] as const;
export type Scope = (typeof scopes)[number];
export const sourceOf = { global: '全局偏好', genre: '体裁偏好', style: '风格偏好' } as const;
type Rule = {
  extracted: number;
  template: string | null;
  bound: number | null;
  rule_id: string;
  method: 'manual' | 'question';
  revision: number;
  statement: string;
  advice: string;
  topic: string;
  status: 'candidate' | 'confirmed' | 'disabled';
  created: string;
};
type Verdict = 'support' | 'counter' | 'unknown';
type Evidence = { segment: string; verdict: Verdict; reason: string };
export type Preference = {
  language: string;
  genre_id: string | null;
  profile_id: string | null;
  scope: Scope;
  target: string;
  label: string;
  topic: string;
  advice: string;
  reason: string;
  revision: number;
  active: number;
  created: string;
};

export function required(value: unknown) {
  const text = string(value);
  ensure(text, '请填写完整内容');
  return text;
}
export function history(db: DatabaseSync, p: Profile) {
  const versions = rows<Rule>(
    db,
    `SELECT v.*,r.method,EXISTS(SELECT 1 FROM extracted_rules e WHERE e.rule_id=r.id) extracted,
      t.template,t.bound FROM style_rules r JOIN style_rule_versions v ON v.rule_id=r.id LEFT JOIN rule_templates t ON t.rule_id=r.id
 WHERE r.profile_id=? ORDER BY v.rowid DESC`,
    p.id,
  );
  const preferences = rows<Preference>(
    db,
    `${preferenceSelect} WHERE f.language=? AND (f.profile_id IS NULL OR f.profile_id=?)
 ORDER BY f.rowid DESC`,
    p.language,
    p.id,
  );
  return { versions, preferences };
}
const preferenceSelect = `SELECT f.*,coalesce(f.genre_id,f.profile_id,'') target,
 CASE WHEN f.genre_id IS NOT NULL THEN 'genre' WHEN f.profile_id IS NOT NULL THEN 'style' ELSE 'global' END scope,
 coalesce(g.name,s.name,'全局中文') label FROM style_preferences f
 LEFT JOIN genres g ON g.id=f.genre_id LEFT JOIN style_profiles s ON s.id=f.profile_id`;

export function latestPreference(db: DatabaseSync, scope: Scope, target: string, topic: string) {
  return db
    .prepare(
      `${preferenceSelect} WHERE f.language='zh-CN' AND f.genre_id IS ? AND f.profile_id IS ? AND f.topic=?
       ORDER BY f.revision DESC LIMIT 1`,
    )
    .get(scope === 'genre' ? target : null, scope === 'style' ? target : null, topic) as
    | Preference
    | undefined;
}
export function savePreference(
  db: DatabaseSync,
  scope: Scope,
  target: string,
  v: { topic: string; advice: string; reason: string; active: boolean },
) {
  const revision = (latestPreference(db, scope, target, v.topic)?.revision ?? 0) + 1;
  db.prepare(
    `INSERT INTO style_preferences(language,genre_id,profile_id,topic,revision,advice,reason,active)
     VALUES('zh-CN',?,?,?,?,?,?,?)`,
  ).run(
    scope === 'genre' ? target : null,
    scope === 'style' ? target : null,
    v.topic,
    revision,
    v.advice,
    v.reason,
    Number(v.active),
  );
  return revision;
}
// References written before scopes existed are [genre name, topic, revision].
export function preferenceByRef(db: DatabaseSync, ref: string) {
  const parts = JSON.parse(ref) as (string | number)[];
  const old = parts.length === 3;
  const [target, topic, revision] = parts.slice(-3);
  let scope = old ? (target ? 'genre' : 'global') : (parts[0] as Scope);
  let id = String(target);
  if (old && target) {
    const genre = db.prepare('SELECT id FROM genres WHERE former=?').get(target);
    const style = db
      .prepare("SELECT id FROM style_profiles WHERE language='zh-CN' AND former=?")
      .get(target);
    // Only the former "待分类" has a profile without a genre.
    if (!genre) scope = 'style';
    id = String((genre ?? style)?.id ?? '');
  }
  return db
    .prepare(
      `${preferenceSelect} WHERE f.language='zh-CN' AND f.genre_id IS ? AND f.profile_id IS ? AND f.topic=? AND f.revision=?`,
    )
    .get(scope === 'genre' ? id : null, scope === 'style' ? id : null, topic, revision) as
    | Preference
    | undefined;
}

export function judge(db: DatabaseSync, rule: Rule, samples: Sample[]) {
  const evidence = rows<Evidence>(
    db,
    'SELECT segment,verdict,reason FROM style_rule_evidence WHERE rule_id=? AND revision=? ORDER BY segment',
    rule.rule_id,
    rule.revision,
  );
  const counts = { support: 0, counter: 0, unknown: 0 };
  const reviews = samples.map((s) => {
    const marks = evidence.filter((e) => s.obs.some((x) => x.segment === e.segment));
    const manual = marks.length > 0;
    const first = s.obs[0];
    if (!manual && rule.method === 'question' && first.ordinal === 0)
      marks.push({
        segment: first.segment,
        verdict: first.question ? 'support' : 'counter',
        reason: first.question ? '首句含问号' : '首句未见问号',
      });
    const auto = !manual && rule.template ? check(rule.template, rule.bound!, s) : null;
    if (auto) {
      counts[auto.verdict]++;
      const { verdict, reason } = auto;
      const shown = auto.lines.map(({ segment }) => ({ segment, verdict, reason: '' }));
      return { id: s.id, title: s.title, version: s.version, verdict, manual, reason, marks: shown };
    }
    const conflict = new Set(marks.map((m) => m.verdict)).size > 1;
    const verdict = conflict ? 'unknown' : (marks[0]?.verdict ?? 'unknown');
    counts[verdict]++;
    const reason = conflict
      ? '同篇标注不一致，待复核'
      : (marks[0]?.reason ?? (rule.method === 'manual' ? '尚未标注' : '首句未获准参与分析'));
    return { id: s.id, title: s.title, version: s.version, verdict, manual, reason, marks };
  });
  return { ...rule, counts, reviews, active: rule.status === 'confirmed' && counts.support > 0 };
}

export function decisions(
  db: DatabaseSync,
  p: Profile,
  samples: Sample[],
  genre: string | null = null,
  override?: { topic: string; advice: string },
) {
  const { versions, preferences } = history(db, p);
  const rules = versions
    .filter((v, i) => versions.findIndex((x) => x.rule_id === v.rule_id) === i)
    .map((v) => judge(db, v, samples));
  const current = preferences.filter(
    (v, i) => preferences.findIndex((x) => x.topic === v.topic && x.scope === v.scope && x.target === v.target) === i,
  );
  const choices = new Map<
    string,
    {
      topic: string;
      advice: string;
      source: string;
      scope?: Scope;
      id: string;
      revision: number;
      over?: string[];
    }
  >();
  // Later calls win. The names of the sources they replace explain the result to the author.
  const put = (v: Omit<Parameters<typeof choices.set>[1], 'over'>) => {
    const last = choices.get(v.topic);
    choices.set(v.topic, last ? { ...v, over: [...(last.over ?? []), last.source] } : v);
  };
  // Last confirmation resolves ties between rules on the same topic.
  for (const r of [...rules].reverse())
    if (r.active)
      put({
        topic: r.topic,
        advice: r.advice,
        source: '归纳',
        id: r.rule_id,
        revision: r.revision,
      });
  for (const [scope, target] of [
    ['global', ''],
    ['genre', genre],
    ['style', p.id],
  ] as const)
    for (const v of current)
      if (v.active && v.scope === scope && v.target === target)
        put({
          topic: v.topic,
          advice: v.advice,
          source: sourceOf[scope],
          scope,
          id: v.target,
          revision: v.revision,
        });
  if (override) put({ ...override, source: '本次', id: '', revision: 0 });
  return { rules, versions, preferences, current, choices: [...choices.values()] };
}
export type Decisions = ReturnType<typeof decisions>;

export function appendRule(
  db: DatabaseSync,
  rule: Pick<Rule, 'rule_id' | 'topic' | 'statement' | 'advice' | 'status'>,
  revision: number,
  copy?: number,
) {
  db.prepare(
    'INSERT INTO style_rule_versions(rule_id,revision,topic,statement,advice,status) VALUES(?,?,?,?,?,?)',
  ).run(rule.rule_id, revision, rule.topic, rule.statement, rule.advice, rule.status);
  if (copy)
    db.prepare(
      `INSERT INTO style_rule_evidence SELECT rule_id,?,segment,verdict,reason
 FROM style_rule_evidence WHERE rule_id=? AND revision=?`,
    ).run(revision, rule.rule_id, copy);
}
// What the current articles suggest, judged the same way as a saved rule. Nothing is stored until the
// author adopts it. A template that already has a rule is not proposed again, even if it was disabled.
export function proposals(db: DatabaseSync, view: Decisions, samples: Sample[], drafts: Sample[]) {
  return suggest(samples, drafts).flatMap((s) => {
    if (view.rules.some((r) => r.template === s.id)) return [];
    // Every style starts with a rule about opening questions, which covers this template.
    const own = s.id === 'openQuestion:high' ? view.rules.find((r) => r.method === 'question') : undefined;
    if (own && own.status !== 'candidate') return [];
    const { counts, reviews } = judge(
      db,
      { ...s, rule_id: '', method: 'manual', extracted: 0, template: s.id, bound: s.limit, revision: 0, status: 'candidate', created: '' },
      samples,
    );
    return [{ ...s, counts, reviews, rule: own?.rule_id ?? null }];
  });
}
export function adopt(db: DatabaseSync, p: Profile, view: Decisions, samples: Sample[], drafts: Sample[], id: string) {
  const found = proposals(db, view, samples, drafts).find((x) => x.id === id && !x.rule);
  ensure(found, '依据已变化，请刷新后重试');
  const rule_id = randomUUID();
  const { topic, statement, advice, limit } = found;
  db.prepare("INSERT INTO style_rules VALUES(?,?,'manual')").run(rule_id, p.id);
  db.prepare('INSERT INTO rule_templates VALUES(?,?,?)').run(rule_id, id, limit);
  appendRule(db, { rule_id, topic, statement, advice, status: 'candidate' }, 1);
}
export function revise(db: DatabaseSync, p: Profile, samples: Sample[], view: Decisions, data: Fields) {
  const action = data.action;
  if (action === 'preference') {
    const scope = choice(data.scope, scopes);
    const target = scope === 'global' ? '' : scope === 'style' ? p.id : getGenre(db, string(data.genre)).id;
    const topic = required(data.topic);
    const old = view.current.find((x) => x.topic === topic && x.scope === scope && x.target === target);
    ensure(typeof data.active === 'boolean' && (data.active || old?.active));
    savePreference(db, scope, target, {
      topic,
      advice: data.active ? required(data.advice) : old!.advice,
      reason: required(data.reason),
      active: data.active,
    });
    return;
  }
  if (action === 'create') {
    const rule_id = randomUUID();
    db.prepare("INSERT INTO style_rules VALUES(?,?,'manual')").run(rule_id, p.id);
    appendRule(
      db,
      {
        rule_id,
        topic: required(data.topic),
        statement: required(data.statement),
        advice: required(data.advice),
        status: 'candidate',
      },
      1,
    );
    return;
  }
  const r = view.rules.find((v) => v.rule_id === data.rule);
  ensure(r, '找不到该风格的规则');
  const next = r.revision + 1;
  if (action === 'edit') {
    const statement = required(data.statement);
    ensure((r.method === 'manual' && !r.template) || statement === r.statement, '自动观察的定义固定，可另建手工归纳');
    appendRule(
      db,
      {
        ...r,
        statement,
        topic: required(data.topic),
        advice: required(data.advice),
        status: 'candidate',
      },
      next,
    );
  } else if (action === 'status') {
    const status = choice(data.status, ['confirmed', 'disabled', 'candidate'] as const);
    ensure(status !== 'confirmed' || r.counts.support > 0, '至少需要一篇支持文章');
    appendRule(db, { ...r, status }, next, r.revision);
  } else {
    ensure(action === 'evidence');
    const s = samples.find((s) => s.obs.some((x) => x.segment === data.segment));
    ensure(s, '请选择本档案中有效的原句');
    const segment = required(data.segment);
    ensure(
      r.method !== 'question' || s.obs.some((o) => o.ordinal === 0 && o.segment === segment),
      '只能核对获准的首句',
    );
    const verdict = choice(data.verdict, ['support', 'counter', 'unknown', 'clear'] as const);
    appendRule(
      db,
      { ...r, status: r.status === 'disabled' ? 'disabled' : 'candidate' },
      next,
      r.revision,
    );
    db.prepare('DELETE FROM style_rule_evidence WHERE rule_id=? AND revision=? AND segment=?').run(
      r.rule_id,
      next,
      segment,
    );
    if (verdict !== 'clear')
      db.prepare('INSERT INTO style_rule_evidence VALUES(?,?,?,?,?)').run(
        r.rule_id,
        next,
        segment,
        verdict,
        required(data.reason),
      );
  }
}
