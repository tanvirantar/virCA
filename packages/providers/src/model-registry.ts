import { VirError } from '@virca/core';
import { modelRegistry } from '@virca/registry';
import type { RecordStore } from '@virca/persistence';

export interface ModelLimits {
  maxInputTokens: number;
  maxOutputTokens: number;
}

export interface ModelRecord {
  modelId: string;
  providerId: string;
  apiModelId: string;
  capabilities: string[];
  limits: ModelLimits;
}

export interface ModelRegistry {
  register(input: ModelRecord): ModelRecord;
  get(id: string): ModelRecord | undefined;
  findByKey(key: string): ModelRecord | undefined;
  list(filter?: { status?: string }): readonly ModelRecord[];
  resolve(modelId: string): ModelRecord;
}

export function createModelRegistry(options: { store: RecordStore }): ModelRegistry {
  const reg = modelRegistry(options.store);
  return {
    register(input) {
      const rec = reg.register({ key: input.modelId, name: input.modelId, ...input });
      return {
        modelId: String(rec.modelId ?? input.modelId),
        providerId: String(rec.providerId ?? input.providerId),
        apiModelId: String(rec.apiModelId ?? input.apiModelId),
        capabilities: (rec.capabilities as string[]) ?? input.capabilities,
        limits: (rec.limits as ModelLimits) ?? input.limits,
      };
    },
    get(id) {
      const r = reg.get(id);
      if (!r) return undefined;
      return toModel(r);
    },
    findByKey(key) {
      const r = reg.findByKey(key);
      if (!r) return undefined;
      return toModel(r);
    },
    list(filter) {
      return reg.list(filter as { status?: any }).map((r) => toModel(r as Record<string, unknown>));
    },
    resolve(modelId) {
      const r = reg.findByKey(modelId);
      if (!r) {
        throw new VirError(`Unknown model: ${modelId}`, { code: 'UNKNOWN_MODEL', category: 'validation', retryable: false });
      }
      return toModel(r as Record<string, unknown>);
    },
  };
}

function toModel(r: Record<string, unknown>): ModelRecord {
  return {
    modelId: String(r.modelId ?? r.key),
    providerId: String(r.providerId),
    apiModelId: String(r.apiModelId),
    capabilities: (r.capabilities as string[]) ?? [],
    limits: (r.limits as ModelLimits) ?? { maxInputTokens: 0, maxOutputTokens: 0 },
  };
}