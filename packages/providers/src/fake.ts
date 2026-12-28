import { normalizeProviderError } from './errors.js';
import type { ProviderAdapter, ProviderRequest, ProviderResponse } from './types.js';

export type FakeFailure = 'rate_limit' | 'timeout' | 'auth' | 'unavailable';

export interface CreateFakeProviderOptions {
  responses?: Record<string, string>;
  handler?: (request: ProviderRequest) => string | ProviderResponse;
  failWith?: FakeFailure | FakeFailure[];
  failures?: FakeFailure[];
  streamChunks?: string[] | ((request: ProviderRequest) => string[]);
  streaming?: boolean;
}

export interface FakeProvider extends ProviderAdapter {
  calls: ProviderRequest[];
  reset(): void;
}

function resolveChunks(options: CreateFakeProviderOptions, request: ProviderRequest): string[] | undefined {
  if (typeof options.streamChunks === 'function') return options.streamChunks(request);
  if (Array.isArray(options.streamChunks)) return options.streamChunks;
  if (options.streaming) {
    const text = options.responses?.[request.prompt] ?? options.responses?.[request.modelId] ?? `{"files":[{"path":"hello.txt","content":"hello"}],"summary":"created"}`;
    return text.split(/(?<=\s)/).filter(Boolean);
  }
  return undefined;
}

export function createFakeProvider(options: CreateFakeProviderOptions = {}): FakeProvider {
  const responses = options.responses ?? {};
  const handler = options.handler;
  const queue: FakeFailure[] = [
    ...(Array.isArray(options.failWith) ? options.failWith : options.failWith ? [options.failWith] : []),
    ...(options.failures ?? []),
  ];
  const calls: ProviderRequest[] = [];

  const invoke = async (request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResponse> => {
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    calls.push(structuredClone(request));
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    const failure = queue.shift();
    if (failure) {
      throw normalizeProviderError(new Error(failure));
    }
    let text: string;
    if (handler) {
      const out = handler(request);
      if (typeof out === 'string') {
        text = out;
      } else {
        return { ...out, modelId: out.modelId ?? request.modelId };
      }
    } else if (responses[request.prompt] !== undefined) {
      text = responses[request.prompt] as string;
    } else if (responses[request.modelId] !== undefined) {
      text = responses[request.modelId] as string;
    } else {
      text = `{"files":[{"path":"hello.txt","content":"hello"}],"summary":"created"}`;
    }
    const res: ProviderResponse = { modelId: request.modelId, text };
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    return res;
  };

  const stream = async (request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<ProviderResponse> => {
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    calls.push(structuredClone(request));
    const failure = queue.length > 0 ? queue.shift() : undefined;
    if (failure) {
      throw normalizeProviderError(new Error(failure));
    }
    const chunks = resolveChunks(options, request);
    if (!chunks) {
      const res = await invoke(request, signal);
      onChunk(res.text);
      return res;
    }
    let text = '';
    for (const chunk of chunks) {
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      text += chunk;
      onChunk(chunk);
    }
    return { modelId: request.modelId, text };
  };

  return {
    id: 'fake',
    name: 'Fake Provider',
    capabilities: ['chat', 'completion'],
    invoke,
    stream,
    calls,
    reset() {
      calls.length = 0;
      queue.length = 0;
    },
  };
}