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
  draft: ['active', 'retired'], active: ['deprecated', 'retired'],
  deprecated: ['active', 'retired'], retired: [],
};
const MAX_RECORDS = 10_000;
const MAX_HISTORY = 1_000;
const MAX_FIELDS = 256;
const MAX_DEPTH = 16;
const MAX_NODES = 10_000;
const MAX_STRING = 64_000;
const KINDS = new Set<RegistryKind>(['model', 'provider', 'worker', 'capability', 'organization']);
const STATUSES = new Set<RegistryStatus>(['draft', 'active', 'deprecated', 'retired']);

function fail(message: string, code = 'INVALID_REGISTRY'): never {
  throw new VirError(message, { code, category: 'validation', retryable: false });
}
function virError(message: string, category: string): never {
  throw new VirError(message, { code: 'REGISTRY_ERROR', category: category as never, retryable: false });
}
function isSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 &&
    value.trim().length > 0 && /^[a-z0-9][a-z0-9._-]*$/.test(value);
}

function snapshot(value: unknown, label: string): any {
  const seen = new Set<object>();
  let nodes = 0;
  function visit(input: any, depth: number): any {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) fail(`${label} exceeds the supported structure limit`);
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string') {
      if (input.length > MAX_STRING) fail(`${label} contains an oversized string`);
      return input;
    }
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) fail(`${label} contains a non-finite number`);
      return input;
    }
    if (typeof input !== 'object') fail(`${label} must contain JSON-safe values`);
    if (seen.has(input)) fail(`${label} cannot contain circular references`);
    seen.add(input);
    try {
      if (Array.isArray(input)) {
        if (input.length > 1_000) fail(`${label} contains an oversized array`);
        const descriptors = Object.getOwnPropertyDescriptors(input);
        const keys = Object.keys(descriptors).filter((key) => key !== 'length');
        if (keys.length !== input.length) fail(`${label} cannot contain sparse or extended arrays`);
        const out = [];
        for (let i = 0; i < input.length; i++) {
          const descriptor = descriptors[String(i)];
          if (!descriptor || !('value' in descriptor)) fail(`${label} cannot contain accessor properties`);
          out.push(visit(descriptor.value, depth + 1));
        }
        return out;
      }
      const proto = Object.getPrototypeOf(input);
      if (proto !== Object.prototype && proto !== null) fail(`${label} must contain plain objects`);
      const descriptors = Object.getOwnPropertyDescriptors(input);
      const keys = Reflect.ownKeys(descriptors);
      if (keys.some((key) => typeof key !== 'string') || keys.length > MAX_FIELDS) {
        fail(`${label} contains unsupported or excessive object fields`);
      }
      const out: Record<string, unknown> = {};
      for (const key of keys as string[]) {
        const descriptor = descriptors[key]!;
        if (!descriptor.enumerable || !('value' in descriptor)) fail(`${label} cannot contain accessor properties`);
        out[key] = visit(descriptor.value, depth + 1);
      }
      return out;
    } finally { seen.delete(input); }
  }
  try { return visit(value, 0); }
  catch (error) {
    if (error instanceof VirError) throw error;
    fail(`${label} could not be safely inspected`);
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
function freezeCopy<T>(value: T): T { return deepFreeze(snapshot(value, 'Registry record')); }

function validatePersisted(raw: unknown, kind: RegistryKind): RegistryRecord {
  const record = snapshot(raw, 'Persisted registry record') as RegistryRecord;
  if (!record || typeof record !== 'object' || !isSlug(record.id) || !isSlug(record.key) ||
      record.kind !== kind || !STATUSES.has(record.status) ||
      !Number.isSafeInteger(record.revision) || record.revision < 1 ||
      !Array.isArray(record.history) || record.history.length > MAX_HISTORY) {
    virError('Persisted registry record is malformed; refusing unsafe data', 'storage');
  }
  if (record.history.length !== record.revision) virError('Persisted registry history is inconsistent', 'storage');
  for (let i = 0; i < record.history.length; i++) {
    const item = record.history[i];
    if (!item || item.revision !== i + 1 || typeof item.at !== 'string' ||
        !Number.isFinite(Date.parse(item.at)) || !item.changes || typeof item.changes !== 'object' ||
        Array.isArray(item.changes)) virError('Persisted registry history is malformed', 'storage');
  }
  return record;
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
  if (!options || !options.store || !isSlug(options.collection) ||
      !KINDS.has(options.kind) || typeof options.validate !== 'function') {
    fail('Registry construction options are invalid');
  }
  const { store, collection, kind, validate } = options;

  function allRecords(): RegistryRecord[] {
    const rows = store.list(collection);
    if (!Array.isArray(rows) || rows.length > MAX_RECORDS) virError('Registry collection exceeds its supported capacity', 'storage');
    const records = rows.map((row) => validatePersisted(row, kind));
    const ids = new Set<string>();
    const keys = new Set<string>();
    for (const record of records) {
      if (ids.has(record.id) || keys.has(record.key)) virError('Registry contains duplicate identities', 'storage');
      ids.add(record.id); keys.add(record.key);
    }
    return records;
  }
  function findById(id: string): RegistryRecord | undefined {
    if (!isSlug(id)) return undefined;
    const raw = store.get(collection, id);
    return raw === undefined ? undefined : validatePersisted(raw, kind);
  }
  function findByKeyImpl(key: string): RegistryRecord | undefined {
    if (!isSlug(key)) return undefined;
    return allRecords().find((record) => record.key === key);
  }
  function validateCandidate(record: RegistryRecord): void {
    try { validate(record); }
    catch (error) {
      if (error instanceof VirError) throw error;
      fail('Registry validation failed');
    }
  }
  function nextRevision(revision: number): number {
    if (!Number.isSafeInteger(revision) || revision >= MAX_HISTORY) fail('Registry revision/history capacity reached');
    return revision + 1;
  }

  const registry: Registry = {
    kind,
    register(input) {
      const fields = snapshot(input, 'Registry input') as Record<string, unknown>;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) fail('Registry input must be an object');
      const key = fields.key;
      if (!isSlug(key)) fail('key must be a lowercase slug of at most 128 characters');
      if (Object.keys(fields).some((field) => ['id', 'kind', 'status', 'revision', 'history'].includes(field))) {
        fail('Registry identity and lifecycle fields are managed by virCA');
      }
      if (allRecords().length >= MAX_RECORDS) fail('Registry capacity reached');
      if (findByKeyImpl(key)) virError(`Duplicate key: ${key}`, 'conflict');
      delete fields.key;
      const now = new Date().toISOString();
      const record: RegistryRecord = {
        id: generateId('res'), key, kind, status: 'draft', revision: 1,
        history: [{ revision: 1, at: now, changes: { ...fields, key } }],
        ...fields,
      };
      validateCandidate(record);
      store.put(collection, record.id, record);
      return freezeCopy(record);
    },
    get(id) {
      const record = findById(id);
      return record ? freezeCopy(record) : undefined;
    },
    findByKey(key) {
      const record = findByKeyImpl(key);
      return record ? freezeCopy(record) : undefined;
    },
    list(filter) {
      if (filter !== undefined && (!filter || typeof filter !== 'object' ||
          (filter.status !== undefined && !STATUSES.has(filter.status)))) fail('Invalid registry list filter');
      return Object.freeze(allRecords().filter((record) => !filter?.status || record.status === filter.status)
        .map((record) => freezeCopy(record)));
    },
    keys() { return Object.freeze(allRecords().map((record) => record.key).sort()); },
    allKeys() { return this.keys(); },
    sortedKeys() { return this.keys(); },
    update(id, patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail('Registry patch must be an object');
      const safePatch = snapshot(patch, 'Registry patch') as Record<string, unknown>;
      if (Object.keys(safePatch).some((field) => ['id', 'key', 'kind', 'status', 'revision', 'history'].includes(field))) {
        fail('Registry identity, status and history must be changed through dedicated operations');
      }
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      const revision = nextRevision(existing.revision);
      const now = new Date().toISOString();
      const merged: RegistryRecord = {
        ...existing, ...safePatch, id: existing.id, key: existing.key, kind: existing.kind,
        status: existing.status, revision,
        history: [...existing.history, { revision, at: now, changes: safePatch }],
      };
      validateCandidate(merged);
      store.put(collection, existing.id, merged, { replace: true });
      return freezeCopy(merged);
    },
    setStatus(id, next) {
      if (!STATUSES.has(next)) fail('Invalid registry status');
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      if (!ALLOWED_TRANSITIONS[existing.status].includes(next)) {
        fail(`Invalid status transition: ${existing.status} -> ${next}`);
      }
      const revision = nextRevision(existing.revision);
      const updated: RegistryRecord = {
        ...existing, status: next, revision,
        history: [...existing.history, { revision, at: new Date().toISOString(), changes: { status: next } }],
      };
      validateCandidate(updated);
      store.put(collection, existing.id, updated, { replace: true });
      return freezeCopy(updated);
    },
    history(id) {
      const existing = findById(id);
      if (!existing) virError(`Record not found: ${id}`, 'not_found');
      return Object.freeze(existing.history.map((entry) => freezeCopy(entry)));
    },
  };
  return registry;
}