import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { hunks, type Hunk } from './changes';
import { ensure, rows, string, type Fields } from './common';
import { editKind } from './feedback';
import { readDraft } from './tasks';

// Follows model text inside the manuscript, so that only the author's changes to it count as
// feedback. Autosaves are not compared one by one: a comparison spans everything since the last
// merge or review.
export type Range = [start: number, end: number, source: string];
type Change = { start: number; end: number; size: number };
type Trace = { body: string; ranges: Range[]; prior: Range[] | null; pasted: string[] };
type RoundRow = { id: string; before: string; after: string; ranges: string; pasted: string; created: string };

export const recording = (db: DatabaseSync) =>
  db.prepare('SELECT record FROM learning_settings WHERE id=1').get()?.record === 1;

function readTrace(db: DatabaseSync, task: string): Trace | null {
  const row = db.prepare('SELECT body,ranges,prior,pasted FROM draft_traces WHERE task_id=?').get(task) as
    | { body: string; ranges: string; prior: string | null; pasted: string }
    | undefined;
  return row
    ? { body: row.body, ranges: JSON.parse(row.ranges), prior: row.prior && JSON.parse(row.prior), pasted: JSON.parse(row.pasted) }
    : null;
}
function writeTrace(db: DatabaseSync, task: string, body: string, ranges: Range[], prior: Range[] | null) {
  if (!ranges.length && !prior?.length) db.prepare('DELETE FROM draft_traces WHERE task_id=?').run(task);
  else
    db.prepare('INSERT OR REPLACE INTO draft_traces(task_id,body,ranges,prior) VALUES(?,?,?,?)').run(
      task,
      body,
      JSON.stringify(ranges),
      prior && JSON.stringify(prior),
    );
}
// Where the untouched parts of each range end up after ordered, separate changes.
export function carry(ranges: Range[], list: Change[]): Range[] {
  const out: Range[] = [];
  for (const [start, end, source] of ranges) {
    let from = start,
      shift = 0;
    for (const c of list) {
      if (c.end <= start) shift += c.size - (c.end - c.start);
      if (c.end <= start || c.start >= end) continue;
      if (c.start > from) out.push([from + shift, c.start + shift, source]);
      from = Math.max(from, c.end);
      shift += c.size - (c.end - c.start);
    }
    if (from < end) out.push([from + shift, end + shift, source]);
  }
  return out;
}
// Finds pasted text again, sentence by sentence, since part of it may have been edited since.
function foreign(before: string, after: string, pasted: string[]) {
  const spots: [number, number][] = [];
  for (const line of new Set(pasted.flatMap((p) => p.match(/[^。！？!?\n]+[。！？!?]*/gu) ?? []).map((s) => s.trim()))) {
    // Text cut from this manuscript and pasted back is not foreign.
    if (line.length < 4 || before.includes(line)) continue;
    for (let i = after.indexOf(line); i !== -1; i = after.indexOf(line, i + line.length))
      spots.push([i, i + line.length]);
  }
  return spots;
}
export function compare(before: string, after: string, ranges: Range[], pasted: string[]) {
  const { list, coarse } = hunks(before, after);
  const spots = foreign(before, after, pasted);
  const touched = list.filter((h) =>
    ranges.some(([a, b]) => (h.oldStart === h.oldEnd ? a < h.oldStart && h.oldStart < b : h.oldStart < b && h.oldEnd > a)),
  );
  const edits = touched.map((h: Hunk) => ({
    at: [h.oldStart, h.oldEnd] as [number, number],
    before: before.slice(h.oldStart, h.oldEnd),
    after: after.slice(h.newStart, h.newEnd),
    left: before.slice(Math.max(0, h.oldStart - 24), h.oldStart).split('\n').pop()!,
    right: before.slice(h.oldEnd, h.oldEnd + 24).split('\n')[0],
    kind: spots.some(([a, b]) => h.newStart <= b && h.newEnd >= a) ? 'paste' : editKind(before, after, h, coarse),
  }));
  const kept = carry(
    ranges,
    list.map((h) => ({ start: h.oldStart, end: h.oldEnd, size: h.newEnd - h.newStart })),
  );
  return { edits, kept };
}
// Closes the open comparison and returns the model text that is still in place.
function settle(db: DatabaseSync, task: string, body: string, always: boolean): Range[] {
  const trace = readTrace(db, task);
  if (!trace) return [];
  const { edits, kept } = compare(trace.body, body, trace.ranges, trace.pasted);
  // `prior` is empty once this text was reviewed, so reviewing it again adds nothing.
  if (edits.length || (always && trace.prior))
    db.prepare('INSERT INTO draft_rounds(id,task_id,before,after,ranges,pasted) VALUES(?,?,?,?,?,?)').run(
      randomUUID(),
      task,
      trace.body,
      body,
      JSON.stringify(trace.ranges),
      JSON.stringify(trace.pasted),
    );
  return kept;
}
// Caller owns the transaction. `patches` use positions in the body before the merge.
export function traceMerge(
  db: DatabaseSync,
  task: string,
  source: string | null,
  before: string,
  after: string,
  patches: { at: number; before: string; after: string }[],
) {
  if (!recording(db)) return;
  const prior = settle(db, task, before, false);
  const ranges = carry(
    prior,
    patches.map((p) => ({ start: p.at, end: p.at + p.before.length, size: p.after.length })),
  );
  let shift = 0;
  for (const p of patches) {
    const start = p.at + shift;
    if (source && p.after.trim()) ranges.push([start, start + p.after.length, source]);
    shift += p.after.length - p.before.length;
  }
  writeTrace(db, task, after, ranges.sort((a, b) => a[0] - b[0]), prior);
}
export function traceUndo(db: DatabaseSync, task: string, body: string) {
  const trace = readTrace(db, task);
  if (trace) writeTrace(db, task, body, trace.prior ?? [], []);
}
export function tracePaste(db: DatabaseSync, task: string, pasted: unknown) {
  if (pasted === undefined) return;
  ensure(Array.isArray(pasted) && pasted.length <= 200 && pasted.every((p) => typeof p === 'string'), '粘贴记录格式异常');
  const trace = pasted.length ? readTrace(db, task) : null;
  if (trace)
    db.prepare('UPDATE draft_traces SET pasted=? WHERE task_id=?').run(JSON.stringify([...trace.pasted, ...pasted]), task);
}

export function draftEdits(db: DatabaseSync, id: string) {
  const draft = readDraft(db, id);
  const trace = readTrace(db, id);
  const open = trace && { ...compare(trace.body, draft.body, trace.ranges, trace.pasted) };
  return {
    record: recording(db),
    edit: draft.edit,
    open: open && { edits: open.edits, reviewed: !trace!.prior && !open.edits.length, model: open.kept.reduce((n, [a, b]) => n + b - a, 0) },
    rounds: rows<RoundRow>(db, 'SELECT * FROM draft_rounds WHERE task_id=? ORDER BY rowid DESC', id).map((r) => ({
      id: r.id,
      created: r.created,
      edits: compare(r.before, r.after, JSON.parse(r.ranges), JSON.parse(r.pasted)).edits,
    })),
  };
}
export function changeTrace(db: DatabaseSync, id: string, data: Fields) {
  return transaction(db, () => {
    const draft = readDraft(db, id);
    ensure(draft.edit === data.edit, '正文已在其他页面修改，请重新打开');
    if (data.action === 'finish') {
      ensure(readTrace(db, id), '没有可整理的模型文字');
      writeTrace(db, id, draft.body, settle(db, id, draft.body, true), null);
    } else {
      ensure(data.action === 'clear' && data.confirm === true);
      db.prepare('DELETE FROM draft_traces WHERE task_id=?').run(id);
      db.prepare('DELETE FROM draft_rounds WHERE task_id=?').run(id);
    }
    return { ok: true };
  });
}
// Turning it off closes what is open, so later edits are never compared.
export function setRecording(db: DatabaseSync, data: Fields) {
  ensure(typeof data.record === 'boolean');
  return transaction(db, () => {
    if (!data.record) {
      const open = rows<{ task_id: string; body: string }>(
        db,
        'SELECT t.task_id,d.body FROM draft_traces t JOIN writing_drafts d ON d.task_id=t.task_id',
      );
      for (const t of open) settle(db, t.task_id, t.body, false);
      db.exec('DELETE FROM draft_traces');
    }
    db.prepare('UPDATE learning_settings SET record=? WHERE id=1').run(Number(data.record));
    return { record: data.record };
  });
}
