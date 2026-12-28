// 评测从修改中归纳偏好，直接运行产品算法，需先编译。
// 用法 node experiments/style/learning-eval.cjs [dev|holdout] [--wrong]
// holdout 只在算法定稿后运行一次，结果写入 README。
const { editors } = require('./authors.cjs');
const { score, show } = require('./score.cjs');
const { castVotes, tally } = require('../../dist/services/votes');
const { learnable } = require('../../dist/services/templates');

// 前后对调后，偏好也随之反向。追加的结尾不算对模型文字的修改，“句子较长”没有模板，两者不作答案。
const flip = (h) => (h.endsWith('low') ? h.replace('low', 'high') : h.replace('high', 'low'));
const none = ['closeQuestion:high', 'sentence:high'];
exports.run = (split, reverse, sizes = [3, 4, 6, 8, 10]) => {
  const people = editors(split).map((e) => {
    const votes = e.drafts.map((d) => {
      const [before, after] = reverse ? [d.after, d.before] : [d.before, d.after];
      return castVotes([{ before, after, ranges: [[0, before.length, '']], pasted: [] }]);
    });
    return { ...e, votes, truth: reverse ? e.truth.map(flip).filter((x) => !none.includes(x)) : e.truth };
  });
  return sizes.map((n) => ({
    n,
    // 刚改主意的第六、七稿处于过渡期，没有明确答案，不计分。
    rows: people.filter((e) => e.kind !== 'changed' || n < 6 || n > 7).map((e) => ({
      kind: e.kind,
      // 改主意发生在第六稿，之前的正确答案是原来的做法。
      truth: e.kind !== 'changed' || n > 5 ? e.truth : e.truth.map(flip),
      guess: learnable.filter((id) => tally(e.votes.slice(0, n), ...id.split(':')) >= 3),
    })),
  }));
};
if (require.main === module) {
  const split = process.argv[2] ?? 'dev';
  for (const reverse of [false, true]) {
    const all = exports.run(split, reverse), by = {};
    console.log(reverse ? '\n前后对调' : '原序列');
    for (const { n, rows } of all) console.log(`${n} 稿　${show(score(rows))}`);
    for (const { n, rows } of all)
      for (const r of rows) {
        for (const g of r.guess) {
          const t = (by[g] ??= { ok: 0, bad: 0, why: [] });
          if (r.truth.includes(g)) t.ok++;
          else (t.bad++, t.why.push(`${r.kind}${n}:${r.truth}`));
        }
      }
    for (const [k, t] of Object.entries(by).sort()) console.log(`  ${k}　${t.ok}/${t.ok + t.bad}` + (process.argv.includes('--wrong') && t.bad ? '　' + t.why.join(' | ') : ''));
  }
}
