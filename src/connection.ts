import Anthropic from '@anthropic-ai/sdk';
import { models } from './chat.js';

const httpStatus: Record<number, string> = {
  400: '请求无效', 401: '鉴权失败', 402: '账户额度不足', 403: '权限不足', 404: '模型不可用',
  408: '连接超时', 429: '请求限流', 504: '连接超时',
};

export async function testConnection(selected: unknown, readKey: () => string, request = fetch, timeoutMs = 15000) {
  const model = models.find(candidate => candidate === selected);
  if (!model) return { model: '', status: '模型不可用' };
  let key: string;
  try { key = readKey(); }
  catch { key = ''; }
  if (!key) return { model, status: '请先保存可用的 API Key' };

  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const client = new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com',
      logLevel: 'off', maxRetries: 0, timeout: timeoutMs,
      fetch: (url, init) => {
        // Only these protocol headers belong in a probe, even if custom SDK headers are configured locally.
        const version = new Headers(init?.headers).get('anthropic-version')!;
        return request(url, { method: 'POST', body: init?.body, signal, redirect: 'error', credentials: 'omit',
          headers: { 'content-type': 'application/json', 'anthropic-version': version, 'x-api-key': key } });
      },
    });
    const reply = await client.messages.create({ model, max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] });
    return { model, status: reply?.type === 'message' ? '连接成功' : '响应异常' };
  } catch (error) {
    if (signal.aborted || error instanceof Anthropic.APIConnectionTimeoutError) return { model, status: '连接超时' };
    if (error instanceof Anthropic.APIError && error.status) return { model, status: httpStatus[error.status] ?? '服务异常' };
    return { model, status: error instanceof SyntaxError ? '响应异常' : '网络错误' };
  }
}
