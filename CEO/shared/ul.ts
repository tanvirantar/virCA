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

export interface UL {
  id: string;
  name: string;
  unitId: string;
  dhId: string;
  parentId?: string;
  registerTeam(teamId: string, capacity?: number): ChildLoad;
  findTeam(teamId: string): ChildLoad | undefined;
  listTeams(): ChildLoad[];
  selectTeam(): string | undefined;
  canDelegateTo(tier: string): boolean;
  assignToTeam(teamId: string, workId: string): AssignmentRecord;
  delegateWork(workId: string): AssignmentRecord;
  reassignWork(workId: string, fromTeamId: string, toTeamId: string): AssignmentRecord;
  escalate(reason: string, context?: Record<string, unknown>, failedState?: LevelStatus): EscalationRecord;
  onTeamFailure(teamId: string, workId: string, reason: string): { blocked: boolean; escalation?: EscalationRecord };
  setStatus(childId: string, status: LevelStatus): void;
  rollup(): RollupResult;
  queueWork(workId: string): void;
  queuedWork(): string[];
  clearQueue(): string[];
}

export function createUL(options: { id: string; name: string; unitId: string; dhId: string; parentId?: string; defaultCapacity?: number }): UL {
  if (!options?.id || !options?.name || !options?.unitId || !options?.dhId) {
    throw new VirError('UL requires id, name, unitId, and dhId', { code: 'UL_INVALID', category: 'validation', retryable: false });
  }
  const id = options.id;
  const defaultCapacity = options.defaultCapacity ?? 2;
  const teams = new Map<string, ChildLoad>();
  const queue: string[] = [];

  function fail(message: string, code: string): never {
    throw new VirError(message, { code, category: 'validation', retryable: false });
  }

  function getTeam(teamId: string): ChildLoad {
    const t = teams.get(teamId);
    if (!t) fail(`unknown team ${teamId}`, 'UL_UNKNOWN_TEAM');
    return t;
  }

  return {
    id,
    name: options.name,
    unitId: options.unitId,
    dhId: options.dhId,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    registerTeam(teamId, capacity = defaultCapacity) {
      if (typeof teamId !== 'string' || teamId.trim() === '') fail('teamId is required', 'UL_INVALID_TEAM');
      if (teams.has(teamId)) fail(`team ${teamId} already registered`, 'UL_DUPLICATE_TEAM');
      if (typeof capacity !== 'number' || capacity < 1) fail('capacity must be >= 1', 'UL_INVALID_CAPACITY');
      const t: ChildLoad = { id: teamId, load: 0, capacity, status: 'idle' };
      teams.set(teamId, t);
      return { ...t };
    },
    findTeam(teamId) {
      const t = teams.get(teamId);
      return t ? { ...t } : undefined;
    },
    listTeams() {
      return [...teams.values()].map((t) => ({ ...t }));
    },
    selectTeam() {
      let best: ChildLoad | undefined;
      for (const t of teams.values()) {
        if (t.load < t.capacity && (!best || t.load < best.load)) best = t;
      }
      return best?.id;
    },
    canDelegateTo(tier) {
      return tier === 'TEAM';
    },
    assignToTeam(teamId, workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UL_INVALID_WORK');
      const t = getTeam(teamId);
      if (t.load >= t.capacity) fail(`team ${teamId} is at capacity`, 'UL_CAPACITY_EXCEEDED');
      t.load += 1;
      t.status = 'in_progress';
      return { workId, from: id, to: teamId, childId: teamId };
    },
    delegateWork(workId) {
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UL_INVALID_WORK');
      const teamId = this.selectTeam();
      if (!teamId) fail('no team has capacity', 'UL_NO_CAPACITY');
      return this.assignToTeam(teamId, workId);
    },
    reassignWork(workId, fromTeamId, toTeamId) {
      const from = getTeam(fromTeamId);
      const to = getTeam(toTeamId);
      if (to.load >= to.capacity) fail(`team ${toTeamId} is at capacity`, 'UL_CAPACITY_EXCEEDED');
      if (from.load > 0) from.load -= 1;
      if (from.load === 0) from.status = 'idle';
      to.load += 1;
      to.status = 'in_progress';
      return { workId, from: fromTeamId, to: toTeamId, childId: toTeamId };
    },
    escalate(reason, context = {}, failedState = 'failed') {
      if (typeof reason !== 'string' || reason.trim() === '') fail('reason is required', 'UL_INVALID_ESCALATION');
      return { from: id, to: options.dhId, reason, context, failedState };
    },
    onTeamFailure(teamId, workId, reason) {
      const t = getTeam(teamId);
      t.status = 'failed';
      if (t.load > 0) t.load -= 1;
      const escalation = this.escalate(`team ${teamId} failed: ${reason}`, { workId, teamId }, 'failed');
      return { blocked: true, escalation };
    },
    setStatus(childId, status) {
      const c = teams.get(childId);
      if (!c) throw new VirError(`unknown team ${childId}`, { code: 'UL_UNKNOWN_TEAM', category: 'validation', retryable: false });
      c.status = status;
    },
    rollup() {
      const result: RollupResult = { status: 'idle', total: teams.size, completed: 0, failed: 0, blocked: 0, inProgress: 0, idle: 0 };
      for (const t of teams.values()) {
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
      if (typeof workId !== 'string' || workId.trim() === '') fail('workId is required', 'UL_INVALID_WORK');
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
