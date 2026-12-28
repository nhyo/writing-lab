// 第六阶段之前的做法，原样保存作为对照，不随产品代码修改。
const facts =
  /\d|[零一二两三四五六七八九十百千万亿]|负责|主导|协助|参与|独立|导致|因此|证明|未|无|没|不|否|可能|因果|仅|参加|完成|改为|担任|任职|增加|减少/u;
exports.kind = (before, after) => (facts.test(before + after) ? '事实' : '表达');
// 当时唯一能自动判断的规则是首句是否提问。
exports.discover = (articles) => {
  const hits = articles.filter((a) => /^[^。！？!?\n]*[？?]/u.test(a.body)).length;
  return hits > articles.length / 2 ? ['openQuestion:high'] : [];
};
// 当时不会从多次修改中归纳。
exports.learn = () => [];
