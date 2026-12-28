import type { DatabaseSync } from 'node:sqlite';
import { enough, type Direction } from './baseline';
import { rows } from './common';
import type { Decisions } from './decisions';
import { features } from './features';
import { toSample } from './references';
import type { Sample } from './statistics';
import { check, findTemplate } from './templates';
import { compare, type Range } from './traces';
import { apply, around, castVotes, recent, voted, type Round, type Vote } from './votes';

// Where each rule was sent, whether the draft followed it and what the author then did about it.
// Everything is worked out from the runs and edits already stored, so deleting those also removes it
// here. The result only informs the author. It never changes a rule.
type Run = { rule: string; revision: number; id: string; task: string; output: string | null; document: string | null; body: string | null; created: string; title: string; part: number };
type Saved = { task_id: string; before: string; after: string; ranges: string; pasted: string };
type Followed = 'yes' | 'no' | 'unknown';
type Changed = 'same' | 'back' | 'more' | 'unknown' | 'open' | 'none';
type Pairs = Vote['pairs'];

const list = 30;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export function usage(db: DatabaseSync, rules: Decisions['rules'], drafts: Sample[]) {
  const runs = rows<Run>(
    db,
    `SELECT s.rule_id rule,max(s.rule_revision) revision,r.id,r.task_id task,r.output,v.document_id document,v.body,r.created,
       json_extract(t.card,'$.topic') title,json_extract(r.settings,'$.span') IS NOT NULL part
     FROM writing_sources s JOIN writing_runs r ON r.id=s.run_id JOIN writing_tasks t ON t.id=r.task_id AND t.revision=r.revision
     LEFT JOIN document_versions v ON v.id=r.output
     WHERE s.rule_id IS NOT NULL AND r.purpose='draft' AND r.state='done' GROUP BY s.rule_id,r.id ORDER BY r.rowid DESC`,
  );
  const wanted = new Set(rules.map((r) => r.rule_id));
  const tasks = new Set(runs.filter((r) => wanted.has(r.rule)).map((r) => r.task));
  const saved = new Map<string, (Round & { ranges: Range[] })[]>();
  const open = new Map<string, Range[]>();
  for (const task of tasks) {
    saved.set(
      task,
      rows<Saved>(db, 'SELECT * FROM draft_rounds WHERE task_id=? ORDER BY rowid', task).map((r) => ({ before: r.before, after: r.after, ranges: JSON.parse(r.ranges), pasted: JSON.parse(r.pasted) })),
    );
    const trace = db.prepare('SELECT ranges FROM draft_traces WHERE task_id=?').get(task) as { ranges: string } | undefined;
    if (trace) open.set(task, JSON.parse(trace.ranges));
  }
  // Several rules are often sent together, so each text is only taken apart once.
  const once = <T>(make: (key: string) => T) => {
    const seen = new Map<string, T>();
    return (key: string) => {
      if (!seen.has(key)) seen.set(key, make(key));
      return seen.get(key)!;
    };
  };
  const sample = once((body) => toSample(body));
  const votes = new Map<string, ReturnType<typeof castVotes>>();

  function followed(template: string, bound: number | null, run: Run): { followed: Followed; why: string } {
    if (run.part) return { followed: 'unknown', why: '局部建议篇幅太短，不判断' };
    if (run.body === null) return { followed: 'unknown', why: '模型稿已删除' };
    const s = sample(run.body);
    if (!s) return { followed: 'unknown', why: '模型稿过长或无法分句' };
    const { trait, direction } = findTemplate(template)!;
    const f = features.find((x) => x.key === trait)!;
    if (bound === null) {
      // None at all settles it either way. Otherwise "few" needs something to compare with.
      const none = trait !== 'sentence' && f.value(s) === 0;
      if (none) return { followed: direction === 'low' ? 'yes' : 'no', why: '全文没有' + f.name };
      if (drafts.length < enough.reference) return { followed: 'unknown', why: `无规则的模型初稿不足 ${enough.reference} 份，无法比较多少` };
      bound = median(drafts.map((d) => f.value(d)!));
    }
    const { verdict, reason } = check(template, bound, s);
    return { followed: verdict === 'support' ? 'yes' : verdict === 'counter' ? 'no' : 'unknown', why: reason };
  }

  function changed(template: string | null, bound: number | null, task: string, outputs: Set<string>): { changed: Changed; pairs: Pairs; edits: number } {
    const mine = (ranges: Range[]) => ranges.filter((x) => outputs.has(x[2]));
    // Only edits to text that came from these drafts say anything about the rule.
    const rounds = saved.get(task)!.map((r) => ({ ...r, ranges: mine(r.ranges) })).filter((r) => r.ranges.length);
    if (!rounds.length) return { changed: mine(open.get(task) ?? []).length ? 'open' : 'none', pairs: [], edits: 0 };
    const usable = rounds.map((r) => compare(r.before, r.after, r.ranges, r.pasted).edits.filter((e) => e.kind === 'wording' || e.kind === 'delete'));
    const edits = usable.flat().length;
    if (!template) return { changed: edits ? 'unknown' : 'same', pairs: usable.flat(), edits };
    const { trait, direction } = findTemplate(template)!;
    const toward = (sign: number): Changed => (!sign ? 'same' : sign > 0 === (direction === 'high') ? 'more' : 'back');
    if (voted.includes(trait)) {
      const key = task + [...outputs].sort().join();
      if (!votes.has(key)) votes.set(key, castVotes(rounds));
      const { value, pairs } = votes.get(key)![trait];
      return { changed: toward(value), pairs, edits };
    }
    let result: Changed = 'same',
      pairs: Pairs = [];
    const f = features.find((x) => x.key === trait)!;
    for (const [i, r] of rounds.entries()) {
      const [a, b] = [sample(r.before), sample(apply(r.before, usable[i]))];
      if (!a || !b) continue;
      const [was, now] = [a, b].map((s) => check(template, bound!, s).verdict);
      if (was === now) continue;
      result = now === 'support' ? 'more' : 'back';
      pairs = f.flag ? around(r.before, usable[i], trait !== 'openQuestion') : usable[i].slice(0, 40).filter((e) => {
        const s = toSample(apply(r.before, [e]));
        return s && f.value(s) !== f.value(a);
      });
    }
    return { changed: result, pairs, edits };
  }

  return rules.flatMap((rule) => {
    const own = runs.filter((r) => r.rule === rule.rule_id);
    if (!own.length) return [];
    const template = rule.template ?? rule.learned ?? (rule.method === 'question' ? 'openQuestion:high' : null);
    const flag = template && features.find((f) => f.key === findTemplate(template)!.trait)!.flag;
    const bound = rule.bound ?? (flag ? 0.5 : null);
    const all = [...new Set(own.map((r) => r.task))];
    const items = all.slice(0, list).map((task) => {
      const group = own.filter((r) => r.task === task);
      const last = group.find((r) => !r.part) ?? group[0];
      const kept = template ? followed(template, bound, last) : { followed: 'unknown' as const, why: '这类写法需要自行判断' };
      const { changed: change, pairs, edits } = changed(template, bound, task, new Set(group.flatMap((r) => r.output ?? [])));
      return {
        task,
        title: last.title,
        created: last.created,
        revision: last.revision,
        runs: group.length,
        document: last.document,
        version: last.output,
        ...kept,
        changed: change,
        edits,
        pairs: pairs.map(({ before, after, left, right }) => ({ before, after, left, right })),
      };
    });
    const tally = (of: typeof items, key: 'followed' | 'changed', value: string) => of.filter((x) => x[key] === value).length;
    const edited = items.filter((x) => ['same', 'back', 'more'].includes(x.changed)).slice(0, recent.size);
    const judged = items.filter((x) => x.followed !== 'unknown').slice(0, recent.size);
    const back = tally(edited, 'changed', 'back'),
      missed = tally(judged, 'followed', 'no');
    // The same bar as for learning a habit from edits.
    const hints = !rule.active
      ? []
      : [
          ...(template && back - tally(edited, 'changed', 'more') >= recent.need ? [{ kind: 'back' as const, of: edited.length, count: back }] : []),
          ...(missed >= recent.need && missed * 2 > judged.length ? [{ kind: 'missed' as const, of: judged.length, count: missed }] : []),
        ];
    return [
      {
        rule: rule.rule_id,
        total: all.length,
        yes: tally(items, 'followed', 'yes'),
        no: tally(items, 'followed', 'no'),
        open: tally(items, 'followed', 'unknown'),
        back: tally(items, 'changed', 'back'),
        checkable: !!template,
        hints,
        items,
      },
    ];
  });
}
