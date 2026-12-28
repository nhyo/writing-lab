// 用法 node experiments/style/evaluate.cjs，打印现有做法的基线。
const { createHash } = require('node:crypto');
const { authors, editors } = require('./authors.cjs');
const legacy = require('./legacy.cjs');
const { score, edits, kinds, show } = require('./score.cjs');
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
exports.discovery = (list, find, size) =>
  score(list.map((a) => ({ kind: a.kind, truth: a.truth, guess: find(a.articles.slice(0, size)) })));
exports.learning = (list, learn, size) =>
  score(list.map((a) => ({ kind: a.kind, truth: a.truth, guess: learn(a.drafts.slice(0, size)) })));
exports.baseline = () =>
  Object.fromEntries(
    ['dev', 'holdout'].map((split) => {
      const people = authors(split), changes = editors(split), pairs = edits(split);
      return [split, {
        digests: { authors: digest(people), editors: digest(changes), edits: digest(pairs) },
        discovery: Object.fromEntries([3, 6, 12].map((n) => [n, exports.discovery(people, legacy.discover, n)])),
        learning: exports.learning(changes, legacy.learn, 10),
        kinds: kinds(pairs, legacy.kind),
      }];
    }),
  );
if (require.main === module) {
  if (process.argv.includes('--json')) console.log(JSON.stringify(exports.baseline(), null, 2));
  else
    for (const [split, b] of Object.entries(exports.baseline())) {
      console.log('== ' + split);
      for (const n in b.discovery) console.log(`${n} 篇文章　${show(b.discovery[n])}`);
      console.log('修改归纳　' + show(b.learning));
      console.log(`修改归类　共 ${b.kinds.size} 条，漏判事实 ${b.kinds.missedFacts}，误挡表达 ${b.kinds.blockedWording}`);
    }
}
