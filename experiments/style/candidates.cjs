// 评测自动候选，直接运行产品算法，需先编译。
// 用法 node experiments/style/candidates.cjs [dev|holdout]
// holdout 只在算法和模板定稿后运行一次，结果写入 README。
const { authors, editors, random } = require('./authors.cjs');
const { score } = require('./score.cjs');
const { sample } = require('./baseline-eval.cjs');
const { suggest } = require('../../dist/services/templates');

const pct = (x) => (x === null ? '—' : (100 * x).toFixed(1) + '%');
// 模型式初稿固定偏好长句、连接词、破折号、套式和提问结尾，很少用第一人称。没有这些习惯的作者应当与它不同。
const against = { sentence: 'low', link: 'low', dash: 'low', formula: 'low', closeQuestion: 'low', self: 'high' };
function answers(a) {
  const own = Object.fromEntries(a.truth.map((x) => x.split(':')));
  const same = { sentence: 'high', link: 'high', dash: 'high', formula: 'high', closeQuestion: 'high', self: 'low' };
  const list = Object.entries(own).filter(([k, d]) => same[k] !== d).map(([k, d]) => k + ':' + d);
  for (const [k, d] of Object.entries(against)) if (!own[k]) list.push(k + ':' + d);
  return list;
}
const modes = {
  // 对比稿来自没有习惯的其他作者，每人一篇。
  其他作者: (split, people) => {
    const blank = people.filter((a) => a.kind === 'none');
    return { people, truth: (a) => a.truth, pool: (a, r, m) => pickSome(blank.filter((b) => b !== a), r, m).map((b) => b.samples[Math.floor(r() * 12)]) };
  },
  模型式初稿: (split, people) => {
    const drafts = editors(split).map((e) => sample({ genre: '甲', body: e.drafts[0].before }));
    return { people: people.filter((a) => a.kind !== 'genre'), truth: answers, pool: (a, r, m) => pickSome(drafts, r, m) };
  },
  没有初稿: (split, people) => ({ people, truth: (a) => a.truth.filter((x) => /^(open|close)/.test(x)), pool: () => [] }),
};
const pickSome = (list, r, m) => list.map((v) => ({ v, k: r() })).sort((a, b) => a.k - b.k).slice(0, m).map((x) => x.v);
function run(split, name, m) {
  const people = authors(split).map((a) => ({ ...a, samples: a.articles.map(sample) }));
  const mode = modes[name](split, people);
  const out = [];
  for (const n of [5, 6, 8, 10, 12]) {
    const rows = [];
    for (const seed of m ? [1, 2, 3] : [1]) {
      const r = random(seed * 1000 + m);
      for (const a of mode.people) rows.push({ kind: a.kind, inGenre: a.inGenre, n, truth: mode.truth(a), guess: suggest(a.samples.slice(0, n), mode.pool(a, r, m)).map((x) => x.id) });
    }
    out.push({ name, m, n, rows });
  }
  return out;
}
exports.run = run;
if (require.main === module || !require('node:worker_threads').isMainThread) {
  const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
  if (!isMainThread) parentPort.postMessage(run(...workerData));
  else {
    const split = process.argv[2] ?? 'dev';
    const jobs = [['其他作者', 5], ['其他作者', 10], ['其他作者', 20], ['模型式初稿', 5], ['模型式初稿', 10], ['模型式初稿', 20], ['没有初稿', 0]];
    const results = [];
    let next = 0;
    // 每次最多四个线程，给其他程序留出余量。
    const work = () => next >= jobs.length ? null : new Promise((ok, no) => {
      const i = next++;
      const w = new Worker(__filename, { workerData: [split, ...jobs[i]] });
      w.on('message', (v) => (results[i] = v)).on('error', no).on('exit', ok);
    }).then(work);
    Promise.all([1, 2, 3, 4].map(work)).then(() => {
      const all = results.flat();
      for (const { name, m, n, rows } of all) {
        const s = score(rows);
        console.log(`${name} ${m}　文章 ${n}　候选 ${s.guessed}　准确率 ${pct(s.precision)}　召回率 ${pct(s.recall)}` + (name === '模型式初稿' ? '' : `　无习惯作者平均误报 ${s.falsePerBlank.toFixed(3)}`));
      }
      for (const name of Object.keys(modes)) {
        const rows = all.filter((x) => x.name === name).flatMap((x) => x.rows), tally = {};
        for (const r of rows) for (const g of r.guess) (tally[g] ??= [0, 0])[r.truth.includes(g) ? 0 : 1]++;
        const s = score(rows);
        console.log(`\n${name}合计　准确率 ${pct(s.precision)}　召回率 ${pct(s.recall)}`);
        for (const [k, [a, b]] of Object.entries(tally).sort()) console.log(`  ${k}　${a}/${a + b}　${pct(a / (a + b))}`);
        if (process.argv.includes('--wrong'))
          for (const k of Object.keys(tally).filter((k) => tally[k][1])) {
            const why = {};
            for (const r of rows) if (r.guess.includes(k) && !r.truth.includes(k)) { const w = (r.inGenre.length ? '体裁:' + r.inGenre : r.truth.join('+') || '无') + ' n' + r.n; why[w] = (why[w] ?? 0) + 1; }
            console.log('  误报', k, JSON.stringify(why));
          }
      }
    });
  }
}
