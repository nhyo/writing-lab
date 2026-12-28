// node experiments/genre/evaluate.cjs [--write]
// 样本均为人工编写的合成文本，只用于比较方法和检验边界，不能代表真实文库的准确率。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { samples, edges } = require('./samples.cjs');
const { classify, mapping } = require('./legacy.cjs');
const { score } = require('./metrics.cjs');

const file = path.join(__dirname, 'baseline-legacy.json');
const digest = (name) =>
  createHash('sha256')
    .update(fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n/g, '\n'))
    .digest('hex');
exports.legacyBaseline = () => {
  const list = samples();
  const labels = [...new Set(list.map((s) => s.accept[0]))];
  const rows = (split) =>
    list
      .filter((s) => s.split === split)
      .map((s) => ({ truth: s.accept[0], guess: mapping[classify(s.body)] }));
  return {
    samples: { 'samples.txt': digest('samples.txt'), 'edge-cases.txt': digest('edge-cases.txt') },
    outputs: Object.fromEntries([...list, ...edges()].map((s) => [s.id, classify(s.body)])),
    dev: score(rows('dev'), labels),
    test: score(rows('test'), labels),
    edgeErrors: edges()
      .filter((s) => !s.accept.includes(mapping[classify(s.body)]))
      .map((s) => s.id),
  };
};
if (require.main === module) {
  const result = exports.legacyBaseline();
  if (process.argv.includes('--write')) fs.writeFileSync(file, JSON.stringify(result, null, 1) + '\n');
  const { dev, test, edgeErrors } = result;
  for (const [name, s] of Object.entries({ 开发集: dev, 测试集: test }))
    console.log(
      `${name} ${s.size} 篇　覆盖率 ${(s.coverage * 100).toFixed(1)}%　首选准确率 ${(s.precision * 100).toFixed(1)}%　总体命中 ${(s.accuracy * 100).toFixed(1)}%　宏平均 F1 ${s.macroF1.toFixed(3)}`,
    );
  console.log('边界误判 ' + edgeErrors.join('、'));
}
