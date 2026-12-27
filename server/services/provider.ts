import { InputError, ensure } from './common';
export type RequestBody = {
  model: string;
  messages: { role: 'system' | 'user'; content: string }[];
  max_tokens: number;
  stream: false;
  temperature?: number;
  top_p?: number;
  thinking?: { type: 'disabled' | 'enabled' };
  response_format?: { type: 'json_object' };
};
export type Result = {
  content: string;
  model: string | null;
  usage: { input: number | null; output: number | null } | null;
};
export interface Provider {
  name: string;
  model: string;
  configured: boolean;
  readonly revision?: number;
  readonly baseUrl?: string;
  readonly thinking?: 'enabled' | 'disabled' | 'default';
  complete(body: RequestBody, signal: AbortSignal, beforeSend?: () => void): Promise<Result>;
}
const counts = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
export const deepSeekUrl = 'https://api.deepseek.com';
export class ChatCompletions implements Provider {
  readonly configured: boolean;
  constructor(
    readonly name: string,
    readonly baseUrl: string,
    private readonly key: string,
    readonly model: string,
    private readonly transport: typeof fetch = fetch,
  ) {
    this.configured = !!key.trim();
  }
  private async request(path: string, signal: AbortSignal, body?: RequestBody) {
    ensure(this.configured, '未配置模型密钥');
    let response: Response;
    try {
      response = await this.transport(this.baseUrl + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: 'Bearer ' + this.key,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal,
        redirect: 'error',
      });
    } catch {
      throw new InputError(signal.aborted ? '模型请求超时或已取消' : '无法连接模型服务，未自动重试');
    }
    const errors: Record<number, string> = {
      401: '密钥认证失败',
      402: '账户余额不足',
      408: '模型请求超时',
      413: '请求体过长',
      422: '请求参数错误',
      429: '请求受限，请稍后重试',
      503: '模型服务繁忙',
      504: '模型请求超时',
    };
    ensure(response.ok, errors[response.status] ?? '模型服务返回错误 ' + response.status);
    return response.json().catch(() => null);
  }
  async check(signal: AbortSignal) {
    const result = await this.request('/models', signal);
    ensure(Array.isArray(result?.data), '模型列表格式异常，请核对接口地址');
    return { available: result.data.some((v: { id?: string }) => v?.id === this.model) };
  }
  async complete(body: RequestBody, signal: AbortSignal): Promise<Result> {
    const data = await this.request('/chat/completions', signal, body);
    const first = data?.choices?.[0];
    ensure(first?.finish_reason !== 'length', '输出已截断，请缩短篇幅或减少材料');
    ensure(
      first?.finish_reason === 'stop' &&
        typeof first.message?.content === 'string' &&
        first.message.content.trim(),
      '模型响应格式异常或生成中断',
    );
    return {
      content: first.message.content,
      model: typeof data.model === 'string' ? data.model : null,
      usage: data.usage
        ? { input: counts(data.usage.prompt_tokens), output: counts(data.usage.completion_tokens) }
        : null,
    };
  }
}
export class DeepSeek extends ChatCompletions {
  constructor(
    key = process.env.DEEPSEEK_API_KEY || '',
    model = process.env.WRITING_LAB_MODEL || 'deepseek-flash',
    transport: typeof fetch = fetch,
  ) {
    super('DeepSeek', deepSeekUrl, key, model, transport);
  }
}
