// Rank comparison of two small groups. The structure (rank test, then Benjamini–Hochberg within one
// family) follows discriminate.py in SuTang-vain/style-profiler, MIT, see THIRD-PARTY.md. That
// version uses the normal approximation throughout, which is too loose for a handful of articles.
function midranks(all: number[]) {
  const order = all.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const doubled = new Array<number>(all.length);
  let ties = 0;
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j < order.length && order[j].v === order[i].v) j++;
    // Twice the average rank, so that ties stay whole numbers.
    for (let k = i; k < j; k++) doubled[order[k].i] = i + 1 + j;
    ties += (j - i) ** 3 - (j - i);
    i = j;
  }
  return { doubled, ties };
}
function upperTail(z: number) {
  const t = 1 / (1 + 0.2316419 * z);
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * poly;
}
// Two-sided p: how often a random split of the same articles is at least this uneven.
export function rankTest(x: number[], y: number[]) {
  const n = x.length,
    m = y.length,
    total = n + m;
  if (!n || !m) return 1;
  const { doubled, ties } = midranks([...x, ...y]);
  const seen = doubled.slice(0, n).reduce((a, b) => a + b, 0);
  const centre = n * (total + 1);
  const gap = Math.abs(seen - centre);
  if (!gap) return 1;
  if (total > 40) {
    const variance = ((n * m) / 12) * (total + 1 - ties / (total * (total - 1)));
    return Math.min(1, 2 * upperTail(Math.max(0, gap / 2 - 0.5) / Math.sqrt(variance)));
  }
  // ways[k][s] counts the subsets of k articles whose doubled ranks sum to s.
  const top = doubled.reduce((a, b) => a + b, 0);
  const ways = Array.from({ length: n + 1 }, () => new Float64Array(top + 1));
  ways[0][0] = 1;
  for (const r of doubled)
    for (let k = n; k > 0; k--) for (let s = top; s >= r; s--) ways[k][s] += ways[k - 1][s - r];
  let extreme = 0,
    count = 0;
  ways[n].forEach((c, s) => {
    count += c;
    if (Math.abs(s - centre) >= gap) extreme += c;
  });
  return extreme / count;
}
// Adjusts for asking many questions at once. The result keeps the input order.
export function adjust(p: number[]) {
  const order = p.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v);
  const q = new Array<number>(p.length);
  let last = 1;
  order.forEach(({ v, i }, k) => {
    last = Math.min(last, (v * p.length) / (p.length - k));
    q[i] = last;
  });
  return q;
}
export function median(list: number[]) {
  const s = [...list].sort((a, b) => a - b),
    i = s.length >> 1;
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
}
