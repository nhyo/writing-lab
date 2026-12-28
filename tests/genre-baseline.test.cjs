const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, mapping } = require('../experiments/genre/legacy.cjs');
const { edges } = require('../experiments/genre/samples.cjs');
const { legacyBaseline } = require('../experiments/genre/evaluate.cjs');

test('F01 样本清单与旧分类器输出已冻结', () => {
  // 修改样本会让方法之间失去可比性，需要另建清单并说明原因。
  assert.deepEqual(
    JSON.parse(JSON.stringify(legacyBaseline())),
    require('../experiments/genre/baseline-legacy.json'),
  );
});
test('F01 复现误判，单个“实验”就会得到课程报告', () => {
  const sample = edges().find((s) => s.id === 'edge-experiment-metaphor');
  assert.equal(sample.body, '我偶尔觉得人生像一场实验。');
  assert.equal(classify(sample.body), '课程报告');
  assert.equal(sample.accept.includes(mapping['课程报告']), false);
});
