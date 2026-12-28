import type { Resources } from './resources';

// Word positions with parts of speech for closed-class words. ICU only finds word boundaries, and
// often glues a particle to its verb. The lexicon corrects that. Anything the rules cannot settle
// is 未知, because a wrong label is worse than none.
export type Token = { start: number; end: number; text: string; pos: string };
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const han = /^\p{Script=Han}+$/u;
const tails = '了着过得地的';
const moods = '吗呢吧啊呀嘛啦哇呗哦';
const openers = '在对向从被给用比和与跟同为把';

const known = new WeakMap<Resources['lexicon'], { words: Map<string, string>; whole: Set<string>; verbs: Set<string> }>();
function prepare(lexicon: Resources['lexicon']) {
  let ready = known.get(lexicon);
  if (!ready) {
    ready = { words: new Map(Object.entries(lexicon.words)), whole: new Set(lexicon.whole), verbs: new Set(lexicon.verbs) };
    known.set(lexicon, ready);
  }
  return ready;
}

export function tokenize(text: string, lexicon: Resources['lexicon']): Token[] {
  const { words, whole, verbs } = prepare(lexicon);
  const known = (w: string) => words.has(w) || whole.has(w);
  const tokens: Token[] = [];
  const push = (start: number, word: string) => tokens.push({ start, end: start + word.length, text: word, pos: '' });
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    if (!isWordLike || segment.length < 2 || !han.test(segment) || known(segment) || verbs.has(segment)) {
      push(index, segment);
      continue;
    }
    // Split only where every piece is recognised: 去了 → 去｜了, 他在 → 他｜在, 也没 → 也｜没.
    const last = segment.at(-1)!;
    const head = segment.slice(0, -1);
    const first = segment[0];
    const rest = segment.slice(1);
    const repeated = /^(.)\1$|^(.)\2(.)\3$/u.test(head);
    if ((tails + moods).includes(last) && (verbs.has(head) || (last === '地' && repeated) || (moods.includes(last) && known(head)))) {
      push(index, head);
      push(index + head.length, last);
    } else if ((openers + tails).includes(last) && words.get(head) === '代词') {
      push(index, head);
      push(index + head.length, last);
    } else if (last === '把' && /^[一二两三四五六七八九十几]+$/u.test(head)) {
      push(index, head);
      push(index + head.length, last);
    } else if ((words.has(first) || tails.includes(first)) && (words.has(rest) || verbs.has(rest))) {
      push(index, first);
      push(index + 1, rest);
    } else push(index, segment);
  }

  const verb = (t?: Token) => !!t && (verbs.has(t.text) || (!known(t.text) && han.test(t.text) && t.text.length <= 2 && verbs.has(t.text.at(-1)!)));
  const nominal = (t?: Token) => !!t && han.test(t.text) && !verbs.has(t.text) && (!words.has(t.text) || words.get(t.text) === '代词');
  const breaks = (t?: Token) => !t || !/[\p{L}\p{N}]/u.test(t.text);
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    // Later words in the same clause decide between a preposition and a full verb.
    const ahead = (from: number) => {
      for (let k = from; !breaks(tokens[k]); k++) if (verb(tokens[k])) return true;
      return false;
    };
    t.pos = breaks(t)
      ? '标点'
      : (() => {
          switch (t.text) {
            case '的':
              return prev && !breaks(prev) ? '助词' : '未知';
            case '了':
              return prev && !breaks(prev) ? '助词' : '未知';
            case '着':
              return verb(prev) ? '助词' : '未知';
            case '过':
              return verb(prev) ? '助词' : breaks(prev) || words.has(prev.text) ? '动词' : '未知';
            case '得':
              return verb(prev) ? '助词' : words.get(prev?.text ?? '') === '副词' || words.get(prev?.text ?? '') === '代词' ? '助动词' : '未知';
            case '地':
              return prev && /^(.)\1$|^(.)\2(.)\3$/u.test(prev.text) ? '助词' : breaks(prev) ? '名词' : '未知';
            case '把':
              return /[\p{Nd}一二两三四五六七八九十几这那]$/u.test(prev?.text ?? '') ? '量词' : nominal(next) && ahead(i + 2) ? '介词' : '未知';
            case '在':
              return next && verbs.has(next.text) ? '副词' : nominal(next) && !verbs.has(next!.text[0]) ? (ahead(i + 2) || verb(prev) ? '介词' : '动词') : '未知';
            case '对':
              return nominal(next) ? '介词' : breaks(next) ? '形容词' : '未知';
            case '从':
            case '向':
              return nominal(next) ? '介词' : '未知';
            case '给':
            case '用':
            case '比':
              return nominal(next) && ahead(i + 2) ? '介词' : breaks(tokens[i + 2]) && nominal(next) ? '动词' : '未知';
            case '和':
            case '与':
              return !nominal(prev) || !nominal(next) ? '未知' : /^(?:一起|一样|相比|不同|相同)$/u.test(tokens[i + 2]?.text ?? '') ? '介词' : '连词';
            case '跟':
            case '同':
              return nominal(next) && ahead(i + 2) ? '介词' : '未知';
            default:
              return moods.includes(t.text) && t.text.length === 1
                ? breaks(next)
                  ? '语气词'
                  : '未知'
                : (words.get(t.text) ?? (verbs.has(t.text) ? '动词' : '未知'));
          }
        })();
  });
  return tokens;
}
