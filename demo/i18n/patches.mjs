// Rules that read Chinese and have to read English instead: word lists, sentence marks and patterns.
// Everything else in the English edition is a plain translation of the same source. A patch that no
// longer matches its file stops the build.
const s = (file, from, to) => ({ file, from, to });
const han = '\\p{Script=Han}';
const genres = `const english: Rule[] = [
  { genre: 'genre-lab', groups: [titled(1.5, ['an experiment', /\\b(experiment|measur|effect of|comparison of)/i]), words(['repeated measurement', /\\b(repeated|trials?|average of)\\b/i], ['error', /\\berror\\b/i], ['control', /\\bcontrol group\\b/i])] },
  { genre: 'genre-paper', groups: [titled(1.5, ['a study', /\\b(study|review|model) of\\b|^towards?\\b/i]), words(['this paper', /\\b(this|the present) (paper|study)\\b/i], ['earlier work', /\\b(previous|prior|existing) (work|research|studies)\\b/i], ['significance', /\\bp\\s*<\\s*0?\\.\\d|significant(ly)?\\b/i])] },
  { genre: 'genre-tech', groups: [titled(2, ['solving a problem', /\\b(how to|fix|troubleshoot|when the|guide|workflow|setup|notes on)/i]), { kind: '用词', zone: 'body', one: 1, each: 1, cap: 3, facets: [['steps', /^\\s*1\\./m], ['a fault', /\\b(error|fail(s|ed)?|stuck|will not|does not)\\b/i], ['settings', /\\b(version|firmware|settings?|file|column|format|software)\\b/i], ['a warning', /\\b(do not|avoid|never|make sure)\\b/i]] }] },
  { genre: 'genre-diary', groups: [{ kind: '开头', zone: 'opening', one: 2.5, each: 2, cap: 4, facets: [['date', /^\\s*(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|\\d{1,2} (?:january|february|march|april|may|june|july|august|september|october|november|december)|(?:january|february|march|april|may|june|july|august|september|october|november|december) \\d{1,2})\\b/i]] }, words(['today', /\\b(today|tonight|this morning)\\b/i], ['time of day', /\\b(morning|afternoon|evening|woke)\\b/i], ['what comes next', /\\b(tomorrow|next week|remember to)\\b/i], ['mood', /\\b(tired|glad|happy|better|annoyed)\\b/i])] },
  { genre: 'genre-reading', groups: [titled(2.5, ['a book title', /\\b(reading|on “|review of|notes on “)/i]), words(['the author', /\\b(author|editor|translator)\\b/i], ['the book', /\\b(this|the) (little )?book\\b/i], ['a chapter', /\\b(chapter|pages?)\\b/i], ['progress', /\\b(re-?read|finished|halfway)\\b/i])] },
  { genre: 'genre-opinion', groups: [titled(1.5, ['a question or claim', /\\?$|\\b(should|need|why|must)\\b/i]), { kind: '论证', zone: 'body', one: 0.75, each: 1, cap: 4, facets: [['other views', /\\b(some people|critics|people who disagree|someone will say|some say)\\b/i], ['a stand', /\\b(I (think|disagree|used to think)|is worth|should)\\b/i], ['reasoning', /\\b(the problem is|the trouble is|which means|the cost)\\b/i], ['contrast', /\\bnot [^.?!\\n]{1,30} but\\b|\\bis not the same\\b/i]] }] },
  { genre: 'genre-project', groups: [titled(2.5, ['a report', /\\b(report|summary|review|recap|looking back)\\b/i]), words(['progress', /\\b(in total|completed|lent|survived|opened)\\b/i], ['people and dates', /\\b(volunteers?|shifts?|rota|took turns)\\b/i], ['money or figures', /\\b(budget|\\$\\d|per ?cent)|\\d%/i], ['next steps', /\\b(next (term|time|year)|plan to)\\b/i])] },
  { genre: 'genre-application', groups: [titled(2.5, ['an application', /\\b(application|statement of|applying)\\b/i]), words(['applying', /\\bI am (applying|writing to apply)\\b/i], ['hoping for a reply', /\\b(look forward to|would be grateful)\\b/i])] },
  { genre: 'genre-letter', groups: [titled(1, ['a letter', /^(re:|a letter|to )/i]), { kind: '开头', zone: 'opening', one: 2.5, each: 2.5, cap: 2.5, facets: [['greeting', /^\\s*(dear|hi|hello)\\b/i]] }, { kind: '结尾', zone: 'ending', one: 1.5, each: 1.5, cap: 1.5, facets: [['closing', /^\\s*(yours|best|sincerely|regards|love)\\b/i]] }] },
  { genre: 'genre-essay', groups: [words(['senses', /\\b(light|shadow|smell|sound|quiet|wind|colou?r)\\b/i], ['memory', /\\b(remember|used to|years ago|once)\\b/i], ['a likeness', /\\b(like a|as if|as though)\\b/i])] },
];
`;
const people = `const english: [string, string[]][] = [
  ['否定', ["not|n't|never|no|none|without"]],
  ['确定', ['may|might|perhaps|probably|seems?', 'must|certainly|definitely', 'proves?|shows?']],
  ['范围', ['only|just', 'all|every', 'most', 'some|few', 'at least', 'at most|up to']],
  ['变化', ['increased?|rose|grew|raised?', 'decreased?|fell|reduced?|shrank']],
  ['数字', ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'first', 'second', 'third']],
  ['人称', ['we|us|our', 'you|your', 'they|them|their', 'he|him|his', 'she|her', 'I|me|my']],
];
const words = english.flatMap(([kind, list]) =>
  list.map((source) => ({ kind, value: source.split('|')[0], re: new RegExp('\\\\b(?:' + source + ')\\\\b', 'giu') })),
);
void groups;
const chinese = `;
const joined = `
  type Part = { value: string[]; added?: boolean; removed?: boolean };
  function join(parts: Part[]) {
    const out: Part[] = [];
    let removed: string[] = [], added: string[] = [];
    const flushed = () => {
      if (removed.length) out.push({ value: removed, removed: true });
      if (added.length) out.push({ value: added, added: true });
      removed = [];
      added = [];
    };
    parts.forEach((x, i) => {
      const words = x.value.filter((w) => /[a-z0-9]/i.test(w)).length;
      const island = i > 0 && i < parts.length - 1 && words < 4 && !x.value.some((w) => /[\\n.!?]/.test(w));
      if (x.added) added.push(...x.value);
      else if (x.removed) removed.push(...x.value);
      else if (island) {
        added.push(...x.value);
        removed.push(...x.value);
      } else {
        flushed();
        out.push(x);
      }
    });
    flushed();
    return out;
  }
  `;

export const patches = [
  s('server/services/documents.ts', "return han && (han >= words || /[。！？]/u.test(body)) ? 'zh-CN' : words ? 'en' : 'und';", "return words > han ? 'zh-CN' : han ? 'en' : 'und';"),
  s('server/services/changes.ts', "granularity: 'grapheme'", "granularity: 'word'"),
  // Rewritten sentences share many small words. Fewer than four words in common do not split a change.
  s('server/services/changes.ts', 'const end = Date.now() + 80;', joined + 'const end = Date.now() + 80;'),
  s('server/services/changes.ts', 'for (const x of fine) push(', 'for (const x of join(fine)) push('),
  s('server/services/documents.ts', "group_concat(t.name,'，'", "group_concat(t.name,', '"),
  s('client/app.js', "(off ? '恢复' : '排除') +", "(off ? '恢复' : '排除') + ' ' +"),

  s('web/engine.js', '/我们|咱们|我/gu', '/\\b(?:i|me|my|mine|myself|we|us|our|ours|ourselves)\\b/giu'),
  s('web/engine.js', '/因为|所以|但是|然而|于是|如果|虽然|而且|因此|不过|并且|然后|尽管/gu', '/\\b(?:because|so|but|however|then|if|although|though|moreover|therefore|yet|while|unless)\\b/giu'),
  s('server/services/statistics.ts', '/为了|对于|关于|通过|以及|或者|的|地|得|了|着|过|在|把|被|与|和|从|对|向|为|也|就|都|还|才|又|仅/gu', '/\\b(?:the|a|an|of|to|in|on|at|by|for|with|from|and|or|it|that|this|was|is|had|not)\\b/giu'),
  s('server/services/statistics.ts', '/吗|呢|吧|啊|呀|嘛|啦|哇|呗|哦/gu', '/\\b(?:really|just|quite|very|perhaps|maybe|actually|simply)\\b/giu'),
  s('server/services/statistics.ts', '.map((re) => s.text.match(re) ?? [])', '.map((re) => s.text.toLowerCase().match(re) ?? [])'),
  s('server/services/statistics.ts', `/${han}{4,}/gu`, `/[A-Za-z0-9' ]{8,}/gu`),
  s('server/services/statistics.ts', '[...run];', "run.toLowerCase().trim().split(/ +/);"),
  s('server/services/statistics.ts', 'n = 4; n <= 8', 'n = 3; n <= 6'),
  s('server/services/statistics.ts', "chars.slice(i, i + n).join('')", "chars.slice(i, i + n).join(' ')"),
  s('server/services/statistics.ts', 'function occurrences(text: string, phrase: string) {', 'function occurrences(text: string, phrase: string) {\n  text = text.toLowerCase();'),

  s('server/services/features.ts', '/[吗呢吧啊呀嘛啦哇呗哦](?=[^\\p{L}\\p{N}]|$)/gu', '/\\b(?:right|though|really|anyway|you know)(?=[.?!]|$)/giu'),
  s('server/services/features.ts', '/(?:^|[，。；：\\s])(?:首先|其次|再次|最后|第[一二三四五]|其[一二三])[，、：]|综上所述|总而言之|总的来说|由此可见|值得一提的是|值得注意的是|众所周知|不可否认|与此同时|一方面|另一方面/gu', "/\\b(?:first(?:ly)?|second(?:ly)?|third(?:ly)?|finally|lastly),|\\bin conclusion\\b|\\bto sum up\\b|\\boverall,|\\bit is worth noting\\b|\\bneedless to say\\b|\\bat the same time\\b|\\bon the (?:one|other) hand\\b|\\bin today's\\b/giu"),
  s('server/services/intake.ts', '/作者|文章|文中|本文|通常|经常|常常|往往|总是|喜欢|习惯|倾向于?|会|常|的|地|得|了|用|使用|采用|以/gu', '/^(?:the|a|an|of|to|in|on|at|is|are|it|its|and|or|with|by|author|article|usually|often|always|likes?|uses?|using)$/u'),
  s('server/services/intake.ts', '/少|不|避免|没有|无|回避|减|删/u', '/\\b(?:rarely|fewer|avoids?|not|no|without|never|less|cuts?)\\b/iu'),
  s('server/services/intake.ts', "const s = [...text.normalize('NFKC').toLowerCase().replace(/[^\\p{L}\\p{N}]/gu, '').replace(filler, '')];", "return new Set((text.normalize('NFKC').toLowerCase().match(/[a-z0-9']+/gu) ?? []).filter((w) => !filler.test(w)));"),
  s('server/services/intake.ts', '  return new Set(s.length < 2 ? s : s.slice(1).map((c, i) => s[i] + c));', ''),
  s('server/services/topics.ts', '/开头|开篇|开场|首句|第一句|起笔|引入|导语/u', '/\\b(?:opening|opener|first sentence|introduction|beginning)\\b/u'),
  s('server/services/topics.ts', '/结尾|收尾|末句|最后一句|结语|结束语|收束/u', '/\\b(?:ending|closing|last sentence|conclusion)\\b/u'),
  s('server/services/topics.ts', '/句长|句子长|长句|短句|长短句|句子节奏/u', '/sentence (?:length|rhythm)|(?:long|short) sentences/u'),
  s('server/services/topics.ts', '/段落|分段|段长|成段/u', '/paragraph/u'),
  s('server/services/topics.ts', '/破折号/u', '/dash/u'),
  s('server/services/topics.ts', '/省略号/u', '/ellips/u'),
  s('server/services/topics.ts', '/感叹号|叹号/u', '/exclamation/u'),
  s('server/services/topics.ts', '/分号/u', '/semicolon/u'),
  s('server/services/topics.ts', '/连接词|关联词|连词|衔接|过渡/u', '/connective|conjunction|transition/u'),
  s('server/services/topics.ts', '/语气/u', '/\\btone\\b/u'),
  s('server/services/topics.ts', '/人称|自称|称呼/u', '/\\bperson\\b|pronoun/u'),
  s('server/services/topics.ts', '/套式|套话|套语/u', '/stock phrase|clich/u'),

  s('server/services/distill.ts', 'i + 14', 'i + 34'),
  s('server/services/references.ts', "parsed.lang !== 'zh'", "parsed.lang !== 'en'"),
  s('server/services/references.ts', 'shortest = 200', 'shortest = 110'),
  s('server/services/review.ts', '/\\d+(?:\\.\\d+)?%?|[零一二两三四五六七八九十百千万]+(?:组|人|年|月|次|项)|负责|主导|协助|参与|独立|导致|因此|证明|未能|未必|没有|可能|确认|待核实/gu', '/\\d+(?:\\.\\d+)?%?|\\b(?:in charge|led|assisted|took part|alone|caused|therefore|proved?|failed to|may|might|confirmed|to be confirmed|three|four|five|six|seven|eight|nine|ten|sixteen)\\b/giu'),
  s('server/services/review.ts', 'const [word] of text.matchAll(/[\\p{L}\\p{N}]{6,}/gu)', "const word of text.toLowerCase().split(/[^a-z0-9' ]+/u)"),
  s('server/services/review.ts', '[...word];', 'word.trim().split(/ +/);'),
  s('server/services/review.ts', "i + 6 <= chars.length; i++) yield chars.slice(i, i + 6).join('')", "i + 5 <= chars.length; i++) yield chars.slice(i, i + 5).join(' ')"),
  s('server/services/traces.ts', 'p.match(/[^。！？!?\\n]+[。！？!?]*/gu)', 'p.match(/[^.!?\\n]+[.!?]*/gu)'),
  s('server/services/votes.ts', '/[。！？!?\\n]/u', '/[.!?\\n]/u'),
  s('server/services/votes.ts', '/[。！？!?]/gu', '/[.!?]/gu'),
  s('server/services/writing.ts', '/【补写】/g', '/\\[FILL IN\\]/g'),
  s('server/services/similarity.ts', `/${han}+/gu`, '/[A-Za-z]+/gu'),
  s('server/services/similarity.ts', 'const n of [2, 3]', 'const n of [4, 5]'),
  s('server/services/classifier.ts', 'const rules: Rule[] = [', genres + 'const rules: Rule[] = english;\nexport const unused: Rule[] = ['),
  s('server/services/classifier.ts', `original.match(/${han}/gu)`, 'original.match(/[A-Za-z]+/gu)'),
  s('server/services/facts.ts', 'const words = ', people),

  s('server/services/style-replace.ts', `([，,]?)(?=\\${han})`, '(,?)(?= )'),
  s('server/services/style-replace.ts', `(?<=\\${han})(?:\${either(marks)})(?=\\${han}|$)`, '(?<=[A-Za-z])(?:${either(marks)})(?=[A-Za-z ]|$)'),
  s('server/services/style-replace.ts', "[w, w + '，', w + ',']", "[w, w + ',']"),

  ...['merge', 'revisions', 'style', 'writing'].map((f) => s(`client/${f}.js`, "toLocaleString('zh-CN'", "toLocaleString('en-US'")),
  // Lengths are counted in words, not characters.
  s('client/writing.js', 'for (const ch of s) if (!/\\s/u.test(ch)) size++;', "for (const _ of s.matchAll(/[\\p{L}\\p{N}]+(?:['’-]\\p{L}+)*/gu)) size++;"),
  s('server/services/writing.ts', "[...body.replace(/\\s/gu, '')].length", "[...body.matchAll(/[\\p{L}\\p{N}]+(?:['’-]\\p{L}+)*/gu)].length"),
  s('client/writing.js', '/^无标题草稿( · \\d+)?$/', '/^Untitled draft( · \\d+)?$/'),
  s('client/style.js', '。</strong>', '。</strong> '),
  s('client/settings.js', "disabled: '关闭'", "disabled: 'Off'"),
  s('client/app.js', "' · 第 ' + (r.ordinal + 1) + ' 句'", "' · sentence ' + (r.ordinal + 1)"),
  s('server/services/matching.ts', "c.source + ' · 第 ' + c.revision + ' 版'", "c.source + ' · version ' + c.revision"),
];

export const html = [
  ['lang="zh-CN"', 'lang="en"'],
  ['本机文库', 'Your library'],
  ['文库导航', 'Library navigation'],
  ['写作台', 'Writing Desk'],
  ['我的文章', 'My Articles'],
  ['写作风格', 'Writing Styles'],
  ['个人素材', 'Personal Materials'],
  ['旧实验', 'Old Experiments'],
  ['正在打开文库…', 'Opening your library…'],
];

export const sql = {
  散文随笔: 'Personal essay',
  技术笔记: 'Technical note',
  实验报告: 'Lab report',
  个人日记: 'Diary',
  读书笔记: 'Reading note',
  观点评论: 'Opinion',
  学术论文: 'Academic paper',
  项目总结: 'Project report',
  申请文书: 'Application',
  书信邮件: 'Letter or email',
  开头: 'Opening',
  首句含问号: 'The first sentence has a question mark',
  考虑用问题开篇: 'Consider opening with a question',
};
