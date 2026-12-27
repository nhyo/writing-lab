import type { Store } from '../db/connection';
import { transaction } from '../db/connection';
import { choice, ensure, string, type Fields } from './common';
import { ChatCompletions, deepSeekUrl, type Provider, type RequestBody } from './provider';
import { credential } from './credential';

interface Config {
  revision: number;
  base_url: string;
  model: string;
  thinking: 'enabled' | 'disabled';
  source: 'personal' | 'environment' | 'none';
  protected_key: Uint8Array | null;
}

const models = ['deepseek-flash', 'deepseek-v4-pro'];
function allowedUrls() {
  const urls = ['https://api.siliconflow.cn/v1'];
  for (const raw of (process.env.WRITING_LAB_COMPAT_URLS || '').split(',')) {
    if (!raw.trim()) continue;
    const url = new URL(raw.trim());
    ensure(
      url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
      '兼容接口须使用不含凭据、查询或片段的 HTTPS 地址',
    );
    const base = url.href.replace(/\/+$/, '');
    if (base !== deepSeekUrl && !urls.includes(base)) urls.push(base);
  }
  return [deepSeekUrl, ...urls];
}

export class ModelSettings implements Provider {
  private urls = allowedUrls();
  private environment: string;
  private fallback: string;
  constructor(
    private store: Store,
    primary: boolean,
    private transport: typeof fetch = fetch,
  ) {
    this.environment = primary ? process.env.DEEPSEEK_API_KEY?.trim() || '' : '';
    this.fallback = (primary && process.env.WRITING_LAB_MODEL?.trim()) || models[0];
  }
  private read(): Config {
    const saved = this.store.db
      .prepare('SELECT * FROM model_settings WHERE user_id=?')
      .get(this.store.user) as unknown as Config | undefined;
    return (
      saved ?? {
        revision: 0,
        base_url: deepSeekUrl,
        model: this.fallback,
        thinking: 'disabled',
        source: this.environment ? 'environment' : 'none',
        protected_key: null,
      }
    );
  }
  get revision() {
    return this.read().revision;
  }
  get baseUrl() {
    return this.read().base_url;
  }
  get name() {
    return this.baseUrl === deepSeekUrl ? 'DeepSeek' : 'OpenAI 兼容服务';
  }
  get model() {
    return this.read().model;
  }
  get thinking() {
    return this.baseUrl === deepSeekUrl ? this.read().thinking : ('default' as const);
  }
  get configured() {
    const c = this.read();
    return (
      this.urls.includes(c.base_url) &&
      (c.source === 'personal' || (c.source === 'environment' && !!this.environment))
    );
  }
  view() {
    const c = this.read();
    return {
      revision: c.revision,
      baseUrl: c.base_url,
      model: c.model,
      thinking: c.thinking,
      source: c.source,
      configured: this.configured,
      hasEnvironment: !!this.environment,
      urls: this.urls,
      models,
      canProtect: process.platform === 'win32',
    };
  }
  private scope(url: string) {
    return JSON.stringify(['writing-lab', this.store.user, url]);
  }
  private parse(data: Fields) {
    const old = this.read();
    ensure(old.revision === data.revision, '模型设置已变化，请重新打开');
    const base_url = string(data.baseUrl);
    ensure(this.urls.includes(base_url), '请选择已允许的服务地址');
    const model = string(data.model, '', 150);
    ensure(/^[a-zA-Z0-9_][a-zA-Z0-9_.:/-]*$/.test(model), '请填写有效的模型名称');
    const thinking = choice(data.thinking, ['enabled', 'disabled'] as const);
    ensure(base_url === deepSeekUrl || thinking === 'disabled', '兼容接口不传入 DeepSeek 思考参数');
    const action = choice(data.action, ['keep', 'replace', 'clear', 'environment'] as const);
    const key = string(data.key, '', 2048);
    ensure(action === 'replace' ? /^[!-~]+$/.test(key) : !key, '请核对密钥操作并填写有效的密钥');
    const next: Config = {
      revision: old.revision,
      model,
      base_url,
      thinking,
      source: 'none',
      protected_key: null,
    };
    if (action === 'keep') {
      ensure(old.base_url === base_url || old.source === 'none', '变更服务地址后请重新输入新服务的密钥');
      next.source = old.source;
      next.protected_key = old.protected_key;
    } else if (action === 'environment') {
      ensure(this.environment && base_url === deepSeekUrl, '此身份或服务不能使用环境密钥');
      next.source = 'environment';
    } else if (action === 'replace') next.source = 'personal';
    return { next, key };
  }
  async save(data: Fields) {
    const { next, key } = this.parse(data);
    if (key)
      next.protected_key = await credential('Protect', Buffer.from(key), this.scope(next.base_url));
    return transaction(this.store.db, () => {
      ensure(this.revision === next.revision, '模型设置已变化，请重新打开');
      this.store.db
        .prepare(
          `INSERT OR REPLACE INTO model_settings
        (user_id,revision,base_url,model,thinking,source,protected_key) VALUES(?,?,?,?,?,?,?)`,
        )
        .run(
          this.store.user,
          next.revision + 1,
          next.base_url,
          next.model,
          next.thinking,
          next.source,
          next.protected_key,
        );
      return this.view();
    });
  }
  private async client(c: Config, key = '') {
    ensure(this.urls.includes(c.base_url), '此地址已停用，请重新设置');
    if (c.source === 'environment' && c.base_url === deepSeekUrl) key = this.environment;
    if (c.source === 'personal' && c.protected_key)
      key = (await credential('Unprotect', c.protected_key, this.scope(c.base_url))).toString('utf8');
    ensure(key, '尚未配置模型密钥');
    ensure(this.revision === c.revision, '模型设置已变化，请重新核对');
    return new ChatCompletions(
      c.base_url === deepSeekUrl ? 'DeepSeek' : 'OpenAI 兼容服务',
      c.base_url,
      key,
      c.model,
      this.transport,
    );
  }
  async test(data: Fields) {
    ensure(data.confirm === true, '请先确认本次连接测试');
    const { next, key } = this.parse(data);
    const client = await this.client(next, key);
    const result = await client.check(AbortSignal.timeout(15000));
    ensure(this.revision === next.revision, '模型设置已变化，请重新测试');
    return result;
  }
  async complete(body: RequestBody, signal: AbortSignal, beforeSend?: () => void) {
    const client = await this.client(this.read());
    // Decrypting is asynchronous. Recheck selected sources and permission at dispatch.
    signal.throwIfAborted();
    beforeSend?.();
    return client.complete(body, signal);
  }
}
