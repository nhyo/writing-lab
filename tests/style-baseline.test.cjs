const test = require('node:test');
const assert = require('node:assert/strict');
const { baseline } = require('../experiments/style/evaluate.cjs');
const { authors, editors, habits } = require('../experiments/style/authors.cjs');
const { score, edits } = require('../experiments/style/score.cjs');

test('H01 合成作者、修改序列与现有做法的基线已冻结', () => {
  // 改动生成器或样本会让方法之间失去可比性，需要另建一份并说明原因。
  assert.deepEqual(JSON.parse(JSON.stringify(baseline())), require('../experiments/style/baseline.json'));
});
test('H01 开发集与保留集不共用文字，答案都是已定义的习惯', () => {
  const [dev, holdout] = ['dev', 'holdout'].map((s) => authors(s));
  const parts = (list) => new Set(list.flatMap((a) => a.articles.flatMap((x) => x.body.match(/\p{Script=Han}{8,}/gu) ?? [])));
  const seen = parts(dev);
  assert.equal([...parts(holdout)].some((x) => seen.has(x)), false);
  const pairs = new Set(edits('dev').map((x) => x.before + x.after));
  assert.equal(edits('holdout').some((x) => pairs.has(x.before + x.after)), false);
  for (const a of [...dev, ...holdout]) {
    assert.equal(a.articles.length, 12);
    assert.ok([...a.truth, ...a.inGenre].every((h) => habits.includes(h)));
    assert.equal(a.kind === 'none' && a.truth.length > 0, false);
  }
  for (const e of editors('dev')) assert.ok(e.kind === 'steady' || e.kind === 'changed' ? e.truth.length : !e.truth.length);
});
test('H01 评分把误报、漏报和没有习惯的作者分开计算', () => {
  const s = score([
    { kind: 'steady', truth: ['a', 'b'], guess: ['a', 'c'] },
    { kind: 'none', truth: [], guess: ['a'] },
    { kind: 'none', truth: [], guess: [] },
  ]);
  assert.deepEqual([s.guessed, s.precision, s.recall, s.falsePerBlank], [3, 1 / 3, 1 / 2, 1 / 2]);
});
test('H02 数字、否定、职责等变化归为事实，套话和同义替换归为表达', () => {
  const { classify } = require('../experiments/style/kinds.cjs');
  const { kinds } = require('../experiments/style/score.cjs');
  // 规则写完后首次运行 fresh，漏判 7 对、误挡 5 对，随后补充了词表。
  for (const split of ['dev', 'holdout', 'fresh']) {
    const s = kinds(edits(split), classify);
    assert.equal(s.missedFacts, 0, split);
    assert.ok(s.blockedWording <= 1, split);
  }
  const fact = (a, b) => assert.equal(classify(a, b), '事实', a + ' → ' + b);
  const wording = (a, b) => assert.equal(classify(a, b), '表达', a + ' → ' + b);
  // 差异按单字对齐，只剩“十”移动时也要还原成完整的数字。
  fact('共有十二人', '共有二十人');
  fact('五组', '');
  fact('', '不');
  fact('三天', '三周');
  wording('1,200 元', '一千二百元');
  wording('一个很好的想法', '很好的想法');
  wording('两点五公里', '2.5 千米');
  fact('二十分', '三十分');
  wording('他负责整理数据', '数据由他负责整理');
});
