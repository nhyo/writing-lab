// Builds the fictional library by calling the real server, one request at a time, exactly as the page would.
// Quotations, permissions and version rules are therefore checked by the same code that visitors use.
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

const path = '/data/writing-lab.sqlite';

export async function seed(content, { LabHost, presetModel }) {
  const sqlite3 = await sqlite3InitModule({ print() {}, printErr() {} });
  const model = { ...presetModel(content), delay: 0 };
  const host = LabHost.boot({ sqlite3, model, detector: () => content.model.noCheck });
  const began = new Date().toISOString().replace('T', ' ').slice(0, 19);
  let token = '';
  const call = async (method, target, body) => {
    const { status, data } = await host.request(method, '/api/' + target, body, token);
    if (status !== 200) throw Error(`${method} ${target}: ${data?.error}`);
    return data;
  };
  const get = (target) => call('GET', target);
  const post = (target, body) => call('POST', target, body);
  // Everything written since the previous stamp gets a date from the story instead of the build time.
  let minute = 0;
  const stamp = (date) => {
    const { db } = host.open.get(path);
    const time = `${date} ${String(9 + (minute % 9)).padStart(2, '0')}:${String((minute * 17) % 60).padStart(2, '0')}:00`;
    minute++;
    const triggers = db.selectArrays("SELECT name,sql FROM sqlite_master WHERE type='trigger'");
    for (const [name] of triggers) db.exec(`DROP TRIGGER "${name}"`);
    for (const [table] of db.selectArrays("SELECT name FROM sqlite_master WHERE type='table'"))
      for (const column of db.selectObjects(`PRAGMA table_info("${table}")`))
        if (column.dflt_value === 'CURRENT_TIMESTAMP' || column.name === 'genre_set')
          db.exec({ sql: `UPDATE "${table}" SET "${column.name}"=? WHERE "${column.name}">=?`, bind: [time, began] });
    for (const [, sql] of triggers) db.exec(sql);
  };

  token = (await get('session')).token;
  host.open.get('/data/identity-index.sqlite').db.exec({
    sql: "UPDATE identities SET name=?,normalized=? WHERE id='default'",
    bind: [content.user, content.user.normalize('NFKC').toLowerCase()],
  });
  token = (await post('session', { id: 'default' })).token;

  const styles = {};
  for (const s of content.styles) styles[s.key] = await post('styles', { action: 'create', name: s.name, note: s.note });
  stamp('2026-07-01');
  const old = content.styles.find((s) => s.archived);
  await post('styles', { action: 'archive', id: styles[old.key].id, revision: styles[old.key].revision });

  const docs = {};
  const revisionOf = async (id) => (await get('documents/' + id)).doc.revision;
  for (const a of [...content.articles].sort((x, y) => x.date.localeCompare(y.date))) {
    const before = (a.was ?? []).reduce((body, [now, then]) => {
      if (!body.includes(now)) throw Error(`${a.key}: earlier wording not found: ${now}`);
      return body.replace(now, then);
    }, a.body);
    const { id } = await post('documents', { title: a.title, body: before, genreId: a.genre, tags: a.tags, written: a.date, styles: a.styles.map((k) => styles[k].id) });
    docs[a.key] = id;
    stamp(a.date);
    if (!a.was) continue;
    await post('documents/' + id, { action: 'edit', body: a.body, revision: await revisionOf(id) });
    stamp(a.date.slice(0, 8) + String(Math.min(28, Number(a.date.slice(8)) + 2)).padStart(2, '0'));
  }

  const view = (key, extra = {}) => post('style/view', { profile: styles[key].id, ...extra });
  const change = async (key, data) => post('style/change', { profile: styles[key].id, token: (await view(key)).token, ...data });
  const segment = async (key, text) => {
    const { version, segments } = await get('documents/' + docs[key]);
    const found = segments.find((s) => s.kind === 'sentence' && version.body.slice(s.start, s.end) === text);
    if (!found) throw Error(`${key}: sentence not found: ${text}`);
    return found.id;
  };
  const { manual } = content;
  await change(manual.style, { action: 'create', topic: manual.topic, statement: manual.statement, advice: manual.advice });
  const ruleOf = async (key, topic) => (await view(key)).rules.find((r) => r.topic === topic).rule_id;
  for (const [article, text] of manual.evidence)
    await change(manual.style, { action: 'evidence', rule: await ruleOf(manual.style, manual.topic), segment: await segment(article, text), verdict: 'support', reason: manual.reason });
  const confirm = async (key, topic) => {
    const result = await change(key, { action: 'status', rule: await ruleOf(key, topic), status: 'confirmed', accept: true, keep: true });
    if (result.near || result.unproven) throw Error(`Not confirmed: ${topic} ${JSON.stringify(result)}`);
  };
  await confirm(manual.style, manual.topic);
  stamp('2026-11-25');
  for (const p of content.preferences) {
    await change(p.style ?? content.styles[0].key, { action: 'preference', active: true, ...p, style: undefined });
    stamp('2026-11-28');
  }

  const cardOf = (t) => ({
    topic: t.topic, genreId: t.genre, style: t.style && styles[t.style].id, length: t.length, audience: t.audience,
    purpose: t.purpose, outline: t.outline, facts: t.facts, constraints: t.constraints, references: '', assistance: 'both',
  });
  const run = async (t, purpose, style, choose) => {
    const { sources } = await post('writing/options', { task: t.id, revision: t.revision, purpose, style });
    const request = { task: t.id, revision: t.revision, purpose, style, keys: sources.filter(choose).map((s) => s.key) };
    const { ticket } = await post('writing/preview', request);
    return post('writing/send', { ticket, confirm: true, purpose });
  };
  const from = (...keys) => (s) => keys.some((k) => docs[k] === s.document);

  const made = {};
  for (const [i, t] of content.tasks.entries()) {
    const saved = await post('writing/drafts', { ...cardOf(t), body: '', edit: 0 });
    const task = (made[t.key] = { id: saved.id, revision: saved.revision, edit: saved.edit });
    stamp(t.date);
    if (!i) {
      // The first draft is also where habits and facts were extracted.
      await run(task, 'rules', styles.quiet.id, from('bus', 'shoes', 'quilt', 'nov7'));
      stamp('2026-12-08');
      for (const n of content.confirmed) await confirm('quiet', content.rules[n].topic);
      await change('quiet', { action: 'snapshot' });
      stamp('2026-12-09');
      const text = content.articles.filter((a) => a.styles.includes('brief')).map((a) => a.body).join('\n');
      const reply = model.distil(text);
      const picks = JSON.parse(reply).items.map((_, n) => n);
      await change('brief', { action: 'import', content: reply, picks, confirm: true });
      stamp('2026-12-09');
      await run(task, 'facts', '', from('corner', 'plants'));
      stamp('2026-12-09');
      const { materials } = await get('library');
      const byText = (n) => materials.find((m) => m.statement === content.facts[n].statement).id;
      for (const n of content.verified) await post('materials', { id: byText(n), verification: 'verified' });
      await post('materials', { id: byText(content.conflict), verification: 'conflict' });
      const { id } = await post('materials', content.self);
      await post('materials', { id, verification: 'verified' });
      stamp('2026-12-09');
    }
    const plain = await run(task, 'draft', t.style && styles[t.style].id, () => false);
    task.plain = plain.output;
    stamp(t.date);
    const [mode, merged] = t.state.split('-');
    if (mode === 'styled') {
      task.styled = (await run(task, 'draft', styles[t.style].id, (s) => s.chosen)).output;
      stamp(t.date);
    }
    if (!merged) continue;
    const [latest] = await get(`writing/${task.id}/history`);
    const merge = { task: task.id, revision: task.revision, run: latest.id };
    const preview = await post('writing/merge', { ...merge, action: 'preview' });
    const applied = await post('writing/merge', { ...merge, action: 'apply', token: preview.token, selected: preview.patches.map((_, n) => n) });
    stamp(t.date);
    const { body } = await get(`writing/${task.id}/draft`);
    const after = t.edits.reduce((text, [a, b]) => {
      if (!text.includes(a)) throw Error(`${t.key}: edit not found: ${a}`);
      return text.replace(a, b);
    }, body);
    const own = await post('writing/drafts', { ...cardOf(t), id: task.id, revision: task.revision, body: after, edit: applied.edit });
    await post(`writing/${task.id}/edits`, { action: 'finish', edit: own.edit });
    if (t.extra) await post('writing/drafts', { ...cardOf(t), id: task.id, revision: own.revision, body: after + t.extra, edit: own.edit });
    stamp(t.date);
  }

  const { revision, imported, lock } = content;
  const target = made[revision.task].plain;
  const { doc, version } = await get(`revisions/${target.id}`);
  const body = revision.edits.reduce((text, [a, b]) => text.replace(a, b), version.body);
  await post(`revisions/${target.id}`, { action: 'edit', base: version.id, revision: doc.revision, body });
  stamp('2026-12-11');
  await post('writing/import', { task: made[imported.task].id, revision: made[imported.task].revision, body: imported.body, condition: 'edited' });
  const held = await get(`writing/${made[lock.task].id}/draft`);
  const start = held.body.indexOf(lock.text);
  await post(`writing/${made[lock.task].id}/locks`, { action: 'add', edit: held.edit, start, end: start + lock.text.length });
  await post('experiments', content.experiment);
  stamp('2026-12-20');

  const { db } = host.open.get(path);
  const triggers = db.selectValue("SELECT count(*) FROM sqlite_master WHERE type='trigger'");
  if (!triggers) throw Error('Triggers were lost');
  for (const d of host.open.values()) d.exec('VACUUM');
  const tour = { task: made[content.lead].id, draft: target.id, style: styles.quiet.id };
  return { files: host.save(), tour };
}
