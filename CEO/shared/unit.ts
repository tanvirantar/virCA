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

/** A Unit is managed by a DH and delegates only to Unit Leaders (ULs). */
export interface Unit {
  id: string;
  name: string;
  dhId: string;
  parentId?: string;
  registerUL(ulId: string, capacity?: number): ChildLoad;
  findUL(ulId: string): ChildLoad | undefined;
  listULs(): ChildLoad[];
  selectUL(): string | undefined;
  canContain(tier: string): boolean;
  assignToUL(ulId: string, workId: string): AssignmentRecord;
  delegateWork(workId: string): AssignmentRecord;
  reassignWork(workId: string, fromULId: string, toULId: string): AssignmentRecord;
  escalate(reason: string, context?: Record<string, unknown>, failedState?: LevelStatus): EscalationRecord;
  onULFailure(ulId: string, workId: string, reason: string): { blocked: boolean; escalation?: EscalationRecord };
  setStatus(childId: string, status: LevelStatus): void;
  rollup(): RollupResult;
  queueWork(workId: string): void;
  queuedWork(): string[];
  clearQueue(): string[];
}

export function createUnit(options: { id: string; name: string; dhId: string; parentId?: string; defaultCapacity?: number }): Unit {
  if (!options?.id || !options?.name || !options?.dhId) {
    throw new VirError('Unit requires id, name, and dhId', { code: 'UNIT_INVALID', category: 'validation', retryable: false });
  }
  const id = options.id;
  const defaultCapacity = options.defaultCapacity ?? 2;
  if (!Number.isInteger(defaultCapacity) || defaultCapacity < 1) {
    throw new VirError('defaultCapacity must be a positive integer', { code: 'UNIT_INVALID_CAPACITY', category: 'validation', retryable: false });
  }
  const uls = new Map<string, ChildLoad>();
  const queue: string[] = [];
  let lastSelectedUL: string | undefined;

  function fail(message: string, code: string): never {
    throw new VirError(message, { code, category: 'validation', retryable: false });
  }

  function getUL(ulId: string): ChildLoad {
    const ul = uls.get(ulId);
    if (!ul) fail(`unknown UL ${ulId}`, 'UNIT_UNKNOWN_UL');
    return ul;
  }

  return {
    id,
    name: options.name,
    dhId: options.dhId,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    registerUL(ulId, capacity = defaultCapacity) {
      if (typeof ulId !== 'string' || ulId.trim() === '') fail('ulId is required', 'UNIT_INVALID_UL');
      if (uls.has(ulId)) fail(`UL ${ulId} already registered`, 'UNIT_DUPLICATE_UL');
      if (!Number.isInteger(capacity) || capacity < 1) fail('capacity must be a positive integer', 'UNIT_INVALID_CAPACITY');
      const child: ChildLoad = { id: ulId, load: 0, capacity, status: 'idle' };
      uls.set(ulId, child);
      return { ...child };
    },
    findUL(ulId) {
      const child = uls.get(ulId);
      return child ? { ...child } : undefined;
    },
    listULs() {
      return [...uls.values()].map((child) => ({ ...child }));
    },
    selectUL() {
      const eligible = [...uls.values()].filter((child) =>
        child.status !== 'failed' && child.status !== 'blocked' && child.load < child.capacity);
      if (eligible.length === 0) return undefined;
      const leastLoad = Math.min(...eligible.map((child) => child.load));
      const tied = eligible.filter((child) => child.load === leastLoad);
      const previousIndex = tied.findIndex((child) => child.id === lastSelectedUL);
      const selected = tied[(previousIndex + 1) % tied.length]!;
      lastSelectedUL = selected.id;
      return selected.id;
    },
    canContain(tier) {
      return tier === 'UL';
    },
    assignToUL(ulId, workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UNIT_INVALID_WORK');
      const child = getUL(ulId);
      if (child.load >= child.capacity) fail(`UL ${ulId} is at capacity`, 'UNIT_CAPACITY_EXCEEDED');
      child.load += 1;
      child.status = 'in_progress';
      return { workId, from: id, to: ulId, childId: ulId };
    },
    delegateWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UNIT_INVALID_WORK');
      const ulId = this.selectUL();
      if (!ulId) fail('no UL has capacity', 'UNIT_NO_CAPACITY');
      return this.assignToUL(ulId, workId);
    },
    reassignWork(workId, fromULId, toULId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UNIT_INVALID_WORK');
      const from = getUL(fromULId);
      const to = getUL(toULId);
      if (fromULId === toULId) fail('source and destination UL must differ', 'UNIT_INVALID_REASSIGNMENT');
      if (from.load < 1) fail(`UL ${fromULId} has no in-flight work to reassign`, 'UNIT_INVALID_REASSIGNMENT');
      if (to.status === 'failed' || to.status === 'blocked') fail(`UL ${toULId} is unavailable`, 'UNIT_CHILD_UNAVAILABLE');
      if (to.load >= to.capacity) fail(`UL ${toULId} is at capacity`, 'UNIT_CAPACITY_EXCEEDED');
      from.load -= 1;
      if (from.load === 0) from.status = 'idle';
      to.load += 1;
      to.status = 'in_progress';
      return { workId, from: fromULId, to: toULId, childId: toULId };
    },
    escalate(reason, context = {}, failedState = 'failed') {
      if (typeof reason !== 'string' || reason.trim() === '') fail('reason is required', 'UNIT_INVALID_ESCALATION');
      return { from: id, to: options.dhId, reason, context, failedState };
    },
    onULFailure(ulId, workId, reason) {
      const child = getUL(ulId);
      child.status = 'failed';
      if (child.load > 0) child.load -= 1;
      const escalation = this.escalate(`UL ${ulId} failed: ${reason}`, { workId, ulId }, 'failed');
      return { blocked: true, escalation };
    },
    setStatus(childId, status) {
      const child = uls.get(childId);
      if (!child) fail(`unknown UL ${childId}`, 'UNIT_UNKNOWN_UL');
      child.status = status;
    },
    rollup() {
      const result: RollupResult = { status: 'idle', total: uls.size, completed: 0, failed: 0, blocked: 0, inProgress: 0, idle: 0 };
      for (const child of uls.values()) {
        if (child.status === 'completed') result.completed += 1;
        else if (child.status === 'failed') result.failed += 1;
        else if (child.status === 'blocked') result.blocked += 1;
        else if (child.status === 'in_progress' || child.status === 'partial') result.inProgress += 1;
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
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UNIT_INVALID_WORK');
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
