import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import * as fsSync from 'node:fs';
import * as path from 'node:path';

export interface RecordStore {
  get(collection: string, id: string): unknown;
  put(collection: string, id: string, value: unknown, options?: { replace?: boolean }): void;
  compareAndSwap(collection: string, id: string, expectedRevision: number | null, value: unknown): boolean;
  compareAndDelete(collection: string, id: string, expectedRevision: number): boolean;
  delete(collection: string, id: string): void;
  list(collection: string): readonly unknown[];
  ids(collection: string): readonly string[];
  collections(): readonly string[];
}

function fail(code: string, category: string, message: string): never {
  throw new VirError(message, { code, category: category as never, retryable: false });
}

function nonBlank(value: unknown, ctx: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('INVALID_ID', 'validation', `${ctx} must be a non-blank string`);
  }
  return value;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function validateCasRevision(expectedRevision: number | null, next: unknown): asserts next is { revision: number } {
  if (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
    fail('INVALID_REVISION', 'validation', 'CAS expected revision must be null or a non-negative safe integer');
  }
  if (!next || typeof next !== 'object' || !Number.isSafeInteger((next as { revision?: unknown }).revision) ||
      (next as { revision: number }).revision !== (expectedRevision ?? 0) + 1) {
    fail('INVALID_REVISION', 'validation', 'CAS value must increment the expected revision by one using a positive safe integer');
  }
}

export function createMemoryStore(): RecordStore {
  const data = new Map<string, Map<string, unknown>>();

  function collectionMap(collection: string): Map<string, unknown> {
    let m = data.get(collection);
    if (!m) {
      m = new Map();
      data.set(collection, m);
    }
    return m;
  }

  return {
    get(collection, id) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = data.get(c);
      if (!m || !m.has(i)) return undefined;
      return clone(m.get(i));
    },
    put(collection, id, value, options) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = collectionMap(c);
      if (m.has(i) && !options?.replace) {
        fail('CONFLICT', 'conflict', `Record already exists: ${c}/${i}`);
      }
      m.set(i, clone(value));
    },
    compareAndSwap(collection, id, expectedRevision, value) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = collectionMap(c);
      validateCasRevision(expectedRevision, value);
      const current = m.get(i) as { revision?: unknown } | undefined;
      if (expectedRevision === null ? current !== undefined : !current || (expectedRevision === 0 ? current.revision !== undefined : current.revision !== expectedRevision)) return false;
      const next = clone(value) as { revision: number };
      m.set(i, next);
      return true;
    },
    compareAndDelete(collection, id, expectedRevision) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('INVALID_REVISION', 'validation', 'compareAndDelete requires a positive safe-integer expected revision');
      const m = data.get(c);
      const current = m?.get(i) as { revision?: unknown } | undefined;
      if (!current || current.revision !== expectedRevision) return false;
      m!.delete(i);
      if (m!.size === 0) data.delete(c);
      return true;
    },
    delete(collection, id) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = data.get(c);
      if (!m || !m.has(i)) {
        fail('NOT_FOUND', 'not_found', `Record not found: ${c}/${i}`);
      }
      m!.delete(i);
    },
    list(collection) {
      const c = nonBlank(collection, 'collection');
      const m = data.get(c);
      if (!m) return Object.freeze([]);
      return Object.freeze([...m.values()].map((v) => clone(v)));
    },
    ids(collection) {
      const c = nonBlank(collection, 'collection');
      const m = data.get(c);
      if (!m) return Object.freeze([]);
      return Object.freeze([...m.keys()]);
    },
    collections() {
      return Object.freeze([...data.keys()]);
    },
  };
}

export function createFileStore(options: { dir: string }): RecordStore {
  const dir = options.dir;
  const data = new Map<string, Map<string, unknown>>();

  function filePath(collection: string): string {
    const name = nonBlank(collection, 'collection');
    if (name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')) {
      fail('INVALID_COLLECTION', 'validation', 'Collection name must be a single safe path segment');
    }
    const root = path.resolve(dir);
    const target = path.resolve(root, `${name}.json`);
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      fail('INVALID_COLLECTION', 'validation', 'Collection path escapes the persistence directory');
    }
    return target;
  }

  function persistCollection(collection: string, records: Map<string, unknown>): void {
    const obj: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of records) obj[key] = value;
    const destination = filePath(collection);
    const temporary = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    let fd: number | undefined;
    try {
      fsSync.mkdirSync(dir, { recursive: true });
      fd = fsSync.openSync(temporary, 'wx', 0o600);
      fsSync.writeFileSync(fd, JSON.stringify(obj), { encoding: 'utf8' });
      fsSync.fsyncSync(fd);
      fsSync.closeSync(fd);
      fd = undefined;
      fsSync.renameSync(temporary, destination);
      // Directory fsync improves rename durability where supported; some platforms
      // do not allow opening or syncing directories, so the atomic rename remains
      // the portable commit point.
      try {
        const dirFd = fsSync.openSync(dir, 'r');
        try { fsSync.fsyncSync(dirFd); } finally { fsSync.closeSync(dirFd); }
      } catch { /* best-effort directory durability */ }
    } catch (error) {
      if (fd !== undefined) {
        try { fsSync.closeSync(fd); } catch { /* best-effort descriptor cleanup */ }
      }
      try { fsSync.unlinkSync(temporary); } catch { /* best-effort temporary-file cleanup */ }
      throw new VirError('Failed to persist record-store collection', {
        code: 'STORE_WRITE_FAILED',
        category: 'storage',
        retryable: true,
        details: { collection },
        cause: error,
      });
    }
  }

  function readCollection(collection: string): Map<string, unknown> {
    const destination = filePath(collection);
    let fd: number | undefined;
    try {
      const before = fsSync.lstatSync(destination);
      if (!before.isFile() || before.isSymbolicLink()) {
        throw new VirError('Store collection must be a regular file', {
          code: 'INVALID_STORE_FILE', category: 'validation', retryable: false,
        });
      }
      const noFollow = fsSync.constants.O_NOFOLLOW ?? 0;
      fd = fsSync.openSync(destination, fsSync.constants.O_RDONLY | noFollow);
      const opened = fsSync.fstatSync(fd);
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
        throw new VirError('Store collection changed while opening', {
          code: 'INVALID_STORE_FILE', category: 'validation', retryable: false,
        });
      }
      const parsed: unknown = JSON.parse(fsSync.readFileSync(fd, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new VirError('Invalid store collection data', {
          code: 'INVALID_STORE_FILE', category: 'validation', retryable: false,
        });
      }
      const latest = new Map<string, unknown>();
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!key.trim()) {
          throw new VirError('Blank record id in store collection', {
            code: 'INVALID_STORE_FILE', category: 'validation', retryable: false,
          });
        }
        latest.set(key, clone(value));
      }
      return latest;
    } catch (error) {
      if (error instanceof VirError) throw error;
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') {
        return new Map();
      }
      if (error instanceof SyntaxError) {
        throw new VirError('Invalid JSON in record-store collection', {
          code: 'INVALID_STORE_FILE', category: 'validation', retryable: false,
          details: { collection }, cause: error,
        });
      }
      throw new VirError('Failed to read record-store collection', {
        code: 'STORE_READ_FAILED', category: 'storage', retryable: true,
        details: { collection }, cause: error,
      });
    } finally {
      if (fd !== undefined) {
        try { fsSync.closeSync(fd); } catch { /* best-effort descriptor cleanup */ }
      }
    }
  }

  function refreshCollection(collection: string): Map<string, unknown> {
    const latest = readCollection(collection);
    data.set(collection, latest);
    return latest;
  }

  function withCollectionLock<T>(collection: string, onBusy: () => T, operation: (latest: Map<string, unknown>) => T): T {
    const destination = filePath(collection);
    const lockPath = destination + '.lock';
    let lockFd: number;
    try {
      fsSync.mkdirSync(dir, { recursive: true });
      lockFd = fsSync.openSync(lockPath, 'wx', 0o600);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'EEXIST') return onBusy();
      throw new VirError('Failed to acquire record-store collection lock', {
        code: 'STORE_LOCK_FAILED', category: 'storage', retryable: true,
        details: { collection }, cause: error,
      });
    }
    try {
      const latest = readCollection(collection);
      data.set(collection, latest);
      return operation(latest);
    } finally {
      try { fsSync.closeSync(lockFd); } finally {
        try { fsSync.unlinkSync(lockPath); } catch { /* best-effort lock cleanup */ }
      }
    }
  }

  // Synchronous load on construction. All collection reads share the same
  // regular-file and no-follow checks used by subsequent refreshes.
  (function loadSync() {
    try {
      const entries = fsSync.readdirSync(dir);
      for (const entry of entries) {
        if (!entry.endsWith('.json')) continue;
        const collection = entry.slice(0, -5);
        refreshCollection(collection);
      }
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') return;
      if (error instanceof VirError) throw error;
      throw new VirError('Failed to read record-store directory', {
        code: 'STORE_READ_FAILED', category: 'storage', retryable: true, cause: error,
      });
    }
  })();

  return {
    get(collection, id) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = refreshCollection(c);
      if (!m.has(i)) return undefined;
      return clone(m.get(i));
    },
    put(collection, id, value, options) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      withCollectionLock(c, () => {
        throw new VirError('Record-store collection is locked by another writer', {
          code: 'STORE_LOCKED', category: 'storage', retryable: true, details: { collection: c },
        });
      }, (latest) => {
        if (latest.has(i) && !options?.replace) {
          fail('CONFLICT', 'conflict', `Record already exists: ${c}/${i}`);
        }
        latest.set(i, clone(value));
        persistCollection(c, latest);
        data.set(c, latest);
      });
    },
    compareAndSwap(collection, id, expectedRevision, value) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      return withCollectionLock(c, () => false, (latest) => {
        validateCasRevision(expectedRevision, value);
        const current = latest.get(i) as { revision?: unknown } | undefined;
        if (expectedRevision === null ? current !== undefined : !current || (expectedRevision === 0 ? current.revision !== undefined : current.revision !== expectedRevision)) return false;
        const nextValue = clone(value) as { revision: number };
        latest.set(i, nextValue);
        persistCollection(c, latest);
        data.set(c, latest);
        return true;
      });
    },
    compareAndDelete(collection, id, expectedRevision) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('INVALID_REVISION', 'validation', 'compareAndDelete requires a positive safe-integer expected revision');
      return withCollectionLock(c, () => false, (latest) => {
        const current = latest.get(i) as { revision?: unknown } | undefined;
        if (!current || current.revision !== expectedRevision) return false;
        latest.delete(i);
        if (latest.size === 0) {
          try { fsSync.unlinkSync(filePath(c)); } catch (error) {
            if (!(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT')) {
              throw new VirError('Failed to delete record-store collection file', {
                code: 'STORE_DELETE_FAILED', category: 'storage', retryable: true,
                details: { collection: c }, cause: error,
              });
            }
          }
          data.delete(c);
        } else {
          persistCollection(c, latest);
          data.set(c, latest);
        }
        return true;
      });
    },
    delete(collection, id) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      withCollectionLock(c, () => {
        throw new VirError('Record-store collection is locked by another writer', {
          code: 'STORE_LOCKED', category: 'storage', retryable: true, details: { collection: c },
        });
      }, (latest) => {
        if (!latest.has(i)) fail('NOT_FOUND', 'not_found', `Record not found: ${c}/${i}`);
        latest.delete(i);
        if (latest.size === 0) {
          try { fsSync.unlinkSync(filePath(c)); } catch (error) {
            if (!(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT')) {
              throw new VirError('Failed to delete record-store collection file', {
                code: 'STORE_DELETE_FAILED', category: 'storage', retryable: true,
                details: { collection: c }, cause: error,
              });
            }
          }
          data.delete(c);
        } else {
          persistCollection(c, latest);
          data.set(c, latest);
        }
      });
    },
    list(collection) {
      const c = nonBlank(collection, 'collection');
      const m = refreshCollection(c);
      return Object.freeze([...m.values()].map((value) => clone(value)));
    },
    ids(collection) {
      const c = nonBlank(collection, 'collection');
      const m = refreshCollection(c);
      return Object.freeze([...m.keys()]);
    },
    collections() {
      let entries: string[];
      try {
        entries = fsSync.readdirSync(dir);
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') {
          data.clear();
          return Object.freeze([]);
        }
        throw new VirError('Failed to list record-store collections', {
          code: 'STORE_READ_FAILED', category: 'storage', retryable: true, cause: error,
        });
      }
      const names = entries.filter((entry) => entry.endsWith('.json')).map((entry) => entry.slice(0, -5));
      const present = new Set(names);
      for (const name of [...data.keys()]) if (!present.has(name)) data.delete(name);
      for (const name of names) refreshCollection(name);
      return Object.freeze([...names].sort());
    },
  };
}