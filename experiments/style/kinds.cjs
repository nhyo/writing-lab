// 产品的修改归类，需先编译。用法 node experiments/style/kinds.cjs [dev|holdout|fresh]
const { hunks } = require('../../dist/services/changes');
const { editKind } = require('../../dist/services/feedback');
const { edits, kinds } = require('./score.cjs');
// 前后加上相同文字，模拟修改发生在句子中间。
exports.classify = (before, after) => {
  const [a, b] = [before, after].map((s) => '那时候，' + s + '。我记下了这件事。');
  const { list, coarse } = hunks(a, b);
  return list.some((h) => editKind(a, b, h, coarse) === 'fact') ? '事实' : '表达';
};
if (require.main === module) {
  const split = process.argv[2] ?? 'dev', rows = edits(split);
  console.log(split, kinds(rows, exports.classify), '旧做法', kinds(rows, require('./legacy.cjs').kind));
  for (const r of rows) if (exports.classify(r.before, r.after) !== r.kind) console.log('不符', r.kind, r.before, '→', r.after);
}
