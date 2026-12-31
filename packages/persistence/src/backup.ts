import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import { TextDecoder } from 'node:util';
import type { RecordStore } from './store.js';

const FORMAT_VERSION = 1;
const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;
const MAX_COLLECTIONS = 256;
const MAX_RECORDS = 100_000;
const MAX_RECORDS_PER_COLLECTION = 20_000;
const MAX_NAME_LENGTH = 512;
const MAX_VALUE_DEPTH = 64;
const MAX_VALUE_NODES = 100_000;
const MAX_CONTAINER_ENTRIES = 20_000;

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_SNAPSHOT', category: 'validation', retryable: false });
}

function assertSnapshotValue(
  value: unknown,
  location: string,
  active = new WeakSet<object>(),
  depth = 0,
  budget = { nodes: 0 },
): void {
  if (depth > MAX_VALUE_DEPTH) throw new Error(`Snapshot value exceeds maximum nesting depth at ${location}`);
  budget.nodes++;
  if (budget.nodes > MAX_VALUE_NODES) throw new Error('Snapshot record contains too many values');
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    throw new Error(`Snapshot value is not JSON-safe at ${location}`);
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`Non-finite number cannot be represented in a snapshot: ${location}`);
  }
  if (value === null || typeof value !== 'object') return;
  if (active.has(value)) throw new Error(`Circular reference cannot be represented in a snapshot: ${location}`);
  active.add(value);
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new Error(`Symbol-keyed properties cannot be represented in a snapshot: ${location}`);
  }
  if (Array.isArray(value)) {
    // Array subclasses or custom prototypes may provide inherited toJSON hooks;
    // accept only ordinary arrays so serialization cannot execute hidden behavior.
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      throw new Error(`Snapshot contains an array with a custom prototype at ${location}`);
    }
    if (value.length > MAX_CONTAINER_ENTRIES) throw new Error(`Snapshot array exceeds the entry limit at ${location}`);
    const keys = Object.keys(value);
    const ownNames = Object.getOwnPropertyNames(value).filter((key) => key !== 'length');
    if (ownNames.length !== value.length || keys.length !== value.length || keys.some((key) => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) {
      throw new Error(`Snapshot array contains holes or extra properties at ${location}`);
    }
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !('value' in descriptor)) throw new Error(`Snapshot array contains an accessor at ${location}[${index}]`);
      assertSnapshotValue(descriptor.value, `${location}[${index}]`, active, depth + 1, budget);
    }
    active.delete(value);
    return;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`Snapshot contains a non-plain object at ${location}`);
  }
  const keys = Object.keys(value);
  if (Object.getOwnPropertyNames(value).length !== keys.length) throw new Error(`Snapshot object contains non-enumerable properties at ${location}`);
  if (keys.length > MAX_CONTAINER_ENTRIES) throw new Error(`Snapshot object exceeds the entry limit at ${location}`);
  for (const key of keys) {
    if (key.length > MAX_NAME_LENGTH) throw new Error(`Snapshot property name exceeds the supported length at ${location}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) throw new Error(`Snapshot contains an accessor property at ${location}.${key}`);
    assertSnapshotValue(descriptor.value, `${location}.${key}`, active, depth + 1, budget);
  }
  active.delete(value);
}

function validateRecordId(id: string, context: string): void {
  if (
    !id.trim() ||
    id.length > MAX_NAME_LENGTH ||
    id.includes('/') ||
    id.includes(String.fromCharCode(92)) ||
    id.includes(String.fromCharCode(0)) ||
    [...id].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    fail(`Snapshot record id is invalid in ${context}`);
  }
}

function validateCollectionName(collection: string): void {
  if (collection.length > MAX_NAME_LENGTH) fail('Snapshot collection name exceeds the supported length');
  if (
    !collection.trim() ||
    collection === '.' ||
    collection === '..' ||
    collection.includes('/') ||
    collection.includes(String.fromCharCode(92)) ||
    collection.includes(String.fromCharCode(0)) ||
    [...collection].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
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
  let fd: number | undefined;
  try {
    // Keep collection reads and serialization inside the same error boundary as
    // disk writes so callers always receive one actionable export error.
    const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    snapshot['formatVersion'] = FORMAT_VERSION;
    const collections = store.collections();
    if (!Array.isArray(collections) || collections.length > MAX_COLLECTIONS) throw new Error('Snapshot contains too many or invalid collections');
    const seenCollections = new Set<string>();
    // Match import's aggregate node budget so export never creates a backup
    // that the same implementation would reject when restoring it.
    const snapshotBudget = { nodes: 2 };
    let totalRecords = 0;
    for (const collection of collections) {
      if (typeof collection !== 'string' || seenCollections.has(collection)) {
        throw new Error('Snapshot store returned an invalid or duplicate collection name');
      }
      seenCollections.add(collection);
      // Reject names that cannot be restored safely by any RecordStore backend.
      validateCollectionName(collection);
      if (collection === 'formatVersion') {
        throw new Error("Collection name 'formatVersion' is reserved by snapshot format v1");
      }
      const ids = store.ids(collection);
      if (!Array.isArray(ids) || ids.length > MAX_RECORDS_PER_COLLECTION) throw new Error(`Snapshot collection '${collection}' contains too many or invalid record ids`);
      totalRecords += ids.length;
      if (totalRecords > MAX_RECORDS) throw new Error('Snapshot contains too many records');
      snapshotBudget.nodes++; // collection's record-map object, counted by import validation
      if (snapshotBudget.nodes > MAX_VALUE_NODES) throw new Error('Snapshot contains too many values');
      const seenIds = new Set<string>();
      const records: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const id of ids) {
        if (typeof id !== 'string' || seenIds.has(id)) {
          throw new Error(`Snapshot collection '${collection}' contains an invalid or duplicate record id`);
        }
        validateRecordId(id, collection);
        seenIds.add(id);
        const value = store.get(collection, id);
        // JSON object properties with undefined values are silently omitted.
        // Refuse the export rather than producing a backup that loses a record.
        assertSnapshotValue(value, `${collection}/${id}`, new WeakSet<object>(), 2, snapshotBudget);
        records[id] = value;
      }
      snapshot[collection] = records;
    }
    // Re-read the complete source identity and values before committing the file.
    // RecordStore exposes synchronous reads but does not promise a transaction;
    // this detects concurrent changes during export instead of publishing a mixed-time backup.
    const latestCollections = store.collections();
    if (!Array.isArray(latestCollections) || latestCollections.length !== collections.length ||
        new Set(latestCollections).size !== latestCollections.length ||
        [...latestCollections].sort().some((name, index) => name !== [...collections].sort()[index])) {
      throw new Error('Snapshot source collections changed during export');
    }
    for (const collection of collections) {
      const latestIds = store.ids(collection);
      const originalIds = [...Object.keys(snapshot[collection] as Record<string, unknown>)];
      if (!Array.isArray(latestIds) || latestIds.length !== originalIds.length ||
          new Set(latestIds).size !== latestIds.length ||
          [...latestIds].sort().some((id, index) => id !== [...originalIds].sort()[index])) {
        throw new Error(`Snapshot source record ids changed during export: ${collection}`);
      }
      const records = snapshot[collection] as Record<string, unknown>;
      for (const id of originalIds) {
        const latestValue = store.get(collection, id);
        assertSnapshotValue(latestValue, `verify/${collection}/${id}`);
        if (JSON.stringify(latestValue) !== JSON.stringify(records[id])) {
          throw new Error(`Snapshot source record changed during export: ${collection}/${id}`);
        }
      }
    }
    const serialized = JSON.stringify(snapshot);
    if (serialized !== undefined && Buffer.byteLength(serialized, 'utf8') > MAX_SNAPSHOT_BYTES) throw new Error('Snapshot exceeds the maximum supported size');
    if (serialized === undefined) throw new Error('Snapshot serialization produced no data');
    fsSync.mkdirSync(dir, { recursive: true });
    fd = fsSync.openSync(temporary, 'wx', 0o600);
    fsSync.writeFileSync(fd, serialized, { encoding: 'utf8' });
    fsSync.fsyncSync(fd);
    fsSync.closeSync(fd);
    fd = undefined;
    fsSync.renameSync(temporary, filePath);
    // Directory sync makes the rename durable on platforms that support it.
    try {
      const dirFd = fsSync.openSync(dir, 'r');
      try { fsSync.fsyncSync(dirFd); } finally { fsSync.closeSync(dirFd); }
    } catch { /* best-effort directory durability */ }
  } catch (error) {
    if (fd !== undefined) {
      try { fsSync.closeSync(fd); } catch { /* best-effort descriptor cleanup */ }
    }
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
  // JSON.parse creates ordinary objects, but validate the complete root shape
  // explicitly so this contract also holds if validation is reused internally.
  assertSnapshotValue(parsed, 'snapshot');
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
        if (typeof id !== 'string') {
          fail(`Snapshot record in '${collection}' is missing a valid id`);
        }
        validateRecordId(id, collection);
        if (seen.has(id)) fail(`Snapshot record id is duplicated in '${collection}': ${id}`);
        seen.add(id);
        assertSnapshotValue(item, `${collection}/${id}`);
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
      validateRecordId(id, collection);
      assertSnapshotValue(item, `${collection}/${id}`);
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
    raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, totalBytes));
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
  try {
    // Capture and validate every rollback value before the first mutation. A
    // store that reports missing, duplicate, unsafe, or oversized records must
    // never leave restore half-applied because rollback data was incomplete.
    const rollbackBudget = { nodes: 0 };
    let rollbackRecords = 0;
    for (const collection of affected) {
      validateCollectionName(collection);
      const ids = store.ids(collection);
      if (!Array.isArray(ids) || ids.length > MAX_RECORDS_PER_COLLECTION) {
        throw new Error(`Current collection '${collection}' has invalid or excessive record ids`);
      }
      const original = new Map<string, unknown>();
      for (const id of ids) {
        if (typeof id !== 'string') throw new Error(`Current collection '${collection}' contains a non-string record id`);
        validateRecordId(id, collection);
        if (original.has(id)) throw new Error(`Current collection '${collection}' contains duplicate record ids`);
        rollbackRecords++;
        if (rollbackRecords > MAX_RECORDS) throw new Error('Current store contains too many records to safely roll back');
        const value = store.get(collection, id);
        if (value === undefined) throw new Error(`Current record disappeared during snapshot preflight: ${collection}/${id}`);
        assertSnapshotValue(value, `rollback/${collection}/${id}`, new WeakSet<object>(), 0, rollbackBudget);
        original.set(id, value);
      }
      originals.set(collection, original);
    }
  } catch (error) {
    throw new VirError('Snapshot import preflight failed; no data was changed', {
      code: 'SNAPSHOT_IMPORT_PREFLIGHT_FAILED',
      category: 'storage',
      retryable: true,
      cause: error,
    });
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
