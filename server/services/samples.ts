import type { DatabaseSync } from 'node:sqlite';
import { eligible } from './analysis';
import { getDoc, getVersion, rows, ensure } from './common';
import { measure, type Observation, type Sample } from './statistics';

export function samplesFor(db: DatabaseSync, profile: string, rebuild = false): Sample[] {
  const items = rows<{ id: string; job: string; metrics: string; observations: string }>(
    db,
    `
 SELECT s.document_id id,s.job_id job,o.metrics,i.observations FROM style_profile_sources s
 JOIN style_profiles p ON p.id=s.profile_id JOIN documents d ON s.document_id=d.id AND s.version_id=d.current_id
 JOIN document_versions v ON v.id=d.current_id JOIN analysis_jobs j ON j.id=s.job_id AND j.version_id=v.id
 JOIN style_observations o ON o.job_id=s.job_id JOIN analysis_inputs i ON i.job_id=s.job_id
 WHERE p.id=? AND p.language='zh-CN' AND d.language=p.language AND p.genre=d.genre
 AND j.status='done' AND j.revision=v.style_rev ORDER BY d.title,d.id`,
    profile,
  );
  return items.map(({ id, job, metrics, observations }) => {
    const doc = getDoc(db, id),
      version = getVersion(db, doc.current_id);
    const input = eligible(db, doc, 'style');
    const result = rebuild
      ? measure(version.body, input)
      : {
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
    return { id, version: version.id, title: doc.title, job, metrics: result.metrics, obs };
  });
}
