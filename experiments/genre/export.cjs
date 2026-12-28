// 导出样本和规则得分，供 personal.py 使用。node experiments/genre/export.cjs > private/genre.json
const { samples, fresh, holdout } = require('./samples.cjs');
const { predict, names } = require('./rules.cjs');
const { classify, mapping } = require('./legacy.cjs');
const all = [...samples(), ...fresh(), ...holdout()].map((s) => {
  const r = predict(s);
  return {
    id: s.id, group: s.group, split: s.split, truth: s.accept[0], title: s.title, body: s.body,
    legacy: mapping[classify(s.body)], state: r.state,
    rules: Object.fromEntries(r.candidates.map((c) => [names[c.genre], c.score])),
  };
});
process.stdout.write(JSON.stringify(all));
