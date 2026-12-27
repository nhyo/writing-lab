import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { openStore } from './db/connection';

export class InputError extends Error {}

export function buildApp(folder?: string) {
  const app = Fastify({bodyLimit: 32 * 1024 * 1024, logger: false});
  const store = openStore(folder);
  const token = randomUUID();
  app.addHook('onClose', async () => { store.db.close(); });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control','no-store');
    reply.header('X-Content-Type-Options','nosniff');
    reply.header('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const host = req.headers.host || '';
    const origin = req.headers.origin;
    if (!/^127\.0\.0\.1(:\d+)?$/.test(host) || (origin && origin !== 'http://' + host) ||
        (req.method !== 'GET' && req.method !== 'HEAD' &&
          (!origin || req.headers['x-lab-token'] !== token))) {
      return reply.code(403).send({error:'请从本机文库页面操作'});
    }
  });
  app.setErrorHandler((err, _req, reply) => {
    const code = err instanceof InputError ? 400 : (err as {statusCode?:number}).statusCode || 500;
    const message = err instanceof InputError ? err.message :
      code === 413 ? '文件过大，请分批导入' : code < 500 ? '输入格式不正确' : '操作失败，请检查文库与存储空间';
    reply.code(code).send({error:message});
  });
  app.get('/api/health', async () => ({ok:true}));
  app.get('/api/session', async () => ({token}));
  return app;
}
