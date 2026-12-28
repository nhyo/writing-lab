import { ensure, rows, type Fields, type Version } from './common';
import type { Documents } from './documents';
import { fromTextarea } from './changes';
export type Range = { start: number; end: number };
export const locksFor = (docs: Documents, v: Version) =>
  rows<Range>(docs.db, 'SELECT start,end FROM locked_ranges WHERE version_id=? ORDER BY start', v.id);
export function boundaries(body: string) {
  const points = new Set([body.length]);
  for (const s of new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(body))
    points.add(s.index);
  return points;
}
export function range(v: Version, data: Fields) {
  const { start, end } = data;
  const points = boundaries(v.body);
  ensure(
    typeof start === 'number' &&
      typeof end === 'number' &&
      start < end &&
      points.has(start) &&
      points.has(end),
    '请选中连续文字，勿拆开表情、换行或组合字符',
  );
  return { start, end };
}
export function setLock(docs: Documents, v: Version, data: Fields) {
  const { start, end } = range(v, data);
  if (data.action === 'lock') {
    const locks = locksFor(docs, v);
    ensure(
      locks.length < 100 && !locks.some((l) => l.start < end && l.end > start),
      '选区与锁定内容重叠或已达 100 处',
    );
    docs.db.prepare('INSERT INTO locked_ranges VALUES(?,?,?)').run(v.id, start, end);
  } else
    ensure(
      docs.db
        .prepare('DELETE FROM locked_ranges WHERE version_id=? AND start=? AND end=?')
        .run(v.id, start, end).changes,
    );
  docs.db.prepare('UPDATE documents SET revision=revision+1 WHERE id=?').run(v.document_id);
  docs.event(v.document_id, String(data.action));
  return { version: v.id };
}
export function slotsFor(docs: Documents, v: Version, data: Fields) {
  const { start, end } = range(v, data);
  let at = start;
  const slots: Range[] = [];
  for (const l of locksFor(docs, v)) {
    if (l.end <= at || l.start >= end) continue;
    if (l.start > at) slots.push({ start: at, end: l.start });
    at = l.end;
  }
  if (at < end) slots.push({ start: at, end });
  ensure(slots.length, '所选文字均已锁定');
  return slots.map((s, i) => ({ ...s, id: 'E' + (i + 1), text: v.body.slice(s.start, s.end) }));
}
export function assemble(docs: Documents, v: Version, data: Fields) {
  const slots = slotsFor(docs, v, data);
  const values = data.values;
  ensure(Array.isArray(values) && values.length === slots.length, '片段数量与选区不一致');
  const locks = locksFor(docs, v);
  let at = 0,
    body = '';
  for (const [i, s] of slots.entries()) {
    const text = values[i];
    ensure(typeof text === 'string' && text.length <= 100000);
    body += v.body.slice(at, s.start) + (data.textarea ? fromTextarea(s.text, text) : text);
    ensure(body.length <= 100000, '正文过长');
    const delta = body.length - s.end;
    for (const lock of locks) if (lock.start >= s.end) Object.assign(lock, { offset: delta });
    at = s.end;
  }
  body += v.body.slice(at);
  const points = boundaries(body);
  const shifted = locks.map(({ start, end, offset = 0 }: Range & { offset?: number }) => {
    ensure(
      points.has(start + offset) &&
        points.has(end + offset) &&
        body.slice(start + offset, end + offset) === v.body.slice(start, end),
      '此次改动会影响锁句边界',
    );
    return { start: start + offset, end: end + offset };
  });
  return { body, locks: shifted };
}
