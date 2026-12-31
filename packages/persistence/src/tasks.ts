import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import type { RecordStore } from './store.js';

export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'interrupted' | 'cancelled';

export interface TaskEvent {
  id: string;
  from: TaskStatus | null;
  to: TaskStatus;
  at: number;
  reason?: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  status: TaskStatus;
  parentTaskId?: string;
  sessionId?: string;
  input?: unknown;
  result?: unknown;
  error?: { code?: string; message: string; retryable?: boolean };
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  revision: number;
  events: TaskEvent[];
  metadata?: Record<string, unknown>;
  executionLease?: { workerId: string; token: string; expiresAt: number };
}

export interface CreateTaskInput {
  id?: string;
  title: string;
  parentTaskId?: string;
  sessionId?: string;
  input?: unknown;
  maxAttempts?: number;
  metadata?: Record<string, unknown>;
}

export interface TransitionTaskInput {
  status: TaskStatus;
  expectedRevision?: number;
  reason?: string;
  result?: unknown;
  error?: { code?: string; message: string; retryable?: boolean };
  workerId?: string;
  leaseToken?: string;
}

export interface TaskStore {
  create(input: CreateTaskInput): TaskRecord;
  get(id: string): TaskRecord | undefined;
  list(options?: { status?: TaskStatus; parentTaskId?: string; sessionId?: string; limit?: number }): readonly TaskRecord[];
  transition(id: string, input: TransitionTaskInput): TaskRecord;
  recoverable(): readonly TaskRecord[];
  recoverOnStartup(): readonly TaskRecord[];
  authorizeRetry(id: string, expectedRevision?: number): TaskRecord;
  children(parentTaskId: string): readonly TaskRecord[];
  tree(id: string): TaskTree;
  startWithExecutionLease(id: string, workerId: string, ttlMs: number, expectedRevision?: number): TaskRecord;
  claimExecutionLease(id: string, workerId: string, ttlMs: number, expectedRevision?: number): TaskRecord;
  renewExecutionLease(id: string, workerId: string, token: string, ttlMs: number, expectedRevision?: number): TaskRecord;
  releaseExecutionLease(id: string, workerId: string, token: string, expectedRevision?: number): TaskRecord;
  reapExpiredExecutionLeases(): readonly TaskRecord[];
}

export interface TaskTree {
  task: TaskRecord;
  children: TaskTree[];
}

export interface TaskStoreOptions {
  store: RecordStore;
  now?: () => number;
  idFactory?: () => string;
}

const COLLECTION = 'agent_tasks';
const MAX_TASK_ID_LENGTH = 256;
const MAX_TASK_TITLE_LENGTH = 500;
const MAX_TASK_EVENTS = 1_000;
const MAX_TASK_REASON_LENGTH = 2_000;
const MAX_TASK_LIST_LIMIT = 1_000;

function validateIdentifier(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_TASK_ID_LENGTH || /[\\/\\x00-\\x1f\\x7f]/.test(value)) {
    fail('INVALID_ID', `${label} must be a safe non-blank identifier of at most ${MAX_TASK_ID_LENGTH} characters`);
  }
}

function readClock(now: () => number, minimum = 0): number {
  const value = now();
  if (!Number.isSafeInteger(value) || value < 0) fail('INVALID_CLOCK', 'Task clock must return a non-negative safe integer');
  return Math.max(value, minimum);
}
const STATUSES = new Set<TaskStatus>(['queued', 'running', 'completed', 'failed', 'interrupted', 'cancelled']);

function fail(code: string, message: string, category: 'validation' | 'not_found' | 'conflict' = 'validation'): never {
  throw new VirError(message, { code, category, retryable: false });
}

function validateTask(value: unknown): TaskRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_TASK', 'Task must be an object');
  const task = value as Record<string, any>;
  if (typeof task.id !== 'string' || !task.id.trim() || task.id.length > MAX_TASK_ID_LENGTH || /[\\/\\x00-\\x1f\\x7f]/.test(task.id) || typeof task.title !== 'string' || !task.title.trim() || task.title.length > MAX_TASK_TITLE_LENGTH) {
    fail('INVALID_TASK', 'Task id and title are required');
  }
  if (!STATUSES.has(task.status)) fail('INVALID_TASK', 'Task status is invalid');
  if (!Number.isInteger(task.attempts) || task.attempts < 0 || !Number.isInteger(task.maxAttempts) || task.maxAttempts < 1) {
    fail('INVALID_TASK', 'Task attempt limits are invalid');
  }
  if (!Number.isInteger(task.revision) || task.revision < 1 ||
      !Number.isSafeInteger(task.createdAt) || task.createdAt < 0 || !Number.isSafeInteger(task.updatedAt) || task.updatedAt < task.createdAt) {
    fail('INVALID_TASK', 'Task revision or timestamps are invalid');
  }
  if (!Array.isArray(task.events) || task.events.length < 1 || task.events.length > MAX_TASK_EVENTS) fail('INVALID_TASK', 'Task events must contain between 1 and 1000 entries');
  if (task.error !== undefined && (!task.error || typeof task.error.message !== 'string')) {
    fail('INVALID_TASK', 'Task error must include a message');
  }
  for (const key of ['parentTaskId', 'sessionId']) {
    if (task[key] !== undefined && (typeof task[key] !== 'string' || !task[key].trim() || task[key].length > MAX_TASK_ID_LENGTH || /[\\/\\x00-\\x1f\\x7f]/.test(task[key]))) {
      fail('INVALID_TASK', `Task ${key} must be a non-blank string`);
    }
  }
  for (const key of ['startedAt', 'finishedAt']) {
    if (task[key] !== undefined && (!Number.isSafeInteger(task[key]) || task[key] < task.createdAt || task[key] > task.updatedAt)) {
      fail('INVALID_TASK', `Task ${key} timestamp is invalid`);
    }
  }
  for (const event of task.events) {
    if (!event || typeof event !== 'object' || typeof event.id !== 'string' || !event.id.trim() || event.id.length > 256 ||
        !STATUSES.has(event.to) || (event.from !== null && !STATUSES.has(event.from)) ||
        !Number.isSafeInteger(event.at) || event.at < task.createdAt || event.at > task.updatedAt ||
        (event.reason !== undefined && (typeof event.reason !== 'string' || event.reason.length > MAX_TASK_REASON_LENGTH))) {
      fail('INVALID_TASK', 'Task lifecycle event is invalid');
    }
  }
  if (task.executionLease !== undefined && (!task.executionLease || typeof task.executionLease.workerId !== 'string' || !task.executionLease.workerId.trim() || typeof task.executionLease.token !== 'string' || !task.executionLease.token.trim() || !Number.isSafeInteger(task.executionLease.expiresAt) || task.executionLease.expiresAt < task.createdAt)) fail('INVALID_TASK', 'Task execution lease is invalid');
  if (task.metadata !== undefined && (!task.metadata || typeof task.metadata !== 'object' || Array.isArray(task.metadata))) {
    fail('INVALID_TASK', 'Task metadata must be an object');
  }
  return structuredClone(task) as TaskRecord;
}

const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  queued: ['running', 'cancelled'],
  running: ['completed', 'failed', 'interrupted', 'cancelled'],
  interrupted: ['queued', 'cancelled'],
  failed: ['queued', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function createTaskStore(options: TaskStoreOptions): TaskStore {
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? (() => `task_${randomUUID()}`);

  function read(id: string): TaskRecord {
    validateIdentifier(id, 'Task id');
    const value = options.store.get(COLLECTION, id);
    if (value === undefined) fail('TASK_NOT_FOUND', `Task not found: ${id}`, 'not_found');
    return validateTask(value);
  }

  function save(next: TaskRecord, expectedRevision: number): TaskRecord {
    const current = options.store.get(COLLECTION, next.id) as TaskRecord | undefined;
    if (!current || current.revision !== expectedRevision) {
      fail('TASK_CONFLICT', 'Task changed since it was read; reload before updating', 'conflict');
    }
    const saved = validateTask({ ...next, revision: expectedRevision + 1, updatedAt: readClock(now, current.updatedAt) });
    if (!options.store.compareAndSwap(COLLECTION, saved.id, expectedRevision, saved)) fail('TASK_CONFLICT', 'Task changed during update; reload before retrying', 'conflict');
    return structuredClone(saved);
  }

  function assertRunningAncestors(task: TaskRecord): void {
    const visited = new Set<string>([task.id]);
    let parentTaskId = task.parentTaskId;
    while (parentTaskId) {
      if (visited.has(parentTaskId)) fail('TASK_HIERARCHY_CYCLE', 'Task hierarchy contains a cycle', 'conflict');
      visited.add(parentTaskId);
      const parentValue = options.store.get(COLLECTION, parentTaskId);
      if (parentValue === undefined) fail('TASK_PARENT_NOT_FOUND', 'Child task parent no longer exists', 'not_found');
      const parent = validateTask(parentValue);
      if (parent.status !== 'running') {
        fail('TASK_PARENT_NOT_RUNNING', 'Child execution requires every ancestor orchestration to remain running', 'conflict');
      }
      parentTaskId = parent.parentTaskId;
    }
  }

  return {
    create(input) {
      if (!input || typeof input !== 'object' || typeof input.title !== 'string' || !input.title.trim()) {
        fail('INVALID_TASK', 'Task title is required');
      }
      const id = input.id ?? idFactory();
      validateIdentifier(id, 'Task id');
      if (input.title.length > MAX_TASK_TITLE_LENGTH) fail('INVALID_TASK', `Task title must be at most ${MAX_TASK_TITLE_LENGTH} characters`);
      if (options.store.get(COLLECTION, id) !== undefined) fail('TASK_CONFLICT', `Task already exists: ${id}`, 'conflict');
      if (input.parentTaskId !== undefined) {
        validateIdentifier(input.parentTaskId, 'Parent task id');
        if (input.parentTaskId === id) fail('TASK_HIERARCHY_CYCLE', 'A task cannot be its own parent');
        const parentValue = options.store.get(COLLECTION, input.parentTaskId);
        if (parentValue === undefined) fail('TASK_PARENT_NOT_FOUND', `Parent task not found: ${input.parentTaskId}`, 'not_found');
        const parent = validateTask(parentValue);
        if (['completed', 'failed', 'cancelled'].includes(parent.status)) fail('TASK_PARENT_TERMINAL', 'Cannot add a child to a terminal parent task', 'conflict');
      }
      const timestamp = readClock(now);
      const maxAttempts = input.maxAttempts ?? 2;
      if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) fail('INVALID_ATTEMPTS', 'maxAttempts must be an integer from 1 to 100');
      const task = validateTask({
        id, title: input.title.trim(), status: 'queued', parentTaskId: input.parentTaskId,
        sessionId: input.sessionId, input: input.input, attempts: 0, maxAttempts,
        createdAt: timestamp, updatedAt: timestamp, revision: 1,
        events: [{ id: randomUUID(), from: null, to: 'queued', at: timestamp }],
        metadata: input.metadata,
      });
      options.store.put(COLLECTION, id, task);
      return structuredClone(task);
    },
    get(id) {
      validateIdentifier(id, 'Task id');
      const value = options.store.get(COLLECTION, id);
      return value === undefined ? undefined : validateTask(value);
    },
    list(listOptions = {}) {
      const limit = listOptions.limit ?? 100;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TASK_LIST_LIMIT) fail('INVALID_LIMIT', `Task list limit must be between 1 and ${MAX_TASK_LIST_LIMIT}`);
      return options.store.list(COLLECTION).map(validateTask)
        .filter((task) => !listOptions.status || task.status === listOptions.status)
        .filter((task) => !listOptions.parentTaskId || task.parentTaskId === listOptions.parentTaskId)
        .filter((task) => !listOptions.sessionId || task.sessionId === listOptions.sessionId)
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    },
    children(parentTaskId) {
      validateIdentifier(parentTaskId, 'Parent task id');
      if (options.store.get(COLLECTION, parentTaskId) === undefined) fail('TASK_NOT_FOUND', `Task not found: ${parentTaskId}`, 'not_found');
      return options.store.list(COLLECTION).map(validateTask)
        .filter((task) => task.parentTaskId === parentTaskId)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    tree(id) {
      const build = (taskId: string, ancestors: Set<string>): TaskTree => {
        if (ancestors.has(taskId)) fail('TASK_HIERARCHY_CYCLE', 'Task hierarchy contains a cycle', 'conflict');
        const value = options.store.get(COLLECTION, taskId);
        if (value === undefined) fail('TASK_NOT_FOUND', `Task not found: ${taskId}`, 'not_found');
        const task = validateTask(value);
        const next = new Set(ancestors);
        next.add(taskId);
        const children = options.store.list(COLLECTION).map(validateTask)
          .filter((candidate) => candidate.parentTaskId === taskId)
          .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
          .map((child) => build(child.id, next));
        return { task, children };
      };
      return build(id, new Set());
    },
    transition(id, input) {
      if (!input || !STATUSES.has(input.status)) fail('INVALID_TRANSITION', 'A valid target status is required');
      const current = read(id);
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
        fail('TASK_CONFLICT', 'Task revision does not match', 'conflict');
      }
      if (['running', 'completed', 'failed', 'interrupted'].includes(input.status)) {
        assertRunningAncestors(current);
      }
      if (!TRANSITIONS[current.status].includes(input.status)) {
        fail('INVALID_TRANSITION', `Task cannot transition from ${current.status} to ${input.status}`, 'conflict');
      }
      if (input.status === 'queued' && current.status === 'interrupted' && input.reason !== 'retry explicitly authorized after interruption review') {
        fail('TASK_RETRY_NOT_ALLOWED', 'Interrupted tasks must be requeued through explicit retry authorization', 'conflict');
      }
      if (input.status === 'queued' && current.status === 'failed' && input.reason !== 'retry explicitly authorized after failure review') {
        fail('TASK_RETRY_NOT_ALLOWED', 'Failed tasks must be requeued through explicit retry authorization', 'conflict');
      }
      if (current.status === 'running' && current.executionLease) {
        const lease = current.executionLease;
        if (lease.expiresAt <= readClock(now) || input.workerId !== lease.workerId || input.leaseToken !== lease.token) {
          fail('TASK_LEASE_LOST', 'A valid worker lease is required for every worker-owned terminal transition', 'conflict');
        }
      }
      if (input.status === 'running' && current.attempts >= current.maxAttempts) {
        fail('ATTEMPTS_EXHAUSTED', 'Task has reached its maximum attempt count', 'conflict');
      }
      if (input.status === 'completed' && input.result === undefined) fail('INVALID_TASK_RESULT', 'Completed tasks require a result');
      if (input.status === 'completed') {
        const children = options.store.list(COLLECTION).map(validateTask)
          .filter((task) => task.parentTaskId === id);
        if (children.some((task) => task.status !== 'completed')) {
          fail('TASK_CHILDREN_INCOMPLETE', 'Cannot complete a parent task until every child has completed successfully', 'conflict');
        }
      }
      if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > MAX_TASK_REASON_LENGTH)) fail('INVALID_TASK_REASON', `Task reason must be at most ${MAX_TASK_REASON_LENGTH} characters`);
      if (current.events.length >= MAX_TASK_EVENTS) fail('TASK_EVENT_LIMIT_REACHED', 'Task lifecycle history is full; export the task and start a new task rather than losing audit history', 'conflict');
      if (input.status === 'failed' && (!input.error || typeof input.error.message !== 'string' || !input.error.message.trim() || input.error.message.length > MAX_TASK_REASON_LENGTH)) {
        fail('INVALID_TASK_ERROR', 'Failed tasks require an error message');
      }
      const timestamp = readClock(now, current.updatedAt);
      const next: TaskRecord = {
        ...current,
        status: input.status,
        ...(input.status !== 'running' ? { executionLease: undefined } : {}),
        attempts: current.attempts + (input.status === 'running' ? 1 : 0),
        ...(input.status === 'queued' ? { finishedAt: undefined } : {}),
        ...(input.status === 'running' ? { startedAt: timestamp, finishedAt: undefined, error: undefined } : {}),
        ...(input.status === 'completed' ? { result: structuredClone(input.result), finishedAt: timestamp, error: undefined } : {}),
        ...(input.status === 'failed' ? { error: structuredClone(input.error), finishedAt: timestamp } : {}),
        ...(input.status === 'interrupted' || input.status === 'cancelled' ? { finishedAt: timestamp } : {}),
        events: [...current.events, {
          id: randomUUID(), from: current.status, to: input.status, at: timestamp,
          ...(input.reason ? { reason: input.reason } : {}),
        }],
      };
      return save(next, current.revision);
    },
    recoverable() {
      return options.store.list(COLLECTION).map(validateTask)
        .filter((task) => task.status === 'queued' || task.status === 'interrupted' || task.status === 'failed')
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    recoverOnStartup() {
      // A second process may start while another worker still owns a live lease.
      // Only expired leases and legacy unleased running tasks are recoverable here.
      const interrupted: TaskRecord[] = [...this.reapExpiredExecutionLeases()];
      const running = options.store.list(COLLECTION).map(validateTask)
        .filter((task) => task.status === 'running' && !task.executionLease);
      // Recover descendants before ancestors: child transitions require every
      // parent to remain running, so parent-first recovery can strand children.
      const depthOf = (task: TaskRecord): number => {
        let depth = 0;
        let parentId = task.parentTaskId;
        const seen = new Set([task.id]);
        while (parentId) {
          if (seen.has(parentId)) fail('TASK_HIERARCHY_CYCLE', 'Task hierarchy contains a cycle', 'conflict');
          seen.add(parentId);
          const parent = read(parentId);
          depth++;
          parentId = parent.parentTaskId;
        }
        return depth;
      };
      running.sort((a, b) => depthOf(b) - depthOf(a) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
      for (const task of running) {
        const latest = read(task.id);
        if (latest.status !== 'running' || latest.executionLease) continue;
        interrupted.push(this.transition(task.id, {
          status: 'interrupted',
          expectedRevision: latest.revision,
          reason: 'process restarted while an unleased task was running; outcome requires reconciliation',
        }));
      }
      return interrupted;
    },
    startWithExecutionLease(id, workerId, ttlMs, expectedRevision) {
      if (typeof workerId !== 'string' || !workerId.trim()) fail('INVALID_WORKER', 'Worker id must be non-blank');
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 24 * 60 * 60 * 1000) fail('INVALID_LEASE_TTL', 'Lease TTL must be between 1 second and 24 hours');
      const task = read(id);
      if (task.status !== 'queued') fail('LEASE_TASK_NOT_QUEUED', 'Only queued tasks can be atomically started with a lease', 'conflict');
      if (expectedRevision !== undefined && expectedRevision !== task.revision) fail('TASK_CONFLICT', 'Task revision does not match', 'conflict');
      if (task.attempts >= task.maxAttempts) fail('ATTEMPTS_EXHAUSTED', 'Task has reached its maximum attempt count', 'conflict');
      assertRunningAncestors(task);
      const timestamp = readClock(now, task.updatedAt);
      return save({
        ...task,
        status: 'running',
        attempts: task.attempts + 1,
        startedAt: timestamp,
        finishedAt: undefined,
        error: undefined,
        executionLease: { workerId: workerId.trim(), token: randomUUID(), expiresAt: timestamp + ttlMs },
        events: [...task.events, { id: randomUUID(), from: 'queued', to: 'running', at: timestamp, reason: 'atomically claimed by leased worker' }],
      }, task.revision);
    },
    claimExecutionLease(id, workerId, ttlMs, expectedRevision) {
      if (typeof workerId !== 'string' || !workerId.trim()) fail('INVALID_WORKER', 'Worker id must be non-blank');
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 24 * 60 * 60 * 1000) fail('INVALID_LEASE_TTL', 'Lease TTL must be between 1 second and 24 hours');
      const task = read(id);
      if (task.status !== 'running') fail('LEASE_TASK_NOT_RUNNING', 'Only running tasks can be leased', 'conflict');
      assertRunningAncestors(task);
      if (expectedRevision !== undefined && expectedRevision !== task.revision) fail('TASK_CONFLICT', 'Task revision does not match', 'conflict');
      if (task.executionLease) {
        if (task.executionLease.expiresAt > readClock(now)) fail('TASK_LEASE_HELD', 'Task already has an active execution lease', 'conflict');
        fail('TASK_LEASE_EXPIRED_REQUIRES_REVIEW', 'Expired worker leases must be reaped and explicitly reviewed before reassignment', 'conflict');
      }
      const timestamp = readClock(now, task.updatedAt);
      return save({ ...task, executionLease: { workerId: workerId.trim(), token: randomUUID(), expiresAt: timestamp + ttlMs } }, task.revision);
    },
    renewExecutionLease(id, workerId, token, ttlMs, expectedRevision) {
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 24 * 60 * 60 * 1000) fail('INVALID_LEASE_TTL', 'Lease TTL must be between 1 second and 24 hours');
      const task = read(id);
      const lease = task.executionLease;
      if (task.status !== 'running' || !lease || lease.workerId !== workerId || lease.token !== token || lease.expiresAt <= readClock(now)) fail('TASK_LEASE_LOST', 'Worker no longer owns an active execution lease', 'conflict');
      assertRunningAncestors(task);
      if (expectedRevision !== undefined && expectedRevision !== task.revision) fail('TASK_CONFLICT', 'Task revision does not match', 'conflict');
      return save({ ...task, executionLease: { ...lease, expiresAt: readClock(now, task.updatedAt) + ttlMs } }, task.revision);
    },
    releaseExecutionLease(id, workerId, token, expectedRevision) {
      const task = read(id);
      const lease = task.executionLease;
      if (task.status !== 'running' || !lease || lease.workerId !== workerId || lease.token !== token || lease.expiresAt <= now()) fail('TASK_LEASE_LOST', 'Worker does not own an active execution lease', 'conflict');
      if (expectedRevision !== undefined && expectedRevision !== task.revision) fail('TASK_CONFLICT', 'Task revision does not match', 'conflict');
      try {
        assertRunningAncestors(task);
      } catch (error) {
        // If an ancestor stopped while this worker was shutting down, releasing
        // ownership must also make the child recoverable instead of leaving an
        // unleased task stuck in running until another process restart.
        if (!(error instanceof VirError) || error.code !== 'TASK_PARENT_NOT_RUNNING') throw error;
        const timestamp = readClock(now, task.updatedAt);
        return save({
          ...task,
          status: 'interrupted',
          executionLease: undefined,
          finishedAt: timestamp,
          events: [...task.events, {
            id: randomUUID(), from: 'running', to: 'interrupted', at: timestamp,
            reason: 'ancestor orchestration stopped before worker lease release; task requires reviewed recovery',
          }],
        }, task.revision);
      }
      const released = save({ ...task, executionLease: undefined }, task.revision);
      // The ancestor can stop after the pre-release check but before this
      // child's CAS write. Re-read the full chain after releasing ownership
      // and reconcile the child if that interleaving occurred.
      try {
        assertRunningAncestors(released);
      } catch (error) {
        if (!(error instanceof VirError) || error.code !== 'TASK_PARENT_NOT_RUNNING') throw error;
        const latest = read(id);
        if (latest.status !== 'running' || latest.executionLease) return latest;
        const timestamp = readClock(now, task.updatedAt);
        return save({
          ...latest,
          status: 'interrupted',
          executionLease: undefined,
          finishedAt: timestamp,
          events: [...latest.events, {
            id: randomUUID(), from: 'running', to: 'interrupted', at: timestamp,
            reason: 'ancestor orchestration stopped during worker lease release; task requires reviewed recovery',
          }],
        }, latest.revision);
      }
      return released;
    },
    reapExpiredExecutionLeases() {
      const expired: TaskRecord[] = [];
      for (const task of options.store.list(COLLECTION).map(validateTask)) {
        const timestamp = readClock(now, task.updatedAt);
        if (task.status !== 'running' || !task.executionLease || task.executionLease.expiresAt > timestamp) continue;
        const next: TaskRecord = {
          ...task,
          status: 'interrupted',
          executionLease: undefined,
          finishedAt: timestamp,
          events: [...task.events, { id: randomUUID(), from: 'running', to: 'interrupted', at: timestamp, reason: 'worker execution lease expired; task requires reviewed recovery' }],
        };
        try { expired.push(save(next, task.revision)); } catch (error) {
          if (error instanceof VirError && error.code === 'TASK_CONFLICT') continue;
          throw error;
        }
      }
      return Object.freeze(expired);
    },
    authorizeRetry(id, expectedRevision) {
      const task = read(id);
      if (task.status !== 'interrupted' && task.status !== 'failed') {
        fail('TASK_RETRY_NOT_ALLOWED', 'Only failed or interrupted tasks can be explicitly authorized for retry', 'conflict');
      }
      if (task.attempts >= task.maxAttempts) {
        fail('ATTEMPTS_EXHAUSTED', 'Task has reached its maximum attempt count and cannot be requeued', 'conflict');
      }
      return this.transition(id, {
        status: 'queued',
        expectedRevision: expectedRevision ?? task.revision,
        reason: task.status === 'interrupted'
          ? 'retry explicitly authorized after interruption review'
          : 'retry explicitly authorized after failure review',
      });
    },
  };
}
