import { lab, eligible } from './analysis';
import { getVersion, getDoc, one, rows, ensure } from './common';
import { Documents } from './documents';
import { Materials } from './materials';
import { rhythm } from './matching';
import { readCard } from './tasks';
import { preferenceByRef } from './decisions';

type Ref = {
  slot: string;
  kind: string;
  segment_id: string | null;
  version_id: string | null;
  material_id: string | null;
  rule_id: string | null;
  rule_revision: number | null;
  preference: string | null;
};
export function review(docs: Documents, id: string, version?: string) {
  const { db } = docs;
  const r = one<{ output: string | null; card: string }>(
    db,
    'SELECT r.output,t.card FROM writing_runs r JOIN writing_tasks t ON t.id=r.task_id AND r.revision=t.revision WHERE r.id=?',
    id,
  );
  ensure(r.output, '成稿已移除');
  const card = readCard(db, r.card);
  const { style } = card;
  const first = getVersion(db, r.output);
  const target = version ? getVersion(db, version) : first;
  ensure(target.document_id === first.document_id);
  const body = target.body;
  const available = new Materials(docs).list().filter((m) => m.available);
  const refs = rows<Ref>(db, 'SELECT * FROM writing_sources WHERE run_id=? ORDER BY rowid', id);
  const facts = [card.facts, card.outline];
  const grams = new Map<string, Set<string>>();
  const sources = refs.map((s) => {
    let text = '';
    if (s.kind === 'statistics') {
      const stats = rows<{ metrics: string; sample_count: number }>(
        db,
        `SELECT o.metrics,m.sample_count FROM writing_statistics m
      JOIN style_observations o USING(job_id) JOIN analysis_jobs j ON j.id=m.job_id
      JOIN document_versions v ON v.id=j.version_id
      WHERE m.run_id=? AND m.slot=? AND (? IS NULL OR (
        EXISTS (SELECT 1 FROM style_memberships x WHERE x.profile_id=? AND x.document_id=v.document_id)
        AND NOT EXISTS (SELECT 1 FROM style_omissions x WHERE x.profile_id=? AND x.document_id=v.document_id)))
      ORDER BY m.rowid`,
        id,
        s.slot,
        style,
        style,
        style,
      );
      if (stats[0]?.sample_count === stats.length)
        text = rhythm(stats.map((v) => ({ metrics: JSON.parse(v.metrics) })));
    } else if (s.kind === 'fact') {
      const m = available.find((x) => x.id === s.material_id);
      if (m) {
        text = [m.owner, m.event_date, m.statement].filter(Boolean).join(' · ');
        facts.push(text);
      }
    } else if (s.preference) {
      const p = preferenceByRef(db, s.preference);
      if (p) text = p.topic + ' · ' + p.advice;
    } else if (s.version_id && s.segment_id) {
      const v = getVersion(db, s.version_id),
        doc = getDoc(db, v.document_id);
      const seg = eligible(db, doc, 'style').find((x) => x.id === s.segment_id);
      // Same rule as selection. A style lists its members, otherwise the genre must still match.
      const allowed = style
        ? db
            .prepare(
              `SELECT 1 FROM style_memberships m WHERE m.profile_id=? AND m.document_id=? AND NOT EXISTS
      (SELECT 1 FROM style_omissions o WHERE o.profile_id=m.profile_id AND o.document_id=m.document_id)`,
            )
            .get(style, doc.id)
        : card.genreId && doc.genre_id === card.genreId;
      if (seg && allowed && doc.current_id === v.id && doc.language === 'zh-CN') {
        if (s.rule_id) {
          const rule = db
            .prepare('SELECT topic,advice FROM style_rule_versions WHERE rule_id=? AND revision=?')
            .get(s.rule_id, s.rule_revision);
          if (rule) text = rule.topic + ' · ' + rule.advice;
        } else {
          text = v.body.slice(seg.start, seg.end);
          for (const g of fragments(text)) {
            const slots = grams.get(g) ?? new Set<string>();
            slots.add(s.slot);
            grams.set(g, slots);
          }
        }
      }
    }
    return { slot: s.slot, text, kind: s.kind };
  });
  const known = facts.join('\n');
  const lines = lab.parse(body).sentences.map((s) => {
    const overlap = new Set<string>();
    for (const g of fragments(s.text)) for (const slot of grams.get(g) ?? []) overlap.add(slot);
    const markers =
      s.text.match(
        /\d+(?:\.\d+)?%?|[零一二两三四五六七八九十百千万]+(?:组|人|年|月|次|项)|负责|主导|协助|参与|独立|导致|因此|证明|未能|未必|没有|可能|确认|待核实/gu,
      ) ?? [];
    return {
      text: s.text,
      overlap: [...overlap],
      markers: [...new Set(markers.filter((m) => !known.includes(m)))],
    };
  });
  return { body, card, sources, lines };
}
function* fragments(text: string) {
  for (const [word] of text.matchAll(/[\p{L}\p{N}]{6,}/gu)) {
    const chars = [...word];
    for (let i = 0; i + 6 <= chars.length; i++) yield chars.slice(i, i + 6).join('');
  }
}
