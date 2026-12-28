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
  const v = store.get(`${collection}${META_COLLECTION_SUFFIX}`, 'version');
  if (v === undefined) return 0;
  if (typeof v !== 'number' || !Number.isInteger(v)) fail('Stored schema version is invalid');
  return v;
}

function writeVersion(store: RecordStore, collection: string, v: number): void {
  store.put(`${collection}${META_COLLECTION_SUFFIX}`, 'version', v, { replace: true });
}

interface IdValue {
  id: string;
  value: unknown;
}

function snapshot(store: RecordStore, collection: string): IdValue[] {
  const ids = store.ids(collection);
  const values = store.list(collection);
  return ids.map((id, i) => ({ id, value: structuredClone(values[i]) }));
}

function restore(store: RecordStore, collection: string, items: IdValue[]): void {
  // clear existing
  for (const id of store.ids(collection)) {
    try { store.delete(collection, id); } catch { /* ignore */ }
  }
  for (const item of items) {
    store.put(collection, item.id, structuredClone(item.value), { replace: true });
  }
}

export function runMigrations(options: RunMigrationsOptions): void {
  const { store, collection, migrations } = options;

  // Validate versions before any write: strictly increasing and unique.
  const versions = migrations.map((m) => m.version);
  const seen = new Set<number>();
  for (let i = 0; i < versions.length; i++) {
    const v = versions[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
      fail(`Migration version must be a positive integer (got ${v})`);
    }
    if (seen.has(v)) fail(`Duplicate migration version: ${v}`);
    seen.add(v);
    if (i > 0 && versions[i]! <= versions[i - 1]!) {
      fail(`Migration versions must be strictly increasing (got ${versions[i - 1]} then ${v})`);
    }
  }

  const storedVersion = readVersion(store, collection);
  const toApply = migrations.filter((m) => m.version > storedVersion);
  if (toApply.length === 0) return;

  // Snapshot for rollback
  const originalItems = snapshot(store, collection);
  const originalVersion = storedVersion;

  let currentItems = originalItems;
  let failingVersion: number | undefined;
  try {
    for (const migration of toApply) {
      failingVersion = migration.version;
      const stateForUp = currentItems.map((iv) => {
        const v = structuredClone(iv.value);
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          (v as Record<string, unknown>).id = (v as Record<string, unknown>).id ?? iv.id;
        }
        return v;
      });
      const next = migration.up(structuredClone(stateForUp));
      let newValues: unknown[];
      if (Array.isArray(next)) {
        newValues = next;
      } else {
        newValues = [next];
      }
      const newItems: IdValue[] = newValues.map((v, i) => {
        let id = currentItems[i]?.id;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const vid = (v as Record<string, unknown>).id;
          if (typeof vid === 'string' && vid.trim().length > 0) id = vid;
        }
        if (!id) id = `migrated_${i}`;
        return { id, value: v };
      });
      restore(store, collection, newItems);
      currentItems = newItems;
      writeVersion(store, collection, migration.version);
    }
  } catch {
    // rollback
    restore(store, collection, originalItems);
    writeVersion(store, collection, originalVersion);
    throw new VirError(
      `Migration failed at version ${failingVersion}`,
      { code: 'MIGRATION_FAILED', category: 'validation', retryable: false },
    );
  }
}