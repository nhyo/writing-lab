import { threshold, type Candidate, type Evidence, type Outcome, settle } from './classifier';

// Character TF-IDF with class means, the same formula as scikit-learn's TfidfVectorizer with
// sublinear_tf. Runs on this computer and reads only articles whose genre the author confirmed.
export const similarityVersion = 'similar-1';
export const perGenre = 12;
export type Labelled = { id: string; genre: string; title: string; body: string };
export type Match = { genre: string; gain: number; size: number; nearest: string[] };
export type Model = { size: number; score(title: string, body: string): Match[] };

// A likeness to earlier articles may only reflect the topic. It never reaches the threshold alone.
export const maxGain = threshold - 1;
// Fewer known genres say little about an article that may belong to none of them.
export const minGenres = 3;
export const minSamples = 2;
const duplicate = 0.9;

function grams(title: string, body: string) {
  const freq = new Map<string, number>();
  // The opening and the ending carry the form. The limit also bounds memory.
  const text = body.length > 4000 ? body.slice(0, 2800) + '\n' + body.slice(-1200) : body;
  for (const [run] of (title + '\n' + text).matchAll(/\p{Script=Han}+/gu)) {
    const chars = [...run];
    for (const n of [2, 3])
      for (let i = 0; i + n <= chars.length; i++) {
        // Rare characters take two code units, only then is the slower way needed.
        const g = chars.length === run.length ? run.slice(i, i + n) : chars.slice(i, i + n).join('');
        freq.set(g, (freq.get(g) ?? 0) + 1);
      }
  }
  return freq;
}
const plain = (body: string) => body.normalize('NFKC').replace(/\s+/gu, '');

export function train(all: Labelled[]): Model | null {
  // One copy of each text. Copies the author put in different genres teach nothing.
  const byText = new Map<string, Labelled | null>();
  for (const s of all) {
    const key = plain(s.body);
    const known = byText.get(key);
    byText.set(key, known === undefined || known?.genre === s.genre ? (known ?? s) : null);
  }
  const groups = new Map<string, Labelled[]>();
  for (const s of byText.values()) {
    if (!s) continue;
    const own = groups.get(s.genre) ?? [];
    if (own.length < perGenre) groups.set(s.genre, [...own, s]);
  }
  for (const [genre, own] of groups) if (own.length < minSamples) groups.delete(genre);
  if (groups.size < minGenres) return null;

  const samples = [...groups.values()].flat().map((s) => ({ ...s, freq: grams(s.title, s.body) }));
  const df = new Map<string, number>();
  for (const s of samples) for (const g of s.freq.keys()) df.set(g, (df.get(g) ?? 0) + 1);
  const vector = (freq: Map<string, number>) => {
    const v = new Map<string, number>();
    let sum = 0;
    for (const [g, n] of freq) {
      const seen = df.get(g);
      if (!seen) continue;
      const w = (1 + Math.log(n)) * (Math.log((1 + samples.length) / (1 + seen)) + 1);
      v.set(g, w);
      sum += w * w;
    }
    const norm = Math.sqrt(sum) || 1;
    for (const [g, w] of v) v.set(g, w / norm);
    return v;
  };
  const index = samples.map(({ id, genre, freq }) => ({ id, genre, vector: vector(freq) }));
  return {
    size: index.length,
    score(title, body) {
      const q = vector(grams(title, body));
      const scores = new Map<string, { id: string; sim: number }[]>();
      for (const s of index) {
        let sim = 0;
        for (const [g, w] of q) sim += w * (s.vector.get(g) ?? 0);
        // Another copy of the same article is not independent evidence.
        if (sim >= duplicate) continue;
        scores.set(s.genre, [...(scores.get(s.genre) ?? []), { id: s.id, sim }]);
      }
      const classes = [...scores].map(([genre, list]) => ({
        genre,
        size: list.length,
        mean: list.reduce((n, x) => n + x.sim, 0) / list.length,
        nearest: list.sort((a, b) => b.sim - a.sim).slice(0, 2).map((x) => x.id),
      }));
      if (classes.length < minGenres) return [];
      const average = classes.reduce((n, c) => n + c.mean, 0) / classes.length;
      const spread = Math.max(...classes.map((c) => c.mean)) - average;
      if (spread <= 0) return [];
      return classes
        .map(({ mean, ...c }) => ({ ...c, gain: (maxGain * (mean - average)) / spread }))
        .filter((c) => c.gain >= maxGain / 2)
        .sort((a, b) => b.gain - a.gain);
    },
  };
}

// Rules stay the main evidence. Likeness can lift a genre that already has some, or name a genre
// that the rules do not know, which then stays below the threshold.
export function combine(rules: Outcome, matches: Match[]): Outcome {
  if (!matches.length) return rules;
  const list: Candidate[] = rules.candidates.map((c) => ({ ...c, evidence: [...c.evidence] }));
  for (const [i, m] of matches.entries()) {
    const evidence: Evidence = { kind: '本人样本', where: '用词', text: '', points: m.gain, spans: [], samples: m.nearest };
    const known = list.find((c) => c.genre === m.genre);
    if (known) {
      known.score = Math.round((known.score + m.gain) * 100) / 100;
      // Keep one place for it among the few reasons that are shown.
      known.evidence.splice(2, 0, evidence);
    } else if (i === 0) list.push({ genre: m.genre, score: Math.round(m.gain * 100) / 100, evidence: [evidence] });
  }
  return settle(list);
}
