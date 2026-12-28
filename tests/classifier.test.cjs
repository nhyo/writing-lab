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
