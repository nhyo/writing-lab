import { baseline, enough, type Baseline, type Direction } from './baseline';
import { features } from './features';
import type { Sample } from './statistics';

// Writing rules that this machine can check by itself. Each one names a trait and a direction.
// Only templates that reached the required accuracy on the synthetic authors belong here, see
// experiments/style/README.md. The advice is what a confirmed rule sends to the model.
type Template = { trait: string; direction: Direction; topic: string; statement: string; advice: string };
const t = (id: string, topic: string, statement: string, advice: string): Template => {
  const [trait, direction] = id.split(':') as [string, Direction];
  return { trait, direction, topic, statement, advice };
};
export const templates: Template[] = [
  t('openQuestion:high', '开头', '首句是提问', '用一个问题开头'),
  t('closeQuestion:high', '结尾', '末句是提问', '用一个问题结尾'),
  t('closeQuestion:low', '结尾', '不以提问结尾', '结尾不要用提问'),
  t('closeShort:high', '结尾', '以短句收尾', '最后一句写得简短，不超过 12 个字'),
  t('sentence:low', '句子长度', '句子较短', '多用短句，一句只讲一件事'),
  t('single:high', '段落', '常用一句话单独成段', '适当让一句话单独成段'),
  t('dash:high', '破折号', '常用破折号', '适当使用破折号补充说明'),
  t('dash:low', '破折号', '少用破折号', '尽量不用破折号'),
  t('ellipsis:high', '省略号', '常用省略号', '适当使用省略号'),
  t('link:high', '连接词', '常用连接词', '用连接词写明句子之间的关系'),
  t('link:low', '连接词', '少用连接词', '少用“因为”“但是”“因此”等连接词'),
  t('particle:high', '语气词', '句末常带语气词', '适当在句末使用语气词'),
  t('self:high', '人称', '常用第一人称', '多用第一人称叙述'),
  t('self:low', '人称', '少用第一人称', '少用第一人称'),
  t('formula:high', '套式用语', '常用“首先、其次、最后”等套式', '用“首先、其次、最后”等说法分层'),
  t('formula:low', '套式用语', '少用“首先、其次、最后”等套式', '不用“首先、其次、最后”“综上所述”等套式'),
];
export const templateId = (x: { trait: string; direction: Direction }) => x.trait + ':' + x.direction;
export const findTemplate = (id: string) => templates.find((x) => templateId(x) === id);

type Trait = Baseline[number];
// Without drafts to compare with, only an opening or ending that every article shares can be proposed.
// How often a word is "many" depends on the comparison, so those traits have to wait.
function shared(r: Trait) {
  if (!r.feature.flag || r.usual !== null || !r.known || r.mixed) return false;
  const spare = r.firm ? Math.floor(r.values.length / 10) : 0;
  return r.values.filter((v) => !v.value).length <= spare;
}
export function suggest(samples: Sample[], drafts: Sample[]) {
  if (samples.length < enough.stable) return [];
  const traits = baseline(samples, drafts);
  // Text after an ellipsis counts as the same sentence, so frequent ellipses alone leave fewer
  // sentences in a paragraph. That must not be proposed as a second habit.
  const dots = traits.find((x) => x.feature.key === 'ellipsis')!;
  const joined = dots.usual !== null && dots.middle - dots.usual >= dots.feature.step;
  return templates.flatMap((template) => {
    if (joined && template.trait === 'single') return [];
    const r = traits.find((x) => x.feature.key === template.trait)!;
    const distinct = r.direction === template.direction;
    if (!distinct && !(template.direction === 'high' && shared(r))) return [];
    // The limit is stored with the rule, so that later drafts do not silently change its evidence.
    const limit = r.feature.flag ? 0.5 : r.usual!;
    return [{ ...template, id: templateId(template), distinct, firm: r.firm, limit, middle: r.middle, usual: r.usual }];
  });
}
// Whether one article follows a template, with the sentences that show it.
export function check(id: string, bound: number, s: Sample) {
  const template = findTemplate(id);
  const f = template && features.find((x) => x.key === template.trait);
  const value = f?.value(s);
  if (!f || value === null || value === undefined) return { verdict: 'unknown' as const, reason: '相关句子未获准参与分析', lines: [] };
  const kept = template.direction === 'high' ? value > bound : value < bound;
  const round = (x: number) => Number(x.toFixed(1));
  const reason = f.flag
    ? (value ? '' : '不是') + f.name
    : `${f.name} ${round(value)} ${f.unit}，界限 ${round(bound)}`;
  // Sentences can show that something is present, never that it is absent.
  const shown = f.flag || (f.key !== 'sentence' && kept === (template.direction === 'high'));
  return { verdict: kept ? ('support' as const) : ('counter' as const), reason, lines: shown ? f.hits(s).slice(0, 3) : [] };
}
export type Suggestion = ReturnType<typeof suggest>[number];
// Templates that may also be learned from edits, limited to those the synthetic editors can test.
export const learnable = ['link:low', 'link:high', 'formula:low', 'formula:high', 'dash:low', 'dash:high', 'self:high', 'self:low', 'closeQuestion:low', 'sentence:low'];
