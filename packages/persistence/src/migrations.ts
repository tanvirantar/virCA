import { VirError } from '@virca/core';
import type { RecordStore } from './store.js';

export interface Migration {
  version: number;
  up(state: unknown): unknown;
}

export interface RunMigrationsOptions {
  store: RecordStore;
  collection: string;
  migrations: Migration[];
}

const META_COLLECTION_SUFFIX = '__schema';

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_MIGRATION', category: 'validation', retryable: false });
}

function readVersion(store: RecordStore, collection: string): number {
  const value = store.get(`${collection}${META_COLLECTION_SUFFIX}`, 'version');
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail('Stored schema version is invalid');
  }
  return value;
}

function writeVersion(store: RecordStore, collection: string, version: number): void {
  store.put(`${collection}${META_COLLECTION_SUFFIX}`, 'version', version, { replace: true });
}

interface IdValue {
  id: string;
  value: unknown;
}

function snapshot(store: RecordStore, collection: string): IdValue[] {
  const ids = store.ids(collection);
  const values = store.list(collection);
  if (ids.length !== values.length) {
    throw new VirError('Record-store snapshot is inconsistent', {
      code: 'MIGRATION_SNAPSHOT_FAILED',
      category: 'storage',
      retryable: false,
    });
  }
  return ids.map((id, index) => ({ id, value: structuredClone(values[index]) }));
}

function restore(store: RecordStore, collection: string, items: IdValue[]): void {
  for (const id of store.ids(collection)) store.delete(collection, id);
  for (const item of items) {
    store.put(collection, item.id, structuredClone(item.value), { replace: true });
  }
}

function normalizeOutput(next: unknown, currentItems: IdValue[]): IdValue[] {
  const values = Array.isArray(next) ? next : [next];
  const ids = new Set<string>();

  return values.map((value, index) => {
    let id = currentItems[index]?.id;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const candidate = (value as Record<string, unknown>).id;
      if (candidate !== undefined) {
        if (typeof candidate !== 'string' || candidate.trim().length === 0) {
          fail(`Migration produced an invalid record id at index ${index}`);
        }
        id = candidate;
      }
    }
    if (!id) id = `migrated_${index}`;
    if (ids.has(id)) fail(`Migration produced duplicate record id: ${id}`);
    ids.add(id);
    return { id, value: structuredClone(value) };
  });
}

export function runMigrations(options: RunMigrationsOptions): void {
  const { store, collection, migrations } = options;
  if (typeof collection !== 'string' || collection.trim().length === 0 || collection.endsWith(META_COLLECTION_SUFFIX)) {
    fail('Migration collection must be a non-blank application collection name');
  }
  if (!Array.isArray(migrations)) fail('Migrations must be an array');

  const seen = new Set<number>();
  for (let index = 0; index < migrations.length; index++) {
    const migration = migrations[index];
    if (!migration || typeof migration !== 'object' ||
        typeof migration.version !== 'number' ||
        !Number.isSafeInteger(migration.version) || migration.version < 1 ||
        typeof migration.up !== 'function') {
      fail('Each migration requires a positive safe-integer version and an up function');
    }
    if (seen.has(migration.version)) fail(`Duplicate migration version: ${migration.version}`);
    seen.add(migration.version);
    if (index > 0 && migration.version <= migrations[index - 1]!.version) {
      fail(`Migration versions must be strictly increasing (got ${migrations[index - 1]!.version} then ${migration.version})`);
    }
  }

  const storedVersion = readVersion(store, collection);
  const latestVersion = migrations.length > 0 ? migrations[migrations.length - 1]!.version : 0;
  if (storedVersion > latestVersion) {
    throw new VirError(
      `Stored schema version ${storedVersion} is newer than the available migration set (${latestVersion})`,
      { code: 'SCHEMA_VERSION_AHEAD', category: 'conflict', retryable: false },
    );
  }

  const toApply = migrations.filter((migration) => migration.version > storedVersion);
  if (toApply.length === 0) return;

  const originalItems = snapshot(store, collection);
  let currentItems = originalItems;
  let failingVersion: number | undefined;

  try {
    for (const migration of toApply) {
      failingVersion = migration.version;
      const state = currentItems.map(({ id, value }) => {
        const cloned = structuredClone(value);
        if (cloned && typeof cloned === 'object' && !Array.isArray(cloned)) {
          const record = cloned as Record<string, unknown>;
          if (record.id === undefined) record.id = id;
        }
        return cloned;
      });
      const next = migration.up(structuredClone(state));
      const nextItems = normalizeOutput(next, currentItems);
      restore(store, collection, nextItems);
      currentItems = nextItems;
      writeVersion(store, collection, migration.version);
    }
  } catch (error) {
    try {
      restore(store, collection, originalItems);
      writeVersion(store, collection, storedVersion);
    } catch (rollbackError) {
      throw new VirError(
        `Migration failed at version ${failingVersion}; rollback also failed`,
        {
          code: 'MIGRATION_ROLLBACK_FAILED',
          category: 'storage',
          retryable: false,
          cause: rollbackError,
          details: { failingVersion },
        },
      );
    }
    if (error instanceof VirError && error.code === 'INVALID_MIGRATION') throw error;
    throw new VirError(
      `Migration failed at version ${failingVersion}`,
      {
        code: 'MIGRATION_FAILED',
        category: 'validation',
        retryable: false,
        cause: error,
        details: { failingVersion },
      },
    );
  }
}
