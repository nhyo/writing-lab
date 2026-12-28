const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../dist/db/connection');
const { Documents } = require('../dist/services/documents');
const { loadResources, names } = require('../dist/services/resources');
const { protect, whole } = require('../dist/services/protect');
const { tokenize } = require('../dist/services/tokens');
const { replacements } = require('../dist/services/style-replace');
const { mergeDraft } = require('../dist/services/draft-merge');
const { setDraftLock } = require('../dist/services/draft-locks');
const { saveDraft, readDraft } = require('../dist/services/tasks');
const { Writing } = require('../dist/services/writing');
const { createGenre } = require('../dist/services/genres');
const { join } = require('./fixtures/styles.cjs');

const shared = loadResources();
const rules = shared.data.protection;
function setup(t) {
  const dir = fs.mkdtempSync(path.resolve('private/diagnosis-'));
  const docs = new Documents(openStore(dir));
  t.after(() => {
    docs.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const add = (title, body, extra) => docs.import({ title, genre: '随笔', body, ...extra }).id;
  const draft = (body, card = {}) => {
    const saved = saveDraft(docs.db, { topic: '草稿', ...card, body, edit: 0 });
    return { ...saved, info: { task: saved.id, revision: saved.revision, edit: saved.edit } };
  };
  const look = (d, loaded) => {
    const now = readDraft(docs.db, d.id);
    return replacements(docs.db, now, { edit: now.edit }, loaded);
  };
  return { docs, db: docs.db, add, draft, look };
}
const group = (r, key) => r.report.groups.find((g) => g.key === key);
// 三篇都用“然而，”开头的文章，偏好明确。
const habit = (n) => `第${n}次去的时候下着雨。然而，路上人很多。我们看了很久，才慢慢走回来。`;

test('P00 资源带语言、版本、来源与许可，损坏时说明是哪一项并只停用相关检查', (t) => {
  assert.deepEqual(shared.state.map((s) => [s.name, s.ok]), names.map((n) => [n, true]));
  for (const s of shared.state) assert.ok(s.version && s.source && s.license);
  const { add, draft, look, db } = setup(t);
  const style = join(db, '日常', add('一', habit(1)), add('二', habit(2)), add('三', habit(3)));
  const d = draft('但是雨停了，,我们回家。\n他说好,然后走了。', { style });
  const files = fs.mkdtempSync(path.resolve('private/resources-'));
  t.after(() => fs.rmSync(files, { recursive: true, force: true }));
  const broken = (name, text) => {
    fs.cpSync('resources/zh', files, { recursive: true });
    if (text === null) fs.rmSync(path.join(files, name + '.json'));
    else fs.writeFileSync(path.join(files, name + '.json'), text);
    return loadResources(files);
  };
  const edit = (name, change) => {
    const file = JSON.parse(fs.readFileSync(`resources/zh/${name}.json`, 'utf8'));
    change(file);
    return JSON.stringify(file);
  };
  assert.ok(look(d).patches.some((p) => p.before === '但是' && p.after === '然而，'));
  for (const [text, why] of [['{', /JSON/], [null, /缺失/], [edit('connectives', (f) => (f.language = 'en')), /语言/], [edit('connectives', (f) => delete f.license), /许可/], [edit('connectives', (f) => (f.data.groups = [['但是', '但是']])), /重复/]]) {
    const r = look(d, broken('connectives', text));
    const bad = r.report.resources.filter((s) => !s.ok);
    assert.deepEqual(bad.map((s) => s.label), ['句首连接词']);
    assert.match(bad[0].problem, why);
    assert.ok(!r.patches.some((p) => p.before === '但是'));
    assert.ok(r.patches.some((p) => p.before === ',' && p.after === '，'), '标点检查照常');
  }
  assert.ok(!look(d, broken('punctuation', '{')).patches.some((p) => p.before === ','));
  // 保护规则坏了就无法区分引文，整项停用。
  assert.throws(() => look(d, broken('protection', '{')), /保护规则无法使用.*正文未改动/);
  for (const name of ['grammar', 'genres', 'lexicon']) assert.ok(look(d, broken(name, '{')).patches.length);
  // 使用过程不写入共享资源。
  assert.equal(loadResources().key, shared.key);
});

test('P02 引文、代码、公式、链接等都能定位到原文，未配对处给出位置', () => {
  const spans = (body, locks) => protect(body, rules, locks).spans.map((s) => [s.kind, body.slice(s.start, s.end)]);
  for (const [body, want] of [
    ['他说“你好，再见”，走了。', [['quote', '“你好，再见”']]],
    ['他说“她喊‘快,跑’，我就跑”。', [['quote', '“她喊‘快,跑’，我就跑”'], ['quote', '‘快,跑’']]],
    ['读《红楼梦》和「笔记」。', [['title', '《红楼梦》'], ['quote', '「笔记」']]],
    ['见 `a, b` 与 $x+y$。', [['code', '`a, b`'], ['formula', '$x+y$']]],
    ['售价$5，又涨到$6。', []],
    ['前文\n```js\nlet a = "x;\n```\n后文', [['code', '```js\nlet a = "x;\n```']]],
    ['设 $$a\n=b$$ 成立', [['formula', '$$a\n=b$$']]],
    ['看https://a.com/x?y=1,2，再写信到 me@ex.com。', [['link', 'https://a.com/x?y=1,2'], ['email', 'me@ex.com']]],
    ['结果见[1,2]和（张三，2020）。', [['citation', '[1,2]'], ['citation', '（张三，2020）']]],
    ['# 标题,一\n正文', [['heading', '# 标题,一']]],
    ["It’s 好的，don’t 走。", []],
    ['屏幕 5" 宽,很大。', []],
    ['他说"你好,再见"然后走。', [['quote', '"你好,再见"']]],
    ['关键词甲，关键词甲。', [['lock', '关键词甲'], ['lock', '关键词甲']], ['关键词甲']],
  ])
    assert.deepEqual(spans(body, want.some(([k]) => k === 'lock') ? ['关键词甲'] : []), want, body);
  // 跨段引文每段重复左引号，只在最后收尾。
  const long = '“第一段,话。\n“第二段,话。”\n外面,的话。';
  const p = protect(long, rules);
  assert.equal(p.unclosed.length, 0);
  assert.ok(p.hit(long.indexOf('二'), long.indexOf('二') + 1));
  assert.equal(p.hit(long.lastIndexOf(','), long.lastIndexOf(',') + 1), undefined);
  // 未配对。
  const open = '前面。\n他说“没有说完,\n后面,也是。';
  const u = protect(open, rules);
  assert.deepEqual(u.unclosed.map((x) => [x.text, x.at]), [['“', open.indexOf('“')]]);
  assert.ok(u.hit(open.lastIndexOf(','), open.length));
  assert.equal(u.hit(0, 2), undefined);
  assert.equal(protect('说完了”,走吧。', rules).unclosed[0].text, '”');
  // 边界。插入只在内部算越界，表情和组合字符不拆开。
  const q = protect('甲“乙”丙', rules);
  assert.ok(q.hit(2, 2) && !q.hit(1, 1) && !q.hit(4, 4) && q.hit(0, 2));
  const face = '甲👩‍💻e\u0301乙';
  assert.deepEqual([...Array(face.length + 1).keys()].filter((i) => whole(face, i)), [0, 1, 6, 8, 9]);
  // 大量未闭合标记不会拖慢。
  const start = Date.now();
  protect('“‘\\($$`<a [1 （x，'.repeat(6000), rules);
  assert.ok(Date.now() - start < 3000, String(Date.now() - start));
});

test('P02 引文同一行的其他文字仍会检查，引文、代码和锁定文字不会被改动', (t) => {
  const { draft, look, db } = setup(t);
  const body = '他说“好,走吧”,我就走了。\n链接https://a.com/x,y和正文,后面。\n关键,结论不能动。';
  const d = draft(body);
  const at = () => look(d).patches.map((p) => body.slice(p.at - 1, p.at + 2));
  assert.deepEqual(at(), ['文,后', '键,结']);
  const { total } = setDraftLock(db, d.id, { action: 'add', edit: d.edit, start: body.indexOf('关键'), end: body.indexOf('不能') });
  assert.equal(total, 1);
  assert.deepEqual(at(), ['文,后']);
  const r = look(d);
  assert.deepEqual(group(r, 'protected').items.map((x) => x.note).sort(), ['你锁定的文字', '引文'].sort());
  assert.deepEqual(r.report.locks.map((l) => [l.text, l.total]), [['关键,结论', 1]]);
  for (const g of r.report.groups) for (const x of g.items) assert.ok(body.slice(x.at, x.end).replace(/\s+/gu, ' ').startsWith(x.text) && x.line === body.slice(0, x.at).split('\n').length);
});

test('P02 锁定对查找替换和模型修改同样有效，随草稿保存并可解除', async (t) => {
  const { draft, db, docs } = setup(t);
  const body = '保留这句话。\n改动这句话。';
  const d = draft(body);
  const lock = (start, end, edit = d.edit) => setDraftLock(db, d.id, { action: 'add', edit, start, end });
  assert.throws(() => lock(0, 1), /2 到 500/);
  assert.throws(() => lock(0, 6, 9), /已变化/);
  assert.throws(() => lock(3, 3), /先在正文/);
  const { locks } = lock(0, 6);
  assert.throws(() => lock(0, 6), /已经锁定/);
  const find = { ...d.info, mode: 'style', find: '这句话', replacement: '这段文字' };
  const p = mergeDraft(db, { ...find, action: 'preview' });
  assert.deepEqual(p.patches.map((x) => x.at), [body.lastIndexOf('这句话')]);
  assert.match(p.summary, /1 处在锁定文字内/);
  // 预览之后才锁定，旧预览作废。
  const extra = lock(body.indexOf('改动'), body.length).locks.at(-1);
  assert.throws(() => mergeDraft(db, { ...find, action: 'apply', token: p.token, selected: [0] }), /已变化/);
  setDraftLock(db, d.id, { action: 'remove', id: extra.id });
  // 模型稿改到锁定文字时，这一处不能接受，伪造请求也会被拒绝。
  const writing = new Writing(docs, { name: '替身', model: 'mock', configured: false });
  t.after(() => writing.close());
  writing.manual({ task: d.id, revision: d.revision, body: '删掉那句话。\n改写这句话。' });
  const run = writing.history(d.id)[0].id;
  const merge = { task: d.id, revision: d.revision, run };
  const m = mergeDraft(db, { ...merge, action: 'preview' });
  const blocked = m.patches.map((x, i) => (x.blocked ? i : -1)).filter((i) => i >= 0);
  assert.ok(blocked.length && blocked.length < m.patches.length);
  assert.throws(() => mergeDraft(db, { ...merge, action: 'apply', token: m.token, selected: blocked.slice(0, 1) }), /锁定/);
  assert.equal(readDraft(db, d.id).body, body);
  mergeDraft(db, { ...merge, action: 'apply', token: m.token, selected: m.patches.map((_, i) => i).filter((i) => !blocked.includes(i)) });
  assert.ok(readDraft(db, d.id).body.startsWith('保留这句话。\n改写'));
  setDraftLock(db, d.id, { action: 'remove', id: locks[0].id });
  assert.throws(() => setDraftLock(db, d.id, { action: 'remove', id: locks[0].id }), /不存在/);
  // 另一篇草稿不受影响，删除草稿时一并删除锁定。
  const other = draft('保留这句话。');
  assert.equal(replacements(db, readDraft(db, other.id), { edit: other.edit }).report.locks.length, 0);
  setDraftLock(db, other.id, { action: 'add', edit: other.edit, start: 0, end: 5 });
  db.prepare('DELETE FROM writing_drafts WHERE task_id=?').run(other.id);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_locks').get().n, 0);
});

test('P01 没有建议时逐类说明原因，每个位置只归入一类', (t) => {
  const { add, draft, look, db, docs } = setup(t);
  const ids = [1, 2, 3].map((n) => add('文' + n, habit(n)));
  const bad = add('停用', habit(4));
  const style = join(db, '日常', ...ids, bad);
  docs.change(bad, { revision: docs.detail(bad).doc.revision, action: 'enable', enabled: false });
  const body = '然而，天晴了。\n所以大家出门,看“花,草”。\n今天很暖和。';
  const r = look(draft(body, { style }));
  assert.equal(r.report.samples.length, 3);
  assert.deepEqual(r.report.excluded.map((x) => x.state), ['文章已禁用']);
  assert.deepEqual(group(r, 'conform').items.map((x) => x.text), ['然而，']);
  assert.match(group(r, 'conform').items[0].note, /3\/3 篇/);
  assert.deepEqual(group(r, 'few').items.map((x) => x.text), ['所以']);
  assert.deepEqual(group(r, 'plain').items.map((x) => x.text), ['今天很暖和。']);
  assert.deepEqual(r.patches.map((p) => [p.before, p.after]), [[',', '，']]);
  const { counts } = r.report;
  assert.equal(counts.sentences, 3);
  assert.equal(counts.applicable, 1);
  const sum = ['conform', 'mixed', 'few', 'risk'].reduce((n, k) => n + group(r, k).total, 0);
  assert.equal(counts.positions, sum + counts.applicable + group(r, 'protected').total);
  // 参考文章两种写法并存时不套用通用格式。
  const mixed = join(db, '混用', add('甲', '他来了,我走了。天晴了。'), add('乙', '他来了，我走了。天晴了。'));
  const m = look(draft('风停了,雨也停了。', { style: mixed }));
  assert.equal(m.patches.length, 0);
  assert.equal(group(m, 'mixed').total, 1);
});

test('P01 没有风格或文章不足时仍做通用检查，并说明个人偏好为何不可用', (t) => {
  const { add, draft, look, db } = setup(t);
  const body = '雨停了,,我们回家，，然后吃饭。。但是没有菜...只好算了';
  const plain = look(draft(body));
  assert.match(plain.report.why, /还没有选择/);
  assert.deepEqual(plain.patches.map((p) => [p.before, p.after]), [['，，', '，'], ['。。', '。'], ['...', '……']]);
  const one = look(draft(body, { style: join(db, '单篇', add('一', habit(1))) }));
  assert.match(one.report.why, /只有 1 篇可用文章，至少需要 2 篇/);
  assert.equal(one.patches.length, 3);
  assert.deepEqual(look(draft('省略。。。不改。')).patches, []);
});

test('P01 长句：能断的给出依据，不能断的说明原因，诗歌不拆句', (t) => {
  const { add, draft, look, db } = setup(t);
  const style = join(db, '短句', add('一', habit(1)), add('二', habit(2)));
  const long = '昨天下午我们沿着河边走了很长一段路，后来天色慢慢暗下来，我们才想起还没有吃晚饭也没有带伞。';
  const r = look(draft(long, { style }));
  const [split] = r.patches.filter((p) => p.after === '。');
  assert.equal(long.slice(split.at, split.at + 3), '，我们');
  assert.match(split.reason, /典型句长/);
  const pair = look(draft(long.replace('昨天', '虽然'), { style }));
  assert.match(group(pair, 'risk').items[0].note, /含「虽然」/);
  createGenre(db, '诗歌');
  const poem = look(draft(long, { style, genre: '诗歌' }));
  assert.equal(poem.patches.length + group(poem, 'risk').total, 0);
});

test('P03 分词保留原始位置，功能字不误认，拿不准标未知', () => {
  const { lexicon } = shared.data;
  const { items } = JSON.parse(fs.readFileSync('tests/fixtures/particles.json', 'utf8'));
  let right = 0,
    unsure = 0;
  for (const [text, char, nth, want] of items) {
    const tokens = tokenize(text, lexicon);
    assert.equal(tokens.map((t) => t.text).join(''), text);
    for (const t of tokens) assert.equal(text.slice(t.start, t.end), t.text);
    let at = -1;
    for (let i = 0; i < nth; i++) at = text.indexOf(char, at + 1);
    const t = tokens.find((x) => x.start <= at && x.end > at);
    const got = t.text === char ? t.pos : '词内';
    if (got === want) right++;
    else if (got === '未知') unsure++;
  }
  // 85 处中 74 对、9 处未知、2 处错。规则变动后不得变差。
  assert.ok(right >= 74 && items.length - right - unsure <= 2, `${right} 对，${unsure} 未知`);
  const text = '👩‍💻 她去了, OK？';
  assert.equal(tokenize(text, lexicon).map((t) => t.text).join(''), text);
});
