import { VirError } from '@virca/core';

export type LevelStatus = 'idle' | 'in_progress' | 'completed' | 'failed' | 'blocked' | 'partial';

export interface ChildLoad {
  id: string;
  load: number;
  capacity: number;
  status: LevelStatus;
}

export interface AssignmentRecord {
  workId: string;
  from: string;
  to: string;
  childId: string;
}

export interface EscalationRecord {
  from: string;
  to: string;
  reason: string;
  context: Record<string, unknown>;
  failedState: LevelStatus;
}

export interface RollupResult {
  status: LevelStatus;
  total: number;
  completed: number;
  failed: number;
  blocked: number;
  inProgress: number;
  idle: number;
}

export interface TL {
  id: string;
  name: string;
  teamId: string;
  ulId: string;
  parentId?: string;
  registerWorker(workerId: string, capacity?: number): ChildLoad;
  findWorker(workerId: string): ChildLoad | undefined;
  listWorkers(): ChildLoad[];
  selectWorker(): string | undefined;
  canSupervise(tier: string): boolean;
  assignToWorker(workerId: string, workId: string): AssignmentRecord;
  delegateWork(workId: string): AssignmentRecord;
  reassignWork(workId: string, fromWorkerId: string, toWorkerId: string): AssignmentRecord;
  escalate(reason: string, context?: Record<string, unknown>, failedState?: LevelStatus): EscalationRecord;
  onWorkerFailure(workerId: string, workId: string, reason: string): { blocked: boolean; escalation?: EscalationRecord };
  setStatus(childId: string, status: LevelStatus): void;
  rollup(): RollupResult;
  queueWork(workId: string): void;
  queuedWork(): string[];
  clearQueue(): string[];
}

export function createTL(options: { id: string; name: string; teamId: string; ulId: string; parentId?: string; defaultCapacity?: number }): TL {
  if (!options?.id || !options?.name || !options?.teamId || !options?.ulId) {
    throw new VirError('TL requires id, name, teamId, and ulId', { code: 'TL_INVALID', category: 'validation', retryable: false });
  }
  const id = options.id;
  const defaultCapacity = options.defaultCapacity ?? 1;
  const workers = new Map<string, ChildLoad>();
  const queue: string[] = [];

  function fail(message: string, code: string): never {
    throw new VirError(message, { code, category: 'validation', retryable: false });
  }

  function getWorker(workerId: string): ChildLoad {
    const w = workers.get(workerId);
    if (!w) fail(`unknown worker ${workerId}`, 'TL_UNKNOWN_WORKER');
    return w;
  }

  return {
    id,
    name: options.name,
    teamId: options.teamId,
    ulId: options.ulId,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    registerWorker(workerId, capacity = defaultCapacity) {
      if (typeof workerId !== 'string' || workerId.trim() === '') fail('workerId is required', 'TL_INVALID_WORKER');
      if (workers.has(workerId)) fail(`worker ${workerId} already registered`, 'TL_DUPLICATE_WORKER');
      if (typeof capacity !== 'number' || capacity < 1) fail('capacity must be >= 1', 'TL_INVALID_CAPACITY');
      const w: ChildLoad = { id: workerId, load: 0, capacity, status: 'idle' };
      workers.set(workerId, w);
      return { ...w };
    },
    findWorker(workerId) {
      const w = workers.get(workerId);
      return w ? { ...w } : undefined;
    },
    listWorkers() {
      return [...workers.values()].map((w) => ({ ...w }));
    },
    selectWorker() {
      let best: ChildLoad | undefined;
      for (const w of workers.values()) {
        if (w.load < w.capacity && (!best || w.load < best.load)) best = w;
      }
      return best?.id;
    },
    canSupervise(tier) {
      return tier === 'WORKER';
    },
    assignToWorker(workerId, workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TL_INVALID_WORK');
      const w = getWorker(workerId);
      if (w.load >= w.capacity) fail(`worker ${workerId} is at capacity`, 'TL_CAPACITY_EXCEEDED');
      w.load += 1;
      w.status = 'in_progress';
      return { workId, from: id, to: workerId, childId: workerId };
    },
    delegateWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TL_INVALID_WORK');
      const workerId = this.selectWorker();
      if (!workerId) fail('no worker has capacity', 'TL_NO_CAPACITY');
      return this.assignToWorker(workerId, workId);
    },
    reassignWork(workId, fromWorkerId, toWorkerId) {
      const from = getWorker(fromWorkerId);
      const to = getWorker(toWorkerId);
      if (to.load >= to.capacity) fail(`worker ${toWorkerId} is at capacity`, 'TL_CAPACITY_EXCEEDED');
      if (from.load > 0) from.load -= 1;
      if (from.load === 0) from.status = 'idle';
      to.load += 1;
      to.status = 'in_progress';
      return { workId, from: fromWorkerId, to: toWorkerId, childId: toWorkerId };
    },
    escalate(reason, context = {}, failedState = 'failed') {
      if (typeof reason !== 'string' || reason.trim() === '') fail('reason is required', 'TL_INVALID_ESCALATION');
      return { from: id, to: options.ulId, reason, context, failedState };
    },
    onWorkerFailure(workerId, workId, reason) {
      const w = getWorker(workerId);
      w.status = 'failed';
      if (w.load > 0) w.load -= 1;
      const escalation = this.escalate(`worker ${workerId} failed: ${reason}`, { workId, workerId }, 'failed');
      return { blocked: true, escalation };
    },
    setStatus(childId, status) {
      const c = workers.get(childId);
      if (!c) throw new VirError(`unknown worker ${childId}`, { code: 'TL_UNKNOWN_WORKER', category: 'validation', retryable: false });
      c.status = status;
    },
    rollup() {
      const result: RollupResult = { status: 'idle', total: workers.size, completed: 0, failed: 0, blocked: 0, inProgress: 0, idle: 0 };
      for (const w of workers.values()) {
        if (w.status === 'completed') result.completed += 1;
        else if (w.status === 'failed') result.failed += 1;
        else if (w.status === 'blocked') result.blocked += 1;
        else if (w.status === 'in_progress' || w.status === 'partial') result.inProgress += 1;
        else result.idle += 1;
      }
      if (result.failed > 0) result.status = 'failed';
      else if (result.blocked > 0) result.status = 'blocked';
      else if (result.inProgress > 0) result.status = 'in_progress';
      else if (result.total > 0 && result.completed === result.total) result.status = 'completed';
      else if (result.total === 0) result.status = 'idle';
      else result.status = 'partial';
      return result;
    },
    queueWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TL_INVALID_WORK');
      queue.push(workId);
    },
    queuedWork() {
      return [...queue];
    },
    clearQueue() {
      const out = [...queue];
      queue.length = 0;
      return out;
    },
  };
}
