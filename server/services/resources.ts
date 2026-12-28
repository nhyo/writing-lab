import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../db/connection';
import { digest } from './common';

// Shared language data. It ships with the program and is only ever read. What the author prefers
// is kept in their own library, never here.
type Pair = [string, string];
type Split = { min: number; ratio: number } | null;
export type Resources = {
  connectives: { groups: string[][] };
  punctuation: { pairs: string[][]; general: Pair[]; repeated: string[] };
  grammar: { before: string[]; paired: string[] };
  genres: { default: { split: Split }; genres: Record<string, { split: Split }> };
  protection: { pairs: [string, string, string][]; labels: Record<string, string> };
  lexicon: { words: Record<string, string>; whole: string[]; verbs: string[] };
};
type Name = keyof Resources;

const text = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 40 && v === v.trim();
const texts = (v: unknown): v is string[] => Array.isArray(v) && !!v.length && v.every(text);
const unique = (v: string[]) => new Set(v).size === v.length;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const split = (v: unknown) =>
  record(v) &&
  (v.split === null ||
    (record(v.split) && Number(v.split.min) >= 10 && Number(v.split.ratio) >= 1 && Object.keys(v.split).length === 2));

// Each check names what is wrong, so a broken file can be repaired without guessing.
const checks: Record<Name, (d: Record<string, unknown>) => string | false> = {
  connectives: ({ groups: g }) =>
    !(Array.isArray(g) && g.length && g.every(texts) && unique(g.flat())) && 'groups 须为互不重复的词组',
  punctuation: ({ pairs, general, repeated }) =>
    !(Array.isArray(pairs) && pairs.every((p) => texts(p) && p.length === 2) && unique(pairs.flat()))
      ? 'pairs 须为两种写法一组，且不重复'
      : !(Array.isArray(general) && general.every((p) => texts(p) && p.length === 2 && p[0] !== p[1]))
        ? 'general 须为“原写法、规范写法”'
        : !texts(repeated) && 'repeated 须为标点列表',
  grammar: ({ before, paired }) => !(texts(before) && texts(paired)) && 'before 与 paired 须为词语列表',
  genres: ({ default: d, genres: g }) =>
    !(split(d) && record(g) && Object.values(g).every(split)) && 'split 须为 null 或含 min、ratio',
  protection: ({ pairs, labels }) =>
    !(
      record(labels) &&
      Object.values(labels).every(text) &&
      Array.isArray(pairs) &&
      pairs.length &&
      pairs.every((p) => texts(p) && p.length === 3 && [...p[0]].length === 1 && p[0] !== p[1] && p[2] in labels)
    ) && 'pairs 须为“左、右、类别”，类别须有名称',
  lexicon: ({ words, whole, verbs }) =>
    !(record(words) && Object.values(words).every(text) && texts(whole) && texts(verbs)) &&
    'words、whole、verbs 格式有误',
};
export const names = Object.keys(checks) as Name[];

export type Resource = { name: Name; label: string; ok: boolean; version: string; source: string; license: string; problem: string };
const fallback: Record<Name, string> = {
  connectives: '句首连接词',
  punctuation: '标点',
  grammar: '长句断句',
  genres: '体裁配置',
  protection: '保护规则',
  lexicon: '分词与词性',
};

export function loadResources(folder = join(root, 'resources/zh')) {
  const data: Partial<Resources> = {};
  const state: Resource[] = [];
  const seen: string[] = [];
  for (const name of names) {
    const entry = { name, label: fallback[name], ok: false, version: '', source: '', license: '', problem: '' };
    state.push(entry);
    try {
      const raw = readFileSync(join(folder, name + '.json'), 'utf8');
      const file = JSON.parse(raw);
      if (!record(file) || file.kind !== name) entry.problem = '资源类型不符';
      else if (file.language !== 'zh-CN') entry.problem = '语言不是 zh-CN';
      else if (![file.label, file.version, file.source, file.license].every((v) => typeof v === 'string' && v))
        entry.problem = '缺少名称、版本、来源或许可';
      else if (!record(file.data)) entry.problem = '缺少内容';
      else entry.problem = checks[name](file.data) || '';
      if (entry.problem) continue;
      Object.assign(entry, { ok: true, version: file.version, source: file.source, license: file.license });
      Object.assign(data, { [name]: file.data });
      seen.push(digest(raw));
    } catch (e) {
      entry.problem = e instanceof SyntaxError ? '不是有效的 JSON' : '文件缺失或无法读取';
    } finally {
      if (!entry.ok) seen.push(name);
    }
  }
  return { data, state, key: digest(seen.join()) };
}
export type Loaded = ReturnType<typeof loadResources>;
let shared: Loaded | undefined;
export const resources = () => (shared ??= loadResources());
