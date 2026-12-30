import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import type { RecordStore } from './store.js';

const FORMAT_VERSION = 1;
const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;
const MAX_COLLECTIONS = 256;
const MAX_RECORDS = 100_000;
const MAX_RECORDS_PER_COLLECTION = 20_000;
const MAX_NAME_LENGTH = 512;
const MAX_VALUE_DEPTH = 64;

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_SNAPSHOT', category: 'validation', retryable: false });
}

function assertNoUndefined(value: unknown, location: string, seen = new WeakSet<object>(), depth = 0): void {
  if (depth > MAX_VALUE_DEPTH) throw new Error(`Snapshot value exceeds maximum nesting depth at ${location}`);
  if (value === undefined) throw new Error(`Undefined value cannot be represented in a snapshot: ${location}`);
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) assertNoUndefined(value[index], `${location}[${index}]`, seen, depth + 1);
    return;
  }
  for (const key of Object.keys(value)) assertNoUndefined((value as Record<string, unknown>)[key], `${location}.${key}`, seen, depth + 1);
}

function validateCollectionName(collection: string): void {
  if (collection.length > MAX_NAME_LENGTH) fail('Snapshot collection name exceeds the supported length');
  if (
    !collection.trim() ||
    collection === '.' ||
    collection === '..' ||
    collection.includes('/') ||
    collection.includes(String.fromCharCode(92)) ||
    collection.includes(String.fromCharCode(0))
  ) {
    fail(`Snapshot collection name is invalid: ${collection}`);
  }
}

export interface ExportSnapshotOptions {
  store: RecordStore;
  path: string;
}

export interface ImportSnapshotOptions {
  store: RecordStore;
  path: string;
}

export function exportSnapshot(options: ExportSnapshotOptions): void {
  const { store, path: filePath } = options;
  const dir = path.dirname(filePath);
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    // Keep collection reads and serialization inside the same error boundary as
    // disk writes so callers always receive one actionable export error.
    const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    snapshot['formatVersion'] = FORMAT_VERSION;
    const collections = store.collections();
    if (collections.length > MAX_COLLECTIONS) throw new Error('Snapshot contains too many collections');
    let totalRecords = 0;
    for (const collection of collections) {
      // Reject names that cannot be restored safely by any RecordStore backend.
      validateCollectionName(collection);
      if (collection === 'formatVersion') {
        throw new Error("Collection name 'formatVersion' is reserved by snapshot format v1");
      }
      const ids = store.ids(collection);
      if (ids.length > MAX_RECORDS_PER_COLLECTION) throw new Error(`Snapshot collection '${collection}' contains too many records`);
      totalRecords += ids.length;
      if (totalRecords > MAX_RECORDS) throw new Error('Snapshot contains too many records');
      const records: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const id of ids) {
        if (id.length > MAX_NAME_LENGTH) throw new Error(`Snapshot record id exceeds the supported length in '${collection}'`);
        const value = store.get(collection, id);
        // JSON object properties with undefined values are silently omitted.
        // Refuse the export rather than producing a backup that loses a record.
        assertNoUndefined(value, `${collection}/${id}`);
        records[id] = value;
      }
      snapshot[collection] = records;
    }
    const serialized = JSON.stringify(snapshot);
    if (serialized !== undefined && Buffer.byteLength(serialized, 'utf8') > MAX_SNAPSHOT_BYTES) throw new Error('Snapshot exceeds the maximum supported size');
    if (serialized === undefined) throw new Error('Snapshot serialization produced no data');
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.writeFileSync(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
    fsSync.renameSync(temporary, filePath);
  } catch (error) {
    try { fsSync.unlinkSync(temporary); } catch { /* best-effort temporary-file cleanup */ }
    throw new VirError('Snapshot export failed', {
      code: 'SNAPSHOT_EXPORT_FAILED',
      category: 'storage',
      retryable: true,
      cause: error,
    });
  }
}

interface SnapshotRecord {
  collection: string;
  id: string;
  value: unknown;
}

function validateSnapshot(parsed: unknown): SnapshotRecord[] {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('Snapshot must be a JSON object');
  const snapshot = parsed as Record<string, unknown>;
  if (snapshot['formatVersion'] !== FORMAT_VERSION) fail('Snapshot format version is not supported');
  const records: SnapshotRecord[] = [];
  const entries = Object.entries(snapshot).filter(([collection]) => collection !== 'formatVersion');
  if (entries.length > MAX_COLLECTIONS) fail('Snapshot contains too many collections');
  for (const [collection, value] of entries) {
    if (collection === 'formatVersion') continue;
    validateCollectionName(collection);
    if (Array.isArray(value)) {
      if (value.length > MAX_RECORDS_PER_COLLECTION) fail(`Snapshot collection '${collection}' contains too many records`);
      if (records.length + value.length > MAX_RECORDS) fail('Snapshot contains too many records');
      const seen = new Set<string>();
      for (const item of value) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          fail(`Snapshot record in '${collection}' must be an object`);
        }
        const id = (item as { id?: unknown }).id;
        if (typeof id !== 'string' || !id.trim() || id.length > MAX_NAME_LENGTH) {
          fail(`Snapshot record in '${collection}' is missing a valid id`);
        }
        if (seen.has(id)) fail(`Snapshot record id is duplicated in '${collection}': ${id}`);
        seen.add(id);
        assertNoUndefined(item, `${collection}/${id}`);
        records.push({ collection, id, value: item });
      }
      continue;
    }
    if (!value || typeof value !== 'object') {
      fail(`Snapshot collection '${collection}' must be an object or array`);
    }
    const collectionEntries = Object.entries(value as Record<string, unknown>);
    if (collectionEntries.length > MAX_RECORDS_PER_COLLECTION) fail(`Snapshot collection '${collection}' contains too many records`);
    if (records.length + collectionEntries.length > MAX_RECORDS) fail('Snapshot contains too many records');
    for (const [id, item] of collectionEntries) {
      if (!id.trim() || id.length > MAX_NAME_LENGTH) fail(`Snapshot record in '${collection}' has an invalid id`);
      assertNoUndefined(item, `${collection}/${id}`);
      records.push({ collection, id, value: item });
    }
  }
  return records;
}

export function importSnapshot(options: ImportSnapshotOptions): void {
  const { store, path: filePath } = options;
  let raw: string;
  let fd: number | undefined;
  try {
    // Backups are user data: reject symlinks and verify the opened inode still
    // matches the regular file inspected before opening it.
    const before = fsSync.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink()) {
      throw new VirError('Snapshot path must reference a regular file, not a symlink', {
        code: 'INVALID_SNAPSHOT', category: 'validation', retryable: false,
      });
    }
    const noFollow = fsSync.constants.O_NOFOLLOW ?? 0;
    fd = fsSync.openSync(filePath, fsSync.constants.O_RDONLY | noFollow);
    const opened = fsSync.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new VirError('Snapshot file changed while opening', {
        code: 'INVALID_SNAPSHOT', category: 'validation', retryable: false,
      });
    }
    if (opened.size > MAX_SNAPSHOT_BYTES) fail('Snapshot exceeds the maximum supported size');
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const chunk = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const bytesRead = fsSync.readSync(fd, chunk, 0, Math.min(chunk.length, MAX_SNAPSHOT_BYTES + 1 - totalBytes), null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > MAX_SNAPSHOT_BYTES) fail('Snapshot exceeds the maximum supported size');
      chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
    }
    raw = Buffer.concat(chunks, totalBytes).toString('utf8');
  } catch (error) {
    if (error instanceof VirError) throw error;
    throw new VirError('Snapshot file could not be read as a regular file', {
      code: 'INVALID_SNAPSHOT',
      category: 'validation',
      retryable: false,
      cause: error,
    });
  } finally {
    if (fd !== undefined) {
      try { fsSync.closeSync(fd); } catch { /* best-effort descriptor cleanup */ }
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new VirError('Snapshot file contains invalid JSON', {
      code: 'INVALID_SNAPSHOT',
      category: 'validation',
      retryable: false,
    });
  }

  // Validate the complete payload before the first write.
  const records = validateSnapshot(parsed);
  const affected = [...new Set(records.map((record) => record.collection))];
  const originals = new Map<string, Map<string, unknown>>();
  for (const collection of affected) {
    const original = new Map<string, unknown>();
    for (const id of store.ids(collection)) original.set(id, store.get(collection, id));
    originals.set(collection, original);
  }

  try {
    for (const record of records) {
      store.put(record.collection, record.id, record.value, { replace: true });
    }
  } catch (error) {
    try {
      for (const collection of affected) {
        const original = originals.get(collection)!;
        for (const id of store.ids(collection)) {
          if (!original.has(id)) store.delete(collection, id);
        }
        for (const [id, value] of original) store.put(collection, id, value, { replace: true });
      }
    } catch (rollbackError) {
      throw new VirError('Snapshot import failed and rollback could not restore the previous data', {
        code: 'SNAPSHOT_IMPORT_ROLLBACK_FAILED',
        category: 'storage',
        retryable: false,
        cause: rollbackError,
      });
    }
    throw new VirError('Snapshot import failed; previous data was restored', {
      code: 'SNAPSHOT_IMPORT_FAILED',
      category: 'storage',
      retryable: true,
      cause: error,
    });
  }
}
