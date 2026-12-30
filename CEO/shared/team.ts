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

export interface Team {
  id: string;
  name: string;
  ulId: string;
  parentId?: string;
  registerTL(tlId: string, capacity?: number): ChildLoad;
  findTL(tlId: string): ChildLoad | undefined;
  listTLs(): ChildLoad[];
  selectTL(): string | undefined;
  canContain(tier: string): boolean;
  assignToTL(tlId: string, workId: string): AssignmentRecord;
  delegateWork(workId: string): AssignmentRecord;
  reassignWork(workId: string, fromTLId: string, toTLId: string): AssignmentRecord;
  escalate(reason: string, context?: Record<string, unknown>, failedState?: LevelStatus): EscalationRecord;
  onTLFailure(tlId: string, workId: string, reason: string): { blocked: boolean; escalation?: EscalationRecord };
  setStatus(childId: string, status: LevelStatus): void;
  rollup(): RollupResult;
  queueWork(workId: string): void;
  queuedWork(): string[];
  clearQueue(): string[];
}

export function createTeam(options: { id: string; name: string; ulId: string; parentId?: string; defaultCapacity?: number }): Team {
  if (!options?.id || !options?.name || !options?.ulId) {
    throw new VirError('Team requires id, name, and ulId', { code: 'TEAM_INVALID', category: 'validation', retryable: false });
  }
  const id = options.id;
  const defaultCapacity = options.defaultCapacity ?? 2;
  if (!Number.isInteger(defaultCapacity) || defaultCapacity < 1) {
    throw new VirError('defaultCapacity must be a positive integer', { code: 'TEAM_INVALID_CAPACITY', category: 'validation', retryable: false });
  }
  const tls = new Map<string, ChildLoad>();
  const queue: string[] = [];
  let lastSelectedTL: string | undefined;

  function fail(message: string, code: string): never {
    throw new VirError(message, { code, category: 'validation', retryable: false });
  }

  function getTL(tlId: string): ChildLoad {
    const t = tls.get(tlId);
    if (!t) fail(`unknown TL ${tlId}`, 'TEAM_UNKNOWN_TL');
    return t;
  }

  return {
    id,
    name: options.name,
    ulId: options.ulId,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    registerTL(tlId, capacity = defaultCapacity) {
      if (typeof tlId !== 'string' || tlId.trim() === '') fail('tlId is required', 'TEAM_INVALID_TL');
      if (tls.has(tlId)) fail(`TL ${tlId} already registered`, 'TEAM_DUPLICATE_TL');
      if (!Number.isInteger(capacity) || capacity < 1) fail('capacity must be a positive integer', 'TEAM_INVALID_CAPACITY');
      const t: ChildLoad = { id: tlId, load: 0, capacity, status: 'idle' };
      tls.set(tlId, t);
      return { ...t };
    },
    findTL(tlId) {
      const t = tls.get(tlId);
      return t ? { ...t } : undefined;
    },
    listTLs() {
      return [...tls.values()].map((t) => ({ ...t }));
    },
    selectTL() {
      const eligible = [...tls.values()].filter((child) =>
        child.status !== 'failed' && child.status !== 'blocked' && child.load < child.capacity);
      if (eligible.length === 0) return undefined;
      const leastLoad = Math.min(...eligible.map((child) => child.load));
      const tied = eligible.filter((child) => child.load === leastLoad);
      const previousIndex = tied.findIndex((child) => child.id === lastSelectedTL);
      const selected = tied[(previousIndex + 1) % tied.length]!;
      lastSelectedTL = selected.id;
      return selected.id;
    },
    canContain(tier) {
      return tier === 'TL';
    },
    assignToTL(tlId, workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TEAM_INVALID_WORK');
      const t = getTL(tlId);
      if (t.load >= t.capacity) fail(`TL ${tlId} is at capacity`, 'TEAM_CAPACITY_EXCEEDED');
      t.load += 1;
      t.status = 'in_progress';
      return { workId, from: id, to: tlId, childId: tlId };
    },
    delegateWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TEAM_INVALID_WORK');
      const tlId = this.selectTL();
      if (!tlId) fail('no TL has capacity', 'TEAM_NO_CAPACITY');
      return this.assignToTL(tlId, workId);
    },
    reassignWork(workId, fromTLId, toTLId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TEAM_INVALID_WORK');
      const from = getTL(fromTLId);
      const to = getTL(toTLId);
      if (fromTLId === toTLId) fail('source and destination TL must differ', 'TEAM_INVALID_REASSIGNMENT');
      if (from.load < 1) fail(`TL ${fromTLId} has no in-flight work to reassign`, 'TEAM_INVALID_REASSIGNMENT');
      if (to.status === 'failed' || to.status === 'blocked') fail(`TL ${toTLId} is unavailable`, 'TEAM_CHILD_UNAVAILABLE');
      if (to.load >= to.capacity) fail(`TL ${toTLId} is at capacity`, 'TEAM_CAPACITY_EXCEEDED');
      from.load -= 1;
      if (from.load === 0) from.status = 'idle';
      to.load += 1;
      to.status = 'in_progress';
      return { workId, from: fromTLId, to: toTLId, childId: toTLId };
    },
    escalate(reason, context = {}, failedState = 'failed') {
      if (typeof reason !== 'string' || reason.trim() === '') fail('reason is required', 'TEAM_INVALID_ESCALATION');
      return { from: id, to: options.ulId, reason, context, failedState };
    },
    onTLFailure(tlId, workId, reason) {
      const t = getTL(tlId);
      t.status = 'failed';
      if (t.load > 0) t.load -= 1;
      const escalation = this.escalate(`TL ${tlId} failed: ${reason}`, { workId, tlId }, 'failed');
      return { blocked: true, escalation };
    },
    setStatus(childId, status) {
      const c = tls.get(childId);
      if (!c) throw new VirError(`unknown tl ${childId}`, { code: 'TEAM_UNKNOWN_TL', category: 'validation', retryable: false });
      c.status = status;
    },
    rollup() {
      const result: RollupResult = { status: 'idle', total: tls.size, completed: 0, failed: 0, blocked: 0, inProgress: 0, idle: 0 };
      for (const t of tls.values()) {
        if (t.status === 'completed') result.completed += 1;
        else if (t.status === 'failed') result.failed += 1;
        else if (t.status === 'blocked') result.blocked += 1;
        else if (t.status === 'in_progress' || t.status === 'partial') result.inProgress += 1;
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
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'TEAM_INVALID_WORK');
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
