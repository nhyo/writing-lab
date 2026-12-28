// 无建议计入覆盖率与漏判。宏平均 F1 对所有真实类别等权。
exports.score = (rows, labels) => {
  const answered = rows.filter((r) => r.guess);
  const right = rows.filter((r) => r.guess === r.truth);
  const confusion = {};
  for (const r of rows) {
    const line = (confusion[r.truth] ??= {});
    line[r.guess ?? '无建议'] = (line[r.guess ?? '无建议'] ?? 0) + 1;
  }
  const classes = labels.map((label) => {
    const tp = right.filter((r) => r.truth === label).length;
    const actual = rows.filter((r) => r.truth === label).length;
    const predicted = rows.filter((r) => r.guess === label).length;
    return { label, actual, recall: actual ? tp / actual : 0, f1: actual + predicted ? (2 * tp) / (actual + predicted) : 0 };
  });
  return {
    size: rows.length,
    coverage: answered.length / rows.length,
    precision: answered.length ? right.length / answered.length : null,
    accuracy: right.length / rows.length,
    top3: rows.filter((r) => (r.top ?? [r.guess]).slice(0, 3).includes(r.truth)).length / rows.length,
    macroF1: classes.reduce((n, c) => n + c.f1, 0) / classes.length,
    recall: Object.fromEntries(classes.map((c) => [c.label, c.recall])),
    confusion,
  };
};
exports.print = (name, s) =>
  console.log(
    `${name} ${s.size} 篇　覆盖率 ${(s.coverage * 100).toFixed(1)}%　首选准确率 ${((s.precision ?? 0) * 100).toFixed(1)}%　总体命中 ${(s.accuracy * 100).toFixed(1)}%　前三命中 ${(s.top3 * 100).toFixed(1)}%　宏平均 F1 ${s.macroF1.toFixed(3)}`,
  );
