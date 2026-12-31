import { VirError, generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';

export type RegistryKind = 'model' | 'provider' | 'worker' | 'capability' | 'organization';

export type RegistryStatus = 'draft' | 'active' | 'deprecated' | 'retired';

export interface RegistryHistoryEntry {
  revision: number;
  at: string;
  changes: Record<string, unknown>;
}

export interface RegistryRecord {
  id: string;
  key: string;
  kind: RegistryKind;
  status: RegistryStatus;
  revision: number;
  history: RegistryHistoryEntry[];
  [field: string]: unknown;
}

export interface CreateRegistryOptions {
  store: RecordStore;
  collection: string;
  kind: RegistryKind;
  validate: (record: Record<string, unknown>) => void;
}

const ALLOWED_TRANSITIONS: Record<RegistryStatus, RegistryStatus[]> = {
  draft: ['active', 'retired'],
  active: ['deprecated', 'retired'],
  deprecated: ['active', 'retired'],
  retired: [],
};

function fail(message: string, code = 'INVALID_REGISTRY'): never {
  throw new VirError(message, { code, category: 'validation', retryable: false });
}

function virError(message: string, category: string): never {
  throw new VirError(message, { code: 'REGISTRY_ERROR', category: category as never, retryable: false });
}

function isSlug(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && /^[a-z0-9][a-z0-9._-]*$/.test(value);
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

function clone<T>(value: T): T {
  return structuredClone(value);
}

function freezeCopy<T>(value: T): T {
  return deepFreeze(clone(value));
}

export interface Registry {
  kind: RegistryKind;
  register(input: Record<string, unknown>): RegistryRecord;
  get(id: string): RegistryRecord | undefined;
  findByKey(key: string): RegistryRecord | undefined;
  list(filter?: { status?: RegistryStatus }): readonly RegistryRecord[];
  keys(): readonly string[];
  allKeys(): readonly string[];
  sortedKeys(): readonly string[];
  update(id: string, patch: Record<string, unknown>): RegistryRecord;
  setStatus(id: string, next: RegistryStatus): RegistryRecord;
  history(id: string): readonly RegistryHistoryEntry[];
}

export function createRegistry(options: CreateRegistryOptions): Registry {
  const { store, collection, kind, validate } = options;

  function toRecord(raw: unknown): RegistryRecord {
    return raw as RegistryRecord;
  }

  function allRecords(): RegistryRecord[] {
    return store.list(collection).map((r) => toRecord(r));
  }

  function findById(id: string): RegistryRecord | undefined {
    const raw = store.get(collection, id);
    if (raw === undefined) return undefined;
    return toRecord(raw);
  }

  function findByKeyImpl(key: string): RegistryRecord | undefined {
    return allRecords().find((r) => r.key === key);
  }

  const registry: Registry = {
    kind,
    register(input) {
      const key = input.key;
      if (!isSlug(key)) fail('key must be a non-blank lowercase slug');
      if (findByKeyImpl(key as string)) {
        virError(`Duplicate key: ${key}`, 'conflict');
      }
      const now = new Date().toISOString();
      const fields: Record<string, unknown> = { ...input };
      delete fields.key;
      const record: RegistryRecord = {
        id: generateId('res'),
        key: key as string,
        kind,
        status: 'draft',
        revision: 1,
        history: [{ revision: 1, at: now, changes: { ...fields, key } }],
        ...fields,
      };
      try {
        validate(record);
      } catch (err) {
        if (err instanceof VirError) throw err;
        fail('Validation failed');
      }
      store.put(collection, record.id, record);
      return freezeCopy(record);
    },
    get(id) {
      const r = findById(id);
      if (!r) return undefined;
      return freezeCopy(r);
    },
    findByKey(key) {
      const r = findByKeyImpl(key);
      if (!r) return undefined;
      return freezeCopy(r);
    },
    list(filter) {
      let recs = allRecords();
      if (filter?.status) recs = recs.filter((r) => r.status === filter.status);
      return Object.freeze(recs.map((r) => freezeCopy(r)));
    },
    keys() {
      return Object.freeze(allRecords().map((r) => r.key).sort());
    },
    allKeys() {
      return this.keys();
    },
    sortedKeys() {
      return this.keys();
    },
    update(id, patch) {
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      const now = new Date().toISOString();
      const merged: RegistryRecord = {
        ...existing,
        ...patch,
        id: existing.id,
        key: existing.key,
        kind: existing.kind,
        status: existing.status,
        revision: existing.revision + 1,
        history: [...existing.history, { revision: existing.revision + 1, at: now, changes: { ...patch } }],
      };
      try {
        validate(merged);
      } catch (err) {
        if (err instanceof VirError) throw err;
        fail('Validation failed');
      }
      // apply patch to fields (status not via update? allow status? keep status unless patch has status? spec says setStatus for transitions; update validates)
      if (patch.status !== undefined && typeof patch.status === 'string') {
        merged.status = patch.status as RegistryStatus;
      }
      store.put(collection, existing.id, merged, { replace: true });
      return freezeCopy(merged);
    },
    setStatus(id, next) {
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      const allowed = ALLOWED_TRANSITIONS[existing.status];
      if (!allowed.includes(next)) {
        fail(`Invalid status transition: ${existing.status} -> ${next}`);
      }
      const now = new Date().toISOString();
      const updated: RegistryRecord = {
        ...existing,
        status: next,
        revision: existing.revision + 1,
        history: [...existing.history, { revision: existing.revision + 1, at: now, changes: { status: next } }],
      };
      store.put(collection, existing.id, updated, { replace: true });
      return freezeCopy(updated);
    },
    history(id) {
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      return Object.freeze(existing.history.map((h) => freezeCopy(h)));
    },
  };

  return registry;
}