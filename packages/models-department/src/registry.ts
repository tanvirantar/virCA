import { currentCorrelation } from '@virca/audit';
import type { RecordStore } from '@virca/persistence';
import { validateModelRecord } from './validation.js';
import type { ModelRecord, ModelStatus } from './types.js';
import { ModelRegistryError } from './types.js';
import { selectModelImpl, fallbackImpl } from './selection.js';

export interface CreateModelRegistryOptions {
  store: RecordStore;
  clock?: () => number;
  audit?: { record: (input: any) => any };
}

function virError(message: string, category: string): never {
  throw new ModelRegistryError(message, { code: 'MODEL_REGISTRY_ERROR', category: category as never, retryable: false });
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const k of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[k]);
    }
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item);
    }
  }
  return value;
}

function freezeCopy<T>(value: T): T {
  return deepFreeze(clone(value));
}

function toStored(record: ModelRecord): Record<string, unknown> {
  return clone(record) as unknown as Record<string, unknown>;
}

function fromStored(raw: unknown): ModelRecord {
  return clone(raw) as ModelRecord;
}

export interface ModelRegistry {
  register(model: ModelRecord): ModelRecord;
  get(id: string): ModelRecord | undefined;
  list(filter?: { status?: ModelStatus; provider?: string } | ModelStatus): readonly ModelRecord[];
  update(id: string, patch: Partial<ModelRecord>): ModelRecord;
  retire(id: string): ModelRecord;
  selectModel(input: { task: any }): any;
  fallback(failedModelId: string, task: any): any;
}

export function createModelRegistry(options: CreateModelRegistryOptions) {
  const store = options.store;
  const clock = options.clock ?? (() => Date.now());
  const audit = options.audit;
  const COLLECTION = 'model-records';

  function allRecords(): ModelRecord[] {
    return store.list(COLLECTION).map((r) => fromStored(r));
  }

  function findById(id: string): ModelRecord | undefined {
    const raw = store.get(COLLECTION, id);
    if (raw === undefined) return undefined;
    return fromStored(raw);
  }

  function duplicateCheck(candidate: ModelRecord, excludeId?: string): void {
    const existing = allRecords().filter((r) => r.internalId !== excludeId);
    const collision = existing.find(
      (r) =>
        r.internalId === candidate.internalId ||
        (r.provider.toLowerCase() === candidate.provider.toLowerCase() &&
          r.providerModelId.toLowerCase() === candidate.providerModelId.toLowerCase()),
    );
    if (collision) {
      virError(`Duplicate model record: ${collision.internalId}`, 'conflict');
    }
  }

  function writeAudit(action: string, target: string, details: Record<string, unknown>): void {
    if (!audit) return;
    try {
      audit.record({
        actor: 'models-department',
        action,
        target,
        outcome: 'success',
        correlationId: currentCorrelation() ?? String(clock()),
        details,
      });
    } catch {
      // ignore
    }
  }

  const registry: ModelRegistry = {
    register(model) {
      validateModelRecord(model);
      duplicateCheck(model);
      const rec = freezeCopy(model);
      try {
        store.put(COLLECTION, model.internalId, toStored(rec), { replace: false });
      } catch (err) {
        if (err instanceof ModelRegistryError) throw err;
        virError(`Duplicate model record: ${model.internalId}`, 'conflict');
      }
      writeAudit('model.register', model.internalId, { internalId: model.internalId });
      return freezeCopy(rec);
    },
    get(id) {
      const r = findById(id);
      if (!r) return undefined;
      return freezeCopy(r);
    },
    list(filter) {
      let f = filter as { status?: ModelStatus; provider?: string } | ModelStatus | undefined;
      if (typeof f === 'string') f = { status: f as ModelStatus };
      let recs = allRecords();
      if (f?.status) recs = recs.filter((r) => r.status === f!.status);
      if (f?.provider) recs = recs.filter((r) => r.provider === f!.provider);
      recs.sort((a, b) => a.internalId.localeCompare(b.internalId));
      return Object.freeze(recs.map((r) => freezeCopy(r)));
    },
    update(id, patch) {
      const existing = findById(id);
      if (!existing) virError(`Model not found: ${id}`, 'not_found');
      const merged: ModelRecord = freezeCopy({ ...existing, ...patch, internalId: existing.internalId }) as ModelRecord;
      validateModelRecord(merged);
      duplicateCheck(merged, existing.internalId);
      store.put(COLLECTION, existing.internalId, toStored(merged), { replace: true });
      writeAudit('model.update', existing.internalId, { patch: Object.keys(patch) });
      return freezeCopy(merged);
    },
    retire(id) {
      const existing = findById(id);
      if (!existing) virError(`Model not found: ${id}`, 'not_found');
      if (existing.status === 'retired') return freezeCopy(existing);
      const updated: ModelRecord = freezeCopy({ ...existing, status: 'retired' as ModelStatus }) as ModelRecord;
      validateModelRecord(updated);
      store.put(COLLECTION, existing.internalId, toStored(updated), { replace: true });
      writeAudit('model.retire', existing.internalId, { status: 'retired' });
      return freezeCopy(updated);
    },
    selectModel(input) {
      return selectModelImpl(this, input.task);
    },
    fallback(failedModelId, task) {
      return fallbackImpl(this, failedModelId, task);
    },
  };

  return registry;
}
