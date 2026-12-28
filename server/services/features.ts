import { lab, type Sample } from './statistics';

// Observable traits of one article. Every value can be traced to the sentences in `hits`.
// A flag is true or false for the whole article, a rate is averaged over its sentences.
type Line = Sample['obs'][number];
export type Feature = {
  key: string;
  name: string;
  unit: string;
  flag?: boolean;
  // Differences smaller than this are not worth telling the author about.
  step: number;
  value: (s: Sample) => number | null;
  hits: (s: Sample) => Line[];
  // The same trait on another scale. Short sentences alone raise every count per hundred characters,
  // so a conclusion must hold on both.
  also?: (s: Sample) => number;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const share = (s: Sample, list: Line[]) => (100 * list.length) / s.obs.length;
// Words inside quotation marks belong to someone else.
export const spoken = (text: string) => text.replace(/“[^“”]*”|「[^「」]*」|『[^『』]*』|"[^"]*"/gu, '');
const count = (text: string, re: RegExp) => spoken(text).match(re)?.length ?? 0;
const units = (s: Sample) => sum(s.obs.map((o) => o.length));

const particles = /[吗呢吧啊呀嘛啦哇呗哦](?=[^\p{L}\p{N}]|$)/gu;
export const formulas =
  /(?:^|[，。；：\s])(?:首先|其次|再次|最后|第[一二三四五]|其[一二三])[，、：]|综上所述|总而言之|总的来说|由此可见|值得一提的是|值得注意的是|众所周知|不可否认|与此同时|一方面|另一方面/gu;

const mark = (key: string, name: string, re: RegExp, step: number): Feature => ({
  key,
  name,
  unit: '% 的句子',
  step,
  value: (s) => share(s, s.obs.filter((o) => count(o.text, re))),
  also: (s) => (100 * sum(s.obs.map((o) => count(o.text, re)))) / units(s),
  hits: (s) => s.obs.filter((o) => count(o.text, re)),
});
const shareOf = (key: string, name: string, test: (o: Line, s: Sample) => boolean, step: number): Feature => ({
  key,
  name,
  unit: '%',
  step,
  value: (s) => share(s, s.obs.filter((o) => test(o, s))),
  hits: (s) => s.obs.filter((o) => test(o, s)),
});
const flag = (key: string, name: string, pick: (s: Sample) => Line | undefined | null, test: (o: Line) => boolean): Feature => ({
  key,
  name,
  unit: '',
  flag: true,
  step: 1,
  // null means the sentence is not permitted for style, so nothing can be said.
  value: (s) => {
    const o = pick(s);
    return o ? Number(test(o)) : null;
  },
  hits: (s) => {
    const o = pick(s);
    return o ? [o] : [];
  },
});
const first = (s: Sample) => (s.obs[0]?.ordinal === 0 ? s.obs[0] : null);
const last = (s: Sample) => (s.closes ? s.obs.at(-1) : null);
const alone = (s: Sample) => {
  const size = new Map<number, number>();
  for (const o of s.obs) size.set(o.para, (size.get(o.para) ?? 0) + 1);
  return size;
};

export const features: Feature[] = [
  flag('openQuestion', '以提问开头', first, (o) => o.question),
  flag('closeQuestion', '以提问结尾', last, (o) => o.question),
  flag('closeShort', '以短句结尾', last, (o) => !o.question && o.length <= 12),
  {
    key: 'sentence',
    name: '平均句长',
    unit: '单位 / 句',
    step: 3,
    value: (s) => units(s) / s.obs.length,
    hits: (s) => s.obs,
  },
  {
    key: 'variety',
    name: '句长起伏',
    unit: '%',
    step: 10,
    // Relative to the mean, otherwise long sentences would always look more varied.
    value: (s) => {
      const mean = units(s) / s.obs.length;
      return (100 * Math.sqrt(sum(s.obs.map((o) => (o.length - mean) ** 2)) / s.obs.length)) / mean;
    },
    hits: (s) => s.obs,
  },
  shareOf('short', '短句占比', (o) => o.length <= 15, 10),
  {
    key: 'single',
    name: '单句成段',
    unit: '% 的段落',
    step: 15,
    value: (s) => {
      const size = [...alone(s).values()];
      return (100 * size.filter((n) => n === 1).length) / size.length;
    },
    hits: (s) => {
      const size = alone(s);
      return s.obs.filter((o) => size.get(o.para) === 1);
    },
  },
  shareOf('question', '问句占比', (o) => o.question, 5),
  {
    key: 'pause',
    name: '句内停顿',
    unit: '次 / 100 单位',
    step: 1.5,
    value: (s) => (100 * sum(s.obs.map((o) => count(o.text, lab.markers[0])))) / units(s),
    hits: (s) => s.obs.filter((o) => count(o.text, lab.markers[0])),
  },
  mark('dash', '破折号', /——|—/gu, 8),
  mark('ellipsis', '省略号', /……|…|\.{3,}/gu, 8),
  mark('exclaim', '感叹号', /[！!]/gu, 8),
  mark('link', '连接词', lab.markers[2], 10),
  mark('particle', '句末语气词', particles, 8),
  mark('self', '第一人称', lab.markers[1], 15),
  mark('formula', '套式用语', formulas, 8),
];
