import { features, type Feature } from './features';
import { adjust, median, rankTest } from './ranks';
import type { Sample } from './statistics';

export const enough = { stable: 5, firm: 10, reference: 5 };
export type Direction = 'high' | 'low';
type Row = { feature: Feature; values: { sample: Sample; value: number }[]; middle: number };

const valuesOf = (f: Feature, samples: Sample[]) =>
  samples.flatMap((sample) => {
    const value = f.value(sample);
    return value === null ? [] : [{ sample, value }];
  });
// Without anything to compare with, a trait is steady when every article shows about the same.
function steady(f: Feature, values: number[], middle: number) {
  if (f.flag) return values.every((v) => v === values[0]);
  // One unusual article must not hide a habit from ten others, but with few it does.
  const far = values.filter((v) => Math.abs(v - middle) > Math.max(f.step, middle * 0.25)).length;
  return far <= (values.length >= enough.firm ? Math.floor(values.length / 10) : 0);
}
function side(f: Feature, value: number, reference: number): Direction | null {
  if (f.flag) return value > 0.5 ? (reference < 1 ? 'high' : null) : reference > 0 ? 'low' : null;
  return value > reference ? 'high' : value < reference ? 'low' : null;
}
function lean(f: Feature, values: number[], reference: number): Direction | null {
  const of = (d: Direction) => values.filter((v) => side(f, v, reference) === d).length;
  const spare = values.length >= enough.firm ? Math.floor(values.length / 10) : 0;
  return of('high') >= values.length - spare ? 'high' : of('low') >= values.length - spare ? 'low' : null;
}

// `apart` holds when the articles differ from the drafts in one direction, the difference is large
// enough to matter, survives the correction for many features and does not rest on one article.
export function baseline(samples: Sample[], references: Sample[], level = 0.05) {
  const compare = references.length >= enough.reference && samples.length >= enough.stable;
  const list: Row[] = features.map((feature) => {
    const values = valuesOf(feature, samples);
    return { feature, values, middle: values.length ? median(values.map((v) => v.value)) : 0 };
  });
  const other = features.map((f) => valuesOf(f, references).map((v) => v.value));
  const test = (skip = -1) =>
    adjust(list.map((r, i) => rankTest(r.values.filter((v) => v.sample !== samples[skip]).map((v) => v.value), other[i])));
  const all = compare ? test() : [];
  const rows = list.map(({ feature: f, values, middle }, i) => {
    const numbers = values.map((v) => v.value);
    const known = numbers.length >= enough.stable;
    const usual = other[i].length ? (f.flag ? other[i].reduce((a, b) => a + b, 0) / other[i].length : median(other[i])) : null;
    let direction = known && compare && usual !== null && other[i].length >= enough.reference ? lean(f, numbers, usual) : null;
    if (direction && f.also) {
      const scaled = lean(f, values.map((v) => f.also!(v.sample)), median(references.map(f.also)));
      if (scaled !== direction) direction = null;
    }
    // One habit per genre is not a habit of the whole style.
    const groups = new Map<string, number[]>();
    for (const v of values) groups.set(v.sample.genre ?? '', [...(groups.get(v.sample.genre ?? '') ?? []), v.value]);
    const parts = [...groups.values()].filter((g) => g.length >= 3).map((g) => (f.flag ? g.reduce((a, b) => a + b, 0) / g.length : median(g)));
    const mixed =
      parts.length > 1 &&
      (usual !== null && compare
        ? new Set(parts.map((v) => (f.flag ? v > 0.5 : v > usual))).size > 1
        : Math.max(...parts) - Math.min(...parts) > (f.flag ? 0.6 : Math.max(2 * f.step, middle * 0.5)));
    if (mixed) direction = null;
    const large = usual !== null && (f.flag ? Math.abs(middle - usual) >= 0.5 : Math.abs(middle - usual) >= f.step);
    const apart = !!direction && large && all[i] <= level;
    return {
      feature: f,
      values,
      middle,
      usual,
      direction: apart ? direction : null,
      steady: known && !mixed && steady(f, numbers, middle),
      mixed: known && mixed,
      known,
      firm: numbers.length >= enough.firm,
      q: compare ? all[i] : null,
    };
  });
  // Repeating the test without each article is the slow part, so it only runs when it can matter.
  // The looser limit is needed because leaving one out weakens the test by itself.
  for (let skip = 0; skip < samples.length && rows.some((r) => r.direction); skip++)
    test(skip).forEach((q, i) => {
      if (q > level * 2) rows[i].direction = null;
    });
  return rows;
}
export type Baseline = ReturnType<typeof baseline>;
