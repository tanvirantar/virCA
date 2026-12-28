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

export interface DH {
  id: string;
  name: string;
  departmentId: string;
  parentId?: string;
  registerUnit(unitId: string, capacity?: number): ChildLoad;
  findUnit(unitId: string): ChildLoad | undefined;
  listUnits(): ChildLoad[];
  selectUnit(): string | undefined;
  canAssignTo(tier: string): boolean;
  assignToUnit(unitId: string, workId: string): AssignmentRecord;
  delegateWork(workId: string): AssignmentRecord;
  reassignWork(workId: string, fromUnitId: string, toUnitId: string): AssignmentRecord;
  escalate(reason: string, context?: Record<string, unknown>, failedState?: LevelStatus): EscalationRecord;
  onUnitFailure(unitId: string, workId: string, reason: string): { blocked: boolean; escalation?: EscalationRecord };
  setStatus(childId: string, status: LevelStatus): void;
  rollup(): RollupResult;
  queueWork(workId: string): void;
  queuedWork(): string[];
  clearQueue(): string[];
}

export function createDH(options: { id: string; name: string; departmentId: string; parentId?: string; defaultCapacity?: number }): DH {
  if (!options?.id || !options?.name || !options?.departmentId) {
    throw new VirError('DH requires id, name, and departmentId', { code: 'DH_INVALID', category: 'validation', retryable: false });
  }
  const id = options.id;
  const defaultCapacity = options.defaultCapacity ?? 2;
  const units = new Map<string, ChildLoad>();
  const queue: string[] = [];

  function fail(message: string, code: string): never {
    throw new VirError(message, { code, category: 'validation', retryable: false });
  }

  function getUnit(unitId: string): ChildLoad {
    const u = units.get(unitId);
    if (!u) fail(`unknown unit ${unitId}`, 'DH_UNKNOWN_UNIT');
    return u;
  }

  return {
    id,
    name: options.name,
    departmentId: options.departmentId,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    registerUnit(unitId, capacity = defaultCapacity) {
      if (typeof unitId !== 'string' || unitId.trim() === '') fail('unitId is required', 'DH_INVALID_UNIT');
      if (units.has(unitId)) fail(`unit ${unitId} already registered`, 'DH_DUPLICATE_UNIT');
      if (typeof capacity !== 'number' || capacity < 1) fail('capacity must be >= 1', 'DH_INVALID_CAPACITY');
      const u: ChildLoad = { id: unitId, load: 0, capacity, status: 'idle' };
      units.set(unitId, u);
      return { ...u };
    },
    findUnit(unitId) {
      const u = units.get(unitId);
      return u ? { ...u } : undefined;
    },
    listUnits() {
      return [...units.values()].map((u) => ({ ...u }));
    },
    selectUnit() {
      let best: ChildLoad | undefined;
      for (const u of units.values()) {
        if (u.load < u.capacity && (!best || u.load < best.load)) best = u;
      }
      return best?.id;
    },
    canAssignTo(tier) {
      return tier === 'UNIT';
    },
    assignToUnit(unitId, workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'DH_INVALID_WORK');
      const u = getUnit(unitId);
      if (u.load >= u.capacity) fail(`unit ${unitId} is at capacity`, 'DH_CAPACITY_EXCEEDED');
      u.load += 1;
      u.status = 'in_progress';
      return { workId, from: id, to: unitId, childId: unitId };
    },
    delegateWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'DH_INVALID_WORK');
      const unitId = this.selectUnit();
      if (!unitId) fail('no unit has capacity', 'DH_NO_CAPACITY');
      return this.assignToUnit(unitId, workId);
    },
    reassignWork(workId, fromUnitId, toUnitId) {
      const from = getUnit(fromUnitId);
      const to = getUnit(toUnitId);
      if (to.load >= to.capacity) fail(`unit ${toUnitId} is at capacity`, 'DH_CAPACITY_EXCEEDED');
      if (from.load > 0) from.load -= 1;
      if (from.load === 0) from.status = 'idle';
      to.load += 1;
      to.status = 'in_progress';
      return { workId, from: fromUnitId, to: toUnitId, childId: toUnitId };
    },
    escalate(reason, context = {}, failedState = 'failed') {
      if (typeof reason !== 'string' || reason.trim() === '') fail('reason is required', 'DH_INVALID_ESCALATION');
      return { from: id, to: options.departmentId, reason, context, failedState };
    },
    onUnitFailure(unitId, workId, reason) {
      const u = getUnit(unitId);
      u.status = 'failed';
      if (u.load > 0) u.load -= 1;
      const escalation = this.escalate(`unit ${unitId} failed: ${reason}`, { workId, unitId }, 'failed');
      return { blocked: true, escalation };
    },
    setStatus(childId, status) {
      const c = units.get(childId);
      if (!c) throw new VirError(`unknown unit ${childId}`, { code: 'DH_UNKNOWN_UNIT', category: 'validation', retryable: false });
      c.status = status;
    },
    rollup() {
      const result: RollupResult = { status: 'idle', total: units.size, completed: 0, failed: 0, blocked: 0, inProgress: 0, idle: 0 };
      for (const u of units.values()) {
        if (u.status === 'completed') result.completed += 1;
        else if (u.status === 'failed') result.failed += 1;
        else if (u.status === 'blocked') result.blocked += 1;
        else if (u.status === 'in_progress' || u.status === 'partial') result.inProgress += 1;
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
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'DH_INVALID_WORK');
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
