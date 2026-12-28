import { root } from '../db/connection';
import type { Segment } from './common';

export interface Sentence {
  start: number;
  text: string;
  words: string[];
  para: number;
  id: number;
}
export const lab: {
  parse(body: string): { sentences: Sentence[]; lines: Sentence[][]; count: number; lang: string };
  profile(sentences: Sentence[], lang: string): number[] | null;
  features: [string, string, number, number][];
  markers: RegExp[];
} = require(root + '/web/engine.js');

export const definition = 'zh-1';
// Deterministic surface matches, with longer alternatives first.
const functionWords =
  /为了|对于|关于|通过|以及|或者|的|地|得|了|着|过|在|把|被|与|和|从|对|向|为|也|就|都|还|才|又|仅/gu;
const particles = /吗|呢|吧|啊|呀|嘛|啦|哇|呗|哦/gu;
export function measure(body: string, input: Segment[]) {
  if (!input.length || body.length > 100000) return;
  const parsed = lab.parse(body);
  if (parsed.count > 6000) return;
  // Saved segment ordinals alone are unsafe across ICU revisions.
  const selected = input.map((s) => parsed.sentences[s.ordinal]);
  if (
    selected.some((s, i) => !s || s.start !== input[i].start || s.start + s.text.length !== input[i].end)
  )
    return;
  const metrics = lab.profile(selected, 'zh');
  if (!metrics) return;
  const observations = selected.map((s, i) => ({
    segment: input[i].id,
    ordinal: s.id,
    para: s.para,
    length: s.words.length,
    markers: lab.markers.map((re) => s.text.match(re)?.length ?? 0),
    question: /[?？]/u.test(s.text),
    terms: [functionWords, lab.markers[2], particles].map((re) => s.text.match(re) ?? []),
    punctuation: s.text.match(/\p{P}/gu) ?? [],
  }));
  return { metrics, observations };
}
export type Observation = NonNullable<ReturnType<typeof measure>>['observations'][number];

export function distribution(obs: Observation[]) {
  const lengths = obs.map((o) => o.length);
  const paragraphs = new Map<number, number>();
  for (const s of obs) paragraphs.set(s.para, (paragraphs.get(s.para) ?? 0) + s.length);
  return { lengths, paragraphs: [...paragraphs.values()], units: lengths.reduce((a, b) => a + b, 0) };
}

export type Sample = {
  id: string;
  version: string;
  job: string;
  title: string;
  genre: string | null;
  genreName: string;
  metrics: number[];
  // Whether the last sentence of the article itself is among `obs`.
  closes: boolean;
  obs: (Observation & { text: string })[];
};

// Count overlapping spans within one continuous Han run. Each article
// contributes at most one vote for inclusion in the candidate list.
function phrases(samples: Sample[]) {
  const votes = new Map<string, number>();
  if (samples.length < 2) return [];
  for (const sample of samples) {
    const seen = new Set<string>();
    for (const s of sample.obs)
      for (const [run] of s.text.matchAll(/\p{Script=Han}{4,}/gu)) {
        const chars = [...run];
        for (let i = 0; i < chars.length; i++)
          for (let n = 4; n <= 8 && i + n <= chars.length; n++) seen.add(chars.slice(i, i + n).join(''));
      }
    for (const phrase of seen) votes.set(phrase, (votes.get(phrase) ?? 0) + 1);
  }
  const kept: string[] = [];
  const ordered = [...votes.keys()]
    .filter((x) => votes.get(x)! >= 2)
    .sort(
      (a, b) =>
        votes.get(b)! - votes.get(a)! || [...b].length - [...a].length || a.localeCompare(b, 'zh'),
    );
  for (const phrase of ordered) {
    if (!kept.some((x) => x.includes(phrase) && votes.get(x) === votes.get(phrase))) kept.push(phrase);
    if (kept.length === 12) break;
  }
  return kept;
}
function occurrences(text: string, phrase: string) {
  let n = 0;
  for (let i = text.indexOf(phrase); i !== -1; i = text.indexOf(phrase, i + 1)) n++;
  return n;
}
export function describe(samples: Sample[], focus = '') {
  const facts = samples.map((s) => ({ ...s, ...distribution(s.obs) }));
  const sources: {
    id: string;
    title: string;
    version: string;
    value: number;
    top: number;
    bottom: number;
    lines: { segment: string; text: string; length: number; para: number; hits: number }[];
  }[] = [];
  type Fact = (typeof facts)[number];
  type Line = Fact['obs'][number];
  const metrics: {
    group: string;
    name: string;
    unit: string;
    value: number | null;
    key: string;
    coverage: number;
    total: number;
  }[] = [];
  function add(
    group: string,
    name: string,
    unit: string,
    hits: (o: Line, f: Fact, i: number) => number,
    denominator: (f: Fact) => number,
    scale = 1,
    base = -1,
  ) {
    const key = group + '/' + name;
    let sum = 0,
      coverage = 0,
      total = 0;
    for (const f of facts) {
      const counts = f.obs.map((o, i) => hits(o, f, i));
      const top = counts.reduce((a, b) => a + b, 0),
        bottom = denominator(f);
      const value = base >= 0 ? f.metrics[base] : (scale * top) / bottom;
      if (top > 0) coverage++;
      sum += value;
      total += top;
      if (key === focus)
        sources.push({
          id: f.id,
          version: f.version,
          title: f.title,
          top,
          bottom,
          value,
          lines: f.obs.map(({ segment, text, length, para }, i) => ({
            segment,
            text,
            length,
            para,
            hits: counts[i],
          })),
        });
    }
    metrics.push({
      key,
      group,
      name,
      unit,
      coverage,
      total,
      value: facts.length ? sum / facts.length : null,
    });
  }
  const bySentence = (f: Fact) => f.obs.length,
    byPara = (f: Fact) => f.paragraphs.length,
    byUnit = (f: Fact) => f.units;
  const baseline: ((o: Line, f: Fact) => number)[] = [
    (o) => o.length,
    (o, f) => (o.length - f.metrics[0]) ** 2,
    (o) => Number(o.length <= 15),
    () => 1,
    (o) => o.markers[0],
    (o) => o.markers[1],
    (o) => o.markers[2],
    (o) => Number(o.question),
  ];
  lab.features.forEach(([name, unit], i) =>
    add(
      '基础',
      name,
      unit,
      baseline[i],
      [bySentence, bySentence, bySentence, byPara, byUnit, byUnit, byUnit, bySentence][i],
      1,
      i,
    ),
  );
  add('基础', '平均段长', '单位 / 段', (o) => o.length, byPara);
  for (const [name, lo, hi] of [
    ['1–15', 1, 15],
    ['16–30', 16, 30],
    ['31+', 31, Infinity],
  ] as const)
    add('句长', name, '%', (o) => Number(o.length >= lo && o.length <= hi), bySentence, 100);
  const sizes = new Map<Fact, Map<number, number>>();
  for (const f of facts) {
    const lengths = new Map<number, number>();
    for (const s of f.obs) lengths.set(s.para, (lengths.get(s.para) ?? 0) + s.length);
    sizes.set(f, lengths);
  }
  for (const [name, lo, hi] of [
    ['1–50', 1, 50],
    ['51–100', 51, 100],
    ['101+', 101, Infinity],
  ] as const)
    add(
      '段长',
      name,
      '%',
      (o, f, i) => {
        const n = sizes.get(f)!.get(o.para)!;
        return Number(f.obs[i - 1]?.para !== o.para && n >= lo && n <= hi);
      },
      byPara,
      100,
    );
  for (const [i, group] of ['标点', '功能词', '连接词', '语气词'].entries()) {
    const tokens = (o: Line) => (i ? o.terms[i - 1] : o.punctuation);
    const words = new Set(facts.flatMap((f) => f.obs.flatMap(tokens)));
    for (const term of [...words].sort())
      add(group, term, '次 / 100 单位', (o) => tokens(o).filter((x) => x === term).length, byUnit, 100);
  }
  for (const phrase of phrases(samples))
    add('重复表达', phrase, '次 / 100 单位', (o) => occurrences(o.text, phrase), byUnit, 100);
  return { metrics, sources };
}
