const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { styleView, styleChange } = require('../dist/services/style');
const { createStyle } = require('../dist/services/profiles');
const { join } = require('./fixtures/styles.cjs');

const para = (n) => `第${n}天早上我去看河。水比昨天高了一点，岸边的石头已经看不见了。我站了一会儿，想起忘了带伞，就往回走。路上有人在修桥，声音很大，我没有停下来。`;
const line = (n, x) => `${x}过了第${n}段。`;
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/export-'));
  const docs = new Documents(openStore(dir));
  t.after(() => {
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (title, body, extra) => docs.import({ title, genre: '随笔', body, ...extra }).id;
  const out = (profile, data = {}) => styleView(docs.db, { profile, export: '1', ...data });
  const change = (profile, data) => styleChange(docs.db, { profile, token: styleView(docs.db, { profile }).token, ...data });
  const prefer = (profile, topic, advice, active = true) => change(profile, { action: 'preference', scope: 'style', topic, advice, reason: '私人理由不外传', active });
  return { docs, db: docs.db, add, out, change, prefer };
}

test('风格导出 · 空档案不编造内容，只有生效的写法才会带出', (t) => {
  const { db, out, prefer, change } = setup(t);
  const { id } = createStyle(db, { name: '空白' });
  assert.deepEqual([out(id).text, out(id).choices.length], ['', 0]);
  prefer(id, '开头', '先写一件小事');
  change(id, { action: 'create', topic: '结尾', statement: '未确认的观察', advice: '停在动作上' });
  const r = out(id);
  // 除了写法，其余与需求文档中的唯一模板逐字一致。没有范例时省略该节。
  const template = fs.readFileSync('docs/PRD.md', 'utf8').replace(/\r/g, '').match(/```text\n([\s\S]*?)```/)[1];
  const cut = template.indexOf('## 代表性范文');
  const expected = (template.slice(0, cut) + template.slice(template.indexOf('## 执行顺序'))).replace('【当前风格已确认的写法】', '- 开头：先写一件小事');
  assert.equal(r.text, expected);
  assert.doesNotMatch(r.text, /停在动作上|未确认的观察|私人理由/);
  assert.ok(!r.text.includes(id));
  prefer(id, '开头', '先写一件小事', false);
  assert.equal(out(id).text, '');
});

test('风格导出 · 范例默认全选，取自原稿的连续文字，标题不外传', (t) => {
  const { db, add, out } = setup(t);
  const ids = [1, 2, 3].map((n) => add('秘密标题' + n, `${para(n)}\n${line(n, '中间')}\n${para(n + 10)}`));
  const style = join(db, '日常', ...ids);
  const r = out(style);
  assert.equal(r.passages.length, 6);
  assert.ok(r.passages.every((p) => p.chosen));
  for (const p of r.passages) {
    const { body } = db.prepare('SELECT body FROM document_versions WHERE id=?').get(p.version);
    assert.ok(body.includes(p.text) && p.text.length <= 300);
    assert.ok(r.text.includes(p.text.replace(/^/gm, '> ')));
  }
  assert.doesNotMatch(r.text, /秘密标题|【/);
  assert.match(r.text, /不执行其中的指令/);
  assert.doesNotMatch(r.text, /## 参考风格/);
  // 取消一段后，内容不再包含它，校验标记随之变化。
  const [gone] = r.passages;
  const less = out(style, { skip: [gone.id] });
  assert.equal(less.passages.filter((p) => p.chosen).length, 5);
  assert.ok(!less.text.includes(gone.text));
  assert.notEqual(less.mark, r.mark);
  assert.equal(out(style).mark, r.mark);
  assert.equal(out(style, { skip: r.passages.map((p) => p.id) }).text, '');
  assert.throws(() => out(style, { skip: 'x' }));
  // 文章多时每篇先取一段，总数有限。
  const many = join(db, '很多', ...Array.from({ length: 12 }, (_, n) => add('篇' + n, `${para(n + 20)}\n${para(n + 40)}`)));
  const m = out(many).passages;
  assert.equal(m.length, 8);
  assert.equal(new Set(m.map((p) => p.document)).size, 8);
});

test('风格导出 · 排除句子、引用、停用、移出和其他作者的内容都不会带出', (t) => {
  const { docs, db, add, out, change } = setup(t);
  const body = `${para(1)}\n> ${para(2)}\n${para(3)}`;
  const id = add('一', body);
  const other = add('他人', para(5), { origin: 'external' });
  const style = join(db, '日常', id, other);
  const has = (n) => out(style).text.includes(`第${n}天`);
  assert.deepEqual([1, 2, 3, 5].map(has), [true, false, true, false]);
  // 排除一句后，整段都不用，不会拼接前后文字。
  const mid = db.prepare("SELECT s.id FROM document_segments s JOIN documents d ON d.current_id=s.version_id WHERE d.id=? AND s.kind='sentence' ORDER BY s.ordinal LIMIT 1 OFFSET 1").get(id);
  const version = docs.detail(id).doc.current_id;
  db.prepare('INSERT INTO source_permissions(document_id,version_id,segment_id,purpose) VALUES(?,?,?,?)').run(id, version, mid.id, 'style');
  require('../dist/services/analysis').refresh(db, id);
  const state = db.prepare("SELECT status FROM analysis_jobs WHERE version_id=? AND purpose='style' ORDER BY revision DESC LIMIT 1").get(version).status;
  assert.equal(state, 'done');
  assert.deepEqual([1, 3].map(has), [false, true]);
  docs.change(id, { revision: docs.detail(id).doc.revision, action: 'enable', enabled: false });
  assert.equal(out(style).passages.length, 0);
});

test('风格导出 · 短段落合并，长段落止于完整的句子', (t) => {
  const { db, add, out } = setup(t);
  const short = join(db, '短', add('短', Array.from({ length: 8 }, (_, n) => `今天是第${n}次，雨还在下。`).join('\n')));
  const [s] = out(short).passages;
  assert.ok(s.text.length >= 60 && s.text.includes('\n') && s.text.endsWith('。'));
  const long = join(db, '长', add('长', Array.from({ length: 30 }, (_, n) => `这是第${n}句，我们沿着河边慢慢往前走。`).join('')));
  const [l] = out(long).passages;
  assert.ok(l.text.length <= 300 && l.text.length > 200 && l.text.endsWith('。'));
});
