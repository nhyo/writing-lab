// Starts the in-browser server and answers the page's own requests to /api/. Changes are kept in this
// browser (IndexedDB) and never leave it.
(() => {
  const { lang, version, seeds } = DemoConfig;
  try {
    // First visit without a chosen language: follow the browser.
    if (lang === 'zh' && !localStorage.getItem('writing-lab-demo.language') && !/^zh/i.test(navigator.language)) location.replace('en/');
    // The two editions have separate users, so a user picked in one means nothing in the other.
    if (sessionStorage.getItem('writing-lab-demo.edition') !== lang) sessionStorage.removeItem('writing-lab.identity');
    sessionStorage.setItem('writing-lab-demo.edition', lang);
  } catch {
    // Storage is switched off. The Chinese edition stays as it is.
  }
  const here = new URL('.', document.currentScript.src);
  const send = window.fetch.bind(window);
  const model = presetModel(DemoContent);
  const slot = lang + ':library';

  const database = new Promise((done) => {
    try {
      const req = indexedDB.open('writing-lab-demo', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kept');
      req.onsuccess = () => done(req.result);
      req.onerror = () => done(null);
    } catch {
      done(null);
    }
  });
  async function kept(mode, work) {
    const db = await database;
    // Without storage (some private windows) the demo still works until the page is closed.
    if (!db) return undefined;
    return new Promise((done, fail) => {
      const tx = db.transaction('kept', mode);
      const req = work(tx.objectStore('kept'));
      tx.oncomplete = () => done(req.result);
      tx.onerror = tx.onabort = () => fail(tx.error);
    });
  }
  const readMark = () => kept('readonly', (s) => s.get(slot + ':mark'));
  const readFiles = () => kept('readonly', (s) => s.get(slot));
  let known, active = 0, lastSave = Promise.resolve();
  const stored = (mark) => mark?.startsWith(version + ' ');

  async function start() {
    const load = async () => {
      const { t: init } = await import(new URL('sqlite3.mjs', here));
      return init({ print() {}, printErr() {} });
    };
    const original = async () =>
      Object.fromEntries(
        await Promise.all(
          seeds.map(async (path) => {
            const res = await send(new URL(`${lang}/${path.split('/').at(-1)}.bin`, here));
            if (!res.ok) throw Error('HTTP ' + res.status);
            return [path, new Uint8Array(await res.arrayBuffer())];
          }),
        ),
      );
    const mark = await readMark();
    if (stored(mark)) known = mark;
    const [sqlite3, files] = await Promise.all([load(), stored(mark) ? readFiles() : original()]);
    return LabHost.boot({ sqlite3, files, model, detector: () => DemoContent.model.noCheck });
  }
  const ready = start();
  ready.catch((e) => {
    console.error(e);
    document.getElementById('app').textContent = DemoContent.ui.broken;
  });

  // Another tab may have changed the library since the last request here.
  async function sync(host) {
    if (active) return;
    const mark = await readMark();
    if (mark === known || !stored(mark) || active) return;
    host.restore(await readFiles());
    known = mark;
  }
  function save(host) {
    if (!host.dirty) return lastSave;
    const files = host.save();
    const mark = (known = version + ' ' + crypto.randomUUID());
    return (lastSave = lastSave
      .catch(() => {})
      .then(() => kept('readwrite', (s) => (s.put(mark, slot + ':mark'), s.put(files, slot))))
      .catch((e) => console.warn('Not kept:', e)));
  }
  window.fetch = async (input, options = {}) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return send(input, options);
    const host = await ready;
    await sync(host);
    active++;
    try {
      const { method = 'GET', headers = {}, body } = options;
      const { status, data } = await host.request(method, input, body && JSON.parse(body), headers['X-Lab-Token']);
      await save(host);
      document.dispatchEvent(new CustomEvent('demo:request', { detail: { method, path: input.slice(5), status, data } }));
      return new Response(JSON.stringify(data ?? null), { status });
    } finally {
      active--;
    }
  };

  window.Demo = {
    ready,
    model,
    async reset() {
      await ready;
      await lastSave;
      await kept('readwrite', (s) => (s.delete(slot), s.delete(slot + ':mark')));
      sessionStorage.removeItem('writing-lab.identity');
      location.reload();
    },
  };
})();
