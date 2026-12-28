const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { styleView, styleChange } = require('../dist/services/style');
const { impact, remove } = require('../dist/services/cleanup');
const { join } = require('./fixtures/styles.cjs');

const body = (n) => `第${n}天早上我去看河。水比昨天高了一点，“别站太近”，他说。\n我站了一会儿，想起第${n}次忘了带伞，就往回走。\n后来第${n}扇门还是没有关上。`;
function setup(t, count = 3) {
  const dir = fs.mkdtempSync(path.resolve('private/distill-'));
  const docs = new Documents(openStore(dir));
  t.after(() => {
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ids = Array.from({ length: count }, (_, n) => docs.import({ title: '秘密标题' + (n + 1), genre: '随笔', body: body(n + 1) }).id);
  const style = join(docs.db, '日常', ...ids);
  const view = (data = {}) => styleView(docs.db, { profile: style, ...data });
  const check = (items) => view({ check: typeof items === 'string' ? items : JSON.stringify({ items }) }).list;
  const bring = (items, data = {}) => styleChange(docs.db, { profile: style, token: view().token, action: 'import', content: JSON.stringify({ items }), picks: items.map((_, i) => i), ...data });
  return { docs, db: docs.db, ids, style, view, check, bring };
}
const ending = (n) => `后来第${n}扇门还是没有关上。`;
const rule = (extra = {}) => ({ topic: '结尾', statement: '用没做完的动作收住全篇', advice: '停在动作上，不补感想', support: [ending(1), ending(2)], counter: [], ...extra });

test('提炼文档 · 含全文与返回格式，不带标题、已排除的句子和他人作品', (t) => {
  const { docs, db, ids, style, view } = setup(t);
  const other = docs.import({ title: '别人的', genre: '随笔', body: '这是别人写的句子，不该出现。', origin: 'external' }).id;
  join(db, '日常', other);
  const d = view({ distill: '1' });
  assert.equal(d.articles.length, 3);
  assert.ok(d.articles.every((a) => a.chosen));
  for (const n of [1, 2, 3]) assert.ok(d.text.includes(body(n)));
  assert.doesNotMatch(d.text, /秘密标题|别人写的/);
  assert.ok(!ids.some((id) => d.text.includes(id)) && !d.text.includes(style));
  assert.match(d.text, /<文章 编号="1" 体裁="随笔">/);
  // 文档里的示例格式本身必须能被导入端读懂。
  const sample = JSON.parse(d.text.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(Object.keys(sample.items[0]), ['topic', 'statement', 'advice', 'support', 'counter']);
  // 排除一句。
  const line = db.prepare("SELECT s.id,s.version_id FROM document_segments s JOIN documents d ON d.current_id=s.version_id WHERE d.id=? AND s.kind='sentence' ORDER BY s.ordinal LIMIT 1 OFFSET 1").get(ids[0]);
  db.prepare("INSERT INTO source_permissions(document_id,version_id,segment_id,purpose) VALUES(?,?,?,'style')").run(ids[0], line.version_id, line.id);
  require('../dist/services/analysis').refresh(db, ids[0]);
  const after = view({ distill: '1' });
  assert.ok(!after.text.includes(body(1)) && after.text.includes('第1天早上我去看河。［略］'));
  assert.notEqual(after.mark, d.mark);
  const less = view({ distill: '1', skip: [ids[1]] });
  assert.ok(!less.text.includes('第2天') && less.text.includes('第3天'));
  assert.equal(view({ distill: '1', skip: ids }).text, '');
});

test('提炼文档 · 按体裁筛选只带该体裁，体裁不存在时回到全部', (t) => {
  const { docs, db, ids, view } = setup(t);
  join(db, '日常', docs.import({ title: '记', genre: '日记', body: '今天只写了一行字，然后就睡了。' }).id);
  const all = view({ distill: '1' });
  assert.deepEqual(all.genres.map((g) => [g.name, g.count]), [['随笔', 3], ['日记', 1]]);
  assert.deepEqual([all.only, all.total, all.articles.length], ['', 4, 4]);
  const diary = all.genres[1].id;
  const one = view({ distill: '1', only: diary });
  assert.deepEqual([one.only, one.total, one.articles.length, one.genres.length], [diary, 4, 1, 2]);
  assert.ok(one.text.includes('只写了一行字') && !one.text.includes('第1天'));
  assert.notEqual(one.mark, all.mark);
  const essays = view({ distill: '1', only: all.genres[0].id, skip: [ids[0]] });
  assert.ok(!essays.text.includes('第1天') && essays.text.includes('第2天') && !essays.text.includes('只写了一行字'));
  assert.equal(view({ distill: '1', only: 'gone' }).articles.length, 4);
});

test('导入核对 · 原句逐字存在才算依据，逐条说明问题，互不影响', (t) => {
  const { check, db } = setup(t);
  const list = check([
    rule(),
    rule({ topic: '编造', statement: '常写海边的日出', support: ['太阳从海面上升起来。'] }),
    rule({ topic: '缺建议', advice: '' }),
    rule({ topic: '太短', statement: '句子里有我', support: ['我站了'] }),
    rule({ topic: '两边', statement: '天气写在最前', support: ['第1天早上我去看河。'], counter: ['水比昨天高了一点'] }),
    rule({ topic: '照抄', statement: '例子', advice: '学这句：我站了一会儿，想起第1次忘了带伞，就往回走' }),
    rule({ topic: '收尾', statement: '用没做完的动作收住全篇' }),
    rule({ topic: '对话', statement: '人物说话夹在叙述中间', support: ['"别站太近"， 他说', '第3天早上我去看河。 水比昨天高了一点', '没有这句话的原文'] }),
    '不是对象',
    rule({ topic: '长', statement: '长'.repeat(301) }),
  ]);
  assert.deepEqual(list.map((x) => x.ok), [true, false, false, false, false, false, false, true, false, false]);
  assert.equal(list[0].support, 2);
  assert.match(list[1].why, /找不到/);
  assert.match(list[2].why, /缺少建议/);
  assert.match(list[3].why, /找不到/);
  assert.match(list[4].why, /既支持又反对/);
  assert.match(list[5].why, /照抄/);
  assert.match(list[6].why, /重复/);
  assert.deepEqual([list[7].support, list[7].missing], [2, 1]);
  assert.match(list[8].why, /缺少主题/);
  assert.match(list[9].why, /超过 300 字/);
  assert.equal(db.prepare('SELECT count(*) n FROM imported_rules').get().n, 0, '核对不写入');
});

test('导入核对 · 容忍代码块、前后说明与直接数组，读不懂时给出办法', (t) => {
  const { check } = setup(t);
  const json = JSON.stringify({ items: [rule()] });
  for (const text of [json, '\uFEFF' + json, '好的，结果如下：\n```json\n' + json + '\n```\n希望有帮助', '结果 ' + json + ' 完', JSON.stringify([rule()])])
    assert.equal(check(text)[0].ok, true, text.slice(0, 20));
  for (const [text, why] of [['', /请粘贴/], ['没有结果', /返回格式/], ['{"items":[', /返回格式/], ['{"items":[]}', /没有写法/], [JSON.stringify(Array(51).fill(rule())), /50 条/]]) assert.throws(() => check(text), why);
});

test('导入 · 两篇支持才能一并确认，单篇与相近主题留给作者，随后进入润色提示词', (t) => {
  const { view, bring, check, db } = setup(t);
  const items = [
    rule(),
    rule({ topic: '收尾', statement: '最后一段很短', advice: '末段只留一句', support: [ending(2), ending(3)] }),
    rule({ topic: '停顿', statement: '走神时另起一段', advice: '让动作打断思路', support: ['我站了一会儿，想起第1次忘了带伞，就往回走。'] }),
    rule({ topic: '对话', statement: '人物说话夹在叙述中间', advice: '对话不单独成段', support: ['第1天早上我去看河。', '第2天早上我去看河。'] }),
  ];
  assert.throws(() => bring(items, { picks: [] }), /至少选择/);
  assert.throws(() => bring(items, { picks: [9] }), /无法导入/);
  assert.throws(() => bring(items, { token: 'x' }), /已变化/);
  assert.deepEqual((({ added, confirmed }) => [added, confirmed])(bring(items, { confirm: true })), [4, 2]);
  const rules = view().rules.filter((r) => r.imported);
  assert.deepEqual(Object.fromEntries(rules.map((r) => [r.topic, r.status])), { 结尾: 'confirmed', 收尾: 'candidate', 停顿: 'candidate', 对话: 'confirmed' });
  const { text } = view({ export: '1' });
  assert.ok(text.includes('- 结尾：停在动作上，不补感想') && text.includes('- 对话：对话不单独成段'));
  assert.ok(!text.includes('末段只留一句') && !text.includes('让动作打断思路'));
  // 再次导入同样的结果不会重复添加，停用过的也不会回来。
  assert.ok(check(items).every((x) => !x.ok && /已有相同/.test(x.why)));
  const one = rules.find((r) => r.topic === '结尾');
  styleChange(db, { profile: view().profile.id, token: view().token, action: 'status', rule: one.rule_id, status: 'disabled' });
  assert.match(check(items)[0].why, /停用过/);
});

test('导入 · 默认只作候选，删除来源文章后依据与写法一并失效', (t) => {
  const { docs, view, bring, ids, db } = setup(t);
  const r = bring([rule({ support: [ending(1)] }), rule({ topic: '开头', statement: '从走路写起', support: ['第1天早上我去看河。', '第2天早上我去看河。'] })]);
  assert.equal(r.confirmed, 0);
  assert.equal(view({ export: '1' }).choices.length, 0);
  remove(docs, ids[0], impact(docs, ids[0]).key);
  const left = view().rules.filter((x) => x.imported);
  assert.deepEqual(left.map((x) => [x.topic, x.counts.support]), [['开头', 1]]);
  assert.equal(db.prepare('SELECT count(*) n FROM imported_rules').get().n, 1);
});
