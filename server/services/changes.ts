import { diffArrays } from 'diff';
import { ensure, getVersion, string, type Fields } from './common';
import type { Documents } from './documents';

const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
export const glyphs = (s: string) => Array.from(segmenter.segment(s), (x) => x.segment);
const lines = (s: string) => s.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
type Piece = { kind: 'same' | 'add' | 'remove'; text: string; move?: boolean };
function frequencies(input: string[]) {
  const map = new Map<string, number>();
  for (const line of input) {
    const k = line.trimEnd();
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}
// Keep the two input streams lossless, including their original line terminators.
export function changes(a: string, b: string) {
  const old = lines(a),
    next = lines(b);
  const blocks = diffArrays(old, next, { maxEditLength: 450, timeout: 45 });
  const pieces: Piece[] = [];
  let coarse = false;
  function push(kind: Piece['kind'], text: string, move = false) {
    if (text) pieces.push({ kind, text, ...(move ? { move } : {}) });
  }
  if (!blocks) {
    push('remove', a);
    push('add', b);
    return { pieces, coarse: true };
  }
  const countsA = frequencies(old),
    countsB = frequencies(next);
  const removed = new Set(
    blocks.filter((x) => x.removed).flatMap((x) => x.value.map((v) => v.trimEnd())),
  );
  const moves = new Set(
    blocks
      .filter((x) => x.added)
      .flatMap((x) => x.value.map((v) => v.trimEnd()))
      .filter((k) => k && removed.has(k) && countsA.get(k) === 1 && countsB.get(k) === 1),
  );
  let left = '',
    right = '';
  const end = Date.now() + 80;
  function flush() {
    if (!left && !right) return;
    const limit = end - Date.now();
    const fine =
      left && right && left.length + right.length <= 24000 && limit > 0
        ? diffArrays(glyphs(left), glyphs(right), { maxEditLength: 750, timeout: limit })
        : undefined;
    if (fine)
      for (const x of fine) push(x.added ? 'add' : x.removed ? 'remove' : 'same', x.value.join(''));
    else {
      if (left && right) coarse = true;
      push('remove', left);
      push('add', right);
    }
    left = '';
    right = '';
  }
  for (const block of blocks) {
    if (!block.added && !block.removed) {
      flush();
      push('same', block.value.join(''));
      continue;
    }
    for (const line of block.value) {
      if (moves.has(line.trimEnd())) {
        flush();
        push(block.added ? 'add' : 'remove', line, true);
      } else if (block.added) right += line;
      else left += line;
    }
  }
  flush();
  return { pieces, coarse };
}
export type Hunk = { oldStart: number; oldEnd: number; newStart: number; newEnd: number; move: boolean };
// Consecutive removals and additions form one edit. Moved lines stand on their own.
export function hunks(a: string, b: string) {
  const { pieces, coarse } = changes(a, b);
  const list: Hunk[] = [];
  let x = 0,
    y = 0,
    startX = 0,
    startY = 0;
  function emit(move = false) {
    if (x > startX || y > startY) list.push({ oldStart: startX, oldEnd: x, newStart: startY, newEnd: y, move });
    startX = x;
    startY = y;
  }
  for (const p of pieces) {
    if (p.kind === 'same' || p.move) emit();
    if (p.kind !== 'add') x += p.text.length;
    if (p.kind !== 'remove') y += p.text.length;
    if (p.kind === 'same') {
      startX = x;
      startY = y;
    }
    if (p.move) emit(true);
  }
  emit();
  return { list, coarse };
}
export function compareVersions(docs: Documents, id: string, data: Fields) {
  const a = getVersion(docs.db, string(data.from)),
    b = getVersion(docs.db, string(data.to));
  ensure(a.document_id === id && b.document_id === id && a.id !== b.id, '请选择同一篇的两个版本');
  return changes(a.body, b.body);
}
// textarea normalizes CRLF. Carry unchanged separators back into the stored string.
export function fromTextarea(raw: string, value: string) {
  if (!raw.includes('\r')) return value;
  const normal = raw.replace(/\r\n?/g, '\n');
  const breaks = raw.match(/\r\n?|\n/g) ?? [];
  let i = 0;
  const { pieces, coarse } = changes(normal, value);
  if (coarse) ensure(false, '修改范围过大，无法确认原换行，请分段修改');
  return pieces
    .map((p) => {
      if (p.kind === 'add') return p.text;
      const text = p.text.replace(/\n/g, () => breaks[i++]);
      return p.kind === 'remove' ? '' : text;
    })
    .join('');
}
