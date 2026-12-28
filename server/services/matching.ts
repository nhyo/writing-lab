import { eligible } from './analysis';
import { rows, getDoc, getVersion, type Doc } from './common';
import { decisions } from './decisions';
import { samplesInGenre } from './samples';
import { Documents } from './documents';
import { Materials } from './materials';
import { context } from './style';
import type { Card } from './tasks';

export const purposes = ['draft', 'rules', 'facts'] as const;
export type Purpose = (typeof purposes)[number];
export interface Source {
  key: string;
  kind: 'example' | 'advice' | 'fact' | 'sentence';
  title: string;
  text: string;
  chosen: boolean;
  reason: string;
  document?: string;
  version?: string;
  segment?: string;
  material?: string;
  rule?: string;
  revision?: number;
  preference?: string;
  dependencies?: string[];
  members?: { document: string; version: string; job: string }[];
}

export function rhythm(samples: { metrics: number[] }[]) {
  const mean = (index: number) =>
    (samples.reduce((sum, s) => sum + s.metrics[index], 0) / samples.length).toFixed(1);
  return `节奏参考（历史均值，非硬性要求）　平均句长 ${mean(0)} 单位，短句占比 ${mean(2)}%，平均每段 ${mean(3)} 句，问句占比 ${mean(7)}%。`;
}

// Adjacent Han characters preserve word order without an external tokenizer.
export function terms(text: string) {
  const out: string[] = [];
  for (const [word] of text
    .normalize('NFKC')
    .toLowerCase()
    .matchAll(/\p{Script=Han}+|[a-z0-9]+/gu)) {
    if (/^[a-z0-9]/.test(word)) out.push(word);
    else {
      const chars = [...word];
      for (let i = 1; i < chars.length; i++) out.push(chars[i - 1] + chars[i]);
    }
  }
  return out;
}
export function rank<T>(query: string, values: T[], body: (v: T) => string) {
  // BM25 with Lucene's positive IDF. Fit only on candidates the user can use.
  const wanted = new Set(terms(query)),
    df = new Map<string, number>();
  const k1 = 1.2,
    b = 0.75;
  let total = 0;
  const docs = values.map((value) => {
    const tokens = terms(body(value)),
      freq = new Map<string, number>();
    for (const t of tokens) if (wanted.has(t)) freq.set(t, (freq.get(t) ?? 0) + 1);
    for (const t of freq.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    total += tokens.length;
    return { value, freq, length: tokens.length };
  });
  const mean = total / docs.length || 1;
  return docs
    .map(({ value, freq, length }) => {
      const norm = k1 * (1 - b + (b * length) / mean);
      let score = 0;
      for (const [t, f] of freq) {
        const n = df.get(t)!;
        const idf = Math.log1p((docs.length - n + 0.5) / (n + 0.5));
        score += (idf * (f * (k1 + 1))) / (f + norm);
      }
      return { value, score, matches: [...freq.keys()].sort((a, b) => df.get(a)! - df.get(b)!) };
    })
    .sort((a, b) => b.score - a.score);
}

type Target = Pick<Card, 'topic' | 'outline' | 'facts' | 'genreId' | 'style'>;
export function match(docs: Documents, card: Target, purpose: Purpose) {
  const { db } = docs;
  const sources: Source[] = [],
    warnings: string[] = [];
  const query = [card.topic, card.outline, card.facts].join(' ');
  const ctx = card.style ? context(db, card.style, card.genreId) : null;
  if (purpose === 'facts') {
    const originals = rows<Doc>(
      db,
      "SELECT * FROM documents WHERE area='library' AND language='zh-CN' AND origin='original' AND enabled=1 ORDER BY rowid",
    );
    for (const d of originals) {
      const input = eligible(db, d, 'material');
      if (!input.length) continue;
      const version = getVersion(db, d.current_id);
      for (const s of input)
        sources.push({
          key: s.id,
          kind: 'sentence',
          title: d.title,
          document: d.id,
          version: d.current_id,
          segment: s.id,
          text: version.body.slice(s.start, s.end),
          chosen: false,
          reason: '素材用途',
          revision: version.material_rev,
        });
    }
    return { sources, warnings };
  }
  // A style is the author's own selection and may span genres. Without one, use the same genre.
  const samples = ctx?.current ?? (card.genreId ? samplesInGenre(db, card.genreId) : []);
  if (purpose === 'rules' && !ctx) {
    warnings.push('提取规则需要先选择一个写作风格，用来存放候选规则。');
    return { sources, warnings };
  }
  if (!samples.length)
    warnings.push(
      ctx
        ? `风格「${ctx.p.name}」目前没有可用的中文样本，可在写作风格中添加文章或检查停用与排除。`
        : card.genreId
          ? '没有可用的同体裁中文样本，可继续使用任务要求或补充来源。'
          : '草稿未指定体裁和写作风格，仅使用任务要求、全局偏好与事实。',
    );
  if (purpose === 'rules') {
    for (const s of samples)
      for (const line of s.obs)
        sources.push({
          key: line.segment,
          kind: 'sentence',
          title: s.title,
          document: s.id,
          version: s.version,
          segment: line.segment,
          text: line.text,
          chosen: false,
          reason: '风格用途',
          dependencies: [s.job],
        });
    return { sources, warnings };
  }

  // Without a style the draft still follows confirmed genre and global preferences.
  const view = ctx?.view ?? decisions(db, { id: '', language: 'zh-CN', name: '' }, [], card.genreId);
  for (const c of view.choices) {
    const rule = view.rules.find((r) => r.rule_id === c.id && c.source === '归纳');
    // Rules about rare wording have no sentence to point at, and those learned from edits no article.
    const deps = rule && !rule.learned ? rule.reviews.filter((x) => x.verdict === 'support') : [];
    const shown = deps.find((x) => x.marks.length) ?? deps[0];
    sources.push({
      key: 'advice/' + JSON.stringify([c.topic, c.id, c.revision]),
      kind: 'advice',
      title: c.topic,
      text: c.topic + ' · ' + c.advice,
      chosen: true,
      reason:
        c.source + ' · 第 ' + c.revision + ' 版' + (c.over ? ' · 优先于' + [...new Set(c.over)].join('、') : ''),
      rule: rule?.rule_id,
      revision: c.revision,
      preference: rule ? undefined : JSON.stringify([c.scope, c.id, c.topic, c.revision]),
      dependencies: rule ? samples.map((s) => s.job) : [],
      document: shown?.id,
      version: shown?.version,
      segment: shown?.marks[0]?.segment,
    });
  }
  if (samples.length >= 2)
    sources.push({
      key: 'statistics',
      kind: 'advice',
      title: '行文节奏',
      text: rhythm(samples),
      chosen: false,
      reason: `按 ${samples.length} 篇文章等权计算，覆盖${[...new Set(samples.map((s) => s.genreName || '未分类'))].join('、')}，仅发送统计`,
      members: samples.map((s) => ({ document: s.id, version: s.version, job: s.job })),
    });
  const examples = samples.map((s) => ({ s, line: rank(query, s.obs, (o) => o.text)[0].value }));
  // Sentences from other genres leave this computer only when the author ticks them.
  const near = (s: { genre: string | null }) => !!card.genreId && s.genre === card.genreId;
  const ordered = rank(query, examples, (v) => v.s.title + ' ' + v.line.text).sort(
    (a, b) => Number(near(b.value.s)) - Number(near(a.value.s)),
  );
  if (ctx && samples.length && !samples.some(near))
    warnings.push(
      card.genreId
        ? '该风格没有同体裁的样本。其他体裁的范例默认不选，可核对后手动勾选。'
        : '草稿未指定体裁，范例默认不选，可核对后手动勾选。',
    );
  for (const [
    i,
    {
      value: { s, line },
      matches,
    },
  ] of ordered.entries()) {
    sources.push({
      key: line.segment,
      kind: 'example',
      title: s.title,
      text: line.text,
      chosen: i < 3 && near(s),
      reason:
        (near(s) ? '同体裁' : (s.genreName || '未分类') + ' · 需手动勾选') +
        ' · 仅参考写法' + (matches.length ? ' · ' + matches.slice(0, 4).join('、') : ''),
      document: s.id,
      version: s.version,
      segment: line.segment,
      dependencies: [s.job],
    });
  }

  const all = new Materials(docs).list();
  const matches = rank(
    query,
    all.filter((m) => m.available),
    (m) => m.title + ' ' + m.statement,
  );
  const hits = matches.filter((m) => m.score > 0);
  const ambiguous = hits.length > 1 && hits[1].score >= hits[0].score * 0.9;
  if (ambiguous) warnings.push('多条事实匹配程度相近，请核对项目与归属后手选，未选项将留空。');
  if (all.some((m) => m.verification === 'conflict'))
    warnings.push('存在标为冲突的素材，已排除。请先在个人素材中复核。');
  for (const [i, { value: m, score, matches: tokens }] of matches.entries()) {
    const refs = m.refs.filter((r) => r.active);
    const ref = refs[0];
    sources.push({
      key: m.id,
      kind: 'fact',
      title: m.title,
      material: m.id,
      text: [m.owner, m.event_date, m.statement].filter(Boolean).join(' · '),
      chosen: !ambiguous && i < 4 && score > 0,
      reason: tokens.length ? '命中 ' + tokens.slice(0, 5).join('、') : '已核实，按需选择',
      document: ref.document_id ?? undefined,
      version: ref.version_id ?? undefined,
      segment: ref.segment_id ?? undefined,
      dependencies: refs.map(
        (r) =>
          r.id +
          ':' +
          (r.document_id ? getVersion(db, getDoc(db, r.document_id).current_id).material_rev : 'self'),
      ),
    });
  }
  return { sources, warnings };
}
