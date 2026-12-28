import type { Direction } from './baseline';
import { formulas, spoken } from './features';
import { lab } from './statistics';
import { compare, type Range } from './traces';

// What the author's changes to model text say about each habit. One manuscript casts at most one
// vote per habit, however many places were changed.
export type Round = { before: string; after: string; ranges: Range[]; pasted: string[] };
type Edit = ReturnType<typeof compare>['edits'][number];
type Pair = { before: string; after: string; left: string; right: string };
export type Vote = { value: -1 | 0 | 1; pairs: Pair[] };

const words: Record<string, RegExp> = { link: lab.markers[2], dash: /——|—/gu, self: lab.markers[1], formula: formulas };
export const voted = [...Object.keys(words), 'sentence', 'closeQuestion'];
const count = (text: string, re: RegExp) => spoken(text).match(re)?.length ?? 0;
const closes = (s: string) => /[。！？!?\n]/u.test(s);
// Adding or dropping a whole sentence is a decision about content, not about how to phrase it.
const whole = (e: Edit) => (!e.before.trim() && e.after.trim().length >= 6 && closes(e.after)) || (!e.after.trim() && e.before.trim().length >= 6 && closes(e.before));

export function apply(text: string, edits: Edit[], from = 0, to = text.length) {
  let out = '',
    at = from;
  for (const e of edits) {
    const [a, b] = e.at;
    if (b < at || a > to || (a === to && a !== b)) continue;
    out += text.slice(at, Math.max(at, a)) + (a >= from ? e.after : '');
    at = Math.max(at, Math.min(b, to));
  }
  return out + text.slice(at, to);
}
function lengths(text: string) {
  const list = lab.parse(text).sentences;
  return { mean: list.reduce((n, s) => n + s.words.length, 0) / (list.length || 1), size: list.length };
}
// Several small changes to the first or last sentence are shown as one, so that it reads as written.
export function around(text: string, edits: Edit[], end: boolean): Pair[] {
  const list = lab.parse(text).sentences;
  const s = list.at(end ? -1 : 0);
  if (!s) return [];
  let [from, to] = end ? [s.start, text.length] : [0, s.start + s.text.length];
  for (const { at: [a, b] } of edits) if (a <= to && b >= from) [from, to] = [Math.min(from, a), Math.max(to, b)];
  const near = edits.filter(({ at: [a, b] }) => a >= from && b <= to);
  let after = '',
    at = from;
  for (const e of near) {
    after += text.slice(at, e.at[0]) + e.after;
    at = e.at[1];
  }
  after += text.slice(at, to);
  const left = text.slice(Math.max(0, from - 24), from).split('\n').pop()!;
  return near.length ? [{ before: text.slice(from, to), after, left, right: text.slice(to, to + 24).split('\n')[0] }] : [];
}
const question = (text: string) => /[？?][”"」』）)]*\s*$/u.test(text);

export function castVotes(rounds: Round[]): Record<string, Vote> {
  const total: Record<string, { had: number; gap: number; pairs: Pair[] }> = {};
  for (const k of voted) total[k] = { had: 0, gap: 0, pairs: [] };
  const sizes = { had: 0, now: 0, before: 0, after: 0 };
  let closing = 0;
  for (const r of rounds) {
    // Facts, pasted passages, moved lines and anything too large to compare say nothing about style.
    const usable = compare(r.before, r.after, r.ranges, r.pasted).edits.filter((e) => e.kind === 'wording' || e.kind === 'delete');
    const inner = usable.filter((e) => !whole(e));
    const old = r.ranges.map(([a, b]) => r.before.slice(a, b)).join('\n');
    const now = r.ranges.map(([a, b]) => apply(r.before, inner, a, b)).join('\n');
    const show = ({ before, after, left, right }: Edit) => ({ before, after, left, right });
    for (const [k, re] of Object.entries(words)) {
      const t = total[k];
      t.had += count(old, re);
      t.gap += count(now, re) - count(old, re);
      t.pairs.push(...inner.filter((e) => count(e.before, re) !== count(e.after, re)).map(show));
    }
    const [x, y] = [lengths(old), lengths(now)];
    sizes.had += x.mean * x.size;
    sizes.before += x.size;
    sizes.now += y.mean * y.size;
    sizes.after += y.size;
    total.sentence.pairs.push(...inner.filter((e) => (e.before.match(/[。！？!?]/gu) ?? []).length !== (e.after.match(/[。！？!?]/gu) ?? []).length).map(show));
    const end = apply(r.before, usable);
    if (question(r.before) !== question(end)) {
      closing = question(end) ? 1 : -1;
      total.closeQuestion.pairs.push(...around(r.before, usable, true));
    }
  }
  const out: Record<string, Vote> = {};
  for (const [k, t] of Object.entries(total)) {
    let value = Math.abs(t.gap) >= Math.max(1, t.had / 3) ? Math.sign(t.gap) : 0;
    if (k === 'closeQuestion') value = closing;
    if (k === 'sentence') {
      const [a, b] = [sizes.had / (sizes.before || 1), sizes.now / (sizes.after || 1)];
      value = Math.abs(b - a) >= a * 0.12 ? Math.sign(b - a) : 0;
    }
    out[k] = { value: value as Vote['value'], pairs: value ? t.pairs : [] };
  }
  return out;
}
// Recent manuscripts only, oldest first, and untouched ones take a place too. A change of mind shows
// within a few manuscripts, and scattered edits never add up.
export const recent = { size: 6, need: 3 };
export function tally(list: Record<string, Vote>[], trait: string, direction: Direction) {
  const sign = direction === 'high' ? 1 : -1;
  return list.slice(-recent.size).reduce((n, v) => n + (v[trait]?.value ?? 0) * sign, 0);
}
