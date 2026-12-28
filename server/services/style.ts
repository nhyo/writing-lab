import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db/connection';
import { rows, string, digest, ensure, type Fields } from './common';
import { decide, log, proposals } from './audit';
import { resembling } from './intake';
import { decisions, required, revise } from './decisions';
import { getGenre } from './genres';
import { createStyle, getStyle, memberStates } from './profiles';
import { samplesFor } from './samples';
import { describe, type Sample } from './statistics';
import { baseline, enough } from './baseline';
import { manuscripts, unassigned } from './learned';
import { bring, check, distill, shown } from './distill';
import { styleExport } from './export';
import { usage } from './usage';
import { recent } from './votes';
import { nearest, references } from './references';
import { previous, restore, saveSnapshot, snapshots } from './snapshots';

function included(db: DatabaseSync, id: string, all: Sample[]) {
  const omitted = new Set(
    rows<{ document_id: string }>(
      db,
      'SELECT document_id FROM style_omissions WHERE profile_id=?',
      id,
    ).map((v) => v.document_id),
  );
  return all.filter((s) => !omitted.has(s.id));
}
const list = (samples: Sample[]) =>
  samples.map(({ id, title, version, genreName, obs }) => ({
    id,
    title,
    version,
    genre: genreName,
    count: obs.length,
  }));
export function context(db: DatabaseSync, id: string, genre: string | null = null) {
  const p = getStyle(db, id),
    all = samplesFor(db, id),
    current = included(db, id, all);
  const view = decisions(db, p, current, genre),
    snaps = snapshots(db, p),
    done = log(db, p, view);
  const token = digest(
    // The genre only previews priorities, so it must not invalidate an open page.
    JSON.stringify([
      p,
      all.map((s) => s.job),
      current.map((s) => s.job),
      genre ? decisions(db, p, current) : view,
      snaps,
      done,
    ]),
  );
  return { p, all, current, view, snaps, done, token };
}

// How steady each trait is, article by article, and whether it differs from what the model writes alone.
function habits(db: DatabaseSync, current: Sample[], focus: string) {
  const { list: drafts, same } = nearest(references(db), current, enough.reference);
  const rows = baseline(current, drafts);
  return {
    limits: enough,
    articles: current.length,
    drafts: { count: drafts.length, same, titles: drafts.map(({ id, title }) => ({ id, title })) },
    traits: rows.map(({ feature, values, q, ...r }) => ({
      ...r,
      key: feature.key,
      name: feature.name,
      unit: feature.unit,
      flag: !!feature.flag,
      values: values.map(({ sample, value }) => ({
        id: sample.id,
        version: sample.version,
        title: sample.title,
        genre: sample.genreName,
        value,
        lines:
          feature.key === focus
            ? feature.hits(sample).map(({ segment, para, length, text }) => ({ segment, para, length, text }))
            : undefined,
      })),
    })),
  };
}

export const comparable = (db: DatabaseSync, current: Sample[]) => nearest(references(db), current, enough.reference).list;

export function styleView(db: DatabaseSync, data: Fields) {
  const genre = string(data.genre) ? getGenre(db, string(data.genre)).id : null;
  const { p, all, current, view, snaps, done, token } = context(db, required(data.profile), genre);
  const focus = string(data.focus),
    other = string(data.other),
    without = string(data.without),
    snapshot = string(data.snapshot);
  ensure([other, without, snapshot].filter(Boolean).length <= 1);
  const base = { profile: p, members: memberStates(db, p.id), token, snapshots: snaps, decided: done, resembling: resembling(view), omitted: all.length - current.length };
  if (snapshot) {
    const old = previous(db, p, all, view, snapshot);
    return {
      samples: list(old.samples),
      metrics: describe(old.samples).metrics,
      rules: old.rules,
      lost: old.lost,
      token,
    };
  }
  if (without) {
    ensure(
      current.some((s) => s.id === without),
      '来源已变化',
    );
    const omit = (samples: Sample[]) => samples.filter((s) => s.id !== without);
    const subset = omit(current);
    const fresh = omit(included(db, p.id, samplesFor(db, p.id, true)));
    const after = decisions(db, p, subset, genre);
    const result = describe(subset);
    return {
      samples: list(subset),
      metrics: result.metrics,
      rules: after.rules,
      choices: after.choices,
      token,
      verified:
        JSON.stringify(subset) === JSON.stringify(fresh) &&
        JSON.stringify(result) === JSON.stringify(describe(fresh)) &&
        JSON.stringify(after) === JSON.stringify(decisions(db, p, fresh, genre)),
    };
  }
  if (other) {
    ensure(other !== p.id);
    const source = getStyle(db, other),
      borrowed = included(db, other, samplesFor(db, other));
    return { source, samples: list(borrowed), ...describe(borrowed, focus) };
  }
  if (data.habits) return { ...habits(db, current, focus), token };
  if (data.suggest) {
    const drafts = comparable(db, current);
    return { list: proposals(db, p, view, current, drafts), articles: current.length, drafts: drafts.length, limits: enough, edits: { count: manuscripts(db, p.id).length, unassigned: unassigned(db), ...recent }, token };
  }
  if (data.export || data.distill) {
    const skip = data.skip ?? [];
    ensure(Array.isArray(skip) && skip.length <= 1000 && skip.every((x) => typeof x === 'string'));
    const result = data.export ? styleExport(db, current, view.choices, genre, skip as string[]) : distill(db, current, skip as string[], string(data.only));
    return { ...result, token };
  }
  if (data.check !== undefined) return { list: shown(check(db, current, view, data.check)), token };
  if (data.usage) return { list: usage(db, view.rules, comparable(db, current)), token };
  if (data.topic)
    return {
      choices: decisions(db, p, current, genre, { topic: required(data.topic), advice: required(data.advice) })
        .choices,
    };
  if (data.document) {
    const s = current.find((x) => x.id === data.document);
    ensure(s, '来源已变化');
    return { lines: s.obs.map(({ segment, text, ordinal }) => ({ segment, text, ordinal })), token };
  }
  return { ...base, ...view, ...describe(current, focus), samples: list(current) };
}

export function styleChange(db: DatabaseSync, data: Fields) {
  return transaction(db, () => {
    if (data.action === 'scene') return createStyle(db, data);
    const { p, all, current, view, token } = context(db, required(data.profile));
    ensure(token === data.token, '档案已变化，请刷新后重试');
    if (data.action === 'import') {
      const now = () => context(db, p.id);
      return { id: p.id, ...bring(db, p, now, data) };
    }
    if (data.action === 'snapshot') saveSnapshot(db, p, current, view);
    else if (data.action === 'restore') restore(db, p, all, view, required(data.snapshot));
    else if (data.action === 'reset')
      db.prepare('DELETE FROM style_omissions WHERE profile_id=?').run(p.id);
    else if (['status', 'edit', 'adopt', 'reject', 'merge', 'undo'].includes(String(data.action))) {
      const ask = decide(db, p, view, current, () => comparable(db, current), data);
      if (ask) return { id: p.id, ...ask };
    } else revise(db, p, current, view, data);
    return { id: p.id };
  });
}
