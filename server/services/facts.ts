import type { Hunk } from './changes';

// Tells an edit of facts from an edit of wording. Each side is read as an ordered list of factual
// tokens touching the edit. When the lists differ, the edit may have changed a fact. A missed fact
// is worse than a blocked preference, so unclear cases stay facts for the author to decide.
type Token = { start: number; end: number; kind: string; value: string };

const numeral = '零〇一二两三四五六七八九十百千万亿';
// Fixed phrases whose characters look like numbers or negations.
const idioms = new RegExp(
  [
    '(?:另)?一方面|一定程度|某种(?:意义|程度)|一步一步|一点一滴|一五一十|一心一意|一模一样|千篇一律|独一无二',
    '一(?:点儿?|些|下子?|样|直|起|般|旦|边|面|切|致|向|度|再|番|味|律|块儿?|会儿|时|同|并|来|共|路)',
    '七上八下|三心二意|乱七八糟|五颜六色|四面八方|千方百计|千辛万苦|三番五次|接二连三|三三两两|四处|四周|百般|万物|万一',
    `(?<![${numeral}])(?:千万|万分(?!之)|十分(?!钟|之))`,
    '不仅|不但|不过|不管|不论|不断|不禁|不由得|不得不|不妨|不免|不愧|不久|不少|不错|不知不觉|不可思议|了不起|对不起|差不多|忍不住|禁不住|要不',
    '毫无疑问|无疑|无论|无比|无奈|无聊|无所谓|无意中|不可否认|有一天|引起(?:了|过)?[^，。；！？]{0,6}(?:注意|兴趣)|没想到|没关系|未来|未免|是否|否则|非常|除非|莫非|只好|只要',
  ].join('|'),
  'gu',
);
const units = '年|个?月|日|天|周|个?小时|分钟|秒|点|公里|千米|厘米|毫米|米|公斤|千克|斤|克|元|块钱|度|%|％|折|倍';
const number = new RegExp(
  `百分之[${numeral}点\\d.]+|(第?)(?:\\d[\\d,]*(?:\\.\\d+)?|[${numeral}]+(?:点[${numeral}]+)?)\\s*(?:(成)([一二三四五六七八九]?)|(${units}))?`,
  'gu',
);
const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function whole(s: string): number {
  if (/^\d/.test(s)) return Number(s.replaceAll(',', ''));
  if (![...s].some((c) => '十百千万亿'.includes(c))) return Number([...s].map((c) => digits[c]).join(''));
  let total = 0,
    part = 0,
    last = 0;
  for (const c of s) {
    if (c in digits) last = digits[c];
    else if (c === '万' || c === '亿') {
      total = (total + part + last || 1) * (c === '万' ? 1e4 : 1e8);
      part = last = 0;
    } else {
      part += (last || 1) * { 十: 10, 百: 100, 千: 1000 }[c]!;
      last = 0;
    }
  }
  return total + part + last;
}
function amount(s: string) {
  const [a, b = ''] = s.split('点');
  return b && !/^\d/.test(s) ? whole(a) + Number('0.' + whole(b)) : whole(a);
}
function quantity(m: RegExpMatchArray) {
  const text = m[0].replace(/\s/g, '');
  if (text.startsWith('百分之')) return amount(text.slice(3)) + '%';
  const value = text.slice(m[1].length).match(new RegExp(`^(?:[\\d,.]+|[${numeral}]+(?:点[${numeral}]+)?)`, 'u'))![0];
  if (m[2]) return amount(value) * 10 + (m[3] ? digits[m[3]] : 0) + '%';
  const unit = { 日: '天', '％': '%', 公斤: '千克', 千米: '公里', 块钱: '元' }[m[4]] ?? m[4]?.replace('个', '') ?? '';
  return m[1] + amount(value) + unit;
}

// Words inside one group mean the same here, so swapping them is wording.
const groups: [string, string[]][] = [
  ['否定', ['没有|没|未|无', '无法|没法|不能', '不|并非|非']],
  ['职责', ['负责|主管', '主导|带领|牵头|组织', '协助|帮助|帮忙', '参与|参加|加入', '独立|独自|单独', '担任|任职|出任']],
  ['因果', ['因为|由于', '导致|造成|引起|引发']],
  ['确定', ['可能|也许|或许|大概|似乎|恐怕|说不定|未必', '一定|必然|必定|肯定|确定', '证明|证实']],
  ['范围', ['仅仅|仅|只有|只|唯一', '全部|所有|全体', '大部分|多数|大多', '部分|有些|少数|个别', '略有|略微|稍微', '至少|最少', '至多|最多|不超过']],
  ['变化', ['增加|提高|提升|上升|上涨|增长|升高|扩大|延长', '减少|降低|下降|下跌|缩小|缩短']],
  ['立场', ['同意|支持|赞成|接受', '反对|拒绝', '成功', '失败', '正确|是对的', '错误|是错的', '主动|自愿', '被动|被迫|被', '提前|提早', '延期|推迟|延后']],
  ['颜色', ['红', '蓝', '绿', '黄', '黑', '白', '紫', '灰', '橙'].map((c) => c + '色')],
  ['周期', ['每天|每日', '每周|每星期', '每月|每个月', '每年']],
  [
    '时间',
    [
      '今天|今日', '昨天|昨日', '明天|明日', '前天', '后天', '上午', '下午', '早上|早晨|清晨', '中午', '晚上|夜里', '傍晚', '凌晨',
      '今年', '去年', '明年', '上周', '下周', '本周|这周', ...[...'一二三四五六'].map((d) => `(?:周|星期)${d}`), '(?:周|星期)[日天]',
    ],
  ],
];
// These count only when one is replaced by another. Adding or dropping「我」is a matter of style.
const swaps: [string, string[]][] = [
  ['人称', ['一个人|独自一人', '我们|咱们', '我|笔者|本人', '你们', '你|您', '他们|她们', '他|她']],
  ['亲属', ['妈妈|母亲', '爸爸|父亲', '爷爷|祖父', '奶奶|祖母', '外公|姥爷', '外婆|姥姥', '哥哥', '弟弟', '姐姐', '妹妹', '儿子', '女儿', '丈夫', '妻子']],
  ['地点', ['学校|校园', '家里|家中', '公司|单位', '教室', '宿舍', '办公室', '医院', '车站', '机场', '图书馆', '实验室', '商店', '餐厅']],
];
const cities =
  '北京|上海|天津|重庆|广州|深圳|杭州|南京|苏州|武汉|成都|西安|长沙|郑州|济南|青岛|沈阳|大连|哈尔滨|长春|石家庄|太原|合肥|福州|厦门|南昌|昆明|贵阳|南宁|海口|兰州|西宁|银川|乌鲁木齐|拉萨|呼和浩特|香港|澳门|台北';
const person =
  '[赵钱孙李周吴郑王冯陈蒋沈韩杨朱秦许何吕张孔曹严华金魏陶姜谢邹章云苏潘葛范彭鲁韦马方任袁柳唐罗薛雷贺倪汤滕殷毕郝安常乐于傅齐康伍余顾孟黄萧尹姚邵汪毛米戴宋庞熊纪舒屈项祝董梁杜阮蓝季贾江郭梅林钟徐邱高夏蔡田胡凌万管卢丁邓石崔龚程陆段侯武刘叶白赖卓乔温庄柴瞿阎连习艾向古易廖曾]';
const names = new RegExp(`(?:小|老)${person}(?!\\p{Script=Han}?[师板])|${person}(?:老师|教授|同学|先生|女士|经理|主任|医生|师傅|总)`, 'gu');
const words = [...groups, ...swaps].flatMap(([kind, list]) =>
  list.map((source) => ({ kind, value: source.split('|')[0], re: new RegExp(source, 'gu') })),
);

function tokens(body: string, from: number, to: number) {
  // Nothing outside this window can touch the edit.
  const base = Math.max(0, from - 24),
    text = body.slice(base, to + 24);
  const taken = new Uint8Array(text.length);
  const found: Token[] = [];
  const claim = (m: RegExpMatchArray, kind: string, value: string) => {
    const start = m.index!,
      end = start + m[0].length;
    if (taken.subarray(start, end).some(Boolean)) return;
    taken.fill(1, start, end);
    if (kind) found.push({ start: base + start, end: base + end, kind, value });
  };
  for (const m of text.matchAll(/(?:周|星期)[一二三四五六日天]/gu)) claim(m, '时间', m[0].slice(-1));
  for (const m of text.matchAll(/没有?|未/gu)) if (text.startsWith('想到', m.index! + m[0].length)) claim(m, '', '');
  for (const m of text.matchAll(idioms)) claim(m, '', '');
  for (const m of text.matchAll(/头一(?=[次回])/gu)) claim(m, '数字', '第1');
  for (const m of text.matchAll(/一个人(?=[^都也]{0,3}[做去来走住完干])|独自一人/gu)) claim(m, '人称', '一个人');
  for (const m of text.matchAll(number)) claim(m, '数字', quantity(m));
  for (const m of text.matchAll(names)) claim(m, '人物', m[0]);
  for (const m of text.matchAll(new RegExp(cities, 'gu'))) claim(m, '地点', m[0]);
  // Longer words first, so「没有」is not read as「没」and「我们」not as「我」.
  const hits = words.flatMap(({ kind, value, re }) => [...text.matchAll(re)].map((m) => ({ m, kind, value })));
  hits.sort((a, b) => b.m[0].length - a.m[0].length);
  for (const h of hits) claim(h.m, h.kind, h.value);
  // An insertion point touches only what it splits, except that「我」followed by「们」is a new word.
  return found
    .filter((t) =>
      from === to
        ? t.start < from && (t.end > from || (t.end === from && t.kind === '人称'))
        : t.start < to && t.end > from,
    )
    .sort((a, b) => a.start - b.start);
}

export function factual(before: string, after: string, h: Hunk) {
  const old = tokens(before, h.oldStart, h.oldEnd),
    next = tokens(after, h.newStart, h.newEnd);
  const swapped = new Set(swaps.map(([kind]) => kind));
  const kinds = new Set([...old, ...next].map((t) => t.kind));
  for (const kind of kinds) {
    let [a, b] = [old, next].map((list) => list.filter((t) => t.kind === kind).map((t) => t.value));
    if (swapped.has(kind) && (!a.length || !b.length)) continue;
    // 「一个」is usually an article. It is a count only against another number.
    if (kind === '数字' && (!a.length || !b.length) && [...a, ...b].every((v) => v === '1')) continue;
    if (a.join('\n') !== b.join('\n')) return true;
  }
  return false;
}
