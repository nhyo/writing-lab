// 只在 dev 上检查测试集难度，并比较几种门槛。这里的做法很粗，不是产品算法，也不读取 holdout。
const { authors, editors, traits, habits, random } = require('./authors.cjs');
const { show } = require('./score.cjs');
const { discovery, learning } = require('./evaluate.cjs');
const count = (s, re) => (s.match(re) || []).length;
function measure(body) {
  const lines = body.split(/\n+/).filter(Boolean);
  const list = lines.map((p) => p.match(/[^。？…]+(?:。|？|……)/gu) || [p]);
  const all = list.flat(), last = all.at(-1);
  return {
    openQuestion: +/？$/.test(all[0]), closeQuestion: +/？$/.test(last),
    closeShort: +(last.length <= 12 && !/？$/.test(last)), formula: +/首先，/.test(body),
    sentence: body.replace(/\s/g, '').length / all.length,
    single: list.filter((x) => x.length === 1).length / list.length,
    dash: count(body, /——/g) / all.length, ellipsis: count(body, /……/g) / all.length,
    link: count(body, /因为|所以|但是|然而|于是|而且|因此|不过/g) / all.length,
    particle: count(body, /[吧呢啊呀](?:。|……)/g) / all.length,
    self: count(body, /我/g) / all.length,
  };
}
exports.measure = measure;
const dev = authors('dev');
// 对比对象取没有习惯的作者各篇中位数，相当于已有充足的对照稿。
const pool = dev.filter((a) => a.kind === 'none').flatMap((a) => a.articles.map((x) => measure(x.body)));
const middle = Object.fromEntries(Object.keys(traits).map((k) => {
  const v = pool.map((p) => p[k]).sort((a, b) => a - b);
  return [k, traits[k].chance ? 0.5 : v[v.length >> 1]];
}));
// slack 为允许的例外篇数。
const same = (slack) => (articles) => {
  const m = articles.map((a) => measure(a.body));
  return habits.filter((h) => {
    const [k, d] = h.split(':');
    return m.filter((x) => (d === 'high' ? x[k] > middle[k] : x[k] < middle[k])).length >= m.length - slack;
  });
};
if (require.main === module) {
  for (const n of [3, 5, 6, 8, 10, 12]) for (const slack of n < 8 ? [0] : [0, 1]) console.log(`${n} 篇，例外不超过 ${slack}　${show(discovery(dev, same(slack), n))}`);
  // 一稿一票。改动达到该特征原有数量的三分之一才计票。
  // 按次数比较。拆句会改变句数，用每句比例会把一种修改误算成好几种。
  const raw = (body) => ({
    ...measure(body),
    ...Object.fromEntries(Object.entries({ link: /因为|所以|但是|然而|于是|而且|因此|不过/g, dash: /——/g, self: /我/g }).map(([k, re]) => [k, count(body, re)])),
  });
  const votes = (drafts) => {
    const out = {};
    for (const d of drafts) {
      const a = raw(d.before), b = raw(d.after);
      for (const k of ['link', 'formula', 'dash', 'self', 'closeQuestion', 'sentence']) {
        const gap = b[k] - a[k], floor = k === 'sentence' ? a[k] * 0.12 : Math.max(a[k] / 3, 1);
        (out[k] ??= []).push(Math.abs(gap) >= floor ? Math.sign(gap) : 0);
      }
    }
    return out;
  };
  const by = (rule) => (drafts) =>
    Object.entries(votes(drafts)).flatMap(([k, v]) => ['high', 'low'].filter((d) => rule(v.map((x) => (d === 'high' ? x : -x)))).map((d) => k + ':' + d));
  const sum = (v) => v.reduce((a, b) => a + b, 0);
  const rules = {
    '原计划，全部记录中至少 3 稿且多于反向两倍': (v) => v.filter((x) => x > 0).length >= 3 && v.filter((x) => x > 0).length > 2 * v.filter((x) => x < 0).length,
    'edit-learner，最近 5 票净 2 票': (v) => sum(v.filter(Boolean).slice(-5)) >= 2,
    '最近 5 票净 3 票': (v) => sum(v.filter(Boolean).slice(-5)) >= 3,
    '最近 6 稿净 3 票，未改动的稿件占位': (v) => sum(v.slice(-6)) >= 3,
  };
  for (const [name, rule] of Object.entries(rules)) for (const n of [4, 8, 10]) console.log(`${name}，${n} 稿　${show(learning(editors('dev'), by(rule), n))}`);
}
