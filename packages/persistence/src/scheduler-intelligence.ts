import { createHash } from 'node:crypto';
import type { RecordStore } from './store.js';

const WORKERS = 'scheduler_worker_performance';
const ESTIMATES = 'scheduler_step_estimates';
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

export interface PersistentWorkerPerformance {
  id: string;
  projectId: string;
  workerId: string;
  samples: number;
  successes: number;
  failures: number;
  averageDurationMs: number;
  averageTokens: number;
  reliability: number;
  updatedAt: number;
  revision: number;
}
export interface PersistentStepEstimate {
  id: string;
  projectId: string;
  planId: string;
  stepId: string;
  samples: number;
  estimatedDurationMs: number;
  estimatedTokens: number;
  updatedAt: number;
  revision: number;
}
export interface SchedulerFeedbackInput {
  projectId: string;
  planId: string;
  stepId: string;
  outcome: 'completed' | 'failed';
  actualDurationMs: number;
  actualTokens: number;
  workerId?: string;
  alpha?: number;
}
export interface PersistentSchedulerIntelligenceStore {
  recordFeedback(input: SchedulerFeedbackInput): { worker?: PersistentWorkerPerformance; estimate: PersistentStepEstimate };
  getWorkerPerformance(input: { projectId: string; workerId: string }): PersistentWorkerPerformance | undefined;
  listWorkerPerformance(input: { projectId: string; limit?: number }): readonly PersistentWorkerPerformance[];
  getStepEstimate(input: { projectId: string; planId: string; stepId: string }): PersistentStepEstimate | undefined;
  applyEstimates<T extends { id: string; steps: Array<{ id: string; estimatedDurationMs?: number; estimatedTokens?: number }> }>(plan: T, projectId: string): T;
  pruneExpired(): number;
}
function textValue(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error(field + ' must be a non-blank string up to 200 characters');
  return value.trim();
}
function key(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
function record(value: unknown, kind: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid ' + kind + ' record');
  return value as Record<string, unknown>;
}
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0; }
function validateWorker(value: unknown): PersistentWorkerPerformance {
  const item = record(value, 'worker performance');
  if (typeof item.id !== 'string' || typeof item.projectId !== 'string' || !item.projectId.trim() || item.projectId.length > 200 ||
      typeof item.workerId !== 'string' || !item.workerId.trim() || item.workerId.length > 200 ||
      item.id !== 'worker_' + key(item.projectId, item.workerId) ||
      !Number.isInteger(item.samples) || (item.samples as number) < 1 ||
      !Number.isInteger(item.successes) || (item.successes as number) < 0 ||
      !Number.isInteger(item.failures) || (item.failures as number) < 0 ||
      (item.successes as number) + (item.failures as number) !== item.samples ||
      !finite(item.averageDurationMs) || !finite(item.averageTokens) ||
      typeof item.reliability !== 'number' || !Number.isFinite(item.reliability) || item.reliability < 0 || item.reliability > 1 ||
      Math.abs(item.reliability - (item.successes as number) / (item.samples as number)) > 1e-9 ||
      !finite(item.updatedAt) || !Number.isInteger(item.revision) || (item.revision as number) < 1) throw new Error('Invalid worker performance fields');
  return structuredClone(item) as unknown as PersistentWorkerPerformance;
}
function validateEstimate(value: unknown): PersistentStepEstimate {
  const item = record(value, 'step estimate');
  if (typeof item.id !== 'string' || typeof item.projectId !== 'string' || !item.projectId.trim() || item.projectId.length > 200 ||
      typeof item.planId !== 'string' || !item.planId.trim() || item.planId.length > 200 ||
      typeof item.stepId !== 'string' || !item.stepId.trim() || item.stepId.length > 200 ||
      item.id !== 'estimate_' + key(item.projectId, item.planId, item.stepId) || !Number.isInteger(item.samples) || (item.samples as number) < 1 ||
      !finite(item.estimatedDurationMs) || !finite(item.estimatedTokens) || !finite(item.updatedAt) ||
      !Number.isInteger(item.revision) || (item.revision as number) < 1) {
    throw new Error('Invalid step estimate fields');
  }
  return structuredClone(item) as unknown as PersistentStepEstimate;
}
function updateRecord<T extends { id: string; revision: number }>(
  store: RecordStore,
  collection: string,
  id: string,
  build: (current: T | undefined) => T,
  validate: (value: unknown) => T,
): T {
  // CAS retries prevent independent scheduler instances from silently losing
  // feedback when they update the same worker or step estimate concurrently.
  for (let attempt = 0; attempt < 8; attempt++) {
    const raw = store.get(collection, id);
    const current = raw === undefined ? undefined : validate(raw);
    if (current !== undefined && (!Number.isInteger(current.revision) || current.revision < 1)) {
      throw new Error('Legacy scheduler record requires explicit migration before concurrent updates');
    }
    const next = build(current);
    const expected = current?.revision ?? null;
    const value = { ...next, revision: (expected ?? 0) + 1 };
    if (store.compareAndSwap(collection, id, expected, value)) return value as T;
  }
  throw new Error('Scheduler feedback update remained contended after bounded CAS retries');
}

/** Stores only aggregate metrics and estimates, never prompts, tool arguments, or outputs. */
export function createPersistentSchedulerIntelligenceStore(options: { store: RecordStore; now?: () => number }): PersistentSchedulerIntelligenceStore {
  const now = options.now ?? Date.now;
  const allWorkers = () => options.store.list(WORKERS).map(validateWorker);
  const allEstimates = () => options.store.list(ESTIMATES).map(validateEstimate);
  return {
    recordFeedback(input) {
      const projectId = textValue(input.projectId, 'projectId');
      const planId = textValue(input.planId, 'planId');
      const stepId = textValue(input.stepId, 'stepId');
      if ((input.outcome !== 'completed' && input.outcome !== 'failed') || !finite(input.actualDurationMs) || !finite(input.actualTokens)) {
        throw new Error('feedback requires a valid outcome and non-negative finite measurements');
      }
      const workerId = input.workerId === undefined ? undefined : textValue(input.workerId, 'workerId');
      const alpha = input.alpha ?? 0.3;
      if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) throw new RangeError('alpha must be greater than 0 and at most 1');
      const timestamp = now();
      if (!finite(timestamp)) throw new Error('scheduler intelligence clock must return a non-negative finite timestamp');
      const estimateId = 'estimate_' + key(projectId, planId, stepId);
      const blend = (prior: number | undefined, actual: number) => Math.max(0, Math.round(prior === undefined ? actual : prior * (1 - alpha) + actual * alpha));
      const estimate = updateRecord<PersistentStepEstimate>(options.store, ESTIMATES, estimateId, (oldEstimate) => ({
        id: estimateId, projectId, planId, stepId, samples: (oldEstimate?.samples ?? 0) + 1,
        estimatedDurationMs: blend(oldEstimate?.estimatedDurationMs, input.actualDurationMs),
        estimatedTokens: blend(oldEstimate?.estimatedTokens, input.actualTokens),
        updatedAt: timestamp, revision: oldEstimate?.revision ?? 0,
      }), validateEstimate);
      let worker: PersistentWorkerPerformance | undefined;
      if (workerId) {
        const workerKey = 'worker_' + key(projectId, workerId);
        worker = updateRecord<PersistentWorkerPerformance>(options.store, WORKERS, workerKey, (previous) => {
          const samples = (previous?.samples ?? 0) + 1;
          const successes = (previous?.successes ?? 0) + (input.outcome === 'completed' ? 1 : 0);
          const failures = (previous?.failures ?? 0) + (input.outcome === 'failed' ? 1 : 0);
          return {
            id: workerKey, projectId, workerId, samples, successes, failures,
            averageDurationMs: blend(previous?.averageDurationMs, input.actualDurationMs),
            averageTokens: blend(previous?.averageTokens, input.actualTokens),
            reliability: successes / samples, updatedAt: timestamp, revision: previous?.revision ?? 0,
          };
        }, validateWorker);
      }
      return { ...(worker ? { worker: structuredClone(worker) } : {}), estimate: structuredClone(estimate) };
    },
    getWorkerPerformance(input) {
      const projectId = textValue(input.projectId, 'projectId');
      const workerId = textValue(input.workerId, 'workerId');
      const item = allWorkers().find((entry) => entry.projectId === projectId && entry.workerId === workerId);
      return item ? structuredClone(item) : undefined;
    },
    listWorkerPerformance(input) {
      const projectId = textValue(input.projectId, 'projectId');
      const limit = input.limit ?? 50;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new RangeError('limit must be between 1 and 200');
      return allWorkers().filter((item) => item.projectId === projectId)
        .sort((a, b) => b.reliability - a.reliability || b.samples - a.samples)
        .slice(0, limit).map((item) => structuredClone(item));
    },
    getStepEstimate(input) {
      const projectId = textValue(input.projectId, 'projectId');
      const planId = textValue(input.planId, 'planId');
      const stepId = textValue(input.stepId, 'stepId');
      const item = allEstimates().find((entry) => entry.projectId === projectId && entry.planId === planId && entry.stepId === stepId);
      return item ? structuredClone(item) : undefined;
    },
    applyEstimates(plan, projectIdInput) {
      const projectId = textValue(projectIdInput, 'projectId');
      const estimates = allEstimates().filter((item) => item.projectId === projectId && item.planId === plan.id);
      const byStep = new Map(estimates.map((item) => [item.stepId, item] as const));
      return {
        ...plan,
        steps: plan.steps.map((step) => {
          const estimate = byStep.get(step.id);
          return estimate ? {
            ...step,
            estimatedDurationMs: estimate.estimatedDurationMs,
            estimatedTokens: estimate.estimatedTokens,
          } : { ...step };
        }),
      } as T;
    },
    pruneExpired() {
      const cutoff = now() - MAX_AGE_MS;
      let removed = 0;
      for (const item of [...allWorkers(), ...allEstimates()]) if (item.updatedAt < cutoff) {
        const collection = 'workerId' in item ? WORKERS : ESTIMATES;
        try {
          // Never prune a record that was refreshed by a concurrent scheduler.
          // A busy FileStore lock returns false and can be retried by a later prune pass.
          if (options.store.compareAndDelete(collection, item.id, item.revision)) removed++;
        } catch { /* concurrent deletion or transient storage failure */ }
      }
      return removed;
    },
  };
}
