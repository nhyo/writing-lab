const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { Writing } = require('../dist/services/writing');
const { saveTask } = require('../dist/services/tasks');
const { styleView, styleChange } = require('../dist/services/style');
const { alike, same, close } = require('../dist/services/intake');
const { join } = require('./fixtures/styles.cjs');

test('H08 相近判断区分重复、相近、相反和无关', () => {
  for (const [a, b] of [['常用短句', '作者经常使用短句'], ['末句是提问', '末句是提问。'], ['先叙述经过，再说明原因', '先叙述经过再说明原因']]) assert.ok(alike(a, b) >= same, a + '｜' + b);
  for (const [a, b] of [['先叙述经过，再说明原因', '先叙述经过，最后总结'], ['用具体数字说明结果', '用具体数字开头']]) {
    const v = alike(a, b);
    assert.ok(v >= close && v < same, `${a}｜${b} ${v}`);
  }
  for (const [a, b] of [['多用短句', '少用短句'], ['使用破折号', '不使用破折号'], ['以场景开头', '以总结收尾'], ['结尾回到主题', '段落之间用连接词']]) assert.ok(alike(a, b) < close, a + '｜' + b);
});

function setup(t, count = 6) {
  const dir = fs.mkdtempSync(path.resolve('private/style-test-'));
  const docs = new Documents(openStore(dir)), { db } = docs;
  t.after(() => {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const mock = { items: [], sent: [] };
  const provider = {
    configured: true,
    name: '替身',
    model: 'fixture',
    async complete(req) {
      mock.sent.push(req);
      return { content: JSON.stringify({ items: mock.items }), model: 'fixture', usage: null };
    },
  };
  const writing = new Writing(docs, provider);
  const add = (n, end = `谁还记得第${n}次的结果？`) => docs.import({ title: '文章' + n, genre: '随笔', language: 'zh-CN', body: `第${n}次整理时雨已经停了。大家把记录重新看了一遍。${end}` }).id;
  const ids = Array.from({ length: count }, (_, i) => add(i + 1));
  const profile = join(db, '随笔', ...ids);
  const task = saveTask(db, { topic: '合成任务', assistance: 'both', style: profile });
  const view = () => styleView(db, { profile });
  const act = (action, data = {}) => styleChange(db, { profile, token: view().token, action, ...data });
  // 只勾选指定文章的句子，模型返回的内容由测试给出。slot 按勾选顺序编号。
  const extract = async (documents, make) => {
    const query = { task: task.id, revision: 1, purpose: 'rules' };
    const chosen = writing.options(query).sources.filter((s) => documents.includes(s.document));
    const plan = writing.preview({ ...query, keys: chosen.map((s) => s.key) });
    const texts = JSON.parse(plan.request.messages[1].content);
    const quote = (re, verdict = 'support') => texts.filter((x) => re.test(x.text)).map((x) => ({ slot: x.slot, quote: x.text, verdict }));
    mock.items = make(quote);
    const { summary } = await writing.send({ ticket: plan.ticket, purpose: 'rules', confirm: true });
    return summary;
  };
  const rule = (statement) => view().rules.find((r) => r.statement === statement);
  return { docs, db, mock, writing, add, ids, profile, view, act, extract, rule };
}
const ending = (quote) => ({ topic: '收束', statement: '结束时抛出问题', advice: '最后问读者', habit: 'closeQuestion:high', evidence: quote(/记得/) });
const order = (quote, statement = '先叙述经过，再说明原因') => ({ topic: '结构', statement, advice: '先写经过', evidence: quote(/整理时/) });

test('H08 能对应模板的由程序在留出文章上计数，发送内容仍只有所选原句', async (t) => {
  const { ids, mock, extract, rule, act, view } = setup(t);
  const summary = await extract(ids.slice(0, 2), (q) => [ending(q)]);
  assert.equal(summary, '已提取 1 条候选');
  assert.match(mock.sent[0].messages[0].content, /closeQuestion:high 末句是提问/);
  assert.equal(JSON.parse(mock.sent[0].messages[1].content).length, 6);
  assert.doesNotMatch(JSON.stringify(mock.sent[0]), /第3次|随笔/);
  const r = rule('末句是提问');
  assert.deepEqual([r.template, r.advice, r.status], ['closeQuestion:high', '用一个问题结尾', 'candidate']);
  assert.deepEqual([r.counts.support, r.held], [6, { support: 4, counter: 0, unknown: 0 }]);
  assert.deepEqual(r.reviews.map((x) => x.sent), [true, true, false, false, false, false]);
  assert.equal(act('status', { rule: r.rule_id, status: 'confirmed' }).unproven, undefined);
  assert.equal(view().choices[0].advice, '用一个问题结尾');
});

test('H08 模型的说法在留出文章中不成立时不保存，无效编号按普通归纳处理', async (t) => {
  const { docs, db, ids, add, extract, view, rule } = setup(t, 2);
  join(db, '随笔', ...[3, 4, 5].map((n) => add(n, '结果写在最后一页。')));
  assert.match(await extract(ids, (q) => [ending(q)]), /已提取 0 条候选。未保存　在其他文章中不成立 1 条/);
  assert.equal(view().rules.length, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM extracted_rules').get().n, 0);
  await extract([ids[0]], (q) => [{ ...order(q), habit: '没有这个编号' }, { ...order(q, '语气平和'), habit: { x: 1 } }]);
  assert.equal(rule('先叙述经过，再说明原因').template, null);
  assert.ok(rule('语气平和') && docs);
});

test('H08 没有模型初稿时，频率类归纳保留引句，由作者核对', async (t) => {
  const { ids, extract, rule } = setup(t);
  await extract([ids[0]], (q) => [{ topic: '标点', statement: '很少见到破折号', advice: '少用', habit: 'dash:low', evidence: q(/整理时/) }]);
  const r = rule('少用破折号');
  assert.deepEqual([r.template, r.counts.support, r.held], [null, 1, { support: 0, counter: 0, unknown: 5 }]);
});

test('H08 普通归纳须有其他文章支持才直接启用，重复不新建，相近只提示', async (t) => {
  const { db, profile, ids, extract, rule, act, view } = setup(t);
  await extract([ids[0]], (q) => [order(q), order(q, '作者常先叙述经过，再说明原因')]);
  const r = rule('先叙述经过，再说明原因');
  assert.equal(view().rules.length, 2, '同一批里的重复只留一条');
  const confirm = (extra = {}) => act('status', { rule: r.rule_id, status: 'confirmed', ...extra });
  assert.deepEqual(confirm().unproven, { articles: 5 });
  assert.equal(rule(r.statement).status, 'candidate');
  act('evidence', { rule: r.rule_id, segment: styleView(db, { profile, document: ids[3] }).lines[0].segment, verdict: 'support', reason: '人工核对' });
  assert.equal(confirm().unproven, undefined);
  assert.equal(rule(r.statement).active, true);
  // 另一批提取。重复的不新建，相近的保留并提示合并。
  assert.match(await extract([ids[1]], (q) => [order(q, '经常先叙述经过，再说明原因'), order(q, '先叙述经过，最后总结')]), /已提取 1 条候选。未保存　与已有规则重复 1 条/);
  const near = rule('先叙述经过，最后总结');
  assert.deepEqual(view().resembling, [{ rule: near.rule_id, other: r.rule_id }]);
  assert.equal(act('status', { rule: near.rule_id, status: 'confirmed', accept: true }).near[0].rule, r.rule_id);
});

test('H08 停用或拒绝过的不再出现，依据明显增加才重新提出', async (t) => {
  const { ids, extract, rule, act, view, db, profile } = setup(t);
  await extract([ids[0]], (q) => [order(q)]);
  act('status', { rule: rule('先叙述经过，再说明原因').rule_id, status: 'disabled' });
  assert.match(await extract(ids.slice(0, 3), (q) => [order(q)]), /曾停用或拒绝 1 条/);
  assert.match(await extract(ids.slice(0, 4), (q) => [order(q)]), /已提取 1 条候选$/);
  assert.equal(view().rules.filter((r) => r.statement === '先叙述经过，再说明原因').length, 2);
  // 自动发现里拒绝过的模板，模型也不能重新带回来。
  const offer = styleView(db, { profile, suggest: '1' }).list.find((x) => x.id === 'closeQuestion:high');
  act('reject', { template: offer.id, seal: offer.seal });
  assert.match(await extract([ids[4]], (q) => [ending(q)]), /曾停用或拒绝 1 条/);
  assert.equal(rule('末句是提问'), undefined);
});
