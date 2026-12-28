import type { DatabaseSync } from 'node:sqlite';
import { digest, ensure, rows, type Fields } from './common';
import { draftLocks } from './draft-locks';
import { memberStates } from './profiles';
import { index, locked, protect, whole, type Protection } from './protect';
import { median } from './ranks';
import { resources, type Loaded, type Resources } from './resources';
import { samplesFor, samplesInGenre } from './samples';
import { lab, type Sample } from './statistics';
import { tokenize } from './tokens';
import type { Task } from './tasks';

export type Suggestion = { at: number; before: string; after: string; reason: string };
type Draft = Task & { body: string; edit: number };
const limit = 100000;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const either = (list: string[]) => [...list].sort((a, b) => b.length - a.length).map(escape).join('|');

// Every position that was looked at ends up in exactly one group, so an empty result explains itself.
const groups = {
  conform: ['已符合你的习惯', '写法与参考文章一致，无需修改。'],
  mixed: ['参考文章写法不一', '参考文章里两种写法都常见，看不出偏好。'],
  few: ['参考文章用例不足', '至少要有 2 篇参考文章明显偏向同一种写法，才会给出建议。'],
  protected: ['受保护，不改动', '位于引文、代码、链接等保护范围，或你锁定的文字内。'],
  risk: ['长句，没有把握断开', '句子明显偏长，但自动断句可能改变意思，请自己判断。'],
  plain: ['没有可检查的写法', '这些句子里没有当前能检查的句首连接词、句内标点或长句。'],
} as const;
type Group = keyof typeof groups;
type Found = { at: number; end: number; note: string };

type Preference = { form?: string; state: 'form' | 'mixed' | 'few'; note: string; used: number };
// One vote per article, so one long article cannot decide on its own.
function preference(articles: Map<string, number>[], forms: string[]): Preference {
  const votes = new Map<string, number>();
  let used = 0;
  for (const counts of articles) {
    const ranked = forms.map((form) => ({ form, n: counts.get(form) ?? 0 })).sort((a, b) => b.n - a.n);
    if (!ranked[0].n) continue;
    used++;
    if (ranked[0].n > ranked[1].n) votes.set(ranked[0].form, (votes.get(ranked[0].form) ?? 0) + 1);
  }
  for (const [form, n] of votes)
    if (n >= 2 && n * 3 >= used * 2)
      return { form, state: 'form', used, note: `${n}/${used} 篇有相关用例的文章偏好「${form}」` };
  return used < 2
    ? { state: 'few', used, note: used ? '只有 1 篇参考文章用过' : '参考文章中没有相关用例' }
    : { state: 'mixed', used, note: `${used} 篇参考文章用过，没有一种写法占到三分之二` };
}

function patterns(data: Partial<Resources>) {
  const heads = data.connectives?.groups.flat();
  const marks = data.punctuation?.pairs.flat();
  return {
    opening: heads && new RegExp(`^(${either(heads)})([，,]?)(?=\\p{Script=Han})`, 'u'),
    marks: marks && new RegExp(`(?<=\\p{Script=Han})(?:${either(marks)})(?=\\p{Script=Han}|$)`, 'gu'),
    repeated:
      data.punctuation && new RegExp(`(${either(data.punctuation.repeated)})(?<!\\1\\1)\\1(?!\\1)`, 'gu'),
  };
}
type Patterns = ReturnType<typeof patterns>;

// ICU agrees that the opening is a word of its own, so 所以然 is not read as 所以.
function openingOf(text: string, p: Patterns, data: Partial<Resources>) {
  const head = p.opening?.exec(text);
  if (!head) return '';
  if (data.lexicon && !tokenize(text.slice(0, 24), data.lexicon).some((t) => t.end === head[1].length)) return '';
  return head[0];
}

function observe(s: Sample, p: Patterns, data: Partial<Resources>) {
  const counts = new Map<string, number>();
  const add = (v: string) => counts.set(v, (counts.get(v) ?? 0) + 1);
  for (const { text } of s.obs) {
    const { hit } = protect(text, data.protection!);
    const head = openingOf(text, p, data);
    if (head && !hit(0, head.length)) add(head);
    for (const m of p.marks ? text.matchAll(p.marks) : []) if (!hit(m.index, m.index + m[0].length)) add(m[0]);
  }
  return counts;
}

// At most one break, near the middle, in front of an explicit subject or connective.
function splitPoint(text: string, grammar: Resources['grammar'], usable: (at: number) => boolean) {
  if (/[：:（）()【】]/u.test(text)) return { at: -1, why: '含冒号或括号，断开后关系可能不清' };
  const pair = grammar.paired.find((w) => text.includes(w));
  if (pair) return { at: -1, why: `含「${pair}」，前后分句互相关联` };
  if ((text.match(/[；;]/gu)?.length ?? 0) > 1) return { at: -1, why: '含多个分号，属于并列结构' };
  let best = -1;
  for (const hit of text.matchAll(new RegExp(`[，,；;](?=${either(grammar.before)})`, 'gu'))) {
    const i = hit.index;
    if (i < 8 || text.length - i < 10 || !/\p{Script=Han}/u.test(text[i - 1]) || !usable(i)) continue;
    if (Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2)) best = i;
  }
  return { at: best, why: best < 0 ? '没有找到有明确主语或连接词的断句位置' : '' };
}

function references(db: DatabaseSync, card: Task['card']) {
  if (!card.style && !card.genreId)
    return { scope: '', samples: [] as Sample[], excluded: [], why: '还没有选择写作风格或体裁，只做通用检查。' };
  const samples = card.style ? samplesFor(db, card.style) : samplesInGenre(db, card.genreId!);
  const scope = card.style ? `风格「${card.styleName}」` : `体裁「${card.genre}」`;
  const ready = new Set(samples.map((s) => s.id));
  const excluded = card.style
    ? memberStates(db, card.style).filter((m) => !ready.has(m.id)).map((m) => ({ id: m.id, title: m.title, state: m.state || '没有可用的分析结果' }))
    : rows<{ id: string; title: string; enabled: number; language: string; origin: string }>(
        db,
        "SELECT id,title,enabled,language,origin FROM documents WHERE genre_id=? AND area='library' ORDER BY title,id",
        card.genreId!,
      )
        .filter((d) => !ready.has(d.id))
        .map((d) => ({
          id: d.id,
          title: d.title,
          state: !d.enabled ? '文章已禁用' : d.language !== 'zh-CN' ? '语言不是中文' : d.origin !== 'original' ? '来源不是本人原稿' : '尚未完成分析，或已排除风格用途',
        }));
  const why = samples.length >= 2 ? '' : `${scope}只有 ${samples.length} 篇可用文章，至少需要 2 篇才能判断个人偏好，这次只做通用检查。`;
  return { scope, samples, excluded, why };
}

export function replacements(db: DatabaseSync, draft: Draft, data: Fields, loaded: Loaded = resources()) {
  const { body, card } = draft;
  ensure(data.edit === draft.edit, '正文已变化，请刷新后再预览');
  ensure(body.trim(), '请先写一些正文');
  ensure(body.length <= limit, '风格替换暂支持 10 万字符以内的草稿');
  const locks = draftLocks(db, draft.id);
  return data.find !== undefined
    ? literal(body, data, locks.map((l) => l.text))
    : analyse(db, body, card, locks, loaded);
}

// The author names the exact text here, so quotations and code are included. Locked text is not.
function literal(body: string, data: Fields, locks: string[]) {
  const before = data.find,
    after = data.replacement;
  ensure(
    typeof before === 'string' &&
      before.trim() &&
      typeof after === 'string' &&
      before !== after &&
      before.length <= 200 &&
      after.length <= 200 &&
      !/[\r\n\0]/u.test(before + after),
    '请输入不同的查找内容与替换内容，均限 200 字符',
  );
  // Restart beyond the newly inserted text, even if it contains the search term.
  const start = data.start ?? 0;
  ensure(typeof start === 'number' && Number.isInteger(start) && start >= 0 && start <= body.length);
  const hit = index(locked(body, locks));
  const patches: Suggestion[] = [];
  let skipped = 0;
  for (let at = body.indexOf(before, start); at >= 0; at = body.indexOf(before, at + before.length)) {
    if (hit(at, at + before.length)) {
      skipped++;
      continue;
    }
    ensure(patches.length < 2000, '匹配超过 2000 处，请缩小查找范围');
    patches.push({ at, before, after, reason: '按原文精确匹配，包含引文和代码' });
  }
  return {
    patches,
    report: null,
    scopeKey: digest(JSON.stringify([before, after, start, locks])),
    summary: '自定义替换 · 全文精确匹配' + (skipped ? ` · ${skipped} 处在锁定文字内，已跳过` : ''),
  };
}

function analyse(db: DatabaseSync, body: string, card: Task['card'], locks: ReturnType<typeof draftLocks>, loaded: Loaded) {
  const { data: rules, state } = loaded;
  const broken = state.filter((r) => !r.ok);
  // Without the protection rules nothing can be told apart from quotations, so nothing is changed.
  ensure(rules.protection, `保护规则无法使用（${broken.find((r) => r.name === 'protection')?.problem}），已停用风格替换。正文未改动。`);
  const { labels } = rules.protection;
  const guard: Protection = protect(body, rules.protection, locks.map((l) => l.text));
  const { scope, samples, excluded, why } = references(db, card);
  const personal = !why;
  const p = patterns(rules);

  const preferences = new Map<string, Preference>();
  if (personal) {
    const articles = samples.map((s) => observe(s, p, rules));
    for (const forms of [
      ...(rules.punctuation?.pairs ?? []),
      ...(rules.connectives?.groups ?? []).map((g) => g.flatMap((w) => [w, w + '，', w + ','])),
    ]) {
      const best = preference(articles, forms);
      for (const form of forms) preferences.set(form, best);
    }
  }
  const typical = personal ? median(samples.map((s) => s.obs.reduce((sum, o) => sum + o.length, 0) / s.obs.length)) : 0;
  const config = rules.genres && (Object.hasOwn(rules.genres.genres, card.genre) ? rules.genres.genres[card.genre] : rules.genres.default);
  const general = new Map(rules.punctuation?.general);

  const patches: Suggestion[] = [];
  const found = Object.fromEntries(Object.keys(groups).map((k) => [k, []])) as unknown as Record<Group, Found[]>;
  const note = (group: Group, at: number, end: number, text: string) => found[group].push({ at, end, note: text });
  const shielded = (at: number, end: number) => {
    const span = guard.hit(at, end);
    if (span) note('protected', at, end, labels[span.kind]);
    return !!span;
  };
  let positions = 0;
  const check = (at: number, before: string, kind: string) => {
    positions++;
    if (shielded(at, at + before.length)) return;
    const best = preferences.get(before);
    const standard = general.get(before);
    if (best?.form && best.form !== before) patches.push({ at, before, after: best.form, reason: `${kind} · ${best.note}` });
    else if (best?.form) note('conform', at, at + before.length, best.note);
    // A general rule never overrides what the author's own articles show, even when that is mixed.
    else if (standard && best?.state !== 'mixed') patches.push({ at, before, after: standard, reason: `通用格式 · 中文之间用「${standard}」` });
    else note(best?.state === 'mixed' ? 'mixed' : 'few', at, at + before.length, best?.note ?? '没有可用的参考文章');
  };

  const { sentences, lines } = lab.parse(body);
  let covered = 0,
    inside = 0;
  for (const s of sentences) {
    const end = s.start + s.text.length;
    const before = positions;
    const span = guard.hit(s.start, end);
    const complete = guard.spans.some((x) => x.start <= s.start && x.end >= end);
    if (complete) inside++;
    const prefix = openingOf(s.text, p, rules);
    if (prefix) check(s.start, prefix, '句首用词与停顿');
    let split = -1;
    if (config?.split && rules.grammar && personal && s.words.length >= Math.max(config.split.min, typical * config.split.ratio) && !complete) {
      positions++;
      const size = `本句 ${s.words.length} 单位，参考文章典型句长 ${Math.round(typical)} 单位`;
      const point = splitPoint(s.text, rules.grammar, (i) => i >= prefix.length && !guard.hit(s.start + i, s.start + i + 1));
      split = point.at;
      if (split < 0) note('risk', s.start, end, `${point.why}。${size}`);
      else patches.push({ at: s.start + split, before: s.text[split], after: '。', reason: `长句分句 · ${size}` });
    }
    for (const m of p.marks ? s.text.matchAll(p.marks) : [])
      if (m.index >= prefix.length && m.index !== split) check(s.start + m.index, m[0], '标点形式');
    if (positions > before) covered++;
    else if (complete) note('protected', s.start, end, labels[span!.kind]);
    else note('plain', s.start, end, '');
  }
  for (const m of p.repeated ? body.matchAll(p.repeated) : []) {
    positions++;
    if (!shielded(m.index, m.index + m[0].length))
      patches.push({ at: m.index, before: m[0], after: m[1], reason: '通用格式 · 标点重复' });
  }

  patches.sort((a, b) => a.at - b.at);
  let end = 0;
  for (const s of patches) {
    // The last check before anything is offered, whatever produced the suggestion.
    ensure(
      s.at >= end && !guard.hit(s.at, s.at + s.before.length) && whole(body, s.at) && whole(body, s.at + s.before.length),
      '建议与保护范围冲突，已停止。正文未改动。',
    );
    end = s.at + s.before.length;
  }

  const excerpt = (at: number, to: number) => body.slice(at, Math.min(to, at + 60)).replace(/\s+/gu, ' ');
  const lineAt = lineIndex(body);
  // A lone comma says nothing, so short spots come with the words around them.
  const near = (from: number, to: number) => {
    let [a, b] = [Math.max(0, from), Math.min(body.length, to)];
    while (a < b && !whole(body, a)) a++;
    while (b > a && !whole(body, b)) b--;
    return body.slice(a, b);
  };
  const place = (x: { at: number; end: number }) => ({
    at: x.at,
    end: x.end,
    line: lineAt(x.at),
    text: excerpt(x.at, x.end),
    ...(x.end - x.at < 6
      ? { pre: near(x.at - 8, x.at).split('\n').at(-1), post: near(x.end, x.end + 8).split('\n')[0] }
      : {}),
  });
  const outer: Protection['spans'] = [];
  for (const s of guard.spans) if (!outer.length || s.end > outer.at(-1)!.end) outer.push(s);
  const report = {
    scope,
    why,
    typical: Math.round(typical),
    samples: samples.map(({ id, title }) => ({ id, title })),
    excluded,
    resources: state.map(({ name, label, ok, version, source, license, problem }) => ({ name, label, ok, version, source, license, problem })),
    counts: { chars: body.length, paragraphs: lines.length, sentences: sentences.length, covered, inside, positions, applicable: patches.length },
    groups: (Object.keys(groups) as Group[]).map((key) => ({
      key,
      label: groups[key][0],
      note: groups[key][1],
      total: found[key].length,
      // Long drafts can have thousands. The total stays exact.
      items: found[key].slice(0, 100).map((x) => ({ ...place(x), note: x.note })),
    })),
    protections: Object.entries(labels).flatMap(([kind, label]) => {
      const list = outer.filter((s) => s.kind === kind);
      return list.length ? [{ kind, label, total: list.length, items: list.slice(0, 50).map((s) => place({ at: s.start, end: s.end })) }] : [];
    }),
    unclosed: guard.unclosed.map((u) => ({ ...place({ at: u.at, end: u.at + u.text.length }), mark: u.text, note: u.reason })),
    locks: locks.map((l) => ({ ...l, total: guard.spans.filter((s) => s.kind === 'lock' && body.startsWith(l.text, s.start) && s.end - s.start === l.text.length).length })),
  };
  return {
    patches,
    report,
    scopeKey: digest(JSON.stringify([samples.map((s) => [s.id, s.job, s.version]), loaded.key, locks.map((l) => l.text)])),
    summary: personal ? `${scope} · ${samples.length} 篇参考文章 · 典型句长 ${Math.round(typical)} 单位` : why,
  };
}

function lineIndex(body: string) {
  const starts = [0];
  for (let i = body.indexOf('\n'); i >= 0; i = body.indexOf('\n', i + 1)) starts.push(i + 1);
  return (at: number) => {
    let lo = 0,
      hi = starts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  };
}
