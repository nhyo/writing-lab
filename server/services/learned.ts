import type { DatabaseSync } from 'node:sqlite';
import type { Direction } from './baseline';
import { rows } from './common';
import { readCard } from './tasks';
import { castVotes, recent, tally, type Vote } from './votes';
import { learnable } from './templates';

type Row = { id: string; task_id: string; seq: number; before: string; after: string; ranges: string; pasted: string; created: string; card: string };
export type Manuscript = { id: string; title: string; last: string; votes: Record<string, Vote> };

// Comparing long drafts takes a while and a finished round never changes, so results are kept.
const known = new Map<string, Record<string, Vote>>();
function votesOf(rounds: Row[]) {
  const key = rounds.map((r) => r.id).join();
  let votes = known.get(key);
  if (!votes) {
    votes = castVotes(rounds.map((r) => ({ before: r.before, after: r.after, ranges: JSON.parse(r.ranges), pasted: JSON.parse(r.pasted) })));
    if (known.size >= 1000) known.delete(known.keys().next().value!);
    known.set(key, votes);
  }
  return votes;
}
// Reviewed manuscripts written in this style, oldest first. An empty style finds those without one.
function grouped(db: DatabaseSync, style: string | null) {
  const list = rows<Row>(
    db,
    `SELECT r.*,r.rowid seq,t.card FROM draft_rounds r JOIN writing_drafts d ON d.task_id=r.task_id
     JOIN writing_tasks t ON t.id=d.task_id AND t.revision=d.revision ORDER BY r.rowid`,
  );
  const tasks = new Map<string, Row[]>();
  for (const r of list) tasks.set(r.task_id, [...(tasks.get(r.task_id) ?? []), r]);
  return [...tasks.values()]
    .map((rounds) => ({ rounds, card: readCard(db, rounds[0].card) }))
    .filter((x) => x.card.style === style)
    .sort((a, b) => a.rounds.at(-1)!.seq - b.rounds.at(-1)!.seq);
}
export const manuscripts = (db: DatabaseSync, style: string): Manuscript[] =>
  // A rule that works leaves nothing to correct, so its support must not run out as drafts add up.
  grouped(db, style)
    .map(({ rounds, card }) => ({ id: rounds[0].task_id, title: card.topic, last: rounds.at(-1)!.created, votes: votesOf(rounds) }));
export const unassigned = (db: DatabaseSync) => grouped(db, null).length;

// Counts manuscripts in the same shape as the review of articles.
export function reviewEdits(list: Manuscript[], template: string) {
  const [trait, direction] = template.split(':') as [string, Direction];
  const counts = { support: 0, counter: 0, unknown: 0 };
  const reviews = list.map((m) => {
    const { value, pairs } = m.votes[trait] ?? { value: 0, pairs: [] };
    const verdict = !value ? ('unknown' as const) : value > 0 === (direction === 'high') ? ('support' as const) : ('counter' as const);
    counts[verdict]++;
    const reason = { support: '你的修改与此一致', counter: '你的修改与此相反', unknown: '没有足够的这类改动' }[verdict];
    return { id: m.id, title: m.title, version: '', verdict, manual: false, reason, marks: [], pairs };
  });
  return { counts, reviews };
}
export function learn(list: Manuscript[]) {
  const last = list.slice(-recent.size);
  return learnable.filter((id) => {
    const [trait, direction] = id.split(':') as [string, Direction];
    return tally(last.map((m) => m.votes), trait, direction) >= recent.need;
  });
}
