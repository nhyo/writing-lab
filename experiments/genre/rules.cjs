// node experiments/genre/rules.cjs dev|test|fresh|edge [--detail]  （先编译服务端）
// 用产品里的同一份分类代码评测规则版。调规则时只看 dev 和 edge。
const { samples, edges, fresh, holdout } = require('./samples.cjs');
const { classify } = require('../../dist/services/classifier.js');
const { score, print } = require('./metrics.cjs');
const names = {
  'genre-essay': '散文随笔', 'genre-tech': '技术笔记', 'genre-lab': '实验报告', 'genre-diary': '个人日记',
  'genre-reading': '读书笔记', 'genre-opinion': '观点评论', 'genre-paper': '学术论文', 'genre-project': '项目总结',
  'genre-application': '申请文书', 'genre-letter': '书信邮件',
};
exports.names = names;
// 只有突出首选才算给出答案。前三候选单独统计。
exports.predict = (s) => {
  const { state, candidates } = classify(s.title, s.body);
  const top = candidates.map((c) => names[c.genre]);
  return { truth: s.accept[0], guess: state === 'clear' ? top[0] : null, top, state, candidates };
};
exports.rules = (split) => {
  const list = split === 'fresh' ? fresh() : split === 'holdout' ? holdout() : samples().filter((s) => s.split === split);
  return score(list.map(exports.predict), Object.values(names));
};
exports.edgeErrors = () =>
  edges().filter((s) => !s.accept.includes(exports.predict(s).guess)).map((s) => s.id);
if (require.main === module) {
  const [split = 'dev'] = process.argv.slice(2);
  const list = split === 'edge' ? edges() : split === 'fresh' ? fresh() : split === 'holdout' ? holdout() : samples().filter((s) => s.split === split);
  if (process.argv.includes('--detail'))
    for (const s of list) {
      const r = exports.predict(s);
      const ok = s.accept.includes(r.guess);
      const line = r.candidates.slice(0, 3).map((c) => names[c.genre] + ' ' + c.score).join('，');
      console.log(`${ok ? '  ' : r.guess ? '✗ ' : '· '}${s.id} ${r.state} → ${line}`);
      if (!ok) for (const c of r.candidates.slice(0, 2)) console.log('      ' + names[c.genre] + ' ' + c.evidence.map((e) => `${e.kind}[${e.text}]${e.points}`).join(' '));
    }
  if (split === 'edge') console.log('边界误判 ' + (exports.edgeErrors().join('、') || '无'));
  else print(split, exports.rules(split));
}
