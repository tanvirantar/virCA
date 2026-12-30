import { createHash, randomUUID } from 'node:crypto';
import type { RecordStore } from './store.js';

const COLLECTION = 'agent_recovery_memory';
const MAX_RECORDS = 500;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CATEGORIES: readonly RecoveryMemoryCategory[] = ['permission', 'not_found', 'conflict', 'timeout', 'rate_limit', 'network', 'validation', 'unknown'];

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
function stable(value: unknown): string {
  const active = new WeakSet<object>();
  let visited = 0;
  let characters = 0;
  function encode(input: unknown, depth: number): string {
    if (++visited > 10_000 || depth > 32) throw new Error('Recovery arguments exceed safe fingerprint limits');
    if (input === null) return 'null';
    if (typeof input === 'string') return JSON.stringify(input);
    if (typeof input === 'boolean') return input ? 'true' : 'false';
    if (typeof input === 'number' && Number.isFinite(input)) return String(input);
    if (typeof input !== 'object' || input === undefined) throw new Error('Recovery arguments contain unsupported values');
    const object = input as object;
    if (active.has(object)) throw new Error('Recovery arguments contain a cycle');
    active.add(object);
    let part: string;
    try {
      if (Array.isArray(object)) {
        const length = object.length;
        if (!Number.isSafeInteger(length) || length > 1_000) throw new Error('Recovery argument array is too large');
        const values: string[] = [];
        for (let index = 0; index < length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(object, String(index));
          if (!descriptor) { values.push('null'); continue; }
          if (!('value' in descriptor)) throw new Error('Recovery arguments cannot contain accessors');
          values.push(encode(descriptor.value, depth + 1));
        }
        part = '[' + values.join(',') + ']';
      } else {
        const prototype = Object.getPrototypeOf(object);
        if (prototype !== Object.prototype && prototype !== null) throw new Error('Recovery arguments must be plain objects');
        const keys = Object.keys(object);
        if (keys.length > 1_000) throw new Error('Recovery argument object is too large');
        const values: string[] = [];
        for (const key of keys.sort()) {
          const descriptor = Object.getOwnPropertyDescriptor(object, key);
          if (!descriptor || !('value' in descriptor)) throw new Error('Recovery arguments cannot contain accessors');
          values.push(JSON.stringify(key) + ':' + encode(descriptor.value, depth + 1));
        }
        part = '{' + values.join(',') + '}';
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Recovery arguments')) throw error;
      throw new Error('Recovery arguments could not be inspected safely');
    } finally { active.delete(object); }
    characters += part.length;
    if (characters > 12_000) throw new Error('Recovery arguments exceed safe fingerprint size');
    return part;
  }
  return encode(value, 0);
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
  const readAll = (): RecoveryMemoryEntry[] => {
    const records = options.store.list(COLLECTION);
    if (records.length > MAX_RECORDS) throw new Error('Recovery memory store exceeds its supported capacity');
    return records.map(validateRecord);
  };
  const timestamp = (): number => {
    const value = now();
    if (!Number.isFinite(value) || value < 0) throw new Error('Recovery memory clock must return a non-negative finite timestamp');
    return value;
  };
  return {
    recordFailure(input) {
      if (!input || typeof input !== 'object') throw new Error('Recovery failure input is invalid');
      const projectId = validText(input.projectId, 'projectId');
      const toolName = validText(input.toolName, 'toolName');
      if (!CATEGORIES.includes(input.category)) throw new Error('Recovery memory category is invalid');
      const key = fingerprint(input.args);
      const currentTime = timestamp();
      let records = readAll();
      for (const stale of records.filter((item) => currentTime >= item.lastSeenAt && currentTime - item.lastSeenAt > MAX_AGE_MS)) {
        try { options.store.delete(COLLECTION, stale.id); } catch { /* concurrent cleanup */ }
      }
      records = records.filter((item) => currentTime < item.lastSeenAt || currentTime - item.lastSeenAt <= MAX_AGE_MS);
      let entry = records.find((item) => item.projectId === projectId && item.toolName === toolName && item.fingerprint === key);
      if (entry) {
        const nextFailures = entry.failures + 1;
        if (!Number.isSafeInteger(nextFailures)) throw new Error('Recovery failure counter reached its safe limit');
        entry.failures = nextFailures;
        entry.category = input.category;
        entry.lastSeenAt = currentTime;
        options.store.put(COLLECTION, entry.id, entry, { replace: true });
      } else {
        if (records.length >= MAX_RECORDS) {
          const oldest = [...records].sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0];
          if (oldest) options.store.delete(COLLECTION, oldest.id);
        }
        entry = { id: 'recovery_' + randomUUID(), projectId, toolName, category: input.category,
          fingerprint: key, failures: 1, firstSeenAt: currentTime, lastSeenAt: currentTime };
        options.store.put(COLLECTION, entry.id, entry);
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
      const currentTime = timestamp();
      return readAll().filter((item) => item.projectId === projectId && currentTime - item.lastSeenAt <= MAX_AGE_MS)
        .sort((a, b) => b.failures - a.failures || b.lastSeenAt - a.lastSeenAt)
        .slice(0, limit).map((item) => structuredClone(item));
    },
  };
}
