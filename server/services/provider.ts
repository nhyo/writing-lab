import { InputError, ensure } from './common';
export type RequestBody = {
  model: string;
  messages: { role: 'system' | 'user'; content: string }[];
  max_tokens: number;
  stream: false;
  thinking: { type: 'disabled' };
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
  complete(body: RequestBody, signal: AbortSignal): Promise<Result>;
}
const counts = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
export class DeepSeek implements Provider {
  readonly name = 'DeepSeek';
  readonly configured: boolean;
  constructor(
    private readonly key = process.env.DEEPSEEK_API_KEY || '',
    readonly model = process.env.WRITING_LAB_MODEL || 'deepseek-flash',
    private readonly transport: typeof fetch = fetch,
  ) {
    this.configured = !!key.trim();
  }
  async complete(body: RequestBody, signal: AbortSignal): Promise<Result> {
    ensure(this.configured, '未配置 DeepSeek 密钥');
    let response: Response;
    try {
      response = await this.transport('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.key },
        body: JSON.stringify(body),
        signal,
        redirect: 'error',
      });
    } catch {
      throw new InputError('无法连接模型服务，未自动重试');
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
    const data = await response.json().catch(() => null);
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
