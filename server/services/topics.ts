import { normalize } from './genres';

// Topics are free text, and only an identical name replaces another instruction. These groups find
// names that mean the same thing, so that the author can decide before both reach the model.
const groups = [
  /开头|开篇|开场|首句|第一句|起笔|引入|导语/u,
  /结尾|收尾|末句|最后一句|结语|结束语|收束/u,
  /句长|句子长|长句|短句|长短句|句子节奏/u,
  /段落|分段|段长|成段/u,
  /破折号/u,
  /省略号/u,
  /感叹号|叹号/u,
  /分号/u,
  /连接词|关联词|连词|衔接|过渡/u,
  /语气/u,
  /人称|自称|称呼/u,
  /套式|套话|套语/u,
];
export const sameTopic = (a: string, b: string) => normalize(a) === normalize(b);
export function nearTopic(a: string, b: string) {
  const [x, y] = [normalize(a), normalize(b)];
  if (x === y) return true;
  if (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) return true;
  return groups.some((g) => g.test(x) && g.test(y));
}
