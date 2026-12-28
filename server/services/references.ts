import type { DatabaseSync } from 'node:sqlite';
import { rows } from './common';
import { lab, measure, type Sample } from './statistics';

// Unedited first drafts that a model wrote without any of the author's rules or example sentences.
// They show how the model writes on its own, which is what personal rules have to change. Only drafts
// the author already asked for are used. Nothing is ever requested for this purpose.
type Item = { id: string; version: string; title: string; genre: string | null; genreName: string | null; body: string };
export const shortest = 200;
export function references(db: DatabaseSync): Sample[] {
  const list = rows<Item>(
    db,
    `SELECT d.id,v.id version,d.title,d.genre_id genre,g.name genreName,v.body FROM writing_runs r
     JOIN document_versions v ON v.id=r.output JOIN documents d ON d.id=v.document_id
     LEFT JOIN genres g ON g.id=d.genre_id
     WHERE r.purpose='draft' AND r.state='done' AND r.condition='plain' AND d.language='zh-CN'
     AND json_extract(r.settings,'$.span') IS NULL
     -- One draft for each task, so that a topic tried many times does not dominate.
     AND r.rowid=(SELECT max(x.rowid) FROM writing_runs x WHERE x.task_id=r.task_id AND x.purpose='draft'
       AND x.state='done' AND x.condition='plain' AND x.output IS NOT NULL AND json_extract(x.settings,'$.span') IS NULL)
     ORDER BY r.rowid DESC LIMIT 40`,
  );
  return list.flatMap((d) => {
    const s = toSample(d.body, shortest);
    return s ? [{ ...s, id: d.id, version: d.version, title: d.title, genre: d.genre, genreName: d.genreName ?? '' }] : [];
  });
}
// Text that is not part of the library, measured in the same way as an article.
export function toSample(body: string, least = 1): Sample | undefined {
  const parsed = lab.parse(body);
  if (parsed.count < least || parsed.lang !== 'zh') return;
  const input = parsed.sentences.map((s) => ({ id: String(s.id), ordinal: s.id, start: s.start, end: s.start + s.text.length }));
  const result = measure(body, input as Parameters<typeof measure>[1]);
  if (!result) return;
  const obs = result.observations.map((o, i) => ({ ...o, text: parsed.sentences[i].text }));
  return { id: '', version: '', job: '', title: '', genre: null, genreName: '', metrics: result.metrics, closes: true, obs };
}
// Genre changes sentence length and person, so drafts of the same genres are preferred.
export function nearest(all: Sample[], samples: Sample[], need: number) {
  const genres = new Set(samples.map((s) => s.genre).filter(Boolean));
  const same = all.filter((r) => r.genre && genres.has(r.genre));
  return same.length >= need ? { list: same, same: true } : { list: all, same: false };
}
