import type { DatabaseSync } from 'node:sqlite';
import { eligible } from './analysis';
import { getDoc, getVersion, rows, ensure } from './common';
import { measure, type Observation, type Sample } from './statistics';

// A sample is the current version with a finished, still permitted analysis. Membership and genre
// only choose among samples. Neither can bring back something the author has switched off.
const analysed = `FROM documents d JOIN document_versions v ON v.id=d.current_id
 JOIN analysis_jobs j ON j.version_id=v.id AND j.purpose='style' AND j.revision=v.style_rev AND j.status='done'
 JOIN style_observations o ON o.job_id=j.id JOIN analysis_inputs i ON i.job_id=j.id`;
type Item = { id: string; job: string; metrics: string; observations: string };

const closes = (body: string, input: { end: number }[]) => !!input.length && !body.slice(input.at(-1)!.end).trim();

export function samplesInGenre(db: DatabaseSync, genre: string) {
  return load(
    db,
    rows<Item>(
      db,
      `SELECT d.id,j.id job,o.metrics,i.observations ${analysed}
       WHERE d.genre_id=? AND d.language='zh-CN' ORDER BY d.title,d.id`,
      genre,
    ),
  );
}
export function samplesFor(db: DatabaseSync, profile: string, rebuild = false): Sample[] {
  if (rebuild) {
    const docs = rows<{ id: string; job: string }>(
      db,
      `SELECT d.id,coalesce(j.id,'') job FROM style_memberships m
    JOIN style_profiles p ON p.id=m.profile_id JOIN documents d ON d.id=m.document_id AND d.language=p.language
    JOIN document_versions v ON v.id=d.current_id LEFT JOIN analysis_jobs j ON j.version_id=v.id AND j.revision=v.style_rev AND j.purpose='style'
    WHERE p.id=? AND p.language='zh-CN' ORDER BY d.title,d.id`,
      profile,
    );
    return docs.flatMap(({ id, job }) => {
      const doc = getDoc(db, id),
        version = getVersion(db, doc.current_id),
        input = eligible(db, doc, 'style');
      const result = measure(version.body, input);
      if (!result) return [];
      return [
        {
          id,
          version: version.id,
          title: doc.title,
          genre: doc.genre_id,
          genreName: doc.genre,
          job,
          metrics: result.metrics,
          closes: closes(version.body, input),
          obs: result.observations.map((o, i) => ({
            ...o,
            text: version.body.slice(input[i].start, input[i].end),
          })),
        },
      ];
    });
  }
  return load(
    db,
    rows<Item>(
      db,
      `SELECT d.id,j.id job,o.metrics,i.observations ${analysed}
       JOIN style_memberships m ON m.document_id=d.id JOIN style_profiles p ON p.id=m.profile_id
       WHERE p.id=? AND p.language='zh-CN' AND d.language=p.language ORDER BY d.title,d.id`,
      profile,
    ),
  );
}
function load(db: DatabaseSync, items: Item[]): Sample[] {
  return items.map(({ id, job, metrics, observations }) => {
    const doc = getDoc(db, id),
      version = getVersion(db, doc.current_id);
    const input = eligible(db, doc, 'style');
    const result = {
      metrics: JSON.parse(metrics) as number[],
      observations: JSON.parse(observations) as Observation[],
    };
    ensure(
      result && input.length && result.observations.length === input.length,
      '样本已变化，请重新分析',
    );
    const obs = result.observations.map((o, i) => {
      const s = input[i];
      ensure(o.segment === s.id, '片段已变化，请刷新');
      return { ...o, text: version.body.slice(s.start, s.end) };
    });
    return {
      id,
      version: version.id,
      title: doc.title,
      genre: doc.genre_id,
      genreName: doc.genre,
      job,
      metrics: result.metrics,
      closes: closes(version.body, input),
      obs,
    };
  });
}
