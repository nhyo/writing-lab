// Builds the public demo: the real pages and the real server code, compiled to run inside the browser,
// with a fictional library. Nothing is read from private/ or from anyone's own library.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { extname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { translate } from '../demo/i18n.mjs';
import { seed } from '../demo/seed.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'demo-dist');
const read = (path) => readFileSync(join(root, path), 'utf8');
const files = (folder) =>
  readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => posix.join(...join(f.parentPath, f.name).slice(root.length).split(/[\\/]/)))
    .sort();
const write = (path, data) => {
  mkdirSync(join(out, path, '..'), { recursive: true });
  writeFileSync(join(out, path), data);
};

const adaptations = [
  { file: 'client/settings.js', from: '个人密钥已加密保存', to: '个人密钥仅在本页内存中' },
  { file: 'client/settings.js', from: '密钥由当前 Windows 账户加密。', to: '密钥只留在当前页面的内存里，刷新后需要重新填写。' },
];

async function edition(lang) {
  const { default: content } = await import(`../demo/content/${lang}.mjs`);
  const missing = new Map();
  // Two sentences about Windows encryption would be untrue here. The demo keeps a key in memory only.
  const source = (path) => adaptations.filter((a) => a.file === path).reduce((text, { from, to }) => {
    if (!text.includes(from)) throw Error(`Not found in ${path}: ${from}`);
    return text.replaceAll(from, to);
  }, read(path));
  let code = source;
  let page = read('client/index.html');
  let migrations = {}, resources = 'resources/zh';
  if (lang === 'en') {
    const { patches, html, sql } = await import('../demo/i18n/patches.mjs');
    const dictionary = JSON.parse(read('demo/i18n/en.json'));
    code = (path) => translate(path, source(path), dictionary, missing, patches);
    for (const [from, to] of html) {
      if (!page.includes(from)) throw Error('Not found in client/index.html: ' + from);
      page = page.replaceAll(from, to);
    }
    migrations = sql;
    resources = 'demo/i18n/resources';
  }

  // Word lists that only match Chinese text stay as they are. See i18n/patches.mjs for their replacements.
  const listed = ['server/services/facts.ts', 'server/services/tokens.ts'];
  const check = () => {
    const left = [...missing].filter(([, file]) => !listed.includes(file)).map(([text, file]) => `${file} ${JSON.stringify(text)}`);
    if (left.length) throw Error('Not translated in demo/i18n/en.json:\n' + left.join('\n'));
  };

  const modules = { '/packages/diff': "module.exports=require('/packages/diff/index.js')" };
  for (const path of files('server').filter((f) => f.endsWith('.ts')))
    modules['/app/dist/' + path.slice(7, -3) + '.js'] = ts.transpileModule(code(path), {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
  modules['/app/web/engine.js'] = code('web/engine.js');
  for (const path of files('node_modules/diff/libcjs').filter((f) => f.endsWith('.js')))
    modules['/packages/diff/' + path.slice('node_modules/diff/libcjs/'.length)] = read(path);
  const assets = {};
  for (const path of files('server/db/migrations')) {
    let text = read(path);
    for (const [from, to] of Object.entries(migrations)) text = text.replaceAll(from, to);
    assets['/app/' + path] = text;
  }
  for (const path of files(resources)) assets['/app/resources/zh/' + path.split('/').at(-1)] = read(path);

  const wrapped = Object.entries(modules).map(
    ([path, text]) =>
      `${JSON.stringify(path)}(module,exports,require,__dirname,process,Buffer,setTimeout,clearTimeout){${text}\n}`,
  );
  const host = read('demo/host.js')
    .replace('__MODULES__', () => `{${wrapped.join(',\n')}}`)
    .replace('__ASSETS__', () => JSON.stringify(assets));
  const model = read('demo/model.js');
  // The seed runs the same bundle that visitors receive.
  (0, eval)(host);
  (0, eval)(model);
  // Ids are the same in every build. Otherwise a new deployment of unchanged content would point the tour
  // at ids that a returning visitor's own library does not have.
  let count = 0;
  const { randomUUID } = crypto;
  crypto.randomUUID = () => {
    const h = createHash('sha256').update(`${lang} ${count++}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const { files: library, tour } = await seed(content, globalThis).finally(() => (crypto.randomUUID = randomUUID));

  const at = `assets/${lang}/`;
  const names = [...page.matchAll(/src="\/([\w.]+)"/g)].map((m) => m[1]);
  for (const name of names) write(at + name, code((name === 'files.js' ? 'web/' : 'client/') + name));
  write(at + 'host.js', host);
  for (const [path, bytes] of Object.entries(library)) write(at + path.split('/').at(-1) + '.bin', bytes);
  const { model: texts, ui, tasks, rules, facts, polish, trims } = content;
  const shipped = { model: texts, ui, tour, rules, facts, polish, trims, tasks: tasks.map(({ topic, plain, styled, cont }) => ({ topic, plain, styled, cont })) };
  // Visitors keep their own changes until the demo itself changes.
  const version = createHash('sha256').update(host).update(model).update(JSON.stringify(content)).digest('hex').slice(0, 12);
  const config = { lang, version, seeds: Object.keys(library) };
  write(at + 'content.js', `globalThis.DemoContent=${JSON.stringify(shipped)};globalThis.DemoConfig=${JSON.stringify(config)};`);

  const base = lang === 'en' ? '../assets/' : 'assets/';
  const script = (src) => `<script defer src="${src}"></script>`;
  const local = base + lang + '/';
  page = page
    .replace(/src="\/([\w.]+)"/g, `src="${local}$1"`)
    .replace('href="/style.css"', `href="${base}style.css"`)
    .replace('class="logo" href="/"', 'class="logo" href="./"')
    .replace('<script defer', () =>
      `<link rel="icon" href="${base}icon.svg" />\n    <link rel="stylesheet" href="${base}driver.css" />\n    <link rel="stylesheet" href="${base}demo.css" />\n    <meta name="description" content="${ui.description}" />\n    ` +
      [local + 'content.js', local + 'host.js', base + 'model.js', base + 'runtime.js'].map(script).join('\n    ') +
      '\n    <script defer',
    )
    .replace('</head>', `  ${script(base + 'driver.js')}\n    ${script(base + 'guide.js')}\n  </head>`);
  write((lang === 'en' ? 'en/' : '') + 'index.html', page);
  check();
}

async function build() {
  rmSync(out, { recursive: true, force: true });
  const sqlite = 'node_modules/@sqlite.org/sqlite-wasm/dist/';
  for (const [from, to] of [
    ['client/style.css', 'style.css'],
    ['demo/demo.css', 'demo.css'],
    ['demo/icon.svg', 'icon.svg'],
    ['demo/model.js', 'model.js'],
    ['demo/runtime.js', 'runtime.js'],
    ['demo/guide.js', 'guide.js'],
    ['node_modules/driver.js/dist/driver.js.iife.js', 'driver.js'],
    ['node_modules/driver.js/dist/driver.css', 'driver.css'],
    [files(sqlite).find((f) => f.includes('bundler-friendly')), 'sqlite3.mjs'],
    [sqlite + 'sqlite3.wasm', 'sqlite3.wasm'],
  ])
    cpSync(join(root, from), join(out, 'assets', to));
  const licenses = [
    ['Writing Lab', 'LICENSE'],
    ['driver.js', 'node_modules/driver.js/license'],
    ['SQLite WASM', 'node_modules/@sqlite.org/sqlite-wasm/LICENSE.md'],
    ['jsdiff', 'node_modules/diff/LICENSE'],
    ['Third-party code in Writing Lab', 'THIRD-PARTY.md'],
  ];
  write('assets/LICENSES.txt', licenses.map(([name, path]) => `===== ${name} =====\n\n${read(path).trim()}\n`).join('\n'));
  for (const lang of ['zh', 'en']) {
    if (!existsSync(join(root, `demo/content/${lang}.mjs`))) continue;
    await edition(lang);
    console.log(lang + ' ready');
  }
}

await build();
if (process.argv.includes('--serve')) {
  const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  };
  createServer((req, res) => {
    const path = decodeURIComponent(req.url.split('?')[0]);
    if (path === '/en') return res.writeHead(308, { Location: '/en/' }).end();
    const file = resolve(join(out, path.endsWith('/') ? path + 'index.html' : path));
    if (!file.startsWith(out) || !existsSync(file) || !extname(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  }).listen(4318, '127.0.0.1', () => console.log('http://127.0.0.1:4318/'));
}
