// 合成作者。每位作者有已知习惯，每篇文章由固定种子生成，因此答案可核对、结果可重现。
// 文字只承载统计特征，不追求通顺，也不含任何真实文章。
const banks = {
  dev: '窗外的雨停了|楼下的店刚开门|桌上放着旧笔记|风从走廊穿过去|路边的树长高了|老师把灯关掉|车站里人很多|水壶已经烧开|同桌翻到下一页|猫趴在台阶上|信封压在书下面|操场上有人跑步|钥匙留在门上|菜市场很热闹|对面的楼亮了灯|旧相机还能用|日历翻到月底|收音机换了频道|伞靠在墙角|面包刚刚出炉|邻居搬走了家具|地图折成小块|河水退到桥下|铅笔只剩半截',
  holdout: '海面起了薄雾|码头堆着木箱|值班的人换了岗|铁门吱呀作响|灯塔转过一圈|渔网晾在栏杆上|孩子追着纸船|仓库存着去年的盐|早班船准时靠岸|厨房飘出姜味|棋盘缺了一枚子|石阶长满青苔|邮差停下来喝水|屋顶铺着新瓦|围巾落在长椅上|酒馆提前打烊|旧船票夹在书里|锅里炖着萝卜|修表匠低头干活|山路绕过果园|手套少了左边|戏台搭在祠堂前|蜂箱排成一列|井水映着月亮',
};
for (const k in banks) banks[k] = banks[k].split('|');
const links = ['因为', '所以', '但是', '然而', '于是', '而且', '因此', '不过'];
const tails = ['吧', '呢', '啊', '呀'];
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
exports.random = random;
// base 是一般作者各篇的波动范围，high 与 low 是有习惯的作者。chance 项每篇只发生一次或不发生。
const traits = {
  openQuestion: { chance: true, base: 0.25, high: 0.95 },
  closeQuestion: { chance: true, base: 0.25, high: 0.95 },
  closeShort: { chance: true, base: 0.3, high: 0.95 },
  formula: { chance: true, base: 0.25, high: 0.95 },
  sentence: { base: [1.6, 3.4], high: [3.4, 4.2], low: [1.1, 1.6] },
  single: { base: [0.05, 0.5], high: [0.65, 0.9] },
  dash: { base: [0, 0.15], high: [0.25, 0.45] },
  ellipsis: { base: [0, 0.15], high: [0.25, 0.45] },
  link: { base: [0.05, 0.4], high: [0.5, 0.7], low: [0, 0.03] },
  particle: { base: [0, 0.12], high: [0.25, 0.45] },
  self: { base: [0.1, 0.6], high: [0.75, 0.95], low: [0, 0.05] },
};
exports.traits = traits;
exports.habits = Object.entries(traits).flatMap(([k, v]) => ['high', 'low'].filter((d) => v[d]).map((d) => k + ':' + d));
const between = (r, [a, b]) => a + r() * (b - a);
const pick = (r, list) => list[Math.floor(r() * list.length)];

// 文章先生成结构再转成文字，修改序列可在结构上改动，得到真实的前后文本。
function article(r, bank, habits, lapse = 0) {
  const p = {};
  for (const [name, t] of Object.entries(traits)) {
    const dir = habits[name];
    const v = t[dir && r() >= lapse ? dir : 'base'];
    p[name] = t.chance ? r() < v : between(r, v);
  }
  const clause = () => pick(r, bank);
  const sentence = () => {
    const n = Math.max(1, Math.round(p.sentence + r() * 1.6 - 0.8));
    return {
      link: r() < p.link ? pick(r, links) : '',
      self: r() < p.self,
      clauses: Array.from({ length: n }, clause),
      dash: r() < p.dash,
      tail: r() < p.particle ? pick(r, tails) : '',
      end: r() < p.ellipsis ? '……' : '。',
    };
  };
  const paragraphs = [];
  const target = 450 + r() * 550;
  for (let size = 0; size < target; ) {
    const n = r() < p.single ? 1 : 2 + Math.floor(r() * 3);
    const para = Array.from({ length: n }, sentence);
    paragraphs.push(para);
    size += text([para]).length;
  }
  if (p.openQuestion) paragraphs[0][0] = { clauses: ['为什么' + clause()], end: '？' };
  if (p.formula)
    ['首先，', '其次，', '最后，'].forEach((w, i) => {
      const para = paragraphs[Math.min(i + 1, paragraphs.length - 1)];
      para[0] = { ...para[0], formula: para[0].formula || w };
    });
  const last = paragraphs.at(-1);
  if (p.closeQuestion) last.push({ clauses: ['谁会记得' + clause()], end: '？' });
  else if (p.closeShort) last.push({ clauses: [clause()], end: '。' });
  else last.push({ clauses: [clause(), clause(), clause()], end: '。' });
  return paragraphs;
}
const line = (s) =>
  (s.formula || '') + (s.link || '') + (s.self ? '我看见' : '') +
  (s.dash && s.clauses.length > 1
    ? s.clauses[0] + '——' + s.clauses.slice(1).join('，')
    : s.clauses.join('，') + (s.dash ? '——就是这样' : '')) +
  (s.tail || '') + s.end;
const text = (paragraphs) => paragraphs.map((p) => p.map(line).join('')).join('\n\n');

// 一位作者最多三个习惯。结尾的两种写法互斥。
function draw(r, count) {
  const chosen = {};
  const names = Object.keys(traits);
  while (Object.keys(chosen).length < count) {
    const name = pick(r, names);
    if (chosen[name] || (name.startsWith('close') && Object.keys(chosen).some((x) => x.startsWith('close')))) continue;
    chosen[name] = traits[name].low && r() < 0.5 ? 'low' : 'high';
  }
  return chosen;
}
const named = (h) => Object.entries(h).map(([k, d]) => k + ':' + d).sort();
const start = { dev: 610000, holdout: 990000 };
// steady 每篇都遵守，loose 约五分之一的文章例外，none 没有习惯，genre 的习惯只出现在一种体裁。
exports.authors = (split) =>
  ['steady', 'loose', 'none', 'genre'].flatMap((kind, k) =>
    Array.from({ length: kind === 'none' ? 40 : 20 }, (_, i) => {
      const r = random(start[split] + k * 1000 + i);
      const habits = kind === 'none' ? {} : draw(r, kind === 'genre' ? 1 : 1 + Math.floor(r() * 3));
      const articles = Array.from({ length: 12 }, (_, n) => {
        const genre = kind === 'genre' && n % 2 ? '乙' : '甲';
        return { genre, body: text(article(r, banks[split], genre === '甲' ? habits : {}, kind === 'loose' ? 0.2 : 0)) };
      });
      return { id: `${split}-${kind}-${i}`, kind, truth: kind === 'genre' ? [] : named(habits), inGenre: kind === 'genre' ? named(habits) : [], articles };
    }),
  );

// 作者对模型初稿的修改。初稿固定偏好长句、连接词和套式。
const operations = {
  'link:low': (p) => each(p, (s) => ({ ...s, link: '' })),
  'link:high': (p, r) => each(p, (s) => ({ ...s, link: s.link || (s.end === '？' ? '' : pick(r, links)) })),
  'formula:low': (p) => each(p, (s) => ({ ...s, formula: '' })),
  'dash:low': (p) => each(p, (s) => ({ ...s, dash: false })),
  'self:high': (p) => each(p, (s) => ({ ...s, self: s.end !== '？' })),
  'closeQuestion:low': (p) => p.map((x, i) => (i === p.length - 1 ? x.filter((s) => s.end !== '？') : x)),
  'sentence:low': (p) =>
    p.map((x) =>
      x.flatMap((s) =>
        s.clauses.length < 3 || s.end === '？'
          ? [s]
          : [{ ...s, clauses: s.clauses.slice(0, 2), tail: '', end: '。' }, { ...s, link: '', formula: '', self: false, dash: false, clauses: s.clauses.slice(2) }],
      ),
    ),
};
const each = (p, f) => p.map((x) => x.map(f));
exports.operations = Object.keys(operations);
const opposite = { 'link:low': 'link:high', 'link:high': 'link:low' };
// steady 长期偏好，changed 中途改为相反做法，once 只在第一稿大改一次，none 只有零散修改。
exports.editors = (split) =>
  ['steady', 'changed', 'once', 'none'].flatMap((kind, k) =>
    Array.from({ length: 20 }, (_, i) => {
      const r = random(start[split] + 50000 + k * 1000 + i);
      const names = exports.operations.filter((x) => x !== 'link:high');
      const wanted = kind === 'none' ? [] : kind === 'changed' ? ['link:low'] : [...new Set([pick(r, names), pick(r, names)])];
      const drafts = Array.from({ length: 10 }, (_, n) => {
        const before = article(r, banks[split], { link: 'high', sentence: 'high', dash: 'high', self: 'low' });
        for (const [j, w] of ['首先，', '其次，', '最后，'].entries()) {
          const para = before[Math.min(j + 1, before.length - 1)];
          para[0] = { ...para[0], formula: para[0].formula || w };
        }
        if (before.at(-1).at(-1).end !== '？') before.at(-1).push({ clauses: ['谁会记得' + pick(r, banks[split])], end: '？' });
        const now = kind === 'changed' && n >= 5 ? wanted.map((w) => opposite[w]) : kind === 'once' && n ? [] : wanted;
        let after = structuredClone(before);
        for (const name of exports.operations) {
          // 改主意后，初稿的连接词已由规则减少，作者再加回去。
          if (kind === 'changed' && n >= 5 && name === 'link:high') for (const x of before) for (const s of x) s.link = r() < 0.2 ? s.link : '';
          if (r() < (now.includes(name) ? 0.85 : name === 'link:high' ? 0 : 0.08)) after = operations[name](kind === 'changed' && n >= 5 ? structuredClone(before) : after, r);
        }
        // 事实修正和作者新增的句子不代表写法偏好。
        const fact = r() < 0.5;
        const own = r() < 0.4 ? [pick(r, banks[split]) + '，' + pick(r, banks[split]) + '。'] : [];
        // 插在第一段之后，不影响开头和结尾。
        const insert = (p, extra) => [text(p.slice(0, 1)), ...extra, text(p.slice(1))].join('\n\n');
        return {
          before: insert(before, fact ? ['一共整理了五组记录。'] : []),
          after: insert(after, [...(fact ? ['一共整理了三组记录。'] : []), ...own]),
        };
      });
      return { id: `${split}-edit-${kind}-${i}`, kind, truth: kind === 'steady' ? wanted.sort() : kind === 'changed' ? ['link:high'] : [], drafts };
    }),
  );
