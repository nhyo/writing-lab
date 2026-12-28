const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { classify, classifierVersion } = require('../dist/services/classifier');
const { suggestions } = require('../dist/services/suggestions');
const { changeGenre } = require('../dist/services/genres');
const { samples, edges } = require('../experiments/genre/samples.cjs');
const { rules, edgeErrors, predict } = require('../experiments/genre/rules.cjs');
const { legacyBaseline } = require('../experiments/genre/evaluate.cjs');

const sample = (id) => [...samples(), ...edges()].find((s) => s.id === id);
const outcome = (id) => {
  const s = sample(id);
  return classify(s.title, s.body);
};
test('F05 边界例子不误判，冻结样本不低于旧规则', () => {
  assert.deepEqual(edgeErrors(), []);
  const before = legacyBaseline();
  for (const split of ['dev', 'test']) {
    const now = rules(split);
    assert.ok(now.accuracy > before[split].accuracy && now.coverage > before[split].coverage);
    assert.ok(now.precision >= 0.95);
  }
  assert.ok(rules('holdout').precision >= 0.9);
});
test('F05 单个词和重复词不能突出首选，引用与代码不当作叙述', () => {
  const word = (text) => classify('', text);
  assert.equal(word('我偶尔觉得人生像一场实验。走在路上的时候，也会想起从前那些没有做完的事情。').state, 'weak');
  assert.deepEqual(outcome('edge-repeat').candidates, []);
  const once = classify('', '这次谈到误差，大家都沉默了，只有窗外的蝉一直叫，叫得人心里发慌。');
  const often = classify('', '这次谈到误差、误差、误差、误差，大家都沉默了，只有窗外的蝉一直叫，叫得人心里发慌。');
  const lab = (r) => r.candidates.find((c) => c.genre === 'genre-lab')?.score ?? 0;
  assert.equal(lab(once), lab(often));
  for (const id of ['edge-quoted-report', 'edge-code-comment-report'])
    assert.ok(!outcome(id).candidates.some((c) => ['genre-lab', 'genre-paper'].includes(c.genre)));
});
test('F05 证据带类型和位置，偏移指向原文', () => {
  const s = sample('cam-lab');
  const [best] = classify(s.title, s.body).candidates;
  const sections = best.evidence.find((e) => e.kind === '章节组合');
  assert.deepEqual([best.genre, sections.where], ['genre-lab', '小标题']);
  assert.deepEqual(sections.spans.slice(0, 2).map(([a, b]) => s.body.slice(a, b)), ['实验目的', '实验器材']);
  // 混合文给出接近的两类，不替作者选。
  const mixed = outcome('edge-diary-with-quote');
  assert.equal(mixed.state, 'close');
  assert.deepEqual(mixed.candidates.slice(0, 2).map((c) => c.genre), ['genre-diary', 'genre-reading']);
  assert.equal(predict(sample('edge-code-then-experiment')).guess, '技术笔记');
});
test('F05 长文只看两端，耗时有上限', () => {
  const s = sample('cam-lab');
  const started = performance.now();
  const r = classify(s.title, s.body + '\n' + '1. 普通的叙述，没有特别的内容。\n'.repeat(100000));
  assert.equal(r.candidates[0].genre, 'genre-lab');
  // 大量空行、未闭合的引号和代码标记都不能让匹配反复回溯。
  const head = s.body.slice(0, 60);
  for (const part of ['1. 条目\n', '\n', '实验 \t　 ', '```\n', '“字', '    code\n', '（一二三'])
    classify('题', head + part.repeat(50000));
  assert.ok(performance.now() - started < 5000);
  const tail = '最后一行写着参考文献，前面是很长的正文。\n参考文献\n';
  const long = head + '普通的叙述。\n'.repeat(10000) + tail;
  const paper = classify('题', long).candidates.find((c) => c.genre === 'genre-paper');
  const [a, b] = paper.evidence.find((e) => e.where === '小标题').spans[0];
  assert.equal(long.slice(a, b), '参考文献');
});
test('F05 建议只读，不改写分类。标题、正文和体裁变化后更新', (t) => {
  const dir = fs.mkdtempSync(path.resolve('private/classifier-test-'));
  const docs = new Documents(openStore(dir)),
    { db } = docs;
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const s = sample('cam-lab');
  const d = docs.import({ title: s.title, body: s.body });
  const chosen = docs.import({ title: '已选', body: sample('cam-tech').body, genre: '散文随笔' });
  const en = docs.import({ title: 'Note', body: 'A short note about an experiment.' });
  const find = (id) => suggestions(db).items.find((x) => x.id === id);
  const first = find(d.id);
  assert.deepEqual([first.state, first.candidates[0].name], ['clear', '实验报告']);
  assert.ok(first.candidates[0].evidence.length <= 3);
  // 分数只在服务端排序，页面只拿到理由。
  assert.deepEqual(Object.keys(first.candidates[0]).sort(), ['evidence', 'genreId', 'name']);
  assert.deepEqual(Object.keys(first.candidates[0].evidence[0]).sort(), ['against', 'kind', 'text', 'where']);
  assert.equal(find(en.id).state, 'language');
  assert.equal(find(chosen.id), undefined);
  assert.equal(docs.detail(d.id).doc.genre_id, null);
  assert.equal(docs.detail(chosen.id).doc.genre, '散文随笔');
  assert.equal(find(d.id).key, first.key);
  assert.equal(db.prepare('SELECT method FROM genre_suggestions WHERE document_id=?').get(d.id).method, classifierVersion);
  docs.change(d.id, { action: 'edit', revision: 1, body: sample('cam-letter').body });
  const next = find(d.id);
  assert.notEqual(next.key, first.key);
  assert.equal(next.candidates[0].name, '书信邮件');
  // 归档的体裁不再推荐。
  changeGenre(db, { action: 'archive', id: 'genre-letter', revision: 1 });
  assert.ok(!find(d.id).candidates.some((c) => c.genreId === 'genre-letter'));
  assert.notEqual(find(d.id).state, 'clear');
  // 时间用尽时留到下一次，不影响文章。
  docs.db.exec('DELETE FROM genre_suggestions');
  assert.deepEqual(suggestions(db, -1), { items: [], pending: 2 });
  assert.equal(suggestions(db).pending, 0);
});
const { evaluate } = require('../experiments/genre/personal.cjs');
const { train } = require('../dist/services/similarity');
const { remove, impact } = require('../dist/services/cleanup');

test('F09 加入本人样本后覆盖率提高，首选准确率不下降，边界例子仍不误判', () => {
  const r = evaluate();
  for (const name of ['each3', 'each5', 'each8']) {
    assert.ok(r[name].coverage > r.rules.coverage + 0.05, name);
    assert.ok(r[name].precision >= r.rules.precision, name);
  }
  // 只认识少数体裁时，不把其他文章推过来。
  for (const name of ['known3', 'known5']) assert.ok(r[name].precision >= r.rules.precision, name);
  // 规则不认识的自定义体裁只进入候选，不会单凭用词成为首选。
  assert.ok(r.custom.listed >= 15 && r.custom.clear === 0 && r.custom.wrong === 0);
  assert.deepEqual(r.edges, []);
});
test('F09 样本太少不建索引，重复稿只算一篇，同文不同类不采用', () => {
  const list = samples().filter((s) => ['camera', 'cam'].includes(s.group) || s.id.startsWith('cam-') || s.id.startsWith('map-'));
  const of = (s, genre) => ({ id: s.id, genre, title: s.title, body: s.body });
  const [a, b, c, d, e, f] = list;
  const three = [of(a, 'x'), of(b, 'x'), of(c, 'y'), of(d, 'y'), of(e, 'z'), of(f, 'z')];
  assert.equal(train([]), null);
  assert.equal(train(three.slice(0, 4)), null);
  assert.equal(train(three).size, 6);
  // z 的第二篇换成第一篇的副本后，这一类只剩一篇。
  assert.equal(train([...three.slice(0, 5), { ...of(e, 'z'), id: 'copy', body: e.body + '\n\n' }]), null);
  assert.equal(train([...three, { ...of(a, 'y'), id: 'clash' }]), null);
  // 待判断文章的副本不作为依据。
  assert.ok(!train(three).score(a.title, a.body).some((m) => m.nearest.includes(a.id)));
});
test('F09 只学习作者确认过的文章，撤销、停用、排除、删除后立即失效，身份之间互不可见', (t) => {
  const open = () => {
    const dir = fs.mkdtempSync(path.resolve('private/personal-test-'));
    const docs = new Documents(openStore(dir));
    t.after(() => {
      docs.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return docs;
  };
  const docs = open(),
    { db } = docs;
  const by = (label, n) => samples().filter((s) => s.accept[0] === label).slice(0, n);
  // 「阅读清单」是自定义体裁，借用读书笔记的样本，规则不认识它。
  const custom = changeGenre(db, { action: 'create', name: '阅读清单' }).id;
  const kept = [];
  const add = (s, genreId) => kept.push({ ...docs.import({ title: s.title, body: s.body, genreId }), genreId });
  for (const s of by('读书笔记', 2)) add(s, custom);
  for (const s of by('书信邮件', 2)) add(s, 'genre-letter');
  const target = samples().filter((s) => s.accept[0] === '读书笔记')[4];
  const waiting = docs.import({ title: target.title, body: target.body }).id;
  const find = (store = docs, id = waiting) => suggestions(store.db).items.find((x) => x.id === id);
  const learnt = () => JSON.stringify(find().candidates).includes('本人样本');
  const method = () => db.prepare('SELECT method FROM genre_suggestions WHERE document_id=?').get(waiting).method;
  assert.equal(learnt(), false);
  assert.equal(method(), classifierVersion);
  for (const s of by('实验报告', 2)) add(s, 'genre-lab');
  assert.equal(learnt(), true);
  assert.ok(method().startsWith(classifierVersion + '+'));
  const mine = find().candidates.find((c) => c.genreId === custom);
  const text = mine.evidence.find((e) => e.kind === '本人样本').text;
  assert.ok(kept.slice(0, 2).some((d) => text.includes('《' + docs.detail(d.id).doc.title + '》')));
  // 只保存文章编号，标题在显示时读取。
  const raw = () => db.prepare('SELECT candidates FROM genre_suggestions WHERE document_id=?').get(waiting).candidates;
  assert.ok(!kept.some((d) => raw().includes(docs.detail(d.id).doc.title)));
  assert.equal(docs.detail(waiting).doc.genre_id, null);

  const last = kept.at(-1);
  const revision = (id) => docs.detail(id).doc.revision;
  const set = (id, genreId, more) => docs.classify({ items: [{ id, revision: revision(id), genreId, ...more }] });
  // 误改后撤销。
  const [{ previous }] = Object.values(set(last.id, null)).flat();
  assert.equal(learnt(), false);
  set(last.id, previous.genreId, { undo: true, basis: previous.basis });
  assert.equal(learnt(), true);
  for (const enabled of [false, true]) {
    docs.change(last.id, { action: 'enable', enabled, revision: revision(last.id) });
    assert.equal(learnt(), enabled);
  }
  // 作者把整篇排除在风格分析之外，这里也不再使用。
  for (const excluded of [true, false]) {
    docs.change(last.id, { action: 'exclude', purpose: 'style', excluded, revision: revision(last.id) });
    assert.equal(learnt(), !excluded);
  }
  // 旧版本带来的分类不算作者确认。
  db.prepare("UPDATE documents SET genre_basis='legacy' WHERE id=?").run(last.id);
  assert.equal(learnt(), false);
  db.prepare("UPDATE documents SET genre_basis='user' WHERE id=?").run(last.id);
  assert.equal(learnt(), true);
  remove(docs, last.id, impact(docs, last.id).key);
  assert.equal(learnt(), false);
  // 另一个身份没有任何样本。
  const other = open();
  const same = other.import({ title: target.title, body: target.body }).id;
  assert.ok(!JSON.stringify(find(other, same)).includes('本人样本'));
});
test('F09 依据的本人样本被排除后，旧页面上的单篇与批量确认都被拒绝', (t) => {
  // 找出只有加入本人样本才成为明确首选的文章。
  const { holdout, fresh } = require('../experiments/genre/samples.cjs');
  const { names } = require('../experiments/genre/rules.cjs');
  const ids = Object.fromEntries(Object.entries(names).map(([id, name]) => [name, id]));
  const setup = () => {
    const dir = fs.mkdtempSync(path.resolve('private/stale-test-'));
    const docs = new Documents(openStore(dir));
    t.after(() => {
      docs.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const known = [...samples(), ...fresh()].map((s) => docs.import({ title: s.title, body: s.body, genreId: ids[s.accept[0]] }).id);
    for (const s of holdout()) docs.import({ title: s.title, body: s.body });
    return { docs, known };
  };
  const exclude = (docs, list) => {
    for (const id of list)
      docs.change(id, { action: 'exclude', purpose: 'style', excluded: true, revision: docs.detail(id).doc.revision });
  };
  const confirm = (docs, items) =>
    docs.classify({
      items: items.map((x) => ({ id: x.id, revision: x.revision, genreId: x.candidates[0].genreId, suggestion: x.key })),
    }).results;
  const all = (docs) => {
    let r;
    do r = suggestions(docs.db);
    while (r.pending);
    return r.items;
  };
  // 另一页可能已经重新读取建议，也可能还没有。
  for (const reload of [true, false]) {
    const { docs, known } = setup();
    const seen = all(docs).filter((x) => x.state === 'clear');
    exclude(docs, known);
    if (reload) all(docs);
    const results = confirm(docs, seen);
    const now = new Map(all(docs).map((x) => [x.id, x]));
    const lost = results.filter((r) => !r.ok);
    assert.ok(lost.length >= 3, `应有失去首选的文章，实际拒绝 ${lost.length} 篇`);
    for (const r of lost) {
      assert.match(r.error, /建议已更新/);
      assert.equal(docs.detail(r.id).doc.genre_id, null);
      assert.notEqual(now.get(r.id).state, 'clear');
    }
    // 规则本身仍给出同一首选的文章照常保存。
    assert.ok(results.some((r) => r.ok));
  }
  // 没有变化时，整批确认全部生效。前面确认的文章成为新样本，不影响同一批里后面的文章。
  const { docs } = setup();
  const seen = all(docs).filter((x) => x.state === 'clear');
  assert.ok(confirm(docs, seen).every((r) => r.ok));
});
