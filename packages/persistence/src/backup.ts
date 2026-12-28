import { VirError } from '@virca/core';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import type { RecordStore } from './store.js';

const FORMAT_VERSION = 1;

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_SNAPSHOT', category: 'validation', retryable: false });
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
  const collections = store.collections();
  const snapshot: Record<string, unknown> = { formatVersion: FORMAT_VERSION };
  for (const c of collections) {
    const obj: Record<string, unknown> = {};
    const ids = store.ids(c);
    const values = store.list(c);
    ids.forEach((id, i) => {
      obj[id] = values[i];
    });
    snapshot[c] = obj;
  }
  const dir = path.dirname(filePath);
  fsSync.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.tmp';
  fsSync.writeFileSync(tmp, JSON.stringify(snapshot), 'utf8');
  fsSync.renameSync(tmp, filePath);
}

export function importSnapshot(options: ImportSnapshotOptions): void {
  const { store, path: filePath } = options;
  let raw: string;
  try {
    raw = fsSync.readFileSync(filePath, 'utf8');
  } catch {
    throw new VirError('Snapshot file could not be read', {
      code: 'INVALID_SNAPSHOT',
      category: 'validation',
      retryable: false,
    });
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('Snapshot must be a JSON object');
  }
  const snap = parsed as Record<string, unknown>;
  if (snap['formatVersion'] !== FORMAT_VERSION) {
    fail('Snapshot format version is not supported');
  }
  for (const [collection, value] of Object.entries(snap)) {
    if (collection === 'formatVersion') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        const id = (item && typeof item === 'object' && !Array.isArray(item))
          ? (item as { id?: unknown }).id
          : undefined;
        if (typeof id !== 'string' || id.trim().length === 0) {
          fail(`Snapshot record in '${collection}' is missing a valid id`);
        }
        store.put(collection, id, item, { replace: true });
      }
      continue;
    }
    if (!value || typeof value !== 'object') {
      fail(`Snapshot collection '${collection}' must be an object or array`);
    }
    for (const [id, item] of Object.entries(value as Record<string, unknown>)) {
      if (id.trim().length === 0) fail(`Snapshot record in '${collection}' has blank id`);
      store.put(collection, id, item, { replace: true });
    }
  }
}