import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { changes } from './changes';
import { digest, ensure, one, rows, string, type Fields } from './common';
import { readDraft, writeBody } from './tasks';
import { traceMerge, traceUndo } from './traces';
import { draftLocks } from './draft-locks';
import { index, locked } from './protect';
import { replacements } from './style-replace';

type Patch = { at: number; before: string; after: string; reason?: string; blocked?: boolean };
type RecordRow = { edit: number; patches: string; undone: number; created: string };

// Changes are expressed in coordinates of the untouched manuscript. Adjacent
// deletion/insertion pairs are one choice, so replacement is always atomic.
function differences(original: string, proposed: string, start: number) {
  const { pieces, coarse } = changes(original, proposed);
  const patches: Patch[] = [];
  let at = start;
  let active: Patch | undefined;
  for (const p of pieces) {
    if (p.kind === 'same') active = undefined;
    else {
      if (!active) {
        active = { at, before: '', after: '' };
        patches.push(active);
      }
      if (p.kind === 'remove') active.before += p.text;
      else active.after += p.text;
    }
    if (p.kind !== 'add') at += p.text.length;
  }
  return { patches, coarse };
}

function apply(body: string, patches: Patch[], undo = false) {
  const pieces: string[] = [];
  let cursor = 0,
    shift = 0;
  for (const patch of patches) {
    const pos = patch.at + (undo ? shift : 0);
    const old = undo ? patch.after : patch.before;
    ensure(pos >= cursor && body.startsWith(old, pos), '正文不再匹配，已保留当前内容');
    pieces.push(body.slice(cursor, pos), undo ? patch.before : patch.after);
    cursor = pos + old.length;
    shift += patch.after.length - patch.before.length;
  }
  return pieces.join('') + body.slice(cursor);
}

export function mergeDraft(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    const draft = readDraft(db, string(data.task));
    if (data.action === 'log') {
      const records = rows<RecordRow>(
        db,
        'SELECT edit,patches,undone,created FROM draft_merges WHERE task_id=? ORDER BY edit DESC',
        draft.id,
      );
      return records.map((r) => ({
        ...r,
        patches: JSON.parse(r.patches),
        canUndo: !r.undone && draft.edit === r.edit,
      }));
    }
    ensure(draft.revision === data.revision, '写作设置已变化，请刷新');
    if (data.action === 'undo') {
      ensure(draft.edit === data.edit, '合并后正文已编辑，不能直接撤销');
      const record = one<RecordRow>(
        db,
        'SELECT patches FROM draft_merges WHERE task_id=? AND edit=? AND undone=0',
        draft.id,
        draft.edit,
      );
      const restored = apply(draft.body, JSON.parse(record.patches), true);
      const edit = writeBody(db, draft, draft.edit, restored);
      traceUndo(db, draft.id, restored);
      db.prepare('UPDATE draft_merges SET undone=1 WHERE task_id=? AND edit=?').run(
        draft.id,
        draft.edit,
      );
      return { edit };
    }
    ensure(data.action === 'preview' || data.action === 'apply');
    const proposal =
      data.mode === 'style'
        ? {
            ...replacements(db, draft, data),
            source: null,
            coarse: false,
            local: true,
            append: false,
          }
        : fromRun(db, draft, data);
    const { source, append, coarse, local, scopeKey, summary, report } = proposal;
    const patches: Patch[] = proposal.patches;
    const token = digest(
      JSON.stringify([draft.id, draft.revision, draft.edit, source?.id, scopeKey, append, patches]),
    );
    if (data.action === 'preview')
      return { token, patches, coarse, body: draft.body, local, append, summary, report };
    ensure(data.token === token, '正文或建议已变化，请重新查看差异。未修改正文。');
    const selected = data.selected;
    ensure(
      Array.isArray(selected) &&
        selected.length &&
        new Set(selected).size === selected.length &&
        selected.every((i) => Number.isInteger(i) && i >= 0 && i < patches.length),
      '请逐处选择要合并的改动',
    );
    const accepted = new Set(selected);
    const chosen = patches.filter((_, i) => accepted.has(i));
    ensure(!chosen.some((p) => p.blocked), '所选改动包含你锁定的文字，正文未改动');
    const body = apply(draft.body, chosen);
    ensure(body !== draft.body, '合并没有产生改动');
    const edit = writeBody(db, draft, draft.edit, body);
    db.prepare('INSERT INTO draft_merges(task_id,edit,source,patches) VALUES(?,?,?,?)').run(
      draft.id,
      edit,
      source?.id ?? null,
      JSON.stringify(chosen),
    );
    traceMerge(
      db,
      draft.id,
      source?.purpose === 'draft' ? source.id : null,
      draft.body,
      body,
      chosen,
    );
    return source ? { edit } : { edit, body };
  });
}

function fromRun(db: DatabaseSync, draft: ReturnType<typeof readDraft>, data: Fields) {
  const source = one<{ id: string; body: string; settings: string; purpose: string }>(
    db,
    `SELECT v.id,v.body,r.settings,r.purpose FROM writing_runs r
       JOIN document_versions first ON first.id=r.output
       JOIN documents d ON d.id=first.document_id
       JOIN document_versions v ON v.id=d.current_id
       WHERE r.id=? AND r.task_id=? AND r.state='done' AND r.purpose IN ('draft','import')`,
    string(data.run),
    draft.id,
  );
  const { span } = JSON.parse(source.settings);
  ensure(!span || span.edit === draft.edit, '生成后正文已变动，已保留你的新内容。请重新选择范围。');
  const append = !span && data.append === true;
  const start = span?.start ?? (append ? draft.body.length : 0);
  const end = span?.end ?? draft.body.length;
  const next =
    (append && draft.body && !draft.body.endsWith('\n') ? '\n' : '') +
    source.body.replace(/\r\n?/g, '\n');
  const { patches, coarse } = differences(draft.body.slice(start, end), next, start);
  // Whatever produced the text, wording the author locked stays as it is.
  const hit = index(locked(draft.body, draftLocks(db, draft.id).map((l) => l.text)));
  for (const p of patches) if (hit(p.at, p.at + p.before.length)) p.blocked = true;
  return { source, patches, coarse, local: !!span, append, scopeKey: null, summary: undefined, report: null };
}
