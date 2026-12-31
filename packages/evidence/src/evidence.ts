import { VirError, generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';

export type EvidenceKind = 'artifact' | 'command' | 'test' | 'check' | 'review';

export interface EvidenceRecord {
  readonly id: string;
  readonly taskId: string;
  readonly kind: EvidenceKind;
  readonly time: number;
  readonly summary: string;
  readonly reference: string;
  readonly hash: string;
  readonly producedBy: string;
}

export interface CreateEvidenceStoreOptions {
  store: RecordStore;
  clock?: () => number;
}

export interface RecordEvidenceInput {
  taskId: string;
  kind: EvidenceKind;
  summary: string;
  reference: string;
  hash?: string;
  producedBy: string;
}

function sha256String(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function computeHash(input: string): string {
  if (typeof input !== 'string' || input.trim().length === 0) return sha256String('');
  if (fs.existsSync(input)) {
    try {
      const stat = fs.statSync(input);
      if (stat.isFile()) {
        const buf = fs.readFileSync(input);
        return crypto.createHash('sha256').update(buf).digest('hex');
      }
    } catch {
      // fall through to string hash
    }
  }
  return sha256String(input);
}

function fail(message: string): never {
  throw new VirError(message, { code: 'EVIDENCE_ERROR', category: 'validation', retryable: false });
}

export function createEvidenceStore(options: CreateEvidenceStoreOptions) {
  const store = options.store;
  const clock = options.clock ?? (() => Date.now());
  const COLLECTION = 'evidence';

  function clone<T>(v: T): T {
    return structuredClone(v);
  }

  function freezeRecord(r: EvidenceRecord): EvidenceRecord {
    return Object.freeze({ ...r }) as EvidenceRecord;
  }

  return {
    record(input: RecordEvidenceInput): EvidenceRecord {
      if (typeof input.summary !== 'string' || input.summary.trim().length === 0) {
        fail('summary must be non-blank');
      }
      if (typeof input.reference !== 'string' || input.reference.trim().length === 0) {
        fail('reference must be non-blank');
      }
      const hashSource = input.hash ?? input.reference;
      const rec: EvidenceRecord = {
        id: generateId('art'),
        taskId: input.taskId,
        kind: input.kind,
        time: clock(),
        summary: input.summary,
        reference: input.reference,
        hash: computeHash(hashSource),
        producedBy: input.producedBy,
      };
      store.put(COLLECTION, rec.id, clone(rec), { replace: false });
      // if conflict (unlikely), ignore; still return
      return freezeRecord(clone(rec));
    },
    list(filter?: { taskId?: string; kind?: EvidenceKind }): readonly EvidenceRecord[] {
      const all = store.list(COLLECTION).map((r) => clone(r) as EvidenceRecord);
      const filtered = all.filter((r) => {
        if (filter?.taskId && r.taskId !== filter.taskId) return false;
        if (filter?.kind && r.kind !== filter.kind) return false;
        return true;
      });
      filtered.sort((a, b) => a.time - b.time || String(a.id).localeCompare(String(b.id)));
      return Object.freeze(filtered.map((r) => freezeRecord(r)));
    },
  };
}