import { VirError } from '@virca/core';
import * as fsSync from 'node:fs';
import * as path from 'node:path';

export interface RecordStore {
  get(collection: string, id: string): unknown;
  put(collection: string, id: string, value: unknown, options?: { replace?: boolean }): void;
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
    return path.join(dir, `${collection}.json`);
  }

  function collectionMap(collection: string): Map<string, unknown> {
    let m = data.get(collection);
    if (!m) {
      m = new Map();
      data.set(collection, m);
    }
    return m;
  }

  // Synchronous load on construction
  (function loadSync() {
    try {
      // read dir synchronously
      const entries = fsSync.readdirSync(dir);
      for (const entry of entries) {
        if (!entry.endsWith('.json')) continue;
        const collection = entry.slice(0, -5);
        const full = path.join(dir, entry);
        let raw: string;
        try {
          raw = fsSync.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new VirError(`Invalid JSON in store file: ${entry}`, {
            code: 'INVALID_STORE_FILE',
            category: 'validation',
            retryable: false,
          });
        }
        const m = new Map<string, unknown>();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            m.set(k, clone(v));
          }
        }
        data.set(collection, m);
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'ENOENT') {
        // dir doesn't exist yet; fine
        return;
      }
      if (err instanceof VirError) throw err;
      // ignore other errors
    }
  })();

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
      // fire-and-forget persist; but tests may need sync. Use sync write instead.
      try {
        fsSync.mkdirSync(dir, { recursive: true });
        const obj: Record<string, unknown> = {};
        for (const [k, v] of m) obj[k] = v;
        const tmp = filePath(c) + '.tmp';
        fsSync.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
        fsSync.renameSync(tmp, filePath(c));
      } catch {
        // ignore
      }
    },
    delete(collection, id) {
      const c = nonBlank(collection, 'collection');
      const i = nonBlank(id, 'id');
      const m = data.get(c);
      if (!m || !m.has(i)) {
        fail('NOT_FOUND', 'not_found', `Record not found: ${c}/${i}`);
      }
      m!.delete(i);
      try {
        fsSync.mkdirSync(dir, { recursive: true });
        const obj: Record<string, unknown> = {};
        for (const [k, v] of m!) obj[k] = v;
        const tmp = filePath(c) + '.tmp';
        if (m!.size === 0) {
          try { fsSync.unlinkSync(filePath(c)); } catch { /* ignore */ }
        } else {
          fsSync.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
          fsSync.renameSync(tmp, filePath(c));
        }
      } catch {
        // ignore
      }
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