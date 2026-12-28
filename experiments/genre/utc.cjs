// 汇总 utc.py 的得分。node experiments/genre/utc.cjs private/genre.json private/utc.json
// 标签写法、门槛都只用 dev 选定，其余批次只读取结果。
const fs = require('node:fs');
const { score, print } = require('./metrics.cjs');
const [data, utc] = process.argv.slice(2, 4).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const { names, scores } = utc;
const rows = (how, floor, use = (d) => d.split !== 'edge') =>
  data.flatMap((d, i) => {
    if (!use(d)) return [];
    const order = scores[how][i].map((s, k) => [s, names[k]]).sort((a, b) => b[0] - a[0]);
    const top = order.map((x) => x[1]);
    return [{ d, truth: d.truth, top, guess: order[0][0] - order[1][0] >= floor ? top[0] : null }];
  });
const split = (s) => (d) => d.split === s;
const known = (d) => d.split !== 'edge';
console.log('一、每篇都给答案，100 篇');
for (const how of Object.keys(scores)) print(how, score(rows(how, 0), names));
const best = Object.keys(scores)
  .filter((h) => !h.startsWith('别名'))
  .map((h) => [score(rows(h, 0, split('dev')), names).accuracy, h])
  .sort((a, b) => b[0] - a[0])[0][1];
// 门槛取 dev 上首选准确率达到 90% 时覆盖最多的值。
const floors = Array.from({ length: 81 }, (_, i) => i / 10);
const floor = floors.find((f) => { const r = score(rows(best, f, split('dev')), names); return r.coverage && r.precision >= 0.9; });
console.log(`二、按 dev 选定「${best}」，首选领先门槛 ${floor ?? '无法达到 90%'}`);
const ruled = (d) => {
  const order = Object.entries(d.rules).sort((a, b) => b[1] - a[1]);
  return { guess: d.state === 'clear' ? order[0][0] : null, top: order.map((x) => x[0]) };
};
for (const s of ['test', 'fresh', 'holdout']) {
  const list = data.filter(split(s));
  print(s + ' 规则', score(list.map((d) => ({ truth: d.truth, ...ruled(d) })), names));
  print(s + ' UTC 全部作答', score(rows(best, 0, split(s)), names));
  if (floor === undefined) continue;
  print(s + ' UTC 加门槛', score(rows(best, floor, split(s)), names));
  print(s + ' 规则优先，UTC 补充', score(rows(best, floor, split(s)).map(({ d, truth, top, guess }) => {
    const r = ruled(d);
    return { truth, guess: r.guess ?? guess, top: [...new Set([...r.top.slice(0, 2), ...top])] };
  }), names));
}
const edge = rows(best, floor ?? 0, (d) => d.split === 'edge');
console.log(`三、边界例子误判 ${edge.filter((r) => !r.d.accept.includes(r.guess)).length}/${edge.length}`);
const groups = [...new Set(data.filter(known).map((d) => d.group))];
const seen = {};
for (const r of rows(best, 0)) seen[r.guess] = (seen[r.guess] ?? 0) + 1;
console.log('四、首选分布，理想为每类 10 篇', seen);
const same = groups.map((g) => {
  const n = {};
  for (const r of rows(best, 0, (d) => known(d) && d.group === g)) n[r.guess] = (n[r.guess] ?? 0) + 1;
  return `${g} ${Math.max(...Object.values(n))}`;
});
console.log('五、同一题材十种体裁中，判为同一类最多的篇数，理想为 1', same.join('，'));
