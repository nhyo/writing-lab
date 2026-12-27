import { buildApp } from './app';

async function start() {
  const port = Number(process.env.WRITING_LAB_PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效端口');
  const app = buildApp();
  try {
    const url = await app.listen({ port, host: '127.0.0.1' });
    console.log('Writing Lab 本机文库  ' + url);
    const close = () => {
      void app.close();
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  } catch (e) {
    await app.close();
    throw e;
  }
}
start().catch(() => {
  console.error('启动失败，请检查端口、Node 版本、文库版本及数据目录权限。');
  process.exitCode = 1;
});
