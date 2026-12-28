// 用产品里的基线算法评测合成作者，需先编译。
// 用法 node experiments/style/baseline-eval.cjs [dev|holdout]
const { authors, random } = require('./authors.cjs');
const { score, show } = require('./score.cjs');
const { baseline } = require('../../dist/services/baseline');
const { measure, lab } = require('../../dist/services/statistics');

let serial = 0;
exports.sample = ({ body, genre }) => {
  const input = lab.parse(body).sentences.map((s) => ({ id: 's' + s.id, ordinal: s.id, start: s.start, end: s.start + s.text.length }));
  const m = measure(body, input);
  return { id: String(++serial), genre, genreName: genre, title: '', version: '', job: '', metrics: m.metrics, closes: true, obs: m.observations.map((o, i) => ({ ...o, text: body.slice(input[i].start, input[i].end) })) };
};
// 生成器中有标准答案的特征。其余特征与它们相关，单独统计。
const known = ['openQuestion', 'closeQuestion', 'closeShort', 'formula', 'sentence', 'single', 'dash', 'ellipsis', 'link', 'particle', 'self'];
const run = (split, level, m, n) => {
  const people = authors(split).map((a) => ({ ...a, samples: a.articles.slice(0, n).map(exports.sample) }));
  const blank = people.filter((a) => a.kind === 'none');
  const r = random(77);
  const wrong = {};
  let extra = 0;
  const rows = people.map((a) => {
    // 对比稿来自没有习惯的其他作者，每人最多一篇。
    const pool = blank.filter((b) => b !== a).map((b) => ({ b, k: r() })).sort((x, y) => x.k - y.k).slice(0, m);
    const found = baseline(a.samples, pool.map(({ b }) => b.samples[Math.floor(r() * n)]), level).filter((x) => x.direction);
    const guess = found.map((x) => x.feature.key + ':' + x.direction);
    if (a.kind === 'none') extra += guess.filter((g) => !known.includes(g.split(':')[0])).length;
    const kept = guess.filter((g) => known.includes(g.split(':')[0]));
    for (const g of kept) if (!a.truth.includes(g)) (wrong[g] ??= []).push(a.kind === 'genre' ? '仅一种体裁' : a.truth.join('+') || '无习惯');
    return { kind: a.kind, truth: a.truth, guess: kept };
  });
  const result = score(rows);
  if (require.main !== module) return result;
  console.log(`对比稿 ${m}　文章 ${n}　${show(result)}　其他特征误报 ${(extra / blank.length).toFixed(2)}`);
  if (process.argv.includes('--wrong')) for (const [k, v] of Object.entries(wrong)) console.log('  多报', k, v.join(' | '));
};
exports.run = run;
if (require.main === module) {
  const [split = 'dev', level = '0.05', m] = process.argv.slice(2);
  if (m) for (const n of [5, 6, 8, 10, 12]) run(split, Number(level), Number(m), n);
  else {
    // 三种对比稿数量互不依赖，同时运行。
    const { spawn } = require('node:child_process');
    const jobs = ['5', '10', '20'].map((m) => new Promise((done) => {
      const child = spawn(process.execPath, ['--no-warnings', __filename, split, level, m, ...process.argv.slice(4)]);
      let text = '';
      child.stdout.on('data', (d) => (text += d));
      child.stderr.on('data', (d) => (text += d));
      child.on('close', () => done(text));
    }));
    Promise.all(jobs).then((all) => console.log(all.join('').trim()));
  }
}
