import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { choice, ensure, rows, string, type Fields } from './common';
import type { Sample } from './statistics';

export type Profile = { id: string; language: string; genre: string };
type Rule = {
  extracted: number;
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
type Preference = {
  language: string;
  genre: string;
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
    `SELECT v.*,r.method,EXISTS(SELECT 1 FROM extracted_rules e WHERE e.rule_id=r.id) extracted FROM style_rules r JOIN style_rule_versions v ON v.rule_id=r.id
 WHERE r.profile_id=? ORDER BY v.rowid DESC`,
    p.id,
  );
  const preferences = rows<Preference>(
    db,
    `SELECT * FROM style_preferences WHERE language=? AND (genre='' OR genre=?)
 ORDER BY rowid DESC`,
    p.language,
    p.genre,
  );
  return { versions, preferences };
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
  override?: { topic: string; advice: string },
) {
  const { versions, preferences } = history(db, p);
  const rules = versions
    .filter((v, i) => versions.findIndex((x) => x.rule_id === v.rule_id) === i)
    .map((v) => judge(db, v, samples));
  const current = preferences.filter(
    (v, i) => preferences.findIndex((x) => x.topic === v.topic && x.genre === v.genre) === i,
  );
  const choices = new Map<
    string,
    { topic: string; advice: string; source: string; id: string; revision: number }
  >();
  // Last confirmation resolves ties between rules on the same topic.
  for (const r of [...rules].reverse())
    if (r.active)
      choices.set(r.topic, {
        topic: r.topic,
        advice: r.advice,
        source: '归纳',
        id: r.rule_id,
        revision: r.revision,
      });
  for (const scope of ['', p.genre])
    for (const v of current)
      if (v.active && v.genre === scope)
        choices.set(v.topic, {
          topic: v.topic,
          advice: v.advice,
          source: scope ? '体裁偏好' : '全局偏好',
          id: scope,
          revision: v.revision,
        });
  if (override) choices.set(override.topic, { ...override, source: '本次', id: '', revision: 0 });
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
export function revise(db: DatabaseSync, p: Profile, samples: Sample[], view: Decisions, data: Fields) {
  const action = data.action;
  if (action === 'preference') {
    const genre = choice(data.scope, ['global', 'genre'] as const) === 'global' ? '' : p.genre;
    const topic = required(data.topic);
    const old = view.current.find((x) => x.topic === topic && x.genre === genre);
    ensure(typeof data.active === 'boolean' && (data.active || old?.active));
    db.prepare(
      `INSERT INTO style_preferences(language,genre,topic,revision,advice,reason,active) VALUES(?,?,?,?,?,?,?)`,
    ).run(
      p.language,
      genre,
      topic,
      (old?.revision ?? 0) + 1,
      data.active ? required(data.advice) : old!.advice,
      required(data.reason),
      Number(data.active),
    );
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
  ensure(r, '找不到该体裁的规则');
  const next = r.revision + 1;
  if (action === 'edit') {
    const statement = required(data.statement);
    ensure(r.method === 'manual' || statement === r.statement, '自动观察的定义固定，可另建手工归纳');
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
