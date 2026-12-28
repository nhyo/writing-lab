// 用产品里的同一份代码评测“规则加本人样本”。node experiments/genre/personal.cjs  （先编译服务端）
// 训练与待判断的文章从不共用主题。随机种子固定。
const { samples, fresh, holdout, edges } = require('./samples.cjs');
const { names } = require('./rules.cjs');
const { score, print } = require('./metrics.cjs');
const { classify } = require('../../dist/services/classifier.js');
const { train, combine } = require('../../dist/services/similarity.js');
const ids = Object.fromEntries(Object.entries(names).map(([id, name]) => [name, id]));
const all = [...samples(), ...fresh(), ...holdout()];
const labels = Object.values(names);
const learn = (list) => train(list.map((s) => ({ id: s.id, genre: ids[s.accept[0]], title: s.title, body: s.body })));
const run = (model, s, hidden) => {
  const base = classify(s.title, s.body);
  if (hidden) base.candidates = base.candidates.filter((c) => c.genre !== hidden);
  const r = model ? combine(base, model.score(s.title, s.body)) : base;
  const top = r.candidates.map((c) => names[c.genre]);
  return { id: s.id, truth: s.accept[0], guess: r.state === 'clear' ? top[0] : null, top, state: r.state };
};
exports.evaluate = () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (list, n) => [...list].map((x) => [random(), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
  const target = holdout();
  const own = [...new Set(target.map((s) => s.group))];
  const pool = all.filter((s) => !own.includes(s.group));
  const groups = [...new Set(pool.map((s) => s.group))];
  const out = { rules: score(target.map((s) => run(null, s)), labels) };
  for (const n of [2, 3, 5, 8]) {
    const rows = [];
    for (let i = 0; i < 12; i++) {
      const chosen = pick(groups, n);
      const model = learn(pool.filter((s) => chosen.includes(s.group)));
      rows.push(...target.map((s) => run(model, s)));
    }
    out['each' + n] = score(rows, labels);
  }
  // 作者只确认过少数几种体裁，待判断的文章多数不属于它们。
  for (const n of [3, 5]) {
    const rows = [];
    for (let i = 0; i < 40; i++) {
      const known = pick(labels, n), chosen = pick(groups, 3);
      const model = learn(pool.filter((s) => chosen.includes(s.group) && known.includes(s.accept[0])));
      rows.push(...target.map((s) => run(model, s)));
    }
    out['known' + n] = score(rows, labels);
  }
  // 把一类藏起来当作自定义体裁，规则对它一无所知。
  const mine = [], rest = [];
  for (const name of labels) {
    const model = learn(pool);
    for (const s of target) (s.accept[0] === name ? mine : rest).push({ ...run(model, s, ids[name]), hidden: name });
  }
  out.custom = {
    size: mine.length,
    listed: mine.filter((r) => r.top.slice(0, 3).includes(r.truth)).length,
    clear: mine.filter((r) => r.guess === r.truth).length,
    wrong: rest.filter((r) => r.guess === r.hidden).length,
  };
  const model = learn(pool);
  out.edges = edges().filter((s) => !s.accept.includes(run(model, s).guess)).map((s) => s.id);
  return out;
};
if (require.main === module) {
  const { custom, edges: bad, ...rest } = exports.evaluate();
  for (const [name, s] of Object.entries(rest)) print(name, s);
  console.log('自定义体裁', custom, '边界误判', bad);
}
