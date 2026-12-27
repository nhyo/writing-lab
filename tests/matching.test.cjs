const test = require('node:test');
const assert = require('node:assert/strict');
const { rank, terms } = require('../dist/services/matching');

// Fixed examples and relevance judgments, deliberately independent of personal data.
const docs = [
  '校园地图项目总结',
  '校园地图项目的冬季无障碍路线，实测坡道结冰后电梯要多走一百米。',
  '在校园地图项目中核对跨楼层的连通性，修复了楼梯间断开的边。',
  '项目总结：地图绘制',
  '实习总结：整理数据库索引，比较 SQLite 查询计划和平均响应时间。',
  '数据库项目总结',
  '校园地图上标注急救站和饮水机。',
  '我在实验室用路由器记录 UDP 丢包，按五分钟分组。',
  '实验记录：对比 TCP 慢启动和拥塞控制。',
  '冬季随笔：我在图书馆门口等公交车。',
  '读书笔记：词元采样和语言模型的生成策略。',
  '实习总结：课程作业批改反馈。',
];
const cases = [
  ['校园地图项目总结，冬季无障碍', 1],
  ['校园地图项目总结，跨楼层连通性', 2],
  ['校园地图项目总结', 0],
  ['数据库项目总结 SQLite 索引', 4],
  ['急救站', 6],
  ['记录 udp 丢包', 7],
  ['实验记录 TCP', 8],
  ['等公交车', 9],
  ['读书笔记 词元采样', 10],
  ['课程作业批改', 11],
  ['路由器 实验记录', 7],
  ['冬季随笔', 9],
];
function cosine(query, values) {
  const wanted = new Set(terms(query));
  return values
    .map((value) => {
      const tokens = new Set(terms(value));
      const hits = [...tokens].filter((t) => wanted.has(t)).length;
      return { value, score: hits / Math.sqrt(Math.max(1, tokens.size * wanted.size)) };
    })
    .sort((a, b) => b.score - a.score);
}
test('BM25 与原二值余弦比较，命中按第一项计算', (t) => {
  function evaluate(fn) {
    const ranks = cases.map(
      ([q, index]) => fn(q, docs, (s) => s).findIndex((x) => x.value === docs[index] && x.score > 0) + 1,
    );
    return {
      top: ranks.filter((x) => x === 1).length,
      mrr: ranks.reduce((n, k) => n + (k ? 1 / k : 0), 0) / cases.length,
      ranks,
    };
  }
  const a = evaluate(cosine),
    b = evaluate(rank);
  t.diagnostic(JSON.stringify({ cosine: a, bm25: b }));
  assert.ok(b.top >= a.top && b.mrr >= a.mrr);
});
test('BM25 空集合、重复、并列、单候选、大小写和长度归一', () => {
  const score = (q, items) => rank(q, items, (s) => s);
  assert.deepEqual(score('地图', []), []);
  assert.deepEqual(
    score('地图', ['', '！']).map((x) => x.score),
    [0, 0],
  );
  assert.deepEqual(
    score('地图', ['路线', '雨天']).map((x) => x.value),
    ['路线', '雨天'],
  );
  assert.ok(Math.abs(score('ＵＤＰ', ['udp'])[0].score - Math.log(4 / 3)) < 1e-9);
  assert.deepEqual(score('地图 地图', ['地图', '地图 寻路']), score('地图', ['地图', '地图 寻路']));
  assert.equal(score('地图', ['地图 往返', '地图'])[0].value, '地图');
});
