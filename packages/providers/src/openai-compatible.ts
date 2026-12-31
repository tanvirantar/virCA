import { VirError } from '@virca/core';
import { normalizeProviderError } from './errors.js';
import type { ProviderAdapter, ProviderRequest, ProviderResponse, ProviderUsage } from './types.js';

export interface OpenAICompatibleProviderOptions {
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

function readApiKey(options: OpenAICompatibleProviderOptions): string {
  if (options.apiKeyEnv) {
    const value = process.env[options.apiKeyEnv];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new VirError(`Missing or empty environment variable: ${options.apiKeyEnv}`, {
        code: 'INVALID_CONFIG',
        category: 'validation',
        retryable: false,
      });
    }
    return value.trim();
  }
  if (typeof options.apiKey === 'string' && options.apiKey.trim() !== '') {
    return options.apiKey.trim();
  }
  throw new VirError('Provider API key is missing', {
    code: 'INVALID_CONFIG',
    category: 'validation',
    retryable: false,
  });
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (path === '/chat/completions' && /\/chat\/completions$/i.test(base)) {
    return base;
  }
  return `${base}${path}`;
}

function mapHttpError(status: number): VirError {
  return normalizeProviderError({ status, message: `HTTP ${status}` });
}

function isAbortOrTimeout(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const code = (err && typeof err === 'object' && 'code' in err) ? String((err as { code?: unknown }).code) : '';
  const name = (err && typeof err === 'object' && 'name' in err) ? String((err as { name?: unknown }).name) : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  const lower = `${code} ${name} ${message}`.toLowerCase();
  return (
    lower.includes('abort') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    code === 'ETIMEDOUT' ||
    name === 'AbortError' ||
    name === 'TimeoutError'
  );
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
    // best-effort cleanup not possible here; timeout will fire
    void t;
    return ac.signal;
  }
}

function extractDelta(json: any): string {
  const openai = json?.choices?.[0]?.delta?.content;
  if (typeof openai === 'string') return openai;
  // Gemini native format
  const parts = json?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const t = parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
    if (t) return t;
  }
  const native = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof native === 'string') return native;
  return '';
}

export function createOpenAIChatProvider(options: OpenAICompatibleProviderOptions): ProviderAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const defaults = options.modelDefaults ?? {};

  const invoke = async (request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResponse> => {
    let apiKey: string;
    try {
      apiKey = readApiKey(options);
    } catch (err) {
      throw err instanceof VirError ? err : normalizeProviderError(err);
    }

    const maxTokens = request.options?.maxTokens ?? defaults.maxTokens ?? 256;
    const temperature = defaults.temperature ?? 0.2;
    const model = defaults.model ?? request.modelId;
    const messages = (request.messages && request.messages.length)
      ? request.messages
      : [{ role: 'user', content: request.prompt }];
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature,
    };
    if (request.tools && request.tools.length) {
      body.tools = request.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters ?? { type: 'object', properties: {} },
        },
      }));
      if (request.toolChoice) body.tool_choice = request.toolChoice;
    }
    if (request.thinking) body.reasoning_effort = request.thinking;

    const combined = makeSignal(signal);
    const fetchInit: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: combined,
    };
    let response: Response;
    try {
      response = await fetchImpl(joinUrl(options.baseUrl, '/chat/completions'), fetchInit);
    } catch (err) {
      if (isAbortOrTimeout(err, combined)) {
        throw normalizeProviderError(new Error('timeout'));
      }
      throw normalizeProviderError(new Error('unavailable'));
    }

    if (!response.ok) {
      throw mapHttpError(response.status);
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      throw normalizeProviderError(new Error('malformed response body'));
    }

    const message = data?.choices?.[0]?.message ?? data?.candidates?.[0]?.content ?? {};
    const content = typeof message.content === 'string' ? message.content : (typeof message.text === 'string' ? message.text : '');
    const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const toolCalls = rawToolCalls.map((tc: any) => ({
      id: String(tc.id ?? ''),
      name: String(tc.function?.name ?? tc.name ?? ''),
      arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
    }));
    const finishReason = typeof data?.choices?.[0]?.finish_reason === 'string' ? data.choices[0].finish_reason : undefined;

    const usageRaw = data?.usage;
    const usage: ProviderUsage | undefined =
      usageRaw && typeof usageRaw === 'object'
        ? {
            inputTokens: Number(usageRaw.prompt_tokens ?? 0),
            outputTokens: Number(usageRaw.completion_tokens ?? 0),
          }
        : undefined;

    const result: ProviderResponse = { modelId: request.modelId, text: content };
    if (toolCalls.length) result.toolCalls = toolCalls;
    if (finishReason) result.finishReason = finishReason;
    if (usage) result.usage = usage;
    return result;
  };

  const stream = async (request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<ProviderResponse> => {
    let apiKey: string;
    try {
      apiKey = readApiKey(options);
    } catch (err) {
      throw err instanceof VirError ? err : normalizeProviderError(err);
    }

    const maxTokens = request.options?.maxTokens ?? defaults.maxTokens ?? 256;
    const temperature = defaults.temperature ?? 0.2;
    const model = defaults.model ?? request.modelId;
    const body = {
      model,
      messages: (request.messages && request.messages.length) ? request.messages : [{ role: 'user', content: request.prompt }],
      max_tokens: maxTokens,
      temperature,
      stream: true,
    };
    if (request.thinking) (body as any).reasoning_effort = request.thinking;

    const combined = makeSignal(signal);
    const fetchInit: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: combined,
    };

    let response: Response;
    try {
      response = await fetchImpl(joinUrl(options.baseUrl, '/chat/completions'), fetchInit);
    } catch (err) {
      if (isAbortOrTimeout(err, combined)) throw normalizeProviderError(new Error('timeout'));
      throw normalizeProviderError(new Error('unavailable'));
    }
    if (!response.ok) throw mapHttpError(response.status);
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
        // cap buffer to avoid unbounded growth
        if (buffer.length > 1024 * 1024) {
          buffer = buffer.slice(-256 * 1024);
        }
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data === '[DONE]') { (reader as any)._done = true; continue; }
          try {
            const json = JSON.parse(data);
            const delta = extractDelta(json);
            if (typeof delta === 'string' && delta.length > 0) {
              if (text.length < MAX_STREAMED_TEXT) {
                const remaining = MAX_STREAMED_TEXT - text.length;
                const chunk = delta.slice(0, remaining);
                text += chunk;
                if (chunk.length > 0) onChunk(chunk);
              }
            }
          } catch {
            // ignore malformed chunks
          }
        }
        if ((reader as any)._done) break;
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
    return { modelId: request.modelId, text };
  };

  return {
    id: options.id,
    name: options.name,
    capabilities: ['chat', 'completion'],
    invoke,
    stream,
  };
}
