import type { Resources } from './resources';

// Finds text that suggestions must not touch. All positions are UTF-16 offsets into the original.
export type Span = { start: number; end: number; kind: string };
export type Unclosed = { at: number; end: number; text: string; reason: string };

const patterns: [string, RegExp][] = [
  ['link', /(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*[A-Za-z0-9/#=&%_~-]/gu],
  ['link', /\]\([^()\s]+\)/gu],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu],
  ['formula', /\$(?![\s$])[^$\n\p{Script=Han}]{1,300}(?<!\s)\$(?!\d)/gu],
  ['citation', /[[［〔]\^?\d{1,4}(?:\s*[-–—~,，、]\s*\d{1,4})*[\]］〕]/gu],
  ['citation', /[（(][^（）()\n]{1,60}[，,]\s*(?:19|20)\d{2}[a-z]?(?:\s*[，,；;:：][^（）()\n]{0,40})?[）)]/gu],
  ['markup', /<\/?[A-Za-z][^<>\n]{0,200}>/gu],
  ['heading', /^ {0,3}#{1,6}[ \t].*$/gmu],
  ['table', /^[ \t]*\|.*\|[ \t]*$/gmu],
];
const blocks: [string, string][] = [
  ['$$', '$$'],
  ['\\(', '\\)'],
  ['\\[', '\\]'],
];

export function protect(body: string, rules: Resources['protection'], locks: string[] = []) {
  const spans: Span[] = [];
  const unclosed: Unclosed[] = [];
  // Quote marks inside code, formulas and links are literal characters.
  const literal = new Uint8Array(body.length);
  const add = (start: number, end: number, kind: string, opaque = true) => {
    spans.push({ start, end, kind });
    if (opaque) literal.fill(1, start, end);
  };

  let fence: { at: number; mark: string } | null = null;
  let offset = 0;
  for (const line of body.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (mark && !fence) fence = { at: offset, mark };
    else if (mark && fence && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && !line.trim().slice(mark.length)) {
      add(fence.at, offset + line.length, 'code');
      fence = null;
    }
    offset += line.length + 1;
  }
  if (fence) {
    add(fence.at, body.length, 'code');
    unclosed.push({ at: fence.at, end: body.length, text: fence.mark, reason: '代码块没有结束标记，之后的文字都不会改动' });
  }
  for (const m of body.matchAll(/(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/gu)) if (!literal[m.index]) add(m.index, m.index + m[0].length, 'code');
  for (const [open, close] of blocks)
    for (let at = body.indexOf(open); at >= 0; ) {
      const end = body.indexOf(close, at + open.length);
      if (end < 0) break;
      if (!literal[at]) add(at, end + close.length, 'formula');
      at = body.indexOf(open, end + close.length);
    }
  for (const [kind, pattern] of patterns)
    for (const m of body.matchAll(pattern))
      if (!literal[m.index]) add(m.index, m.index + m[0].length, kind, kind !== 'heading' && kind !== 'table');

  quotes(body, rules, literal, spans, unclosed);
  spans.push(...locked(body, locks));
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  return { spans, unclosed: unclosed.sort((a, b) => a.at - b.at), hit: index(spans) };
}
export function locked(body: string, locks: string[]) {
  const spans: Span[] = [];
  for (const text of new Set(locks))
    for (let at = body.indexOf(text); text && at >= 0; at = body.indexOf(text, at + text.length))
      spans.push({ start: at, end: at + text.length, kind: 'lock' });
  return spans.sort((a, b) => a.start - b.start || b.end - a.end);
}
export type Protection = ReturnType<typeof protect>;

function quotes(body: string, rules: Resources['protection'], literal: Uint8Array, spans: Span[], unclosed: Unclosed[]) {
  const opens = new Map(rules.pairs.map(([open, close, kind]) => [open, { close, kind }]));
  const closes = new Set(rules.pairs.map(([, close]) => close));
  const latin = (c: string | undefined) => !!c && /[A-Za-z]/u.test(c);
  const stack: { at: number; open: string; close: string; kind: string }[] = [];
  let lineStart = 0,
    first = true,
    straight = -1;
  const endLine = (end: number) => {
    // A straight quote has no direction, so it is only matched within its own line.
    if (straight >= 0) {
      spans.push({ start: straight, end, kind: 'quote' });
      unclosed.push({ at: straight, end, text: '"', reason: '这个直引号在本行没有配对，本行其后的文字不会改动' });
      straight = -1;
    }
    lineStart = end + 1;
    first = true;
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\n') {
      endLine(i);
      continue;
    }
    const opening = first;
    if (c.trim()) first = false;
    if (literal[i]) continue;
    if (c === '"') {
      if (straight >= 0) {
        spans.push({ start: straight, end: i + 1, kind: 'quote' });
        straight = -1;
      } else if (!/\d/u.test(body[i - 1] ?? '')) straight = i;
      continue;
    }
    const pair = opens.get(c);
    if (pair) {
      // A quotation that runs over paragraphs repeats its opening mark in each one.
      if (!(opening && stack.at(-1)?.open === c)) stack.push({ at: i, open: c, ...pair });
      continue;
    }
    if (!closes.has(c) || (c === '’' && latin(body[i - 1]) && latin(body[i + 1]))) continue;
    const from = stack.findLastIndex((s) => s.close === c);
    if (from < 0) {
      spans.push({ start: lineStart, end: i + 1, kind: 'quote' });
      unclosed.push({ at: i, end: i + 1, text: c, reason: '前面没有对应的左引号，本行此处之前的文字不会改动' });
      continue;
    }
    for (const lost of stack.splice(from + 1))
      unclosed.push({ at: lost.at, end: i, text: lost.open, reason: '引号没有配对，外层结束前的文字都不会改动' });
    const { at, kind } = stack.pop()!;
    spans.push({ start: at, end: i + 1, kind });
  }
  endLine(body.length);
  for (const { at, open, kind } of stack) {
    spans.push({ start: at, end: body.length, kind });
    unclosed.push({ at, end: body.length, text: open, reason: '没有找到对应的右引号，之后的文字都不会改动' });
  }
}

// Returns the first protected span a change would touch. An insertion counts only strictly inside.
export function index(spans: Span[]) {
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return (start: number, end: number): Span | undefined => {
    let lo = 0,
      hi = merged.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (merged[mid].end <= start) lo = mid + 1;
      else hi = mid;
    }
    const s = merged[lo];
    if (!s) return;
    return start === end ? (s.start < start && start < s.end ? s : undefined) : s.start < end ? s : undefined;
  };
}

// Characters that belong together are never separated.
export function whole(body: string, at: number) {
  if (at <= 0 || at >= body.length) return at >= 0 && at <= body.length;
  const joiner = /[\p{M}\u200d\ufe0e\ufe0f]|\p{Emoji_Modifier}/u;
  const code = body.charCodeAt(at);
  if (code >= 0xdc00 && code <= 0xdfff) return false;
  return !joiner.test(String.fromCodePoint(body.codePointAt(at)!)) && body[at - 1] !== '\u200d';
}
