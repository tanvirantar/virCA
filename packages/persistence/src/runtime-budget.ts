import { createHash, randomUUID } from 'node:crypto';
const PROCESS_INSTANCE_ID = randomUUID();
import { reallocateRuntimeBudget } from '@virca/core';
import type { ExecutionScheduleOptions, Plan, RuntimeBudgetMonitor, RuntimeBudgetReallocation, RuntimeBudgetUsage, RuntimeWorkerMetric } from '@virca/core';
import type { RecordStore } from './store.js';

const COLLECTION = 'runtime_budget_runs';
const MAX_BUDGET_RESERVATIONS = 1_000;
const MAX_BUDGET_ID_LENGTH = 256;

interface Reservation { id: string; estimatedMs: number; estimatedTokens: number; state: 'active' | 'uncertain'; taskId?: string; packageKey?: string; departmentId?: string; ownerId?: string; }
interface BudgetRecord {
  id: string;
  runId: string;
  totalBudgetMs: number;
  totalBudgetTokens: number;
  consumedMs: number;
  consumedTokens: number;
  reservations: Reservation[];
  updatedAt: number;
  revision: number;
}
export interface PersistentRuntimeBudgetMonitor extends RuntimeBudgetMonitor {
  recoverUncertain: (reservationId: string, actualMs: number, actualTokens: number) => void;
  snapshot: () => Readonly<BudgetRecord>;
  attachTask: (reservationId: string, input: { taskId: string; packageKey: string; departmentId: string }) => void;
  listReservations: () => readonly Readonly<Reservation>[];
}
export interface PersistentRuntimeBudgetOptions {
  store: RecordStore;
  runId: string;
  totalBudgetMs: number;
  totalBudgetTokens: number;
  scheduleOptions?: Omit<ExecutionScheduleOptions, 'budgetMs' | 'budgetTokens'>;
  now?: () => number;
}
function key(runId: string): string {
  return 'budget_' + createHash('sha256').update(runId).digest('hex');
}
function validMetric(metric: RuntimeWorkerMetric): void {
  if (!metric || typeof metric.workerId !== 'string' || !metric.workerId.trim() ||
      !['success', 'failure', 'timeout', 'cancelled'].includes(metric.status) ||
      !Number.isFinite(metric.durationMs) || metric.durationMs < 0 ||
      (metric.tokensUsed !== undefined && (!Number.isFinite(metric.tokensUsed) || metric.tokensUsed < 0))) {
    throw new RangeError('runtime worker metrics must be valid non-negative measurements');
  }
}
function validateRecord(value: unknown): BudgetRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid persisted runtime budget');
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || typeof item.runId !== 'string' || !item.runId.trim() || item.runId.length > 500 || item.id !== key(item.runId) ||
      !Number.isFinite(item.totalBudgetMs) || (item.totalBudgetMs as number) < 0 ||
      !Number.isFinite(item.totalBudgetTokens) || (item.totalBudgetTokens as number) < 0 ||
      !Number.isFinite(item.consumedMs) || (item.consumedMs as number) < 0 ||
      !Number.isFinite(item.consumedTokens) || (item.consumedTokens as number) < 0 ||
      !Array.isArray(item.reservations) || item.reservations.length > MAX_BUDGET_RESERVATIONS || !Number.isFinite(item.updatedAt) || (item.updatedAt as number) < 0 ||
      !Number.isInteger(item.revision) || (item.revision as number) < 1) {
    throw new Error('Invalid persisted runtime budget fields');
  }
  const reservationIds = new Set<string>();
  for (const reservation of item.reservations) {
    if (!reservation || typeof reservation.id !== 'string' || !reservation.id.trim() ||
        !Number.isFinite(reservation.estimatedMs) || reservation.estimatedMs < 0 ||
        !Number.isFinite(reservation.estimatedTokens) || reservation.estimatedTokens < 0 ||
        !['active', 'uncertain'].includes(reservation.state) || reservationIds.has(reservation.id) ||
        (reservation.taskId !== undefined && (typeof reservation.taskId !== 'string' || !reservation.taskId.trim())) ||
        (reservation.packageKey !== undefined && (typeof reservation.packageKey !== 'string' || !reservation.packageKey.trim())) ||
        (reservation.departmentId !== undefined && (typeof reservation.departmentId !== 'string' || !reservation.departmentId.trim())) ||
        (reservation.ownerId !== undefined && (typeof reservation.ownerId !== 'string' || !reservation.ownerId.trim()))) throw new Error('Invalid persisted budget reservation');
    reservationIds.add(reservation.id);
  }
  return structuredClone(item) as unknown as BudgetRecord;
}
/**
 * Durable run-level budget monitor. A reservation surviving process restart is
 * conservatively treated as uncertain and remains charged at its estimate until
 * recoverUncertain supplies measured usage; this avoids accidental overspend.
 */
export function createPersistentRuntimeBudgetMonitor(options: PersistentRuntimeBudgetOptions): PersistentRuntimeBudgetMonitor {
  if (!options || !options.store || typeof options.runId !== 'string' || !options.runId.trim() ||
      !Number.isFinite(options.totalBudgetMs) || options.totalBudgetMs < 0 ||
      !Number.isFinite(options.totalBudgetTokens) || options.totalBudgetTokens < 0) {
    throw new RangeError('persistent runtime budget requires a store, run ID and valid budgets');
  }
  if (options.runId.length > 500) throw new RangeError('runId must not exceed 500 characters');
  const now = options.now ?? Date.now;
  const timestamp = now();
  if (!Number.isFinite(timestamp) || timestamp < 0) throw new RangeError('persistent runtime budget clock must return a non-negative finite timestamp');
  const id = key(options.runId);
  const existing = options.store.get(COLLECTION, id);
  let record: BudgetRecord;
  if (existing === undefined) {
    record = { id, runId: options.runId, totalBudgetMs: options.totalBudgetMs, totalBudgetTokens: options.totalBudgetTokens,
      consumedMs: 0, consumedTokens: 0, reservations: [], updatedAt: timestamp, revision: 1 };
    if (!options.store.compareAndSwap(COLLECTION, id, null, record)) {
      const raced = options.store.get(COLLECTION, id);
      if (raced === undefined) throw new Error('Persistent runtime budget initialization conflicted without a readable record');
      record = validateRecord(raced);
      if (record.runId !== options.runId || record.totalBudgetMs !== options.totalBudgetMs || record.totalBudgetTokens !== options.totalBudgetTokens) {
        throw new Error('Persistent runtime budget identity or limits do not match');
      }
    }
  } else {
    record = validateRecord(existing);
    if (record.runId !== options.runId || record.totalBudgetMs !== options.totalBudgetMs || record.totalBudgetTokens !== options.totalBudgetTokens) {
      throw new Error('Persistent runtime budget identity or limits do not match');
    }
    let changed = false;
    record = { ...record, reservations: record.reservations.map((reservation) => {
      if (reservation.state === 'active' && reservation.ownerId !== PROCESS_INSTANCE_ID) { changed = true; return { ...reservation, state: 'uncertain' as const }; }
      return reservation;
    }) };
    if (changed) save();
  }
  function refresh(): void {
    const latest = options.store.get(COLLECTION, id);
    if (latest === undefined) throw new Error('Persistent runtime budget record disappeared');
    record = validateRecord(latest);
  }
  function save(): void {
    const expectedRevision = record.revision;
    const timestamp = now();
    if (!Number.isFinite(timestamp) || timestamp < 0) throw new RangeError('persistent runtime budget clock must return a non-negative finite timestamp');
    const next = { ...record, updatedAt: timestamp, revision: expectedRevision + 1 };
    if (!options.store.compareAndSwap(COLLECTION, id, expectedRevision, next)) {
      refresh();
      throw new Error('Persistent runtime budget changed concurrently; reload and retry the operation');
    }
    record = next;
  }
  function reserved(): { ms: number; tokens: number } {
    return record.reservations.reduce((sum, item) => ({ ms: sum.ms + item.estimatedMs, tokens: sum.tokens + item.estimatedTokens }), { ms: 0, tokens: 0 });
  }
  return {
    reserve(reservationId, estimatedMs, estimatedTokens) {
      refresh();
      if (typeof reservationId !== 'string' || !reservationId.trim() || reservationId.length > MAX_BUDGET_ID_LENGTH || record.reservations.length >= MAX_BUDGET_RESERVATIONS || record.reservations.some((item) => item.id === reservationId) ||
          !Number.isFinite(estimatedMs) || estimatedMs < 0 || !Number.isFinite(estimatedTokens) || estimatedTokens < 0) {
        throw new RangeError('budget reservation requires a unique ID and valid non-negative estimates');
      }
      const held = reserved();
      if (record.consumedMs + held.ms + estimatedMs > record.totalBudgetMs ||
          record.consumedTokens + held.tokens + estimatedTokens > record.totalBudgetTokens) return false;
      record = { ...record, reservations: [...record.reservations, { id: reservationId, estimatedMs, estimatedTokens, state: 'active', ownerId: PROCESS_INSTANCE_ID }] };
      save();
      return true;
    },
    release(reservationId) {
      refresh();
      const reservation = record.reservations.find((item) => item.id === reservationId);
      if (!reservation || reservation.state !== 'active') return false;
      const next = record.reservations.filter((item) => item.id !== reservationId);
      record = { ...record, reservations: next };
      save();
      return true;
    },
    record(metric, reservationId) {
      refresh();
      validMetric(metric);
      let reservation: Reservation | undefined;
      if (reservationId !== undefined) {
        reservation = record.reservations.find((item) => item.id === reservationId);
        if (!reservation) throw new Error('unknown budget reservation: ' + reservationId);
        if (reservation.state !== 'active') throw new Error('uncertain reservation requires explicit recovery: ' + reservationId);
      }
      record = {
        ...record,
        consumedMs: record.consumedMs + metric.durationMs,
        // If provider usage is absent, conservatively charge the reserved token estimate.
        consumedTokens: record.consumedTokens + (metric.tokensUsed ?? reservation?.estimatedTokens ?? 0),
        reservations: reservationId === undefined ? record.reservations : record.reservations.filter((item) => item.id !== reservationId),
      };
      save();
    },
    usage(): RuntimeBudgetUsage {
      refresh();
      const held = reserved();
      return { totalBudgetMs: record.totalBudgetMs, totalBudgetTokens: record.totalBudgetTokens,
        consumedMs: record.consumedMs, consumedTokens: record.consumedTokens,
        reservedMs: held.ms, reservedTokens: held.tokens };
    },
    reallocate(plan: Plan): RuntimeBudgetReallocation {
      return reallocateRuntimeBudget(plan, this.usage(), options.scheduleOptions);
    },
    attachTask(reservationId, input) {
      refresh();
      if (!input || typeof input.taskId !== 'string' || !input.taskId.trim() || input.taskId.length > 256 || typeof input.packageKey !== 'string' || !input.packageKey.trim() || input.packageKey.length > 256 || typeof input.departmentId !== 'string' || !input.departmentId.trim() || input.departmentId.length > 256) {
        throw new Error('task recovery metadata requires taskId, packageKey and departmentId');
      }
      const reservation = record.reservations.find((item) => item.id === reservationId && item.state === 'active');
      if (!reservation) throw new Error('active budget reservation not found: ' + reservationId);
      record = { ...record, reservations: record.reservations.map((item) => item.id === reservationId ? { ...item, ...input } : item) };
      save();
    },
    listReservations() { refresh(); return Object.freeze(record.reservations.map((item) => Object.freeze(structuredClone(item)))); },
    recoverUncertain(reservationId, actualMs, actualTokens) {
      refresh();
      if (!Number.isFinite(actualMs) || actualMs < 0 || !Number.isFinite(actualTokens) || actualTokens < 0) {
        throw new RangeError('recovered usage must be non-negative finite measurements');
      }
      const reservation = record.reservations.find((item) => item.id === reservationId && item.state === 'uncertain');
      if (!reservation) throw new Error('unknown uncertain reservation: ' + reservationId);
      record = { ...record, consumedMs: record.consumedMs + actualMs, consumedTokens: record.consumedTokens + actualTokens,
        reservations: record.reservations.filter((item) => item.id !== reservationId) };
      save();
    },
    snapshot() { refresh(); return Object.freeze(structuredClone(record)); },
  };
}
