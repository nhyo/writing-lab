import type { DatabaseSync } from 'node:sqlite';
import { digest, getDoc, getVersion, rows } from './common';
import type { Decisions } from './decisions';
import type { Sample } from './statistics';

// The style file is assembled on this machine from what is in force right now. Nothing is stored,
// so a rule that lost its evidence or a passage whose permission was withdrawn cannot linger.
const size = { least: 60, most: 300, total: 8 };
type Line = { id: string; start: number; end: number };
export type Passage = { id: string; title: string; document: string; version: string; segment: string; text: string };

// Whole paragraphs only. One with a quoted line or an excluded sentence is dropped, never patched together.
function passages(db: DatabaseSync, s: Sample): Passage[] {
  const doc = getDoc(db, s.id);
  // Text a model wrote may count towards statistics after an external check. It is not a model of the author.
  if (doc.origin !== 'original') return [];
  const { body } = getVersion(db, s.version);
  const allowed = new Set(s.obs.map((o) => o.segment));
  const paragraphs = new Map<string, Line[]>();
  for (const line of rows<{ id: string; parent_id: string; start: number; end: number }>(
    db,
    "SELECT id,parent_id,start,end FROM document_segments WHERE version_id=? AND kind='sentence' ORDER BY ordinal",
    s.version,
  ))
    paragraphs.set(line.parent_id, [...(paragraphs.get(line.parent_id) ?? []), line]);
  const found: Passage[] = [];
  let run: Line | null = null;
  for (const lines of paragraphs.values()) {
    const open: Line | null = run;
    if (!lines.every((l) => allowed.has(l.id))) {
      run = null;
      continue;
    }
    // Short paragraphs join the next one. A long one stops at the last sentence that fits.
    const start: number = open?.start ?? lines[0].start;
    const fits = lines.filter((l) => l.end - start <= size.most);
    if (!fits.length) {
      run = null;
      continue;
    }
    const now: Line = { id: open?.id ?? lines[0].id, start, end: fits.at(-1)!.end };
    if (now.end - start < size.least) {
      run = fits.length < lines.length ? null : now;
      continue;
    }
    const text = body.slice(start, now.end).trim();
    found.push({ id: `${s.version}:${now.id}`, title: s.title, document: s.id, version: s.version, segment: now.id, text });
    run = null;
  }
  return found;
}

// One passage from every article before a second from any: the opening first, then the ending.
function pick(db: DatabaseSync, samples: Sample[], genre: string | null) {
  const order = [...samples].sort((a, b) => Number(b.genre === genre) - Number(a.genre === genre));
  const all = (genre ? order : samples).map((s) => passages(db, s)).filter((x) => x.length);
  const first = all.slice(0, size.total).map((x) => x[0]);
  const second = all.filter((x) => x.length > 1).slice(0, size.total - first.length).map((x) => x.at(-1)!);
  const chosen = new Set([...first, ...second].map((x) => x.id));
  return all.flat().filter((x) => chosen.has(x.id));
}

const guard = '保留原稿的事实、立场、引文、数字和判断的确定程度。删去空泛铺垫、机械排比与重复总结，保留有意的重复和个人措辞。已经自然的地方可以不改。不要编造经历、对白或细节。';
const borrow = '只参考语气和节奏，不沿用其中的经历、观点或原句。';

export function styleExport(
  db: DatabaseSync,
  name: string,
  samples: Sample[],
  choices: Decisions['choices'],
  genre: string | null,
  skip: string[],
) {
  const offered = pick(db, samples, genre);
  const chosen = offered.filter((x) => !skip.includes(x.id));
  const advice = choices.map((c) => `- ${c.topic}：${c.advice.replace(/\s+/gu, ' ').trim()}`).join('\n');
  // Titles stay on this machine. They can say more about the author than the passage does.
  const examples = chosen.map((x, i) => `范例 ${i + 1}\n${x.text}`).join('\n\n');
  const ready = !!(advice || examples);
  const prompt = [
    '请按以下风格润色我的中文原稿。只输出修改后的正文。',
    advice && `写法参考\n${advice}`,
    examples && `范例（${borrow}）\n\n${examples}`,
    guard,
    '待润色原稿\n【粘贴正文】',
  ];
  const archive = [
    `# 写作风格 · ${name}`,
    advice && `## 写法\n\n${advice}`,
    examples && `## 范例\n\n${borrow}\n\n${chosen.map((x, i) => `### 范例 ${i + 1}\n\n${x.text}`).join('\n\n')}`,
  ];
  const text = (parts: string[]) => (ready ? parts.filter(Boolean).join('\n\n') + '\n' : '');
  const result = { choices, passages: offered.map((x) => ({ ...x, chosen: chosen.includes(x) })), prompt: text(prompt), archive: text(archive) };
  return { ...result, mark: digest(result.prompt + '\0' + result.archive) };
}
