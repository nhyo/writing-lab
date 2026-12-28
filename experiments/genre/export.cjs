// 导出样本和规则得分，供 personal.py 与 utc.py 使用。加 --edges 时附上边界例子。node experiments/genre/export.cjs > private/genre.json
const { samples, fresh, holdout, edges } = require('./samples.cjs');
const { predict, names } = require('./rules.cjs');
const { classify, mapping } = require('./legacy.cjs');
const all = [...samples(), ...fresh(), ...holdout(), ...(process.argv.includes('--edges') ? edges() : [])].map((s) => {
  const r = predict(s);
  return {
    id: s.id, group: s.group, split: s.accept.length && edges().some((e) => e.id === s.id) ? 'edge' : s.split, truth: s.accept[0], accept: s.accept, title: s.title, body: s.body,
    legacy: mapping[classify(s.body)], state: r.state,
    rules: Object.fromEntries(r.candidates.map((c) => [names[c.genre], c.score])),
  };
});
process.stdout.write(JSON.stringify(all));
