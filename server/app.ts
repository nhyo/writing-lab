import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { openStore, root } from './db/connection';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InputError, fields, string } from './services/common';
import { styleView, styleChange } from './services/style';
import { Documents } from './services/documents';
import { localReview, type Detector } from './services/local-review';
import { Materials } from './services/materials';
import { profiles, upgradeStatistics } from './services/analysis';
import { experiments, importLegacy } from './services/legacy';
import { cleanFiles, pending, impact, remove } from './services/cleanup';

import { Writing } from './services/writing';
import { review } from './services/review';
import type { Provider } from './services/provider';

export function buildApp(folder?: string, provider?: Provider, detector?: Detector) {
  const app = Fastify({ bodyLimit: 32 * 1024 * 1024, logger: false });
  const store = openStore(folder);
  const token = randomUUID();
  app.addHook('onClose', async () => {
    store.db.close();
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    const host = req.headers.host || '';
    const origin = req.headers.origin;
    if (
      !/^127\.0\.0\.1(:\d+)?$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      (req.method !== 'GET' &&
        req.method !== 'HEAD' &&
        (!origin || req.headers['x-lab-token'] !== token))
    ) {
      return reply.code(403).send({ error: '请从本机文库页面操作' });
    }
  });
  app.setErrorHandler((err, _req, reply) => {
    const code = err instanceof InputError ? 400 : (err as { statusCode?: number }).statusCode || 500;
    const message =
      err instanceof InputError
        ? err.message
        : code === 413
          ? '文件过大，请分批导入'
          : code < 500
            ? '输入格式不正确'
            : '操作失败，请检查文库与存储空间';
    reply.code(code).send({ error: message });
  });
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/favicon.ico', async (_request, reply) => reply.code(204).send());
  app.get('/api/session', async () => ({ token }));
  const docs = new Documents(store);
  const writing = new Writing(docs, provider);
  app.addHook('preClose', async () => writing.close());
  const materials = new Materials(docs);
  upgradeStatistics(store.db);
  cleanFiles(docs);
  for (const [url, path, type] of [
    ['/', 'client/index.html', 'text/html'],
    ['/style.js', 'client/style.js', 'text/javascript'],
    ['/review.js', 'client/review.js', 'text/javascript'],
    ['/writing.js', 'client/writing.js', 'text/javascript'],
    ['/app.js', 'client/app.js', 'text/javascript'],
    ['/style.css', 'client/style.css', 'text/css'],
    ['/files.js', 'web/files.js', 'text/javascript'],
  ])
    app.get(url, async (_req, reply) =>
      reply.type(type + '; charset=utf-8').send(readFileSync(join(root, path))),
    );
  app.post('/api/style/view', async (req) => styleView(store.db, fields(req.body)));
  app.post('/api/style/change', async (req) => styleChange(store.db, fields(req.body)));
  const selfCheck = localReview(docs, detector);
  app.post('/api/local-review', async (req) => selfCheck(fields(req.body)));
  app.get('/api/writing', async () => writing.list());
  app.get('/api/writing/:id/review', async (req) => review(docs, string(fields(req.params).id)));
  app.get('/api/writing/:id/history', async (req) => writing.history(string(fields(req.params).id)));
  app.post('/api/writing/tasks', async (req) => writing.save(fields(req.body)));
  app.post('/api/writing/options', async (req) => writing.options(fields(req.body)));
  app.post('/api/writing/preview', async (req) => writing.preview(fields(req.body)));
  app.post('/api/writing/send', async (req) => writing.send(fields(req.body)));
  app.post('/api/writing/cancel', async (req) => writing.cancel(string(fields(req.body).ticket)));
  app.post('/api/writing/import', async (req) => writing.manual(fields(req.body)));
  app.get('/api/library', async () => ({
    documents: docs.list(),
    profiles: profiles(store.db),
    materials: materials.list(),
    experiments: experiments(docs),
    pending: pending(docs).length,
  }));
  app.get('/api/documents/:id', async (req) =>
    docs.detail(string(fields(req.params).id), string(fields(req.query).version)),
  );
  app.get('/api/search', async (req) => docs.search(string(fields(req.query).q)));
  app.get('/api/documents/:id/impact', async (req) => impact(docs, string(fields(req.params).id)));
  app.post('/api/documents', async (req) => docs.import(fields(req.body)));
  app.post('/api/documents/:id', async (req) =>
    docs.change(string(fields(req.params).id), fields(req.body)),
  );
  app.delete('/api/documents/:id', async (req) =>
    remove(docs, string(fields(req.params).id), string(fields(req.body).key)),
  );
  app.post('/api/materials', async (req) => materials.save(fields(req.body)));
  app.delete('/api/materials/:id', async (req) => materials.remove(string(fields(req.params).id)));
  app.post('/api/experiments', async (req) => importLegacy(docs, fields(req.body)));
  app.post('/api/cleanup', async () => cleanFiles(docs));
  return app;
}
