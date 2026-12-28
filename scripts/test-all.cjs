// 逻辑测试与 Chrome 界面测试互不依赖，分两组同时运行。每个测试使用自己的临时文库。
// 用法 node scripts/test-all.cjs [文件名片段…]，不带参数时运行全部测试。
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const wanted = process.argv.slice(2);
const tsc = require.resolve('typescript/bin/tsc', { paths: [root] });
const build = spawnSync(process.execPath, [tsc], { cwd: root, stdio: 'inherit' });
if (build.status) process.exit(build.status);

const files = fs
  .readdirSync(path.join(root, 'tests'))
  .filter((f) => /\.test\.c?js$/.test(f) && (!wanted.length || wanted.some((w) => f.includes(w))))
  .map((f) => 'tests/' + f);
if (!files.length) throw Error('没有匹配的测试文件');
const ui = files.filter((f) => fs.readFileSync(path.join(root, f), 'utf8').includes('chromium.launch'));
// 耗时长的文件先启动，避免最后只剩一个慢文件。
const slow = ['phase6-ui', 'writing-ui', 'model-settings', 'identities'];
const rank = (f) => (slow.findIndex((s) => f.includes(s)) + slow.length + 1) % (slow.length + 1);
ui.sort((a, b) => rank(a) - rank(b));
const logic = files.filter((f) => !ui.includes(f));

function group(name, list, concurrency) {
  if (!list.length) return { name, code: 0, output: '' };
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--no-warnings', '--test', '--test-reporter=spec', '--test-concurrency=' + concurrency, ...list],
      { cwd: root },
    );
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (text) => (output += text));
    }
    child.on('error', (err) => resolve({ name, code: 1, output: String(err) }));
    child.on('close', (code) => resolve({ name, code: code ?? 1, output }));
  });
}
// 浏览器并发上限为 4。不限制时曾出现启动超时。
Promise.all([group('逻辑', logic, 5), group('界面', ui, 4)]).then((groups) => {
  for (const { name, output } of groups) if (output) console.log('── ' + name + '\n' + output);
  const total = (key) =>
    groups.reduce((n, g) => n + Number(g.output.match(new RegExp('ℹ ' + key + ' (\\d+)'))?.[1] ?? 0), 0);
  console.log(`合计 ${total('tests')} 项，通过 ${total('pass')}，失败 ${total('fail')}，跳过 ${total('skipped')}`);
  process.exitCode = groups.some((g) => g.code) ? 1 : 0;
});
