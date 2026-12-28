import { VirError } from '@virca/core';
import { normalizeProviderError } from './errors.js';
import type { ProviderAdapter, ProviderRequest, ProviderResponse } from './types.js';

export interface GeminiChatProviderOptions {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly apiKeyEnv?: string;
  readonly modelDefaults?: {
    readonly model?: string;
    readonly maxTokens?: number;
    readonly temperature?: number;
  };
  readonly fetchImpl?: typeof fetch;
}

const MAX_STREAMED_TEXT = 200000;
const REQUEST_TIMEOUT_MS = 120000;

function readApiKey(options: GeminiChatProviderOptions): string {
  if (options.apiKeyEnv) {
    const value = process.env[options.apiKeyEnv];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new VirError(`Missing or empty environment variable: ${options.apiKeyEnv}`, { code: 'INVALID_CONFIG', category: 'validation', retryable: false });
    }
    return value.trim();
  }
  if (typeof options.apiKey === 'string' && options.apiKey.trim() !== '') {
    return options.apiKey.trim();
  }
  throw new VirError('Provider API key is missing', { code: 'INVALID_CONFIG', category: 'validation', retryable: false });
}

function stripModel(m: string): string {
  return String(m ?? '').replace(/^models\//i, '').trim();
}

function normalizeBase(baseUrl: string): string {
  const b = String(baseUrl ?? '').replace(/\/+$/, '');
  if (/\/models$/i.test(b)) return b;
  return b + '/models';
}

function isAbortOrTimeout(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const code = (err && typeof err === 'object' && 'code' in err) ? String((err as { code?: unknown }).code) : '';
  const name = (err && typeof err === 'object' && 'name' in err) ? String((err as { name?: unknown }).name) : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  const lower = `${code} ${name} ${message}`.toLowerCase();
  return lower.includes('abort') || lower.includes('timeout') || lower.includes('timed out') || code === 'ETIMEDOUT' || name === 'AbortError' || name === 'TimeoutError';
}

function makeSignal(signal?: AbortSignal): AbortSignal {
  try {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    if (signal) return AbortSignal.any([signal, timeout]);
    return timeout;
  } catch {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
    if (signal) {
      if (signal.aborted) ac.abort();
      else signal.addEventListener('abort', () => ac.abort(), { once: true });
    }
    void t;
    return ac.signal;
  }
}

function toContents(messages: any[] | undefined, prompt: string): any[] {
  const src = (messages && messages.length) ? messages : [{ role: 'user', content: prompt }];
  return src.map((m: any) => ({
    role: m?.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m?.content ?? '') }],
  }));
}

function extractText(json: any): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
  }
  if (typeof json?.candidates?.[0]?.content?.parts?.[0]?.text === 'string') {
    return json.candidates[0].content.parts[0].text;
  }
  return '';
}

export function createGeminiChatProvider(options: GeminiChatProviderOptions): ProviderAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const defaults = options.modelDefaults ?? {};

  const invoke = async (request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResponse> => {
    let apiKey: string;
    try { apiKey = readApiKey(options); } catch (err) { throw err instanceof VirError ? err : normalizeProviderError(err); }
    const model = stripModel(defaults.model ?? request.modelId ?? '');
    const maxTokens = request.options?.maxTokens ?? defaults.maxTokens ?? 256;
    const temperature = defaults.temperature ?? 0.2;
    const base = normalizeBase(options.baseUrl);
    const url = `${base}/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents: toContents(request.messages, request.prompt),
      generationConfig: { maxOutputTokens: maxTokens, temperature, ...(request.thinking ? { thinkingConfig: { thinkingBudget: request.thinking === 'high' ? 8192 : request.thinking === 'medium' ? 4096 : 1024 } } : {}) },
    };
    const combined = makeSignal(signal);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: combined,
      });
    } catch (err) {
      if (isAbortOrTimeout(err, combined)) throw normalizeProviderError(new Error('timeout'));
      throw normalizeProviderError(new Error('unavailable'));
    }
    if (!response.ok) {
      let body = '';
      try { body = await response.text(); } catch {}
      throw new VirError('Provider request failed (HTTP ' + response.status + '): ' + body.slice(0, 300), { code: 'HTTP_' + response.status, category: response.status === 401 || response.status === 403 ? 'provider' : 'provider', retryable: response.status >= 500, cause: { status: response.status, body: body.slice(0, 300) } });
    }
    let data: any;
    try { data = await response.json(); } catch { throw normalizeProviderError(new Error('malformed response body')); }
    const text = extractText(data);
    const u = data?.usageMetadata;
    const usage = u ? { inputTokens: Number(u.promptTokenCount ?? 0), outputTokens: Number(u.candidatesTokenCount ?? 0) } : undefined;
    const r: any = { modelId: request.modelId, text };
    if (usage) r.usage = usage;
    return r;
  };

  const stream = async (request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<ProviderResponse> => {
    let apiKey: string;
    try { apiKey = readApiKey(options); } catch (err) { throw err instanceof VirError ? err : normalizeProviderError(err); }
    const model = stripModel(defaults.model ?? request.modelId ?? '');
    const maxTokens = request.options?.maxTokens ?? defaults.maxTokens ?? 256;
    const temperature = defaults.temperature ?? 0.2;
    const base = normalizeBase(options.baseUrl);
    const url = `${base}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const body = {
      contents: toContents(request.messages, request.prompt),
      generationConfig: { maxOutputTokens: maxTokens, temperature, ...(request.thinking ? { thinkingConfig: { thinkingBudget: request.thinking === 'high' ? 8192 : request.thinking === 'medium' ? 4096 : 1024 } } : {}) },
    };
    const combined = makeSignal(signal);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: combined,
      });
    } catch (err) {
      if (isAbortOrTimeout(err, combined)) throw normalizeProviderError(new Error('timeout'));
      throw normalizeProviderError(new Error('unavailable'));
    }
    if (!response.ok) {
      let body = '';
      try { body = await response.text(); } catch {}
      throw new VirError('Provider request failed (HTTP ' + response.status + '): ' + body.slice(0, 300), { code: 'HTTP_' + response.status, category: response.status === 401 || response.status === 403 ? 'provider' : 'provider', retryable: response.status >= 500, cause: { status: response.status, body: body.slice(0, 300) } });
    }
    if (!response.body) {
      const r = await invoke(request, combined);
      onChunk(r.text);
      return r;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    try {
      while (true) {
        if (combined.aborted) break;
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 1024 * 1024) buffer = buffer.slice(-256 * 1024);
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data === '[DONE]') continue;
          try {
            const json = JSON.parse(data);
            const um = json?.usageMetadata;
            if (um) { (request as any)._usage = { inputTokens: Number(um.promptTokenCount ?? 0), outputTokens: Number(um.candidatesTokenCount ?? 0) }; }
            const delta = extractText(json);
            if (delta && text.length < MAX_STREAMED_TEXT) {
              const remaining = MAX_STREAMED_TEXT - text.length;
              const chunk = delta.slice(0, remaining);
              text += chunk;
              if (chunk.length > 0) onChunk(chunk);
            }
          } catch { /* ignore */ }
        }
      }
    } catch (err) {
      try { await reader.cancel(); } catch { /* ignore */ }
      if (isAbortOrTimeout(err, combined)) throw normalizeProviderError(new Error('timeout'));
      throw normalizeProviderError(new Error('unavailable'));
    } finally {
      try { await reader.cancel(); } catch { /* ignore */ }
    }
    if (text.length === 0) {
      const r = await invoke(request, combined);
      onChunk(r.text);
      return r;
    }
    const usage = (request as any)._usage;
    const r: any = { modelId: request.modelId, text };
    if (usage) r.usage = usage;
    return r;
  };

  return { id: options.id, name: options.name, capabilities: ['chat', 'completion'], invoke, stream };
}