import { VirError } from '@virca/core';
import type { RecordStore } from './store.js';

export interface Repository<T> {
  get(id: string): T | undefined;
  put(id: string, value: T, options?: { replace?: boolean }): void;
  delete(id: string): void;
  list(): readonly T[];
  readSchemaVersion(): number | undefined;
  writeSchemaVersion(version: number): void;
  readonly version: number;
}

export interface RepositoryOptions<T> {
  store: RecordStore;
  collection: string;
  version: number;
  validate: (value: unknown) => T;
}

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_REPOSITORY', category: 'validation', retryable: false });
}

const META_COLLECTION_SUFFIX = '__schema';

export function createRepository<T>(options: RepositoryOptions<T>): Repository<T> {
  const { store, collection, version, validate } = options;
  const metaCollection = `${collection}${META_COLLECTION_SUFFIX}`;

  return {
    version,
    get(id) {
      return store.get(collection, id) as T | undefined;
    },
    put(id, value, opts) {
      let validated: T;
      try {
        validated = validate(value);
      } catch (err) {
        if (err instanceof VirError) throw err;
        throw new VirError('Validation failed', { code: 'INVALID_VALUE', category: 'validation', retryable: false });
      }
      store.put(collection, id, validated, opts);
    },
    delete(id) {
      store.delete(collection, id);
    },
    list() {
      return store.list(collection) as readonly T[];
    },
    readSchemaVersion() {
      const v = store.get(metaCollection, 'version');
      if (v === undefined) return undefined;
      if (typeof v !== 'number') fail('Stored schema version is invalid');
      return v;
    },
    writeSchemaVersion(v: number) {
      if (!Number.isInteger(v) || v < 0) fail('Schema version must be a non-negative integer');
      store.put(metaCollection, 'version', v, { replace: true });
    },
  };
}