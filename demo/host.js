// Runs the real server code inside the page. Only its surroundings are replaced: files live in a map,
// SQLite runs as WebAssembly, and requests arrive as function calls instead of over the network.
// The build script fills in MODULES (compiled server files) and ASSETS (migrations, language data).
((root) => {
  const MODULES = __MODULES__;
  const ASSETS = __ASSETS__;

  const parts = (path) =>
    path.split('/').reduce((out, x) => (x === '..' ? out.slice(0, -1) : !x || x === '.' ? out : [...out, x]), []);
  const clean = (path) => '/' + parts(path).join('/');

  function sha256(bytes) {
    const K = sha256.K ??= (() => {
      const out = [];
      const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) | 0;
      const h = [];
      for (let n = 2; out.length < 64; n++) {
        let prime = true;
        for (let i = 2; i * i <= n; i++) if (n % i === 0) prime = false;
        if (!prime) continue;
        if (h.length < 8) h.push(frac(Math.sqrt(n)));
        out.push(frac(Math.cbrt(n)));
      }
      sha256.H = h;
      return out;
    })();
    const size = bytes.length;
    const data = new Uint8Array(((size + 72) >> 6) << 6);
    data.set(bytes);
    data[size] = 128;
    const view = new DataView(data.buffer);
    view.setUint32(data.length - 8, Math.floor(size / 2 ** 29));
    view.setUint32(data.length - 4, (size << 3) >>> 0);
    const H = [...sha256.H];
    const w = new Int32Array(64);
    const r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let at = 0; at < data.length; at += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10));
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const x = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const y = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        [h, g, f, e, d, c, b, a] = [g, f, e, (d + x) | 0, c, b, a, (x + y) | 0];
      }
      [a, b, c, d, e, f, g, h].forEach((v, i) => (H[i] = (H[i] + v) | 0));
    }
    return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }

  class Bytes extends Uint8Array {
    static from(value, encoding) {
      if (typeof value !== 'string') return new Bytes(value);
      if (encoding !== 'base64') return new Bytes(new TextEncoder().encode(value));
      return new Bytes([...atob(value)].map((c) => c.charCodeAt(0)));
    }
    toString(encoding) {
      if (encoding !== 'base64') return new TextDecoder().decode(this);
      return btoa(Array.from(this, (x) => String.fromCharCode(x)).join(''));
    }
  }

  function boot({ sqlite3, files = {}, model, detector }) {
    const { capi, wasm, oo1 } = sqlite3;
    const disk = new Map(Object.entries(files));
    const open = new Map();

    class Database {
      constructor(path) {
        this.path = clean(path);
        this.db = new oo1.DB(':memory:');
        this.statements = new Map();
        this.load(disk.get(this.path));
        open.set(this.path, this);
      }
      load(bytes) {
        this.forget();
        if (bytes) {
          const p = wasm.allocFromTypedArray(bytes);
          const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
          this.db.checkRc(
            capi.sqlite3_deserialize(this.db.pointer, 'main', p, bytes.length, bytes.length, flags),
          );
        }
        this.seen = this.db.changes(true);
      }
      forget() {
        for (const s of this.statements.values()) s.finalize();
        this.statements.clear();
      }
      get dirty() {
        return this.db.changes(true) !== this.seen || !disk.has(this.path);
      }
      get isTransaction() {
        return !capi.sqlite3_get_autocommit(this.db.pointer);
      }
      exec(sql) {
        this.db.exec(sql);
      }
      prepare(sql) {
        let s = this.statements.get(sql);
        if (!s) this.statements.set(sql, (s = this.db.prepare(sql)));
        const using = (args, work) => {
          try {
            s.reset(true);
            if (args.length) s.bind(args.map((x) => (x === undefined ? null : x)));
            return work();
          } finally {
            s.reset(true);
          }
        };
        return {
          get: (...args) => using(args, () => (s.step() ? s.get({}) : undefined)),
          all: (...args) =>
            using(args, () => {
              const out = [];
              while (s.step()) out.push(s.get({}));
              return out;
            }),
          run: (...args) =>
            using(args, () => {
              const before = this.db.changes(true);
              s.step();
              const total = this.db.changes(true) - before;
              return { changes: total && this.db.changes(), lastInsertRowid: Number(capi.sqlite3_last_insert_rowid(this.db.pointer)) };
            }),
        };
      }
      close() {
        this.forget();
        this.db.close();
        open.delete(this.path);
      }
    }

    const text = (path) => {
      const p = clean(path);
      if (p in ASSETS) return ASSETS[p];
      throw Object.assign(Error('ENOENT ' + p), { code: 'ENOENT' });
    };
    const drop = (path) => void disk.delete(clean(path));
    const app = (() => {
      const routes = [], hooks = [];
      let failed;
      const add = (method, url, handler) => {
        const names = [];
        const re = RegExp('^' + url.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$');
        routes.push({ method, re, names, handler });
      };
      return () => ({
        addHook: (name, fn) => name === 'onRequest' && hooks.push(fn),
        setErrorHandler: (fn) => (failed = fn),
        get: (url, fn) => add('GET', url, fn),
        post: (url, fn) => add('POST', url, fn),
        delete: (url, fn) => add('DELETE', url, fn),
        route: ({ method, url, handler }) => add(method, url, handler),
        async inject(method, target, headers, body) {
          const [path, query = ''] = target.split('?');
          const reply = {
            status: 200,
            sent: undefined,
            header: () => reply,
            type: () => reply,
            code: (n) => ((reply.status = n), reply),
            send: (value) => ((reply.sent = value ?? null), reply),
          };
          const req = { method, headers, body, query: Object.fromEntries(new URLSearchParams(query)), params: {} };
          try {
            for (const hook of hooks) {
              await hook(req, reply);
              if (reply.sent !== undefined) return { status: reply.status, data: reply.sent };
            }
            for (const r of routes) {
              const m = r.method === method && r.re.exec(path);
              if (!m) continue;
              r.names.forEach((n, i) => (req.params[n] = decodeURIComponent(m[i + 1])));
              const value = await r.handler(req, reply);
              return { status: reply.status, data: reply.sent !== undefined ? reply.sent : value };
            }
            return { status: 404, data: { error: 'Not found' } };
          } catch (err) {
            if (!err?.message || err.constructor.name !== 'InputError') console.error(err);
            failed(err, req, reply);
            return { status: reply.status, data: reply.sent };
          }
        },
      });
    })();

    const builtin = {
      fastify: app,
      'node:sqlite': { DatabaseSync: Database },
      'node:crypto': {
        randomUUID: () => crypto.randomUUID(),
        randomInt: (a, b) => (b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a))),
        createHash: () => {
          let value = new Uint8Array();
          const h = {
            update: (v) => ((value = typeof v === 'string' ? new TextEncoder().encode(v) : v), h),
            digest: () => sha256(value),
          };
          return h;
        },
      },
      'node:path': {
        join: (...xs) => clean(xs.join('/')),
        resolve: (...xs) => clean(xs.reduce((a, x) => (x.startsWith('/') ? x : a + '/' + x), '')),
      },
      'node:fs': {
        readFileSync: text,
        readdirSync: (path) =>
          Object.keys(ASSETS).filter((p) => p.startsWith(clean(path) + '/')).map((p) => p.slice(clean(path).length + 1)),
        mkdirSync() {},
        lstatSync() {},
        rmdirSync() {},
        rmSync: drop,
        unlinkSync: drop,
        writeFileSync: (path, bytes) => void disk.set(clean(path), new Uint8Array(bytes)),
      },
      'node:child_process': {
        execFile() {
          throw Error('No child processes in the browser');
        },
      },
    };
    const timers = new Map();
    const later = (fn, ms) => {
      const id = setTimeout(fn, ms);
      const handle = { unref: () => handle };
      timers.set(handle, id);
      return handle;
    };
    const process = { versions: { icu: 'demo' }, platform: 'browser', env: {} };
    const loaded = {};
    const load = (path) => {
      if (loaded[path]) return loaded[path].exports;
      const module = (loaded[path] = { exports: {} });
      const dir = path.slice(0, path.lastIndexOf('/'));
      const require = (name) => {
        if (name in builtin) return builtin[name];
        const base = clean(name.startsWith('.') ? dir + '/' + name : name);
        const found = [base, base + '.js', base + '/index.js', '/packages/' + name].find((p) => p in MODULES);
        if (!found) throw Error('Missing module ' + name + ' from ' + path);
        return load(found);
      };
      MODULES[path](module, module.exports, require, dir, process, Bytes, later, (h) => clearTimeout(timers.get(h)));
      return module.exports;
    };
    // A visitor may still connect a personal key. It stays in this page's memory and is never stored.
    const keys = new Map();
    const settings = load('/app/dist/services/model-settings.js');
    const credentials = load('/app/dist/services/credential.js');
    const { InputError } = load('/app/dist/services/common.js');
    credentials.credential = async (action, value, scope) => {
      if (action === 'Protect') {
        keys.set(scope, Bytes.from(value));
        return Bytes.from('memory');
      }
      const key = keys.get(scope);
      if (!key) throw new InputError(model.lost);
      return key;
    };
    const Real = settings.ModelSettings;
    settings.ModelSettings = class extends Real {
      constructor(store, primary) {
        super(store, primary, (...args) => fetch(...args));
      }
      get live() {
        return super.configured && keys.has(this.scope(super.baseUrl));
      }
      get configured() {
        return true;
      }
      get name() {
        return this.live ? super.name : model.name;
      }
      get model() {
        return this.live ? super.model : model.id;
      }
      get baseUrl() {
        return this.live ? super.baseUrl : model.url;
      }
      get thinking() {
        return this.live ? super.thinking : 'default';
      }
      view() {
        const c = this.read();
        return { ...super.view(), baseUrl: c.base_url, model: c.model, thinking: c.thinking, source: this.live ? c.source : 'none', configured: this.live, canProtect: true };
      }
      async complete(body, signal, beforeSend) {
        if (this.live) return super.complete(body, signal, beforeSend);
        await new Promise((done) => setTimeout(done, model.delay));
        signal.throwIfAborted();
        beforeSend?.();
        try {
          const content = model.reply(body);
          return { content, model: model.id, usage: null };
        } catch (e) {
          throw new InputError(e.message);
        }
      }
    };
    const detect = async (body) => {
      const found = detector(body);
      if (typeof found === 'string') throw new InputError(found);
      return found;
    };
    const server = load('/app/dist/app.js').buildApp('/data', undefined, detect);
    return {
      open,
      // Requests carry the headers that the real page would send from 127.0.0.1.
      request: (method, target, body, token = '') =>
        server.inject(
          method,
          target,
          { host: '127.0.0.1', origin: 'http://127.0.0.1', 'x-lab-token': token },
          body === undefined ? undefined : JSON.parse(JSON.stringify(body)),
        ),
      get dirty() {
        return [...open.values()].some((d) => d.dirty);
      },
      save() {
        for (const [path, d] of open) {
          if (!d.dirty) continue;
          disk.set(path, capi.sqlite3_js_db_export(d.db.pointer));
          d.seen = d.db.changes(true);
        }
        return Object.fromEntries(disk);
      },
      restore(next) {
        disk.clear();
        for (const [path, bytes] of Object.entries(next)) disk.set(path, bytes);
        for (const [path, d] of open) if (disk.has(path)) d.load(disk.get(path));
      },
    };
  }
  root.LabHost = { boot };
})(globalThis);
