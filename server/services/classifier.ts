// Local, explainable genre suggestions for Chinese articles. A pure function of title and body.
// Scores only order the candidates. They are not probabilities and are never shown as such.
// Bump this whenever a rule, weight or threshold changes, stored suggestions are then recomputed.
export const classifierVersion = 'genre-rules-1';
export const threshold = 3;
export const margin = 1.25;

export type Evidence = {
  kind: string;
  where: string;
  text: string;
  points: number;
  spans: [number, number][];
  // Confirmed articles behind this reason, by id. Titles are looked up when shown.
  samples?: string[];
};
export type Candidate = { genre: string; score: number; evidence: Evidence[] };
export type Outcome = {
  // clear: one candidate stands out. close: several are near. weak: not enough evidence.
  state: 'clear' | 'close' | 'weak';
  candidates: Candidate[];
  // Too little text for any method.
  short?: boolean;
};
type Hit = { text: string; where: string; span?: [number, number] };
// `alone` replaces the group's `one` for cues that say little by themselves.
type Facet = [name: string, pattern: RegExp, alone?: number];
type Group = {
  kind: string;
  zone: 'title' | 'heading' | 'opening' | 'ending' | 'body';
  facets: Facet[];
  // Points for one facet alone, for each facet once two or more agree, and the upper limit.
  one: number;
  each: number;
  cap: number;
};
type Rule = { genre: string; groups: Group[]; conflicts?: { kind: string; when: Facet; zone: Group['zone']; points: number }[] };

const titled = (one: number, ...facets: Facet[]): Group => ({ kind: '标题', zone: 'title', facets, one, each: one, cap: one });
// Single ordinary words are weak on purpose. However often they occur they cannot reach the threshold.
const words = (...facets: Facet[]): Group => ({ kind: '用词', zone: 'body', facets, one: 0.5, each: 0.5, cap: 2 });

const rules: Rule[] = [
  {
    genre: 'genre-lab',
    groups: [
      titled(1, ['实验或测量', /实验|测定|测量|测试|对.{1,12}的影响|的比较$/]),
      {
        kind: '章节组合', zone: 'heading', one: 0.5, each: 1.25, cap: 6,
        facets: [
          ['目的', /^(实验|研究|测试)?目的/],
          ['原理', /^(实验)?原理/],
          ['器材或环境', /^(实验)?(器材|仪器|材料|设备|环境|对象)/],
          ['方法或步骤', /^(实验)?(方法|步骤|过程|设计|对象与方法)/],
          ['数据或结果', /^(实验)?(数据|结果)/],
          ['结论或讨论', /^(实验)?(结论|讨论|误差|分析与讨论|结果与讨论)/],
        ],
      },
      words(['重复测量', /重复.{0,6}[次个]|平行测定|取平均/], ['误差', /误差/], ['对照', /对照组|处理组|自变量|因变量/]),
    ],
    conflicts: [{ kind: '有论文摘要与关键词', when: ['摘要', /^(摘\s*要|关键词)/], zone: 'heading', points: -2 }],
  },
  {
    genre: 'genre-paper',
    groups: [
      titled(1, ['研究式标题', /^(基于|面向|融合).+|.{6,}(研究|方法|模型|估计|因素分析|综述)$/]),
      {
        kind: '章节组合', zone: 'heading', one: 1, each: 1.75, cap: 6,
        facets: [
          ['摘要', /^摘\s*要/],
          ['关键词', /^关键[词字]/],
          ['引言', /^(引言|绪论|前言)/],
          ['文献综述', /^(相关工作|文献综述|研究综述|研究现状)/],
          ['材料与方法', /^(材料与方法|研究方法|研究设计)/],
          ['参考文献', /^参考文献/],
        ],
      },
      {
        kind: '学术表达', zone: 'body', one: 0.75, each: 0.75, cap: 2.25,
        facets: [
          ['本文研究', /本文(提出|采用|构建|研究|利用|的主要贡献)|本研究/],
          ['引用已有研究', /(已有|现有|既有|相关)(研究|文献)/],
          ['文献标注', /\[\d+(?:[-–,，]\d+)*\]|（[^（）]{1,12}[，,]\s*(?:19|20)\d\d）/],
          ['统计检验', /[pP]\s*[<＜]\s*0\.\d+|95%\s*CI|显著(性|正向|负向|增加|降低)/],
        ],
      },
    ],
  },
  {
    genre: 'genre-tech',
    groups: [
      titled(1.5, ['解决问题', /排查|报错|修复|解决(办法|方法)|配置|部署|安装|校准|教程|脚本|接口|代码|怎么|如何|方法$|解析|选型|调试|搭建|教你/]),
      {
        kind: '代码与步骤', zone: 'body', one: 2, each: 1.75, cap: 5,
        facets: [
          ['代码块', /\uE000/],
          ['行内代码', /\uE001/, 1],
          ['编号步骤', /\uE006/, 1],
        ],
      },
      {
        kind: '问题与处理', zone: 'body', one: 0.5, each: 1, cap: 4,
        facets: [
          ['故障现象', /现象[:：]|症状|报错|抛出|异常|失灵|掉线|卡住|崩溃|没有反应|乱码|复位|错在|失效|漏水|无法(启动|读取|连接|识别)/],
          ['原因', /原因是|是因为|最后发现|踩过的坑|问题依旧/],
          ['处理', /处理步骤|解决|修复|排查|换成|升级到|重启|改成|步骤[:：]|退回到|最终方案|先(用|把|取|确认|检查)[^。\n]{2,40}(再|然后|最后)/],
          ['环境与命令', /命令|依赖|版本|固件|日志|参数|缓存|部署|配置|缩进|脚本|电压|接线|时间戳|接口|字段|文件|解析|请求|驱动|供电|模块|规格|型号|格式/],
          ['注意事项', /注意|不要用|常见问题|不适用于|建议(排查|先)|为了避免|可以(防止|避免)|必须[^。\n]{1,20}否则|余量/],
        ],
      },
    ],
    conflicts: [{ kind: '有实验报告章节', when: ['实验目的', /^(实验|研究)?目的/], zone: 'heading', points: -1.5 }],
  },
  {
    genre: 'genre-diary',
    groups: [
      {
        kind: '日期', zone: 'opening', one: 2, each: 1.25, cap: 3.25,
        facets: [
          ['开头的日期', /^\s*\d{1,2}[.\/]\d{1,2}(?![\d.])|^\s*(?:\d{4}\s*年\s*)?[\d一二三四五六七八九十]{1,3}\s*月\s*[\d一二三四五六七八九十]{1,3}\s*[日号]|^\s*(?:周|星期)[一二三四五六日天]/],
          ['天气', /^.{0,16}(?:晴|阴|多云|小雨|大雨|暴雨|雪)[\s。]*$/m, 0.5],
        ],
      },
      {
        kind: '当天经历', zone: 'body', one: 0.5, each: 1, cap: 3.5,
        facets: [
          ['今天', /今天|今晚|今早|今日|假期(第一|最后一)天|现在[^。\n]{0,4}点/],
          ['当天时段', /早上|早晨|上午|中午|下午|傍晚|晚上|昨晚|睡到|起床|十[一二]?点/],
          ['接下来的打算', /明天|早点(睡|躺)|先睡|下周|改天|作业|写完/],
          ['随手记下的心情', /心情|高兴|开心|难过|气得|累坏|累死|好累|好多了|丢人|运气|还没想好|哈哈|睡着了|差点|没讲成|索性|好一会儿/],
        ],
      },
    ],
    conflicts: [
      { kind: '有章节标题', when: ['章节', /^(摘\s*要|关键词|(实验|研究)?(目的|步骤|结果|结论))/], zone: 'heading', points: -2 },
      { kind: '有申请或通知用语', when: ['申请', /恳请|[现特]申请|特此/], zone: 'body', points: -1.5 },
    ],
  },
  {
    genre: 'genre-reading',
    groups: [
      titled(2.5, ['读书标题', /读(书|完|后|《|一本)|读.{0,4}(札记|笔记)|书评|书单|摘[记抄录]|《.+》.{0,4}(读后|笔记|摘|感)|一本.*书/]),
      {
        kind: '围绕一本书', zone: 'body', one: 0.75, each: 1, cap: 4,
        facets: [
          ['作者或编者', /作者|编者|译者/],
          ['书本身', /这本(书|小?册子)|全[书篇]|书中|书里|书的|选集|诗选|小说|译文|那[篇章]|图多字少/],
          ['章节或页码', /第\s*[\d一二三四五六七八九十]+\s*[章页辑节]|前[一二三四五]章|每一章|前两部分|[这那]一[节章]|[几每]篇|几页/],
          ['摘录', /摘录|原文[:：]|有一句|抄一句|照抄|做成卡片/],
          ['阅读进度', /读(到|完|了|下来|者)|重读|再读|看到第|翻完|阅读/],
        ],
      },
      { kind: '引用段落', zone: 'body', one: 0.75, each: 0.75, cap: 0.75, facets: [['引文', /\uE002/]] },
    ],
    conflicts: [{ kind: '有论文摘要与关键词', when: ['摘要', /^(摘\s*要|关键词)/], zone: 'heading', points: -2 }],
  },
  {
    genre: 'genre-opinion',
    groups: [
      titled(1.5, ['表态的标题', /不(该|应|会|能|是|等于|要|必)|别再|应该|应当|正在毁|请先|必须|何必|凭什么|为什么/]),
      {
        kind: '论证', zone: 'body', one: 0.5, each: 1.1, cap: 5,
        facets: [
          ['列出不同看法', /有人(认为|说|会说|嫌|觉得)|反对者|或许有人|也许有人|据说|争论|(这两年|近来|如今)流行|网上|舆论|旁人/],
          ['表明立场', /我(认为|主张|不同意|支持|反对|的主张)|(应该|应当|需要的是|不该)|值得|当然可以|前提是/],
          ['推理', /因此|所以|于是|问题在于|这(说明|暴露|意味着)|意味着|忽略了|可是[^。\n]{2,}|成本|代价/],
          ['对举', /不是[^。？！\n]{1,30}而是|(与其|比起)[^。？！\n]{1,30}不如|不等于|远比|并非|没有必然|却不(值得|该|应)|也不必/],
          ['反问', /(难道|为什么|凭什么|何必|到底)[^。！\n]{0,40}？/],
        ],
      },
    ],
    conflicts: [
      { kind: '有实验或论文章节', when: ['章节', /^(摘\s*要|关键词|(实验|研究)?(目的|步骤|结果))/], zone: 'heading', points: -2 },
      { kind: '围绕一本书展开', when: ['书', /这本书|书中|全书/], zone: 'body', points: -1 },
    ],
  },
  {
    genre: 'genre-project',
    groups: [
      titled(2.5, ['总结类标题', /总结|复盘|结项|回顾$|(工作|运行|阶段)(报告|小结|汇报)/]),
      {
        kind: '总结结构', zone: 'body', one: 0.5, each: 1.1, cap: 4.5,
        facets: [
          ['完成情况', /(累计|共|已|本阶段|超额)(完成|覆盖|开设|举办|绝育|更换|服务|处理|参与)|达到.{0,6}(目标|要求)|按计划.{0,8}交付|完工|开通|试运行|执行情况|一共|平均.{0,8}\d/],
          ['周期与分工', /历时|启动|立项|工期|开工|分工|负责|志愿者|成员|轮值|排班|共同维护|从[^。\n]{2,12}月[^。\n]{0,8}到/],
          ['经费或指标', /预算|经费|资金|支出|结余|\d+(?:\.\d+)?\s*%|比去年|投入|补贴|去年[^。\n]{2,40}现在/],
          ['问题与教训', /不足|主要问题|问题有|教训|仍需改进|不够(及时)?|延期|短板|最难的/],
          ['后续安排', /下一阶段|后续|下学期|明年|今后|改进措施|建议明年|移交|今年改成|(暑期|年底|月前|下半年)[^。\n]{0,10}(将|重新|增加)|将(增加|继续|安排)/],
        ],
      },
    ],
    conflicts: [
      { kind: '有论文摘要与关键词', when: ['摘要', /^(摘\s*要|关键词)/], zone: 'heading', points: -3 },
      { kind: '有申请用语', when: ['申请', /恳请|现申请|我申请|希望申请/], zone: 'body', points: -2 },
    ],
  },
  {
    genre: 'genre-application',
    groups: [
      titled(2.5, ['申请类标题', /申请|应聘|自荐|求职|报名(表|信)|陈述/]),
      {
        kind: '申请内容', zone: 'body', one: 0.75, each: 1.1, cap: 5,
        facets: [
          ['提出申请', /(现|我|想|希望|特)申请|应聘|自荐|申请(加入|担任|主持|领养|调换|资助|在|增设)/],
          ['个人条件', /(我们?|本人)[^。\n]{0,8}(具备|持有|熟悉|曾|是.{0,12}学生|目前)|胜任|兼职|获得过|团队[^。\n]{0,12}(组成|成员)|曾参与/],
          ['承诺或计划', /我承诺|愿意|如(能|果)[^。\n]{0,10}(通过|获得)|我计划|能够完成|(资金|经费)将用于|我们?希望|建成后/],
          ['请求答复', /恳请|期待您|给予.{0,6}机会|希望能有机会|随信附上|请予|望予|审核|附件中有|(明细|详)见附/],
        ],
      },
    ],
  },
  {
    genre: 'genre-letter',
    groups: [
      titled(1, ['邮件式标题', /^(回复|答复|转发|Re)[:：]|^关于.{2,14}$|^致/i]),
      {
        kind: '称呼与落款', zone: 'opening', one: 2, each: 1.5, cap: 3.5,
        facets: [
          ['称呼', /^\s*\uE003/],
          ['问候', /你好|您好|你们好|见信好|最近好吗/, 0.75],
        ],
      },
      {
        kind: '称呼与落款', zone: 'ending', one: 1, each: 1, cap: 3,
        facets: [
          ['结束语', /此致|敬礼|祝[^。\n]{1,10}|盼回信|随时联系|等你消息|谢谢|多穿/],
          ['署名', /\uE004/],
        ],
      },
      { kind: '直接对话', zone: 'body', one: 0.75, each: 0.75, cap: 1.5, facets: [['对收信人说话', /[你您]/], ['请求或告知', /麻烦|想请|拜托|请直接|请先看|收到了|寄|告诉你|附件/]] },
    ],
    conflicts: [{ kind: '有申请用语', when: ['申请', /恳请|[现特]申请|希望申请|想申请|应聘|申请人/], zone: 'body', points: -3.5 }, { kind: '标题写明申请', when: ['申请', /申请|应聘|求职|自荐/], zone: 'title', points: -3 }],
  },
  {
    genre: 'genre-essay',
    groups: [
      {
        kind: '描写与回忆', zone: 'body', one: 0.75, each: 1.1, cap: 4.4,
        facets: [
          ['比喻', /(?:(?<![摄图影录画头偶肖])像(?!素|头|章|机)|仿佛|如同)[^。，\n]{1,20}/],
          ['回忆', /小时候|那时候|从前|很久以前|如今|多年|记得|年轻的时候|后来/],
          ['感官细节', /[^。，\n]{0,8}(阳光|灯光|[晨月日]光|光(?=从|落|照|在|慢)|影子|气味|声音?|呼吸|颜色|安静|风一?吹|[刮起]风|夜里|暗了|叶子|轻轻|细细地)[^。，\n]{0,8}/],
          ['感悟', /原来(?!的)|忽然|忘了|不觉得|我(常常|总|有时|却|才)|难得|犹豫|也(没有|不)(着急|在意|肯)|大概(是|只是)/],
        ],
      },
      { kind: '形式', zone: 'body', one: 0.75, each: 0.75, cap: 0.75, facets: [['连续叙述，没有小标题', /\uE005/]] },
    ],
    conflicts: [
      { kind: '按日期记录当天', when: ['日期', /^\s*(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*日|^\s*(?:周|星期)[一二三四五六日]/], zone: 'opening', points: -2 },
      { kind: '写给具体的人', when: ['称呼', /^\s*\uE003/], zone: 'opening', points: -2 },
      { kind: '以论证为主', when: ['论证', /问题在于|有人(认为|说)|我(认为|主张|不同意)|或许有人/], zone: 'body', points: -1.5 },
      { kind: '围绕一本书展开', when: ['书', /作者|编者|书中|这本书/], zone: 'body', points: -1.5 },
    ],
  },
];

// Section names recognised after optional numbering, for example "二、实验器材" or "【结果】".
const label = /^(?:#{1,6}\s*)?(?:【|[（(]?[一二三四五六七八九十]+[）)、.]\s*|\d+(?:\.\d+)*[.、\s]\s*)?/;
const sectionStart = /^(摘\s*要|关键[词字]|引言|绪论|前言|相关工作|文献综述|研究综述|研究现状|材料与方法|研究方法|研究设计|参考文献|(?:实验|研究|测试)?(?:目的|原理|器材|仪器|材料|设备|环境|对象与方法|对象|方法|步骤|过程|设计|数据记录|数据|结果与讨论|结果|分析与讨论|误差分析|结论|讨论))(?=[\s:：】]|与|及|和|$)/;
const greeting = /^(?:尊敬的|亲爱的|敬爱的)?[^，。！？；\s\d“”]{1,14}(?:[，,]\s*(?:你|您|你们)好)?[：:]$/;

type Line = { text: string; start: number };
// Every replacement keeps the length, so offsets into the text still point at the original article.
const blank = (text: string, mark: string) => mark + text.slice(1).replace(/[^\n]/g, ' ');

function prepare(title: string, original: string) {
  // Very long texts are judged by their two ends, where genre conventions are visible.
  const limit = 20000;
  const cut = original.length > limit * 2;
  // The middle is dropped, not blanked: thousands of blank lines make patterns backtrack.
  let body = cut ? original.slice(0, limit) + original.slice(-limit) : original;
  const shift = cut ? original.length - limit * 2 : 0;
  body = body.replace(/\r/g, ' ');
  body = body.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, (s) => blank(s, '\uE000'));
  body = body.replace(/(?:^(?: {4}|\t)(?=[^\n]*[A-Za-z_])[^\n\u4e00-\u9fff]+$\n?)+/gm, (s) => blank(s, '\uE000'));
  body = body.replace(/`[^`\n]+`/g, (s) => blank(s, '\uE001'));
  body = body.replace(/(?:^[ \t]*>[^\n]*$\n?)+/gm, (s) => blank(s, '\uE002'));
  // Words someone else said are not the author's narration. The quotation marks stay visible.
  body = body.replace(/“[^“”\n]{4,500}”|「[^「」\n]{4,500}」/g, (s) => s[0] + ' '.repeat(s.length - 2) + s.at(-1));

  const lines: Line[] = [];
  let at = 0;
  for (const text of body.split('\n')) {
    if (text.trim()) lines.push({ text, start: at });
    at += text.length + 1;
  }
  const headings: Line[] = [];
  for (const line of lines) {
    const text = line.text.trimStart();
    const skip = text.match(label)![0].length;
    if (sectionStart.test(text.slice(skip)))
      headings.push({ text: text.slice(skip), start: line.start + line.text.length - text.length + skip });
  }
  const mark = (line: Line, sign: string) => {
    body = body.slice(0, line.start) + sign + body.slice(line.start + 1);
    line.text = sign + line.text.slice(1);
  };
  const first = lines[0];
  const named = first && !headings.some((h) => h.start < first.start + first.text.length);
  let name = '';
  if (first && named && lines.length > 1 && greeting.test(first.text.trim())) {
    name = first.text.trim();
    mark(first, '\uE003');
  }
  // A signature is a short last line without punctuation, optionally followed by a date.
  let last = lines.length - 1;
  const date = /^\s*[\d一二三四五六七八九十]{1,3}\s*月\s*[\d一二三四五六七八九十]{1,3}\s*日.{0,2}$/;
  if (last > 1 && date.test(lines[last].text)) last--;
  let signed = '';
  if (last > 1 && /^\s*(?:[^\s，。！？；：:、\d-]{1,5}\s?){1,3}$/.test(lines[last].text) && lines[last].text.trim().length <= 10 && /[。！？～~]\s*$|敬礼|谢谢/.test(lines[last - 1].text)) {
    signed = lines[last].text.trim();
    mark(lines[last], '\uE004');
  }
  // Marked here with a line scan. A pattern spanning lines would be quadratic on long lists.
  const steps = lines.map((l) => /^\s*([12])[.、)）]/.exec(l.text)?.[1]);
  const begin = steps.indexOf('1');
  const stepped = begin >= 0 && steps.indexOf('2', begin) > 0 ? lines[begin] : undefined;
  const listed = lines.filter((l) => /^\s*(?:[-*+]|\d+[.、)）])\s/.test(l.text)).length;
  const prose = !headings.length && !listed && !/[\uE000\uE001]/.test(body) && lines.length > 1 && !/\d{2,}/.test(body);
  const opening = lines.slice(0, 2);
  const ending = lines.slice(-4);
  return { title: title.trim(), body, lines, headings, opening, ending, name, signed, prose, stepped, limit, shift };
}
type Prepared = ReturnType<typeof prepare>;

function find(p: Prepared, zone: Group['zone'], [name, pattern]: Facet): Hit | undefined {
  const locate = (start: number) => {
    if (start < (p.lines[0]?.start ?? 0) + 60 || start < p.body.length * 0.15) return '开头';
    return start > p.body.length * 0.85 ? '结尾' : '正文';
  };
  if (zone === 'title') return pattern.test(p.title) ? { text: name, where: '标题' } : undefined;
  if (zone === 'heading') {
    const h = p.headings.find((x) => pattern.test(x.text));
    if (!h) return undefined;
    const text = h.text.match(sectionStart)![0];
    return { text, where: '小标题', span: [h.start, h.start + text.length] };
  }
  const special: Record<string, string> = { '\uE003': p.name, '\uE004': p.signed };
  const scan = (text: string, offset: number, where?: string): Hit | undefined => {
    const m = pattern.exec(text);
    if (!m) return undefined;
    const lead = m[0].length - m[0].trimStart().length;
    const start = offset + m.index + lead;
    const matched = m[0].trim();
    const known = special[matched[0]];
    if (known) return { text: known, where: where ?? '正文', span: [start, start + known.length] };
    const symbol = /^[\uE000-\uE002\uE005]/.test(matched);
    return {
      text: symbol || matched.length > 14 || matched.includes('\n') ? name : matched,
      where: where ?? locate(start),
      span: [start, start + (symbol ? 1 : matched.length)],
    };
  };
  if (zone === 'body') {
    if (pattern.source === '\\uE005') return p.prose ? { text: name, where: '全文' } : undefined;
    if (pattern.source === '\\uE006')
      return p.stepped && { text: name, where: locate(p.stepped.start), span: [p.stepped.start, p.stepped.start + p.stepped.text.length] };
    return scan(p.body, 0);
  }
  for (const line of zone === 'opening' ? p.opening : p.ending) {
    const hit = scan(line.text, line.start, zone === 'opening' ? '开头' : '结尾');
    if (hit) return hit;
  }
  // A dated title such as "10 月 6 日 晴" opens a diary as well as a first line does.
  if (zone === 'opening' && !pattern.source.includes('\\uE') && pattern.test(p.title)) return { text: p.title.slice(0, 14), where: '标题' };
  return undefined;
}

export function classify(title: string, original: string): Outcome {
  const han = (original.match(/\p{Script=Han}/gu) ?? []).length;
  // Distinct characters, so repeating one word does not look like an article.
  const variety = new Set(original.match(/\p{Script=Han}/gu)).size;
  if (han < 24 || variety < 16) return { state: 'weak', candidates: [], short: true };
  const p = prepare(title, original);
  const place = ([a, b]: [number, number]): [number, number] =>
    a < p.limit ? [a, b] : [a + p.shift, b + p.shift];
  const found = rules
    .map((rule): Candidate => {
      const evidence: Evidence[] = [];
      for (const g of rule.groups) {
        const found = g.facets.flatMap((f) => {
          const hit = find(p, g.zone, f);
          return hit ? [{ ...hit, alone: f[2] ?? g.one }] : [];
        });
        if (!found.length) continue;
        const hits: Hit[] = found;
        const points = found.length === 1 ? found[0].alone : Math.min(g.cap, found.length * g.each);
        evidence.push({
          kind: g.kind,
          where: [...new Set(hits.map((h) => h.where))].join('、'),
          text: [...new Set(hits.map((h) => h.text))].slice(0, 4).join('、'),
          points,
          spans: hits.flatMap((h) => (h.span ? [place(h.span)] : [])),
        });
      }
      if (evidence.length)
        for (const c of rule.conflicts ?? []) {
          const hit = find(p, c.zone, c.when);
          if (hit) evidence.push({ kind: '不符之处', where: hit.where, text: c.kind, points: c.points, spans: hit.span ? [place(hit.span)] : [] });
        }
      const score = evidence.reduce((n, e) => n + e.points, 0);
      return {
        genre: rule.genre,
        score: Math.round(score * 100) / 100,
        evidence: evidence.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)),
      };
    })
    .filter((c) => c.score >= 1);
  return settle(found);
}
export function settle(all: Candidate[]): Outcome {
  const candidates = [...all].sort((a, b) => b.score - a.score || a.genre.localeCompare(b.genre));
  const [best, next] = candidates;
  const state = !best || best.score < threshold ? 'weak' : best.score - (next?.score ?? 0) < margin ? 'close' : 'clear';
  return { state, candidates: candidates.slice(0, 4) };
}
