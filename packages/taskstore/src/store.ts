import { VirError, generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import { assertTransition, type TaskState } from './state.js';

export interface TaskProgressEntry {
  at: number;
  message: string;
}

export interface TaskRecord {
  id: string;
  /** Monotonic persistence revision used to reject stale concurrent updates. */
  revision?: number;
  assignmentId: string;
  parentTaskId?: string;
  dependsOnTaskIds?: string[];
  department: string;
  capability: string;
  state: TaskState;
  correlationId: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  progress: TaskProgressEntry[];
  result?: unknown;
  error?: unknown;
  rollbackSnapshotPath?: string;
  rollbackSnapshot?: string;
  snapshotPath?: string;
  rollbackSnapshotId?: string;
  snapshotId?: string;
  rollbackId?: string;
  rollbackAvailable?: boolean;
  rollbackAvailablePath?: string;
  projectRoot?: string;
  cwd?: string;
  verification?: unknown;
  verificationReport?: unknown;
  verificationStatus?: string;
  checks?: unknown;
  plan?: unknown;
  planStatus?: string;
  completedSteps?: unknown;
  filesChanged?: unknown;
  pendingApprovals?: unknown;
  lastError?: unknown;
  goal?: string;
  resumeState?: unknown;
  resumable?: boolean;
}

export interface CreateTaskInput {
  assignmentId: string;
  parentTaskId?: string;
  dependsOnTaskIds?: string[];
  department: string;
  capability: string;
  correlationId: string;
}

export interface TaskStore {
  create(input: CreateTaskInput): TaskRecord;
  get(id: string): TaskRecord | undefined;
  list(filter?: { state?: TaskState; department?: string; correlationId?: string }): readonly TaskRecord[];
  setState(id: string, next: TaskState): TaskRecord;
  reopen(id: string): TaskRecord;
  recordProgress(id: string, message: string): TaskRecord;
  setResult(id: string, result: unknown): TaskRecord;
  setError(id: string, error: unknown): TaskRecord;
  setRollbackSnapshot(id: string, snapshotPath: string, projectRoot?: string): TaskRecord;
  setVerification(id: string, report: unknown): TaskRecord;
  setPlan(id: string, plan: unknown): TaskRecord;
  setResumeState(id: string, state: unknown): TaskRecord;
  setProjectRoot(id: string, projectRoot: string): TaskRecord;
  setCwd(id: string, cwd: string): TaskRecord;
  setSnapshotPath(id: string, snapshotPath: string): TaskRecord;
  setRollbackSnapshotPath(id: string, snapshotPath: string): TaskRecord;
  authorizeRecoveryRetry(id: string): TaskRecord;
  recoverOnStartup(): string[];
}

export function createTaskStore(options: { store: RecordStore; clock?: () => number }): TaskStore {
  const store = options.store;
  const clock = options.clock ?? (() => Date.now());
  const collection = 'tasks';
  const maxProgressEntries = 10_000;
  const maxProgressMessageLength = 8_192;
  const maxProgressTotalCharacters = 1_048_576;
  const maxTaskIdLength = 256;
  const maxMetadataLength = 512;

  function hasControlCharacters(value: string): boolean {
    return [...value].some((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127;
    });
  }

  function hasUnsafeIdentifierCharacters(value: string): boolean {
    return value.includes('/') || value.includes(String.fromCharCode(92)) || hasControlCharacters(value);
  }

  function validateIdentifier(value: unknown, field: string): asserts value is string {
    if (typeof value !== 'string' || !value.trim() || value.length > maxTaskIdLength || hasUnsafeIdentifierCharacters(value)) {
      throw new VirError(`Task ${field} must be a safe non-blank identifier of at most ${maxTaskIdLength} characters`, {
        code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false, details: { field },
      });
    }
  }

  function readClock(minimum = 0): number {
    const value = clock();
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new VirError('Task clock must return a non-negative safe integer', {
        code: 'TASK_CLOCK_INVALID', category: 'storage', retryable: false,
      });
    }
    return Math.max(value, minimum);
  }

  function nextTimestamp(previous: number): number { return readClock(previous); }

  function clone<T>(v: T): T {
    return structuredClone(v);
  }

  function isProgressHistoryValid(progress: unknown): progress is TaskProgressEntry[] {
    return Array.isArray(progress) && progress.every((entry) =>
      entry !== null &&
      typeof entry === 'object' &&
      Number.isSafeInteger(entry.at) && entry.at >= 0 &&
      typeof entry.message === 'string' &&
      entry.message.length <= maxProgressMessageLength);
  }

  function cloneStoredTask(raw: unknown, taskId: string): TaskRecord {
    let record: TaskRecord;
    try {
      record = clone(raw as TaskRecord);
    } catch (cause) {
      throw new VirError('Stored task record cannot be safely read because its data is not cloneable', {
        code: 'TASK_RECORD_NOT_CLONEABLE',
        category: 'storage',
        retryable: false,
        details: { taskId },
        cause,
      });
    }
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || record.id.length === 0 || record.id !== taskId ||
        !['queued', 'ready', 'running', 'blocked', 'completed', 'failed', 'cancelled'].includes(record.state)) {
      throw new VirError('Stored task record has an invalid identity or state shape', {
        code: 'TASK_RECORD_INVALID',
        category: 'storage',
        retryable: false,
        details: { taskId },
      });
    }
    if (record.revision !== undefined &&
        (!Number.isSafeInteger(record.revision) || record.revision < 1)) {
      throw new VirError('Stored task revision metadata is invalid', {
        code: 'TASK_REVISION_METADATA_INVALID',
        category: 'storage',
        retryable: false,
        details: { taskId },
      });
    }
    if (!Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
        !Number.isSafeInteger(record.updatedAt) || record.updatedAt < record.createdAt ||
        !Number.isSafeInteger(record.attempts) || record.attempts < 0) {
      throw new VirError('Stored task timestamps or attempt metadata are invalid', {
        code: 'TASK_RECORD_INVALID', category: 'storage', retryable: false, details: { taskId },
      });
    }
    if (!isProgressHistoryValid(record.progress) || record.progress.length > maxProgressEntries ||
        record.progress.some((entry) => entry.at < record.createdAt || entry.at > record.updatedAt) ||
        record.progress.reduce((total, entry) => total + entry.message.length, 0) > maxProgressTotalCharacters) {
      throw new VirError('Stored task progress history is malformed or exceeds configured limits', {
        code: 'TASK_PROGRESS_HISTORY_INVALID', category: 'storage', retryable: false, details: { taskId },
      });
    }
    for (const field of ['assignmentId', 'department', 'capability', 'correlationId'] as const) {
      const value = record[field];
      if (typeof value !== 'string' || !value.trim() || value.length > maxMetadataLength || hasControlCharacters(value)) {
        throw new VirError('Stored task contains invalid required metadata', {
          code: 'TASK_RECORD_INVALID', category: 'storage', retryable: false, details: { taskId, field },
        });
      }
    }
    if (record.parentTaskId !== undefined && (typeof record.parentTaskId !== 'string' || !record.parentTaskId.trim() || record.parentTaskId.length > maxTaskIdLength || hasUnsafeIdentifierCharacters(record.parentTaskId))) {
      throw new VirError('Stored task parent identifier is invalid', {
        code: 'TASK_RECORD_INVALID', category: 'storage', retryable: false, details: { taskId },
      });
    }
    if (record.dependsOnTaskIds !== undefined && (!Array.isArray(record.dependsOnTaskIds) || record.dependsOnTaskIds.length > 256 ||
        record.dependsOnTaskIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > maxTaskIdLength || hasUnsafeIdentifierCharacters(id)) ||
        new Set(record.dependsOnTaskIds).size !== record.dependsOnTaskIds.length)) {
      throw new VirError('Stored task dependency metadata is invalid', {
        code: 'TASK_DEPENDENCY_METADATA_INVALID', category: 'storage', retryable: false, details: { taskId },
      });
    }
    return record;
  }

  function load(id: string): TaskRecord {
    validateIdentifier(id, 'id');
    const raw = store.get(collection, id);
    if (raw === undefined) {
      throw new VirError(`Task not found: ${id}`, { code: 'NOT_FOUND', category: 'not_found' as never, retryable: false });
    }
    return cloneStoredTask(raw, id);
  }

  function persist(rec: TaskRecord): void {
    const storedRevision = rec.revision;
    if (storedRevision !== undefined &&
        (!Number.isSafeInteger(storedRevision) || (storedRevision as number) < 1)) {
      throw new VirError('Stored task revision metadata is invalid; refusing an unsafe update', {
        code: 'TASK_REVISION_METADATA_INVALID',
        category: 'storage',
        retryable: false,
        details: { taskId: rec.id },
      });
    }
    const expectedRevision = storedRevision === undefined ? 0 : storedRevision as number;
    if (expectedRevision >= Number.MAX_SAFE_INTEGER) {
      throw new VirError('Task revision counter is exhausted; refusing an unsafe update', {
        code: 'TASK_REVISION_EXHAUSTED',
        category: 'storage',
        retryable: false,
        details: { taskId: rec.id },
      });
    }
    const next = { ...rec, revision: expectedRevision + 1 };
    if (!store.compareAndSwap(collection, rec.id, expectedRevision, next)) {
      throw new VirError('Task changed concurrently; reload the latest task state before retrying this update', {
        code: 'TASK_REVISION_CONFLICT',
        category: 'conflict',
        retryable: true,
        details: { taskId: rec.id, expectedRevision },
      });
    }
    rec.revision = next.revision;
  }

  function persistNew(rec: TaskRecord): void {
    const next = { ...rec, revision: 1 };
    if (!store.compareAndSwap(collection, rec.id, null, next)) {
      throw new VirError('Task identifier was already created by another writer', {
        code: 'TASK_CREATE_CONFLICT',
        category: 'conflict',
        retryable: true,
        details: { taskId: rec.id },
      });
    }
    rec.revision = 1;
  }

  function assertRunningAncestors(task: TaskRecord): void {
    const visited = new Set<string>([task.id]);
    let parentTaskId = task.parentTaskId;
    let depth = 0;
    while (parentTaskId) {
      if (depth >= 256) {
        throw new VirError('Task hierarchy exceeds the supported nesting depth during execution', {
          code: 'TASK_HIERARCHY_TOO_DEEP', category: 'validation', retryable: false,
          details: { maxDepth: 256 },
        });
      }
      if (visited.has(parentTaskId)) {
        throw new VirError('Task hierarchy contains a cycle', {
          code: 'TASK_HIERARCHY_CYCLE', category: 'validation', retryable: false,
        });
      }
      visited.add(parentTaskId);
      const rawParent = store.get(collection, parentTaskId);
      const parent = rawParent === undefined ? undefined : cloneStoredTask(rawParent, parentTaskId);
      if (!parent) {
        throw new VirError(`Task parent not found: ${parentTaskId}`, {
          code: 'TASK_PARENT_NOT_FOUND', category: 'not_found' as never, retryable: false,
        });
      }
      if (parent.state !== 'running') {
        throw new VirError('Child work requires every ancestor task to remain running', {
          code: 'TASK_PARENT_NOT_RUNNING', category: 'validation', retryable: false,
        });
      }
      parentTaskId = parent.parentTaskId;
      depth += 1;
    }
  }

  function assertParentChainValid(parentTaskId?: string): void {
    const visited = new Set<string>();
    let currentId = parentTaskId;
    let depth = 0;
    while (currentId) {
      if (visited.has(currentId)) {
        throw new VirError('Task hierarchy contains a cycle', {
          code: 'TASK_HIERARCHY_CYCLE', category: 'validation', retryable: false,
        });
      }
      if (depth >= 256) {
        throw new VirError('Task hierarchy exceeds the supported nesting depth', {
          code: 'TASK_HIERARCHY_TOO_DEEP', category: 'validation', retryable: false,
          details: { maxDepth: 256 },
        });
      }
      visited.add(currentId);
      const rawParent = store.get(collection, currentId);
      const parent = rawParent === undefined ? undefined : cloneStoredTask(rawParent, currentId);
      if (!parent) {
        throw new VirError(`Task parent not found: ${currentId}`, {
          code: 'TASK_PARENT_NOT_FOUND', category: 'not_found' as never, retryable: false,
        });
      }
      if (['completed', 'failed', 'cancelled'].includes(parent.state)) {
        throw new VirError('Cannot attach a child beneath a terminal ancestor task', {
          code: 'TASK_PARENT_TERMINAL', category: 'validation', retryable: false,
          details: { ancestorTaskId: currentId, directParentTaskId: parentTaskId },
        });
      }
      currentId = parent.parentTaskId;
      depth += 1;
    }
  }

  function assertDependencyGraphsValid(dependencyIds: string[]): void {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const maxVisitedTasks = 4096;
    function visit(taskId: string, depth: number): void {
      if (visiting.has(taskId)) {
        throw new VirError('Task dependency graph contains a cycle', {
          code: 'TASK_DEPENDENCY_CYCLE', category: 'validation', retryable: false,
        });
      }
      if (visited.has(taskId)) return;
      if (visited.size + visiting.size >= maxVisitedTasks) {
        throw new VirError('Task dependency graph exceeds the supported size', {
          code: 'TASK_DEPENDENCY_GRAPH_TOO_LARGE', category: 'validation', retryable: false,
          details: { maxTasks: maxVisitedTasks },
        });
      }
      if (depth > 256) {
        throw new VirError('Task dependency graph exceeds the supported nesting depth', {
          code: 'TASK_DEPENDENCY_GRAPH_TOO_DEEP', category: 'validation', retryable: false,
          details: { maxDepth: 256 },
        });
      }
      const rawTask = store.get(collection, taskId);
      const task = rawTask === undefined ? undefined : cloneStoredTask(rawTask, taskId);
      if (!task) {
        throw new VirError(`Task dependency not found: ${taskId}`, {
          code: 'TASK_DEPENDENCY_NOT_FOUND', category: 'validation', retryable: false,
        });
      }
      const prerequisites = task.dependsOnTaskIds ?? [];
      if (!Array.isArray(prerequisites) || prerequisites.length > 256 ||
          prerequisites.some((id) => typeof id !== 'string' || id.trim().length === 0)) {
        throw new VirError('Existing task contains invalid dependency metadata', {
          code: 'TASK_DEPENDENCY_METADATA_INVALID', category: 'validation', retryable: false,
          details: { taskId, maxDependencies: 256 },
        });
      }
      visiting.add(taskId);
      for (const prerequisiteId of prerequisites) visit(prerequisiteId, depth + 1);
      visiting.delete(taskId);
      visited.add(taskId);
    }
    for (const dependencyId of dependencyIds) visit(dependencyId, 1);
  }

  return {
    create(input) {
      const now = readClock();
      const parentTaskId = input.parentTaskId;
      const requiredFields: Array<[string, unknown]> = [
        ['assignmentId', input.assignmentId],
        ['department', input.department],
        ['capability', input.capability],
        ['correlationId', input.correlationId],
      ];
      for (const [field, value] of requiredFields) {
        if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxMetadataLength || hasControlCharacters(value)) {
          throw new VirError(`Task ${field} must be a non-empty string`, {
            code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false,
            details: { field },
          });
        }
      }
      if (parentTaskId !== undefined) validateIdentifier(parentTaskId, 'parentTaskId');
        throw new VirError('Task parent ID must be a non-empty string', {
          code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false,
          details: { field: 'parentTaskId' },
        });
      }
      if (input.dependsOnTaskIds !== undefined && !Array.isArray(input.dependsOnTaskIds)) {
        throw new VirError('Task dependency IDs must be an array', {
          code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false,
          details: { field: 'dependsOnTaskIds' },
        });
      }
      const suppliedDependencies = input.dependsOnTaskIds ?? [];
      if (suppliedDependencies.length > 256) {
        throw new VirError('Task has too many direct dependencies', {
          code: 'TASK_TOO_MANY_DEPENDENCIES', category: 'validation', retryable: false,
          details: { maxDependencies: 256, supplied: suppliedDependencies.length },
        });
      }
      if (suppliedDependencies.some((id) => typeof id !== 'string' || !id.trim() || id.length > maxTaskIdLength || hasUnsafeIdentifierCharacters(id))) {
        throw new VirError('Every task dependency ID must be a non-empty string', {
          code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false,
          details: { field: 'dependsOnTaskIds' },
        });
      }
      const dependsOnTaskIds = [...new Set(suppliedDependencies)];
      if (dependsOnTaskIds.length !== suppliedDependencies.length) throw new VirError('Task dependency IDs must be unique', { code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false });
      if (dependsOnTaskIds.includes(parentTaskId ?? '')) {
        throw new VirError('A task cannot depend on its parent task', { code: 'TASK_DEPENDENCY_CYCLE', category: 'validation', retryable: false });
      }
      assertParentChainValid(parentTaskId);
      assertDependencyGraphsValid(dependsOnTaskIds);
      const rec: TaskRecord = {
        id: generateId('task'),
        assignmentId: input.assignmentId,
        ...(parentTaskId ? { parentTaskId } : {}),
        ...(dependsOnTaskIds.length ? { dependsOnTaskIds } : {}),
        department: input.department,
        capability: input.capability,
        state: 'queued',
        correlationId: input.correlationId,
        createdAt: now,
        updatedAt: now,
        attempts: 0,
        progress: [],
      };
      persistNew(rec);
      return clone(rec);
    },
    get(id) {
      validateIdentifier(id, 'id');
      const raw = store.get(collection, id);
      if (raw === undefined) return undefined;
      return cloneStoredTask(raw, id);
    },
    list(filter) {
      if (filter?.state !== undefined && !['queued', 'ready', 'running', 'blocked', 'completed', 'failed', 'cancelled'].includes(filter.state)) {
        throw new VirError('Task list state filter is invalid', { code: 'TASK_INVALID_INPUT', category: 'validation', retryable: false });
      }
      const all = store.list(collection).map((r) => {
        let taskId = '<unknown>';
        try {
          const candidate = (r as { id?: unknown } | null)?.id;
          if (typeof candidate === 'string' && candidate.length > 0) taskId = candidate;
        } catch {
          // The typed clone error below still provides a safe, non-sensitive fallback ID.
        }
        return cloneStoredTask(r, taskId);
      });
      return all.filter((r) => {
        if (filter?.state && r.state !== filter.state) return false;
        if (filter?.department && r.department !== filter.department) return false;
        if (filter?.correlationId && r.correlationId !== filter.correlationId) return false;
        return true;
      });
    },
    setState(id, next) {
      validateIdentifier(id, 'id');
      const rec = load(id);
      if (next === 'running' || next === 'completed') assertRunningAncestors(rec);
      if (next === 'running') {
        const dependencyIds = rec.dependsOnTaskIds ?? [];
        if (!Array.isArray(dependencyIds) || dependencyIds.length > 256 ||
            dependencyIds.some((dependencyId) => typeof dependencyId !== 'string' || dependencyId.trim().length === 0)) {
          throw new VirError('Task contains invalid dependency metadata and cannot start', {
            code: 'TASK_DEPENDENCY_METADATA_INVALID', category: 'storage', retryable: false,
            details: { taskId: id, maxDependencies: 256 },
          });
        }
        const pending = dependencyIds.filter((dependencyId) => {
          const rawDependency = store.get(collection, dependencyId);
          if (rawDependency === undefined) return true;
          return cloneStoredTask(rawDependency, dependencyId).state !== 'completed';
        });
        if (pending.length) {
          throw new VirError(`Task dependencies are not complete: ${pending.join(', ')}`, { code: 'TASK_DEPENDENCIES_NOT_MET', category: 'validation', retryable: false });
        }
        if (!Number.isSafeInteger(rec.attempts) || rec.attempts < 0 || rec.attempts >= Number.MAX_SAFE_INTEGER) {
          throw new VirError('Task attempt counter is invalid or exhausted; task cannot start another attempt', {
            code: 'TASK_ATTEMPT_LIMIT_REACHED', category: 'storage', retryable: false,
            details: { taskId: id, attempts: rec.attempts },
          });
        }
      }
      if (next === 'completed') {
        const pendingChildren = store.list(collection)
          .map((item) => {
            const candidateId = (item as { id?: unknown } | null)?.id;
            return cloneStoredTask(item, typeof candidateId === 'string' ? candidateId : '<unknown>');
          })
          .filter((child) => child.parentTaskId === id && child.state !== 'completed');
        if (pendingChildren.length) {
          throw new VirError(`Cannot complete parent task while child tasks remain unfinished: ${pendingChildren.map((child) => child.id).join(', ')}`, { code: 'TASK_CHILDREN_NOT_COMPLETE', category: 'validation', retryable: false });
        }
      }
      assertTransition(rec.state, next);
      rec.state = next;
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      if (next === 'running') rec.attempts += 1;
      persist(rec);
      return clone(rec);
    },
    reopen(id) {
      const rec = load(id);
      if (rec.state === 'completed' && !(rec.resumable === true && rec.verificationStatus !== 'passed')) {
        throw new VirError('Cannot reopen a completed task without pending verification recovery', { code: 'INVALID_STATE', category: 'validation', retryable: false });
      }
      if (rec.state !== 'ready' && rec.state !== 'running') {
        rec.state = 'ready';
      }
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    recordProgress(id, message) {
      const rec = load(id);
      assertRunningAncestors(rec);
      if (rec.state !== 'running') {
        throw new VirError('Progress can only be recorded while running', { code: 'INVALID_STATE', category: 'validation', retryable: false });
      }
      if (typeof message !== 'string' || message.length > maxProgressMessageLength) {
        throw new VirError('Task progress message must be a string no longer than 8192 characters', {
          code: 'TASK_PROGRESS_MESSAGE_INVALID', category: 'validation', retryable: false,
          details: { maxLength: maxProgressMessageLength },
        });
      }
      if (!isProgressHistoryValid(rec.progress)) {
        throw new VirError('Stored task progress history is malformed and must be repaired before appending', {
          code: 'TASK_PROGRESS_HISTORY_INVALID', category: 'storage', retryable: false,
          details: { taskId: id },
        });
      }
      if (rec.progress.length >= maxProgressEntries) {
        throw new VirError('Task progress history reached its storage limit', {
          code: 'TASK_PROGRESS_LIMIT_REACHED', category: 'validation', retryable: false,
          details: { maxEntries: maxProgressEntries },
        });
      }
      const existingCharacters = rec.progress.reduce((total, entry) => total + entry.message.length, 0);
      if (existingCharacters + message.length > maxProgressTotalCharacters) {
        throw new VirError('Task progress history reached its total text-size limit', {
          code: 'TASK_PROGRESS_SIZE_LIMIT_REACHED', category: 'validation', retryable: false,
          details: { maxCharacters: maxProgressTotalCharacters, currentCharacters: existingCharacters },
        });
      }
      const timestamp = nextTimestamp(rec.updatedAt);
      rec.progress.push({ at: timestamp, message });
      rec.updatedAt = timestamp;
      persist(rec);
      return clone(rec);
    },
    setResult(id, result) {
      const rec = load(id);
      assertRunningAncestors(rec);
      if (rec.state !== 'running') {
        throw new VirError('Result can only be set while running', { code: 'INVALID_STATE', category: 'validation', retryable: false });
      }
      rec.result = clone(result);
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setError(id, error) {
      const rec = load(id);
      assertRunningAncestors(rec);
      if (rec.state !== 'running') {
        throw new VirError('Error can only be set while running', { code: 'INVALID_STATE', category: 'validation', retryable: false });
      }
      rec.error = clone(error);
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setRollbackSnapshot(id, snapshotPath, projectRoot?) {
      const rec = load(id);
      rec.rollbackSnapshotPath = snapshotPath;
      rec.rollbackSnapshot = snapshotPath;
      rec.snapshotPath = snapshotPath;
      rec.rollbackSnapshotId = snapshotPath;
      rec.snapshotId = snapshotPath;
      rec.rollbackId = snapshotPath;
      rec.rollbackAvailable = true;
      if (projectRoot) {
        rec.projectRoot = projectRoot;
        rec.cwd = projectRoot;
      }
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setSnapshotPath(id, snapshotPath) {
      return this.setRollbackSnapshot(id, snapshotPath);
    },
    setRollbackSnapshotPath(id, snapshotPath) {
      return this.setRollbackSnapshot(id, snapshotPath);
    },
    setVerification(id, report) {
      const rec = load(id);
      // Detach caller-owned objects before persisting so later mutation cannot
      // silently change the in-memory RecordStore value without a revision.
      const snapshot = clone(report);
      rec.verification = snapshot;
      rec.verificationReport = clone(snapshot);
      rec.verificationStatus = (snapshot as any)?.status;
      rec.checks = clone((snapshot as any)?.commands ?? (snapshot as any)?.checks);
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setPlan(id, plan) {
      const rec = load(id);
      // Plans are durable checkpoints; never retain caller-owned nested objects.
      const snapshot = clone(plan);
      rec.plan = snapshot;
      rec.planStatus = (snapshot as any)?.status ?? 'active';
      rec.goal = (snapshot as any)?.goal ?? rec.goal;
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setResumeState(id, state) {
      const rec = load(id);
      // Runtime checkpoints update plan/progress fields incrementally. Preserve
      // recovery authorization and audit metadata unless explicitly replaced.
      // Snapshot the complete caller payload once. Both the merged resume state
      // and denormalized recovery fields must be detached from caller-owned objects.
      let snapshot: unknown;
      try {
        snapshot = clone(state);
      } catch (cause) {
        throw new VirError('Resume checkpoint contains values that cannot be safely persisted', {
          code: 'TASK_RESUME_STATE_NOT_CLONEABLE', category: 'validation', retryable: false,
          details: { taskId: id }, cause,
        });
      }
      const previous = rec.resumeState && typeof rec.resumeState === 'object' && !Array.isArray(rec.resumeState)
        ? clone(rec.resumeState as Record<string, unknown>)
        : {};
      const patch = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
        ? Object.fromEntries(Object.entries(snapshot as Record<string, unknown>).filter(([, value]) => value !== undefined))
        : snapshot;
      const next = patch && typeof patch === 'object' && !Array.isArray(patch)
        ? { ...previous, ...(patch as Record<string, unknown>) }
        : patch;
      rec.resumeState = next;
      rec.completedSteps = (snapshot as any)?.completedSteps ?? rec.completedSteps;
      rec.filesChanged = (snapshot as any)?.filesChanged ?? rec.filesChanged;
      rec.pendingApprovals = (snapshot as any)?.pendingApprovals ?? rec.pendingApprovals;
      if (snapshot && typeof snapshot === 'object' && Object.prototype.hasOwnProperty.call(snapshot, 'lastError')) {
        rec.lastError = (snapshot as any).lastError ?? undefined;
      }
      if (snapshot && typeof snapshot === 'object' && Object.prototype.hasOwnProperty.call(snapshot, 'verificationStatus')) {
        rec.verificationStatus = (snapshot as any).verificationStatus;
      }
      rec.snapshotId = (snapshot as any)?.snapshotId ?? rec.snapshotId;
      rec.goal = (snapshot as any)?.goal ?? rec.goal;
      rec.resumable = (snapshot as any)?.resumable ?? true;
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setProjectRoot(id, projectRoot) {
      const rec = load(id);
      rec.projectRoot = projectRoot;
      rec.cwd = projectRoot;
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    setCwd(id, cwd) {
      return this.setProjectRoot(id, cwd);
    },
    authorizeRecoveryRetry(id) {
      const rec = load(id);
      const resumeState = rec.resumeState && typeof rec.resumeState === 'object'
        ? clone(rec.resumeState as Record<string, unknown>)
        : {};
      const recovery = resumeState.recovery && typeof resumeState.recovery === 'object'
        ? clone(resumeState.recovery as Record<string, unknown>)
        : undefined;
      const interrupted = rec.state === 'blocked' && recovery?.status === 'interrupted';
      const failed = rec.state === 'failed';
      if (!interrupted && !failed) {
        throw new VirError('Task has no failed or interrupted work pending retry authorization', {
          code: 'RECOVERY_NOT_PENDING', category: 'validation', retryable: false,
        });
      }
      if (!Number.isSafeInteger(rec.attempts) || rec.attempts < 0) {
        throw new VirError('Task retry metadata contains an invalid attempt counter', {
          code: 'TASK_ATTEMPT_METADATA_INVALID', category: 'storage', retryable: false,
          details: { taskId: id },
        });
      }
      const dependencyIds = rec.dependsOnTaskIds ?? [];
      if (!Array.isArray(dependencyIds) || dependencyIds.length > 256 ||
          dependencyIds.some((dependencyId) => typeof dependencyId !== 'string' || dependencyId.trim().length === 0)) {
        throw new VirError('Task retry metadata contains an invalid dependency list', {
          code: 'TASK_DEPENDENCY_METADATA_INVALID', category: 'storage', retryable: false,
          details: { taskId: id, maxDependencies: 256 },
        });
      }
      const pendingDependencies = dependencyIds.filter((dependencyId) => {
        const rawDependency = store.get(collection, dependencyId);
        if (rawDependency === undefined) return true;
        return cloneStoredTask(rawDependency, dependencyId).state !== 'completed';
      });
      if (pendingDependencies.length) {
        throw new VirError(`Task retry is blocked by incomplete dependencies: ${pendingDependencies.join(', ')}`, {
          code: 'TASK_DEPENDENCIES_NOT_MET', category: 'validation', retryable: false,
        });
      }
      const authorizedAt = nextTimestamp(rec.updatedAt);
      resumeState.recovery = {
        ...(recovery ?? {}),
        status: failed ? 'failed' : 'interrupted',
        decision: 'retry',
        authorizedAt,
      };
      rec.resumeState = resumeState;
      // This method is the explicit authorization boundary for terminal failed tasks.
      // Reopen only after recording the decision so normal state transitions remain strict.
      rec.state = 'ready';
      rec.resumable = true;
      rec.updatedAt = nextTimestamp(rec.updatedAt);
      persist(rec);
      return clone(rec);
    },
    recoverOnStartup() {
      const recovered: string[] = [];
      const contended: string[] = [];
      const all = store.list(collection).map((r) => {
        let taskId = '<unknown>';
        try {
          const candidate = (r as { id?: unknown } | null)?.id;
          if (typeof candidate === 'string' && candidate.length > 0) taskId = candidate;
        } catch {
          // Keep the fallback ID; cloneStoredTask emits the typed storage error.
        }
        return cloneStoredTask(r, taskId);
      });
      for (const listed of all) {
        let rec = listed;
        // A concurrent worker may have checkpointed the task after the startup
        // snapshot. Reload and retry a small bounded number of times; never
        // overwrite a newer state or let one conflict prevent other tasks
        // from being recovered.
        for (let attempt = 0; attempt < 3; attempt++) {
          if (rec.state !== 'running') break;
          assertTransition('running', 'blocked');
          const recoveredAt = nextTimestamp(rec.updatedAt);
          const previousResumeState = rec.resumeState && typeof rec.resumeState === 'object'
            ? clone(rec.resumeState as Record<string, unknown>)
            : {};
          const recoveryMessage = 'recovered on startup; task is blocked pending explicit resume';
          const validProgress = isProgressHistoryValid(rec.progress);
          const progressCharacters = validProgress
            ? rec.progress.reduce((total, entry) => total + entry.message.length, 0)
            : Number.POSITIVE_INFINITY;
          const canAppendRecoveryEvent = validProgress &&
            rec.progress.length < maxProgressEntries &&
            progressCharacters + recoveryMessage.length <= maxProgressTotalCharacters;
          const next: TaskRecord = {
            ...rec,
            state: 'blocked',
            resumeState: {
              ...previousResumeState,
              recovery: {
                status: 'interrupted',
                recoveredAt,
                previousState: 'running',
                attempts: rec.attempts,
                progressCount: Array.isArray(rec.progress) ? rec.progress.length : 0,
                ...(canAppendRecoveryEvent ? {} : {
                  progressNotice: 'Recovery was recorded in task metadata; progress history was preserved because it was malformed or at its configured storage limit.',
                }),
              },
              resumable: true,
            },
            resumable: true,
            ...(canAppendRecoveryEvent ? {
              progress: [...rec.progress, { at: recoveredAt, message: recoveryMessage }],
            } : {}),
            updatedAt: recoveredAt,
          };
          try {
            persist(next);
            recovered.push(rec.id);
            break;
          } catch (error) {
            if (!(error instanceof VirError) || error.code !== 'TASK_REVISION_CONFLICT') throw error;
            const latest = load(rec.id);
            if (latest.state !== 'running') break;
            rec = latest;
            if (attempt === 2) {
              contended.push(rec.id);
            }
          }
        }
      }
      if (contended.length) {
        throw new VirError('Some tasks changed repeatedly during startup recovery; retry recovery after workers settle', {
          code: 'TASK_RECOVERY_CONTENTION',
          category: 'conflict',
          retryable: true,
          details: { taskIds: contended, recoveredTaskIds: recovered, attemptsPerTask: 3 },
        });
      }
      return recovered;
    },
  };
}