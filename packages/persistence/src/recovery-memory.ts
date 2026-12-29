import { createHash, randomUUID } from 'node:crypto';
import type { RecordStore } from './store.js';

const COLLECTION = 'agent_recovery_memory';
const MAX_RECORDS = 500;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type RecoveryMemoryCategory = 'permission' | 'not_found' | 'conflict' | 'timeout' | 'rate_limit' | 'network' | 'validation' | 'unknown';
export interface RecoveryMemoryEntry {
  id: string; projectId: string; toolName: string; category: RecoveryMemoryCategory;
  fingerprint: string; failures: number; firstSeenAt: number; lastSeenAt: number;
}
export interface RecoveryMemoryStore {
  recordFailure(input: { projectId: string; toolName: string; category: RecoveryMemoryCategory; args: unknown }): RecoveryMemoryEntry;
  recordSuccess(input: { projectId: string; toolName: string; args: unknown }): void;
  recall(input: { projectId: string; limit?: number }): readonly RecoveryMemoryEntry[];
}
function validText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error(field + ' must be a non-blank string up to 200 characters');
  return value.trim();
}
function stable(value: unknown, depth = 0): string {
  if (depth > 8) return '"[depth-limit]"';
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') return JSON.stringify(value.slice(0, 2000));
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '"[unsupported]"';
  }
  if (Array.isArray(value)) return '[' + value.slice(0, 100).map((item) => stable(item, depth + 1)).join(',') + ']';
  const object = value as Record<string, unknown>;
  return '{' + Object.keys(object).sort().slice(0, 100).map((key) => JSON.stringify(key) + ':' + stable(object[key], depth + 1)).join(',') + '}';
}
function fingerprint(args: unknown): string { return createHash('sha256').update(stable(args)).digest('hex'); }
function validateRecord(value: unknown): RecoveryMemoryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid recovery memory record');
  const item = value as Record<string, unknown>;
  const categories: RecoveryMemoryCategory[] = ['permission', 'not_found', 'conflict', 'timeout', 'rate_limit', 'network', 'validation', 'unknown'];
  if (typeof item.id !== 'string' || typeof item.projectId !== 'string' || typeof item.toolName !== 'string' ||
      !categories.includes(item.category as RecoveryMemoryCategory) || typeof item.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.fingerprint) || !Number.isInteger(item.failures) || (item.failures as number) < 1 ||
      !Number.isFinite(item.firstSeenAt) || !Number.isFinite(item.lastSeenAt)) throw new Error('Invalid recovery memory record fields');
  return structuredClone(item) as unknown as RecoveryMemoryEntry;
}
/** Project-scoped recovery patterns. Raw arguments and error text are never stored. */
export function createPersistentRecoveryMemoryStore(options: { store: RecordStore; now?: () => number }): RecoveryMemoryStore {
  const now = options.now ?? Date.now;
  const readAll = (): RecoveryMemoryEntry[] => options.store.list(COLLECTION).map(validateRecord);
  return {
    recordFailure(input) {
      const projectId = validText(input.projectId, 'projectId');
      const toolName = validText(input.toolName, 'toolName');
      const key = fingerprint(input.args);
      const timestamp = now();
      let entry = readAll().find((item) => item.projectId === projectId && item.toolName === toolName && item.fingerprint === key);
      if (entry) {
        entry.failures++; entry.category = input.category; entry.lastSeenAt = timestamp;
        options.store.put(COLLECTION, entry.id, entry, { replace: true });
      } else {
        entry = { id: 'recovery_' + randomUUID(), projectId, toolName, category: input.category,
          fingerprint: key, failures: 1, firstSeenAt: timestamp, lastSeenAt: timestamp };
        options.store.put(COLLECTION, entry.id, entry);
      }
      const all = readAll();
      for (const item of all) if (timestamp - item.lastSeenAt > MAX_AGE_MS) {
        try { options.store.delete(COLLECTION, item.id); } catch { /* concurrent cleanup */ }
      }
      const retained = readAll().sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      for (const item of retained.slice(MAX_RECORDS)) {
        try { options.store.delete(COLLECTION, item.id); } catch { /* concurrent cleanup */ }
      }
      return structuredClone(entry);
    },
    recordSuccess(input) {
      const projectId = validText(input.projectId, 'projectId');
      const toolName = validText(input.toolName, 'toolName');
      const key = fingerprint(input.args);
      for (const item of readAll()) if (item.projectId === projectId && item.toolName === toolName && item.fingerprint === key) {
        try { options.store.delete(COLLECTION, item.id); } catch { /* already removed */ }
      }
    },
    recall(input) {
      const projectId = validText(input.projectId, 'projectId');
      const limit = input.limit ?? 20;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Recovery memory limit must be between 1 and 100');
      const timestamp = now();
      return readAll().filter((item) => item.projectId === projectId && timestamp - item.lastSeenAt <= MAX_AGE_MS)
        .sort((a, b) => b.failures - a.failures || b.lastSeenAt - a.lastSeenAt)
        .slice(0, limit).map((item) => structuredClone(item));
    },
  };
}
