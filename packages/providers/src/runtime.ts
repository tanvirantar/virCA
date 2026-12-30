import { VirError, generateId } from '@virca/core';
import { normalizeProviderError } from './errors.js';
import type { ModelRegistry, ModelRecord } from './model-registry.js';
import type { ProviderAdapter, ProviderRequest, ProviderResponse } from './types.js';

export interface ProviderRuntimeOptions {
  models: ModelRegistry;
  providers: ProviderAdapter[] | Record<string, ProviderAdapter>;
  logger?: { debug?: (...a: unknown[]) => void; info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void; error?: (...a: unknown[]) => void };
  audit?: { record: (input: any) => any };
  defaultTimeoutMs?: number;
}

export interface ProviderRuntime {
  invoke(request: ProviderRequest): Promise<ProviderResponse>;
  stream(request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<ProviderResponse>;
}

function findProvider(providers: ProviderRuntimeOptions['providers'], id: string): ProviderAdapter | undefined {
  if (Array.isArray(providers)) return providers.find((p) => p.id === id);
  return providers[id];
}

function auditEvent(audit: ProviderRuntimeOptions['audit'], input: Record<string, unknown>): void {
  if (!audit) return;
  try { audit.record(input); } catch { /* audit failures must not break inference */ }
}

function resolveTarget(models: ModelRegistry, providers: ProviderRuntimeOptions['providers'], modelId: string) {
  let model: ModelRecord;
  try {
    model = models.resolve(modelId);
  } catch (err) {
    throw err instanceof VirError ? err : new VirError('Unknown model', { code: 'UNKNOWN_MODEL', category: 'validation', retryable: false });
  }
  const provider = findProvider(providers, model.providerId);
  if (!provider) {
    throw new VirError(`Provider not registered: ${model.providerId}`, { code: 'PROVIDER_NOT_REGISTERED', category: 'validation', retryable: false });
  }
  const requiredCaps = model.capabilities.length > 0 ? model.capabilities : ['chat'];
  const missingCaps = requiredCaps.filter((capability) => !provider.capabilities.includes(capability));
  if (missingCaps.length > 0) {
    throw new VirError(`Provider lacks required capabilities: ${missingCaps.join(', ')}`, {
      code: 'CAPABILITY_MISMATCH', category: 'validation', retryable: false,
      details: { required: requiredCaps, missing: missingCaps },
    });
  }
  return { model, provider };
}

const MAX_PROVIDER_TIMEOUT_MS = 300_000;
const MAX_FALLBACK_MODELS = 8;

function validateTimeout(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_PROVIDER_TIMEOUT_MS) {
    throw new VirError(`${label} must be an integer between 1 and ${MAX_PROVIDER_TIMEOUT_MS} ms`, {
      code: 'INVALID_PROVIDER_TIMEOUT', category: 'validation', retryable: false,
    });
  }
  return value as number;
}

function validateRequest(request: ProviderRequest, defaultTimeoutMs: number): number {
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      typeof request.modelId !== 'string' || request.modelId.trim() === '') {
    throw new VirError('A non-empty modelId is required', { code: 'INVALID_PROVIDER_REQUEST', category: 'validation', retryable: false });
  }
  const timeoutMs = validateTimeout(request.options?.timeoutMs ?? defaultTimeoutMs, 'timeoutMs');
  const fallbacks = request.options?.fallbackModelIds;
  if (fallbacks !== undefined && (!Array.isArray(fallbacks) || fallbacks.length > MAX_FALLBACK_MODELS ||
      fallbacks.some((id) => typeof id !== 'string' || id.trim() === ''))) {
    throw new VirError(`fallbackModelIds must contain at most ${MAX_FALLBACK_MODELS} non-empty model IDs`, {
      code: 'INVALID_PROVIDER_FALLBACKS', category: 'validation', retryable: false,
    });
  }
  return timeoutMs;
}

export function createProviderRuntime(options: ProviderRuntimeOptions): ProviderRuntime {
  const defaultTimeoutMs = validateTimeout(options.defaultTimeoutMs ?? 30000, 'defaultTimeoutMs');
  const models = options.models;
  const providers = options.providers;

  async function attempt(request: ProviderRequest, provider: ProviderAdapter, timeoutMs: number, signal?: AbortSignal): Promise<ProviderResponse> {
    if (signal?.aborted) throw normalizeProviderError(new Error('request aborted'));
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    signal?.addEventListener('abort', abortFromCaller, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    let rejectOnAbort!: (reason: unknown) => void;
    const aborted = new Promise<never>((_, reject) => { rejectOnAbort = reject; });
    const abortFromController = () => {
      rejectOnAbort(normalizeProviderError(new Error(timedOut ? 'request timeout' : 'request aborted')));
    };
    controller.signal.addEventListener('abort', abortFromController, { once: true });
    try {
      const res = await Promise.race([provider.invoke(request, controller.signal), aborted]);
      try { (rt as any).usageCallback?.(res?.usage); } catch {}
      return res;
    } catch (err) {
      if (signal?.aborted) throw normalizeProviderError(new Error('request aborted'));
      if (controller.signal.aborted) throw normalizeProviderError(new Error('timeout'));
      throw err instanceof VirError ? err : normalizeProviderError(err);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', abortFromController);
      signal?.removeEventListener('abort', abortFromCaller);
    }
  }

  function candidateIds(request: ProviderRequest): string[] {
    const fallbacks = request.options?.fallbackModelIds ?? [];
    return [...new Set([request.modelId.trim(), ...fallbacks.map((id) => id.trim())])];
  }

  const rt: any = {
    usageCallback: undefined,
    async invoke(request: ProviderRequest, signal?: AbortSignal) {
      const timeoutMs = validateRequest(request, defaultTimeoutMs);
      const ids = candidateIds(request);
      let lastErr: VirError | undefined;

      for (let index = 0; index < ids.length; index++) {
        const modelId = ids[index]!;
        let target: ReturnType<typeof resolveTarget>;
        try {
          target = resolveTarget(models, providers, modelId);
        } catch (err) {
          // A configured fallback that cannot satisfy the request is skipped;
          // the primary model's configuration errors remain immediately visible.
          if (index === 0 || !(err instanceof VirError) || !['CAPABILITY_MISMATCH', 'PROVIDER_NOT_REGISTERED'].includes(err.code)) throw err;
          lastErr = err;
          continue;
        }

        const attemptLimit = index === 0 ? 2 : 1;
        for (let attemptNo = 1; attemptNo <= attemptLimit; attemptNo++) {
          try {
            const res = await attempt({ ...request, modelId }, target.provider, timeoutMs, signal);
            auditEvent(options.audit, {
              actor: 'provider-runtime', action: 'provider.invoke', target: modelId, outcome: 'success',
              correlationId: request.correlationId || generateId('cor'),
              details: { providerId: target.model.providerId, attempt: attemptNo, fallbackIndex: index },
            });
            return { ...res, modelId };
          } catch (err) {
            const ne = err instanceof VirError ? err : normalizeProviderError(err);
            lastErr = ne;
            auditEvent(options.audit, {
              actor: 'provider-runtime', action: 'provider.invoke', target: modelId, outcome: 'failure',
              correlationId: request.correlationId || generateId('cor'),
              details: { providerId: target.model.providerId, attempt: attemptNo, fallbackIndex: index, code: ne.code },
            });
            if (ne.code === 'RATE_LIMIT' && attemptNo < attemptLimit) continue;
            if (signal?.aborted || !ne.retryable || index === ids.length - 1) throw ne;
            break;
          }
        }
      }
      throw lastErr ?? new VirError('No usable model was available', { code: 'NO_MODEL_AVAILABLE', category: 'provider', retryable: false });
    },
    async stream(request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal) {
      const timeoutMs = validateRequest(request, defaultTimeoutMs);
      const ids = candidateIds(request);
      let lastErr: VirError | undefined;

      for (let index = 0; index < ids.length; index++) {
        const modelId = ids[index]!;
        let target: ReturnType<typeof resolveTarget>;
        try {
          target = resolveTarget(models, providers, modelId);
        } catch (err) {
          if (index === 0 || !(err instanceof VirError) || !['CAPABILITY_MISMATCH', 'PROVIDER_NOT_REGISTERED'].includes(err.code)) throw err;
          lastErr = err;
          continue;
        }

        const controller = new AbortController();
        const abortFromCaller = () => controller.abort();
        signal?.addEventListener('abort', abortFromCaller, { once: true });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
        let emitted = false;
        let acceptingChunks = true;
        const guardedChunk = (chunk: string) => {
          if (!acceptingChunks) return;
          emitted = true;
          onChunk(chunk);
        };
        let rejectOnAbort!: (reason: unknown) => void;
        const aborted = new Promise<never>((_, reject) => { rejectOnAbort = reject; });
        const abortFromController = () => {
          rejectOnAbort(normalizeProviderError(new Error(timedOut ? 'request timeout' : 'request aborted')));
        };
        controller.signal.addEventListener('abort', abortFromController, { once: true });
        try {
          if (signal?.aborted) throw normalizeProviderError(new Error('request aborted'));
          let res: ProviderResponse;
          if (typeof target.provider.stream === 'function') {
            res = await Promise.race([
              target.provider.stream({ ...request, modelId }, guardedChunk, controller.signal),
              aborted,
            ]);
          } else {
            res = await attempt({ ...request, modelId }, target.provider, timeoutMs, signal);
            guardedChunk(res.text);
          }
          try { (rt as any).usageCallback?.(res?.usage); } catch {}
          auditEvent(options.audit, {
            actor: 'provider-runtime', action: 'provider.stream', target: modelId, outcome: 'success',
            correlationId: request.correlationId || generateId('cor'),
            details: { providerId: target.model.providerId, fallbackIndex: index },
          });
          return { ...res, modelId };
        } catch (err) {
          const ne = err instanceof VirError ? err : normalizeProviderError(err);
          lastErr = ne;
          auditEvent(options.audit, {
            actor: 'provider-runtime', action: 'provider.stream', target: modelId, outcome: 'failure',
            correlationId: request.correlationId || generateId('cor'),
            details: { providerId: target.model.providerId, fallbackIndex: index, code: ne.code },
          });
          // Never switch models after emitting output: doing so would corrupt the stream.
          if (signal?.aborted || emitted || !ne.retryable || index === ids.length - 1) throw ne;
        } finally {
          acceptingChunks = false;
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', abortFromController);
          signal?.removeEventListener('abort', abortFromCaller);
        }
      }
      throw lastErr ?? new VirError('No usable model was available', { code: 'NO_MODEL_AVAILABLE', category: 'provider', retryable: false });
    },
  };
  return rt;
}
