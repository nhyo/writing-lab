const fs = require('node:fs');
const path = require('node:path');
// 每位作者一行，guess 与 truth 都是习惯编号。没有习惯的作者单独统计误报。
exports.score = (rows) => {
  const hit = rows.flatMap((r) => r.guess.filter((g) => r.truth.includes(g))).length;
  const guessed = rows.flatMap((r) => r.guess).length;
  const actual = rows.flatMap((r) => r.truth).length;
  const blank = rows.filter((r) => r.kind === 'none');
  return {
    authors: rows.length,
    guessed,
    precision: guessed ? hit / guessed : null,
    recall: actual ? hit / actual : null,
    falsePerBlank: blank.length ? blank.flatMap((r) => r.guess).length / blank.length : null,
  };
};
exports.edits = (split) =>
  fs
    .readFileSync(path.join(__dirname, 'edits.txt'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('|'))
    .filter((c) => c[3] === split)
    .map(([before, after, kind]) => ({ before, after, kind }));
// 漏判的事实最危险，会让数字或否定的修改变成写法偏好。
exports.kinds = (rows, classify) => {
  const out = { size: rows.length, missedFacts: 0, blockedWording: 0 };
  for (const r of rows) {
    const got = classify(r.before, r.after);
    if (r.kind === '事实' && got !== '事实') out.missedFacts++;
    if (r.kind === '表达' && got === '事实') out.blockedWording++;
  }
  return out;
};
exports.show = (s) =>
  `${s.authors} 位　候选 ${s.guessed}　准确率 ${s.precision === null ? '无' : (100 * s.precision).toFixed(1) + '%'}　召回率 ${s.recall === null ? '无' : (100 * s.recall).toFixed(1) + '%'}　无习惯作者平均误报 ${s.falsePerBlank === null ? '无' : s.falsePerBlank.toFixed(2)}`;
