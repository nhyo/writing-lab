// 按旧版 SQL 直接构造合成文库，不调用会随版本变化的业务服务。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { lab, measure, definition } = require('../../dist/services/statistics');

const folder = path.resolve('server/db/migrations');
const second = '11111111-2222-4333-8444-555555555555';
const sha = (s) => createHash('sha256').update(s).digest('hex');

function open(dir, version) {
  fs.mkdirSync(path.join(dir, 'originals'), { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'writing-lab.sqlite'));
  const files = fs.readdirSync(folder).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files.slice(0, version)) db.exec(fs.readFileSync(path.join(folder, f), 'utf8'));
  db.exec('PRAGMA user_version=' + version);
  return db;
}

// 相当于旧版“导入 → 按体裁建档 → 统计”的落库结果。
function article(db, id, genre, body, extra = {}) {
  const { area = 'library', origin = 'original', enabled = 1, language = 'zh-CN', omit = [], sample } = extra;
  const v = id + '-v1';
  db.prepare(
    `INSERT INTO documents(id,user_id,title,language,genre,metadata,area,origin,basis,enabled)
     VALUES(?,'author',?,?,?,'{"audience":"同学"}',?,?,'user',?)`,
  ).run(id, '标题 ' + id, language, genre, area, origin, enabled);
  db.prepare(
    `INSERT INTO document_versions(id,document_id,number,body,digest,origin,parser,style_rev,material_rev)
     VALUES(?,?,1,?,?,?,'legacy',1,1)`,
  ).run(v, id, body, sha(body), origin);
  db.prepare('UPDATE documents SET current_id=? WHERE id=?').run(v, id);
  const add = db.prepare('INSERT INTO document_segments VALUES(?,?,?,?,?,?,?,?)');
  lab.parse(body).lines.forEach((line, i) => {
    const last = line.at(-1);
    add.run(`${v}-p${i}`, v, null, 'paragraph', i, line[0].start, last.start + last.text.length, 'inherit');
    for (const s of line)
      add.run(`${v}-s${s.id}`, v, `${v}-p${i}`, 'sentence', s.id, s.start, s.start + s.text.length, 'inherit');
  });
  for (const n of omit)
    db.prepare(
      "INSERT INTO source_permissions(document_id,version_id,segment_id,purpose) VALUES(?,?,?,'style')",
    ).run(id, v, `${v}-s${n}`);
  if (!(sample ?? (area === 'library' && enabled && origin === 'original'))) return v;
  const input = db
    .prepare("SELECT * FROM document_segments WHERE version_id=? AND kind='sentence' ORDER BY ordinal")
    .all(v)
    .filter((s) => !omit.includes(s.ordinal));
  const job = id + '-job';
  const { metrics, observations } = measure(body, input);
  db.prepare("INSERT INTO analysis_jobs VALUES(?,?,'style',1,?,'done',?)").run(job, v, definition, metrics.length);
  db.prepare("INSERT INTO analysis_jobs VALUES(?,?,'material',1,'pending','waiting',NULL)").run(id + '-mat', v);
  db.prepare('INSERT OR IGNORE INTO style_profiles VALUES(?,?,?)').run('p-' + genre, language, genre);
  db.prepare(
    'INSERT INTO style_profile_sources SELECT id,?,?,? FROM style_profiles WHERE language=? AND genre=?',
  ).run(id, v, job, language, genre);
  db.prepare('INSERT INTO style_observations VALUES(?,?,?,?)').run(
    job, JSON.stringify(metrics), observations.length, observations.reduce((n, o) => n + o.length, 0),
  );
  db.prepare('INSERT INTO analysis_inputs VALUES(?,?,?)').run(job, definition, JSON.stringify(observations));
  return v;
}

exports.open = open;
exports.article = article;

function fill(db, version, mark) {
  db.exec('BEGIN');
  db.exec("INSERT INTO users(user_id) VALUES('author')");
  article(db, 'a', '技术随笔', `为什么要修改${mark}？我们反复检查记录。因为不清楚，所以重新开始。`);
  article(db, 'b', '技术随笔', `从最简单的原型${mark}开始。逐步验证设计。`);
  article(db, 'c', '课程报告', `分组得到三份实验数据${mark}。误差待查。`);
  article(db, 'd', '待分类', `我先看了记录${mark}。再核对时间？`, { omit: [0] });
  article(db, 'off', '课程报告', `已停用的旧报告${mark}。`, { enabled: 0 });
  const h = article(db, 'h', '技术随笔', `历史初稿${mark}。这里没有事实。`, { area: 'history', origin: 'ai' });
  db.exec(`
    INSERT INTO tags VALUES('tag','写作'); INSERT INTO document_tags VALUES('a','tag');
    INSERT INTO style_omissions VALUES('p-技术随笔','b');
    INSERT INTO style_rules VALUES('r1','p-技术随笔','manual');
    INSERT INTO style_rule_versions(rule_id,revision,topic,statement,advice,status) VALUES
      ('r1',1,'结构','先交代原因','说明原因','candidate'),('r1',2,'结构','先交代原因','说明原因','confirmed');
    INSERT INTO style_rule_evidence VALUES('r1',1,'a-v1-s0','support','作者复核'),('r1',2,'a-v1-s0','support','作者复核');
    INSERT INTO style_preferences(language,genre,topic,revision,advice,reason,active) VALUES
      ('zh-CN','','篇幅',1,'尽量简短','本人决定',1),
      ('zh-CN','技术随笔','开头',1,'先给结论','本人决定',1),
      ('zh-CN','技术随笔','开头',2,'先说明背景','改变主意',1),
      ('zh-CN','待分类','语气',1,'保持平实','本人决定',1);
    INSERT INTO style_profile_snapshots(id,profile_id,size,preferences,definition)
      VALUES('snap','p-技术随笔',1,'[{"topic":"开头","genre":"技术随笔","revision":2}]','${definition}');
    INSERT INTO snapshot_rules VALUES('snap','r1',2),('snap','p-技术随笔',1);
  `);
  const ids = db.prepare("SELECT observations FROM analysis_inputs WHERE job_id='a-job'").get();
  db.prepare("INSERT INTO snapshot_sources VALUES('snap','a-v1',?)").run(
    sha(JSON.stringify(JSON.parse(ids.observations).map((o) => o.segment))),
  );
  const card = (genre, topic) =>
    JSON.stringify({ topic, genre, audience: '同学', purpose: '', length: 1000, outline: '', facts: '', constraints: '', references: '', assistance: 'both' });
  const task = db.prepare("INSERT INTO writing_tasks(id,revision,card,saved) VALUES(?,?,?,'2026-12-20 08:00:00')");
  task.run('t1', 1, card('课程报告', '旧题'));
  task.run('t1', 2, card('技术随笔', '旧题'));
  task.run('t2', 1, card('待分类', '未定体裁的草稿'));
  db.prepare(
    `INSERT INTO writing_runs(id,task_id,revision,purpose,condition,provider,model,state,settings,fingerprint,summary,output)
     VALUES('run','t1',2,'draft','combined','替身','fixture','done','{"sourceCount":5}','f','首稿已保存',?)`,
  ).run(h);
  db.exec(`
    INSERT INTO writing_sources VALUES('run','S1','example','a-v1','a-v1-s0',NULL,NULL,NULL,NULL),
      ('run','S2','advice','a-v1','a-v1-s0',NULL,'r1',2,NULL),
      ('run','S3','advice',NULL,NULL,NULL,NULL,NULL,'["技术随笔","开头",2]'),
      ('run','S4','advice',NULL,NULL,NULL,NULL,NULL,'["","篇幅",1]'),
      ('run','S5','statistics',NULL,NULL,NULL,NULL,NULL,NULL);
    INSERT INTO writing_statistics VALUES('run','S5','a-job',2),('run','S5','c-job',2);
    INSERT INTO materials(id,title,statement,owner,event_date,kind,verification)
      VALUES('m','误差','误差待查','本人','','事实','verified');
    INSERT INTO material_evidence VALUES('e','m','c-v1-s1',NULL);
  `);
  if (version >= 17)
    db.prepare("INSERT INTO writing_drafts(task_id,revision,edit,updated,body) VALUES('t1',2,3,'2026-12-21 09:00:00',?)").run(
      `手写正文${mark}。\n\n  保留空格与表情 👩🏽‍💻`,
    );
  if (version >= 18)
    db.prepare("INSERT INTO draft_merges(task_id,edit,source,patches) VALUES('t1',3,?,?)").run(
      h, JSON.stringify([{ start: 0, end: 0, text: '手写' }]),
    );
  db.exec('COMMIT');
}

// 建立含默认身份和第二身份的完整数据目录。两个文库的正文不同。
exports.legacyLibrary = (dir, version) => {
  const index = new DatabaseSync(path.join(dir, 'identity-index.sqlite'));
  index.exec(`CREATE TABLE identities(id TEXT PRIMARY KEY,name TEXT NOT NULL,normalized TEXT UNIQUE NOT NULL) STRICT;
    INSERT INTO identities VALUES('default','默认用户','默认用户'),('${second}','第二位','第二位');`);
  index.close();
  const homes = [dir, path.join(dir, 'identities', second)];
  homes.forEach((home, i) => {
    // 18 以后的文库由旧库升级而来，按同样的顺序执行迁移。
    const db = open(home, Math.min(version, 18));
    fill(db, version, i ? '乙' : '甲');
    if (version > 18) {
      db.exec('PRAGMA foreign_keys=OFF; BEGIN');
      for (const f of fs.readdirSync(folder).filter((f) => f.endsWith('.sql')).sort().slice(18, version)) db.exec(fs.readFileSync(path.join(folder, f), 'utf8'));
      db.exec('PRAGMA user_version=' + version + '; COMMIT; PRAGMA foreign_keys=ON');
    }
    db.close();
  });
  return { homes, second };
};

// 用户写下或已确认的内容。升级前后逐表比较，列只取旧版已有的部分。
exports.preserved = {
  users: '*',
  document_versions: '*',
  document_segments: '*',
  source_permissions: '*',
  document_tags: '*',
  style_rules: '*',
  style_rule_versions: '*',
  style_rule_evidence: '*',
  style_omissions: '*',
  style_profile_snapshots: '*',
  snapshot_sources: '*',
  snapshot_rules: '*',
  style_observations: '*',
  analysis_inputs: '*',
  writing_tasks: '*',
  writing_runs: '*',
  writing_sources: '*',
  writing_statistics: '*',
  writing_drafts: '*',
  draft_merges: '*',
  materials: '*',
  material_evidence: '*',
  documents: 'id,title,language,genre,metadata,area,origin,basis,enabled,current_id,revision,updated_at',
};
exports.fingerprint = (home) => {
  const db = new DatabaseSync(path.join(home, 'writing-lab.sqlite'), { readOnly: true });
  try {
    const present = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name),
    );
    return Object.fromEntries(
      Object.entries(exports.preserved)
        .filter(([table]) => present.has(table))
        .map(([table, columns]) => [
          table,
          sha(db.prepare(`SELECT ${columns} FROM ${table} ORDER BY rowid`).all().map((r) => JSON.stringify(r)).sort().join('\n')),
        ]),
    );
  } finally {
    db.close();
  }
};
