import Fastify, { type FastifyRequest } from 'fastify';
import { dataFolder, root } from './db/connection';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { InputError, fields, string } from './services/common';
import { styleView, styleChange } from './services/style';
import type { Detector } from './services/local-review';
import { profiles } from './services/analysis';
import { experiments, importLegacy } from './services/legacy';
import { cleanFiles, pending, impact, remove } from './services/cleanup';
import { review } from './services/review';
import { setDraftLock } from './services/draft-locks';
import type { Provider } from './services/provider';
import { Identities, type Workspace } from './identities';
import { pairsFor, startPair, finishPair } from './services/pairs';
import { feedback } from './services/feedback';
import { compareVersions } from './services/changes';
import { revisionView, reviseDraft } from './services/revisions';
import { readDraft, saveDraft } from './services/tasks';
import { mergeDraft } from './services/draft-merge';
import { changeTrace, draftEdits, setRecording } from './services/traces';
import { changeGenre, genreImpact, genres } from './services/genres';
import { suggestions } from './services/suggestions';
import { changeMembers, changeStyle, styleImpact } from './services/profiles';

export function buildApp(folder?: string, provider?: Provider, detector?: Detector) {
  const app = Fastify({ bodyLimit: 32 * 1024 * 1024, logger: false });
  const identities = new Identities(resolve(folder ?? dataFolder()), provider, detector);
  const token = (req: FastifyRequest) => String(req.headers['x-lab-token'] ?? '');
  app.addHook('preClose', async () => identities.stop());
  app.addHook('onClose', async () => identities.close());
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
      (req.method !== 'GET' && req.method !== 'HEAD' && (!origin || !identities.accepts(token(req))))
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
  app.get('/api/session', async (req) => identities.session(token(req)));
  app.post('/api/session', async (req) => identities.select(token(req), fields(req.body)));
  app.get('/api/session/deletion', async (req) => identities.deletionPreview(token(req)));
  app.delete('/api/session', async (req) => identities.remove(token(req), fields(req.body)));
  app.post('/api/session/cleanup', async () => identities.retryCleanup());
  for (const [url, path, type] of [
    ['/', 'client/index.html', 'text/html'],
    ['/settings.js', 'client/settings.js', 'text/javascript'],
    ['/library.js', 'client/library.js', 'text/javascript'],
    ['/style.js', 'client/style.js', 'text/javascript'],
    ['/review.js', 'client/review.js', 'text/javascript'],
    ['/writing.js', 'client/writing.js', 'text/javascript'],
    ['/merge.js', 'client/merge.js', 'text/javascript'],
    ['/revisions.js', 'client/revisions.js', 'text/javascript'],
    ['/blind.js', 'client/blind.js', 'text/javascript'],
    ['/app.js', 'client/app.js', 'text/javascript'],
    ['/style.css', 'client/style.css', 'text/css'],
    ['/files.js', 'web/files.js', 'text/javascript'],
  ])
    app.get(url, async (_req, reply) =>
      reply.type(type + '; charset=utf-8').send(readFileSync(join(root, path))),
    );
  // Resolve once per request, including reads. Async operations keep their own
  // workspace even if the caller changes identity while awaiting a response.
  function route(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    handler: (space: Workspace, req: FastifyRequest) => unknown,
  ) {
    app.route({
      method,
      url,
      async handler(req, reply) {
        const space = identities.resolve(token(req));
        if (!space) return reply.code(401).send({ error: '请刷新页面并选择本机身份' });
        space.active++;
        try {
          return await handler(space, req);
        } finally {
          space.active--;
        }
      },
    });
  }
  const id = (req: FastifyRequest) => string(fields(req.params).id);
  route('GET', '/api/pairs/:id', ({ db }, req) => pairsFor(db, id(req)));
  route('POST', '/api/pairs/start', ({ db }, req) => startPair(db, fields(req.body)));
  route('POST', '/api/pairs/finish', ({ db }, req) => finishPair(db, fields(req.body)));
  route('POST', '/api/revisions/:id/feedback', ({ docs }, req) =>
    feedback(docs, id(req), fields(req.body)),
  );
  route('POST', '/api/revisions/:id/preview', ({ writing }, req) =>
    writing.revisions.preview(id(req), fields(req.body)),
  );
  route('POST', '/api/revisions/model/send', ({ writing }, req) =>
    writing.revisions.send(fields(req.body)),
  );
  route('POST', '/api/revisions/model/apply', ({ writing }, req) =>
    writing.revisions.apply(fields(req.body)),
  );
  route('POST', '/api/revisions/model/cancel', ({ writing }, req) =>
    writing.revisions.cancel(string(fields(req.body).ticket)),
  );
  route('POST', '/api/revisions/:id/diff', ({ docs }, req) =>
    compareVersions(docs, id(req), fields(req.body)),
  );
  route('POST', '/api/classify', ({ docs }, req) => docs.classify(fields(req.body)));
  route('POST', '/api/suggestions', ({ db }) => suggestions(db));
  route('GET', '/api/genres/:id/impact', ({ db }, req) => genreImpact(db, id(req)));
  route('POST', '/api/genres', ({ db }, req) => changeGenre(db, fields(req.body)));
  route('POST', '/api/styles', ({ db }, req) => changeStyle(db, fields(req.body)));
  route('GET', '/api/styles/:id/impact', ({ db }, req) => styleImpact(db, id(req)));
  route('POST', '/api/styles/members', ({ db }, req) => changeMembers(db, fields(req.body)));
  route('POST', '/api/style/view', ({ db }, req) => styleView(db, fields(req.body)));
  route('POST', '/api/style/change', ({ db }, req) => styleChange(db, fields(req.body)));
  route('POST', '/api/local-review', ({ selfCheck }, req) => selfCheck(fields(req.body)));
  route('GET', '/api/model-settings', ({ settings }) => settings.view());
  route('POST', '/api/model-settings', ({ settings }, req) => settings.save(fields(req.body)));
  route('POST', '/api/model-settings/test', ({ settings }, req) => settings.test(fields(req.body)));
  route('GET', '/api/writing', ({ writing }) => writing.list());
  route('GET', '/api/writing/:id/review', ({ docs }, req) =>
    review(docs, id(req), string(fields(req.query).version)),
  );
  route('GET', '/api/revisions/:id', ({ docs }, req) =>
    revisionView(docs, id(req), string(fields(req.query).version)),
  );
  route('POST', '/api/revisions/:id', ({ docs }, req) => reviseDraft(docs, id(req), fields(req.body)));
  route('GET', '/api/writing/:id/history', ({ writing }, req) => writing.history(id(req)));
  route('GET', '/api/writing/:id/draft', ({ db }, req) => readDraft(db, id(req)));
  route('POST', '/api/writing/drafts', ({ db }, req) => saveDraft(db, fields(req.body)));
  route('GET', '/api/writing/:id/edits', ({ db }, req) => draftEdits(db, id(req)));
  route('POST', '/api/writing/:id/edits', ({ db }, req) => changeTrace(db, id(req), fields(req.body)));
  route('POST', '/api/writing/recording', ({ db }, req) => setRecording(db, fields(req.body)));
  route('POST', '/api/writing/:id/locks', ({ db }, req) => setDraftLock(db, id(req), fields(req.body)));
  route('POST', '/api/writing/merge', ({ db }, req) => mergeDraft(db, fields(req.body)));
  route('POST', '/api/writing/tasks', ({ writing }, req) => writing.save(fields(req.body)));
  route('POST', '/api/writing/options', ({ writing }, req) => writing.options(fields(req.body)));
  route('POST', '/api/writing/preview', ({ writing }, req) => writing.preview(fields(req.body)));
  route('POST', '/api/writing/send', ({ writing }, req) => writing.send(fields(req.body)));
  route('POST', '/api/writing/cancel', ({ writing }, req) =>
    writing.cancel(string(fields(req.body).ticket)),
  );
  route('POST', '/api/writing/import', ({ writing }, req) => writing.manual(fields(req.body)));
  route('GET', '/api/library', ({ docs, db, materials }) => ({
    documents: docs.list(),
    profiles: profiles(db),
    genres: genres(db),
    materials: materials.list(),
    experiments: experiments(docs),
    pending: pending(docs).length,
  }));
  route('POST', '/api/documents/:id/report', ({ docs }, req) =>
    docs.setReport(id(req), fields(req.body)),
  );
  route('GET', '/api/documents/:id', ({ docs }, req) =>
    docs.detail(id(req), string(fields(req.query).version)),
  );
  route('GET', '/api/search', ({ docs }, req) => docs.search(string(fields(req.query).q)));
  route('GET', '/api/documents/:id/impact', ({ docs }, req) => impact(docs, id(req)));
  route('POST', '/api/documents', ({ docs }, req) => docs.import(fields(req.body)));
  route('POST', '/api/documents/:id', ({ docs }, req) => docs.change(id(req), fields(req.body)));
  route('DELETE', '/api/documents/:id', ({ docs, writing }, req) => {
    const removed = remove(docs, id(req), string(fields(req.body).key));
    writing.revisions.forget(id(req));
    return removed;
  });
  route('POST', '/api/materials', ({ materials }, req) => materials.save(fields(req.body)));
  route('DELETE', '/api/materials/:id', ({ materials }, req) => materials.remove(id(req)));
  route('POST', '/api/experiments', ({ docs }, req) => importLegacy(docs, fields(req.body)));
  route('POST', '/api/cleanup', ({ docs }) => cleanFiles(docs));
  return app;
}
