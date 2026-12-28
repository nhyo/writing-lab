import type { DatabaseSync } from 'node:sqlite';
import { digest, ensure, type Fields } from './common';
import { samplesFor, samplesInGenre } from './samples';
import { lab, type Sample } from './statistics';
import { median } from './ranks';
import type { Task } from './tasks';

// Count whole sentence openings, including the pause. Do not substitute words
// inside clauses (e.g. 不过 can also mean "merely").
const groups = [['但是', '然而'], ['因此', '所以'], ['与此同时'], ['此外']];
const opening = /^(但是|然而|所以|因此|与此同时|此外)([，,]?)(?=\p{Script=Han})/u;
const punctuation = [
  ['，', ','],
  ['：', ':'],
  ['；', ';'],
  ['！', '!'],
  ['？', '?'],
  ['……', '...'],
  ['——', '—'],
];
const marks = /(?<=\p{Script=Han})([，,：:；;！？!?]|……|\.{3}|——|—)(?=\p{Script=Han}|$)/gu;
const protectedText = /["“”「」『』‘’《》\x60]|https?:\/\/|www\.|[<>]|^\s*(?:#|~{3})/u;
type Suggestion = { at: number; before: string; after: string; reason: string };

// One vote per article. A repeated phrase in one long article cannot by itself
// determine the preference. Ties and weak preferences produce no replacement.
function preference(articles: Map<string, number>[], forms: string[]) {
  const votes = new Map<string, number>();
  let total = 0;
  for (const counts of articles) {
    const ranked = forms
      .map((form) => ({ form, n: counts.get(form) ?? 0 }))
      .sort((a, b) => b.n - a.n);
    if (!ranked[0].n) continue;
    total++;
    if (ranked[0].n > ranked[1].n) {
      const { form } = ranked[0];
      votes.set(form, (votes.get(form) ?? 0) + 1);
    }
  }
  for (const [form, n] of votes)
    if (n >= 2 && n * 3 >= total * 2)
      return { form, evidence: n + '/' + total + ' 篇有相关用例的文章偏好这种写法' };
}

function observe(s: Sample) {
  const counts = new Map<string, number>();
  const add = (v: string) => counts.set(v, (counts.get(v) ?? 0) + 1);
  for (const { text } of s.obs) {
    if (protectedText.test(text)) continue;
    const head = opening.exec(text);
    if (head) add(head[0]);
    for (const hit of text.matchAll(marks)) add(hit[0]);
  }
  return counts;
}

function splitPoint(text: string, length: number, typical: number) {
  if (
    length < Math.max(28, typical * 1.5) ||
    /[：:（）()【】]|一方面|另一方面|其一|其二|首先|其次|不仅|虽然|如果|即使|只要|无论/u.test(
      text,
    ) ||
    (text.match(/[；;]/gu)?.length ?? 0) > 1
  )
    return -1;
  // At most one break, near the middle, with an explicit subject or discourse marker.
  let best = -1;
  for (const hit of text.matchAll(
    /[，,；;](?=但是|然而|因此|所以|此外|与此同时|不过|我们|他们|她们|我[也就还在又]|这[也就让是时种]|而[我他她这])/gu,
  )) {
    const i = hit.index;
    if (i < 8 || text.length - i < 10 || !/\p{Script=Han}/u.test(text[i - 1])) continue;
    if (Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2)) best = i;
  }
  return best;
}

export function replacements(
  db: DatabaseSync,
  draft: Task & { body: string; edit: number },
  data: Fields,
) {
  const { body, card } = draft;
  ensure(data.edit === draft.edit, '正文已变化，请刷新后再预览');
  ensure(body.trim(), '请先写一些正文');
  ensure(body.length <= 100000, '风格替换暂支持 10 万字符以内的草稿');
  const patches: Suggestion[] = [];
  if (data.find !== undefined) {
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
    for (let at = body.indexOf(before, start); at >= 0; at = body.indexOf(before, at + before.length)) {
      ensure(patches.length < 2000, '匹配超过 2000 处，请缩小查找范围');
      patches.push({ at, before, after, reason: '按原文精确匹配，包含引文和代码' });
    }
    return {
      patches,
      scopeKey: digest(JSON.stringify([before, after, start])),
      summary: '自定义替换 · 全文精确匹配',
    };
  }
  ensure(card.style || card.genreId, '请先在写作设置中选择写作风格或体裁');
  const samples = card.style ? samplesFor(db, card.style) : samplesInGenre(db, card.genreId!);
  const scope = card.style ? '风格「' + card.styleName + '」' : '体裁「' + card.genre + '」';
  ensure(
    samples.length >= 2,
    scope + '只有 ' + samples.length + ' 篇可用样本，至少需要 2 篇已完成风格分析的中文文章',
  );
  const articles = samples.map(observe);
  const preferences = new Map<string, ReturnType<typeof preference>>();
  for (const forms of [
    ...punctuation,
    ...groups.map((g) => g.flatMap((w) => [w, w + '，', w + ','])),
  ]) {
    const best = preference(articles, forms);
    for (const form of forms) preferences.set(form, best);
  }
  const typical = median(
    samples.map((s) => s.obs.reduce((sum, o) => sum + o.length, 0) / s.obs.length),
  );
  const add = (at: number, before: string, kind: string) => {
    const best = preferences.get(before);
    if (best && best.form !== before)
      patches.push({ at, before, after: best.form, reason: kind + ' · ' + best.evidence });
  };
  let offset = 0,
    fenced = false,
    quoted = false;
  for (const line of body.split('\n')) {
    const base = offset;
    offset += line.length + 1;
    if (/^\s*(?:\x60{3}|~{3})/u.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const inside = quoted;
    for (const { 0: ch } of line.matchAll(/["“”「」『』‘’《》]/gu))
      quoted = ch === '"' ? !quoted : '“「『‘《'.includes(ch);
    if (inside || protectedText.test(line)) continue;
    for (const s of lab.parse(line).sentences) {
      const at = base + s.start;
      const head = opening.exec(s.text);
      const prefix = head?.[0] ?? '';
      if (prefix) add(at, prefix, '句首用词与停顿');
      const split = splitPoint(s.text, s.words.length, typical);
      for (const hit of s.text.matchAll(marks)) {
        if (hit.index < prefix.length) continue;
        if (hit.index === split)
          patches.push({
            at: at + split,
            before: hit[0],
            after: '。',
            reason:
              '长句分句 · 本句 ' +
              s.words.length +
              ' 单位，样本典型句长 ' +
              Math.round(typical) +
              ' 单位',
          });
        else add(at + hit.index, hit[0], '标点形式');
      }
    }
  }
  const scopeKey = digest(JSON.stringify(samples.map((s) => [s.id, s.job, s.version])));
  return {
    patches,
    scopeKey,
    summary: scope + ' · ' + samples.length + ' 篇样本 · 典型句长 ' + Math.round(typical) + ' 单位',
  };
}
