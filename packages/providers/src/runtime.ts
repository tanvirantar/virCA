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
  if (Array.isArray(providers)) {
    return providers.find((p) => p.id === id);
  }
  return providers[id];
}

function auditEvent(audit: ProviderRuntimeOptions['audit'], input: Record<string, unknown>): void {
  if (!audit) return;
  try {
    audit.record(input);
  } catch {
    // ignore
  }
}

export function createProviderRuntime(options: ProviderRuntimeOptions): ProviderRuntime {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 30000;
  const models = options.models;
  const providers = options.providers;

      async function attempt(request: ProviderRequest, provider: ProviderAdapter, timeoutMs: number): Promise<ProviderResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    try {
      const res = await Promise.race([
        provider.invoke(request, controller.signal),
        timeoutPromise,
      ]);
      try { (rt as any).usageCallback?.(res?.usage); } catch {}
      return res;
    } catch (err) {
      if (controller.signal.aborted) {
        throw normalizeProviderError(new Error('timeout'));
      }
      throw err instanceof VirError ? err : normalizeProviderError(err);
    } finally {
      clearTimeout(timer);
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  const rt: any = {
    usageCallback: undefined,
    async invoke(request: any) {
      // resolve model
      let model: ModelRecord;
      try {
        model = models.resolve(request.modelId);
      } catch (err) {
        throw err instanceof VirError ? err : new VirError('Unknown model', { code: 'UNKNOWN_MODEL', category: 'validation', retryable: false });
      }
      const provider = findProvider(providers, model.providerId);
      if (!provider) {
        throw new VirError(`Provider not registered: ${model.providerId}`, { code: 'PROVIDER_NOT_REGISTERED', category: 'validation', retryable: false });
      }
      const requiredCaps = model.capabilities && model.capabilities.length > 0 ? model.capabilities : ['chat'];
      const missingCaps = requiredCaps.filter((capability) => !provider.capabilities.includes(capability));
      if (missingCaps.length > 0) {
        throw new VirError(`Provider lacks required capabilities: ${missingCaps.join(', ')}`, { code: 'CAPABILITY_MISMATCH', category: 'validation', retryable: false, details: { required: requiredCaps, missing: missingCaps } });
      }
      const timeoutMs = request.options?.timeoutMs ?? defaultTimeoutMs;

      let lastErr: unknown;
      for (let i = 0; i < 2; i++) {
        const attemptNo = i + 1;
        try {
          const res = await attempt(request, provider, timeoutMs);
          auditEvent(options.audit, {
            actor: 'provider-runtime',
            action: 'provider.invoke',
            target: request.modelId,
            outcome: 'success',
            correlationId: request.correlationId || generateId('cor'),
            details: { providerId: model.providerId, attempt: attemptNo },
          });
          return res;
        } catch (err) {
          const ne = err instanceof VirError ? err : normalizeProviderError(err);
          lastErr = ne;
          auditEvent(options.audit, {
            actor: 'provider-runtime',
            action: 'provider.invoke',
            target: request.modelId,
            outcome: 'failure',
            correlationId: request.correlationId || generateId('cor'),
            details: { providerId: model.providerId, attempt: attemptNo, code: ne.code },
          });
          // retry only on rate_limit, and only once
          if (ne.code === 'RATE_LIMIT' && i === 0) {
            continue;
          }
          throw ne;
        }
      }
      throw (lastErr instanceof VirError ? lastErr : normalizeProviderError(lastErr));
    },
    async stream(request: any, onChunk: any, signal?: any) {
      let model: ModelRecord;
      try {
        model = models.resolve(request.modelId);
      } catch (err) {
        throw err instanceof VirError ? err : new VirError('Unknown model', { code: 'UNKNOWN_MODEL', category: 'validation', retryable: false });
      }
      const provider = findProvider(providers, model.providerId);
      if (!provider) {
        throw new VirError(`Provider not registered: ${model.providerId}`, { code: 'PROVIDER_NOT_REGISTERED', category: 'validation', retryable: false });
      }
      const requiredCaps = model.capabilities && model.capabilities.length > 0 ? model.capabilities : ['chat'];
      const missingCaps = requiredCaps.filter((capability) => !provider.capabilities.includes(capability));
      if (missingCaps.length > 0) {
        throw new VirError(`Provider lacks required capabilities: ${missingCaps.join(', ')}`, { code: 'CAPABILITY_MISMATCH', category: 'validation', retryable: false, details: { required: requiredCaps, missing: missingCaps } });
      }
      const timeoutMs = request.options?.timeoutMs ?? defaultTimeoutMs;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        if (typeof provider.stream === 'function') {
          const res = await provider.stream(request, onChunk, signal ?? controller.signal);
          try { (rt as any).usageCallback?.(res?.usage); } catch {}
          return res;
        }
        const res = await attempt(request, provider, timeoutMs);
        onChunk(res.text);
        return res;
      } catch (err) {
        if (controller.signal.aborted) throw normalizeProviderError(new Error('timeout'));
        throw err instanceof VirError ? err : normalizeProviderError(err);
      } finally {
        clearTimeout(timer);
      }
    },
  };
  return rt;
}