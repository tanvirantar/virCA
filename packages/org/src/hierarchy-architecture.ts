import { VirError, generateId } from '@virca/core';

export const HIERARCHY_CHAIN = ['USER', 'CEO', 'COO', 'DEPARTMENT', 'DH', 'UNIT', 'UL', 'TEAM', 'TL', 'WORKER'] as const;
export type HierarchyTier = (typeof HIERARCHY_CHAIN)[number];

export interface HierarchyNode {
  readonly id: string;
  readonly tier: HierarchyTier;
  readonly parentId?: string;
  readonly ownerId?: string;
  readonly status?: string;
  readonly departmentId?: string;
}

export interface GraphValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

function indexOfTier(tier: string): number {
  return HIERARCHY_CHAIN.indexOf(tier as HierarchyTier);
}

export function validateHierarchyGraph(nodes: readonly HierarchyNode[]): GraphValidationResult {
  const errors: string[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // orphan detection + parent tier check
  for (const node of nodes) {
    if (node.tier === 'USER') {
      if (node.parentId !== undefined) errors.push(`orphan/parent: USER ${node.id} must have no parent`);
      continue;
    }
    if (!node.parentId) {
      errors.push(`orphan: ${node.tier} ${node.id} has no parent`);
      continue;
    }
    const parent = byId.get(node.parentId);
    if (!parent) {
      errors.push(`orphan: ${node.tier} ${node.id} parent ${node.parentId} not found`);
      continue;
    }
    const expectedParentIndex = indexOfTier(node.tier) - 1;
    if (indexOfTier(parent.tier) !== expectedParentIndex) {
      errors.push(`parent-child: ${node.tier} ${node.id} requires parent ${HIERARCHY_CHAIN[expectedParentIndex]}, got ${parent.tier}`);
    }
  }

  // cycle detection
  for (const node of nodes) {
    const seen = new Set<string>();
    let cur: HierarchyNode | undefined = node;
    while (cur?.parentId) {
      if (seen.has(cur.id)) {
        errors.push(`cycle: detected at ${cur.id}`);
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
      if (!cur) break;
    }
  }

  // chain validation: path tiers must follow HIERARCHY_CHAIN prefix
  for (const node of nodes) {
    const path: HierarchyTier[] = [];
    const seen = new Set<string>();
    let cur: HierarchyNode | undefined = node;
    while (cur) {
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
      path.unshift(cur.tier);
      if (!cur.parentId) break;
      cur = byId.get(cur.parentId);
    }
    const expected = HIERARCHY_CHAIN.slice(0, path.length);
    if (path.join(',') !== expected.join(',')) {
      errors.push(`chain: ${node.tier} ${node.id} path ${path.join('>')} does not match ${expected.join('>')}`);
    }
  }

  // single accountable owner per assignment handled by AssignmentManager; graph-level: no node with multiple active owners? check duplicate ownerId active
  const owners = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.ownerId) {
      const list = owners.get(node.ownerId) ?? [];
      list.push(node.id);
      owners.set(node.ownerId, list);
    }
  }
  for (const [owner, ids] of owners) {
    if (ids.length > 1) errors.push(`owner: ${owner} has multiple active assignments (${ids.join(', ')})`);
  }

  return { valid: errors.length === 0, errors };
}

// Assignment lifecycle

export type AssignmentState = 'assigned' | 'accepted' | 'started' | 'blocked' | 'completed' | 'cancelled';

export const ASSIGNMENT_TRANSITIONS: Record<AssignmentState, AssignmentState[]> = {
  assigned: ['accepted', 'cancelled'],
  accepted: ['started', 'blocked', 'cancelled'],
  started: ['blocked', 'completed', 'cancelled'],
  blocked: ['started', 'accepted', 'cancelled'],
  completed: [],
  cancelled: [],
};

export interface AssignmentHistoryEntry {
  readonly fromState: AssignmentState | null;
  readonly toState: AssignmentState;
  readonly actor: string;
  readonly at: string;
  readonly note?: string;
}

export interface AssignmentEnvelope {
  readonly id: string;
  ownerId: string;
  scope: string[];
  scopeVersion: number;
  dependencies: string[];
  state: AssignmentState;
  readonly history: AssignmentHistoryEntry[];
}

export class AssignmentManager {
  private readonly assignments = new Map<string, AssignmentEnvelope>();

  create(input: { ownerId: string; scope: string[]; scopeVersion: number; dependencies?: string[] }): AssignmentEnvelope {
    const env: AssignmentEnvelope = {
      id: generateId('task'),
      ownerId: input.ownerId,
      scope: [...input.scope],
      scopeVersion: input.scopeVersion,
      dependencies: [...(input.dependencies ?? [])],
      state: 'assigned',
      history: [{ fromState: null, toState: 'assigned', actor: input.ownerId, at: new Date().toISOString() }],
    };
    this.assignments.set(env.id, env);
    return env;
  }

  get(id: string): AssignmentEnvelope | undefined {
    return this.assignments.get(id);
  }

  transition(id: string, toState: AssignmentState, actor: string, note?: string): AssignmentEnvelope {
    const env = this.assignments.get(id);
    if (!env) throw new VirError(`Assignment not found: ${id}`, { code: 'NOT_FOUND', category: 'not_found' as never, retryable: false });
    if (!ASSIGNMENT_TRANSITIONS[env.state].includes(toState)) {
      throw new VirError(`Invalid transition ${env.state} -> ${toState}`, { code: 'ORG_ERROR', category: 'validation', retryable: false });
    }
    if (toState === 'started') {
      const deps = env.dependencies;
      for (const dep of deps) {
        const depEnv = this.assignments.get(dep);
        if (!depEnv || depEnv.state !== 'completed') {
          throw new VirError(`Dependency not completed: ${dep}`, { code: 'ORG_ERROR', category: 'validation', retryable: false });
        }
      }
    }
    const entry: AssignmentHistoryEntry = note !== undefined
      ? { fromState: env.state, toState, actor, at: new Date().toISOString(), note }
      : { fromState: env.state, toState, actor, at: new Date().toISOString() };
    env.history.push(entry);
    env.state = toState;
    return env;
  }

  cancel(id: string, actor: string): AssignmentEnvelope {
    return this.transition(id, 'cancelled', actor, 'cancelled');
  }

  list(): AssignmentEnvelope[] {
    return [...this.assignments.values()];
  }
}

// Routing

export interface RouteRequest {
  readonly fromId: string;
  readonly toId: string;
  readonly crossDepartment?: boolean;
}

export interface RouteResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function validateRoute(nodes: readonly HierarchyNode[], req: RouteRequest): RouteResult {
  if (req.fromId === req.toId) return { allowed: false, reason: 'self-assignment not allowed' };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const from = byId.get(req.fromId);
  const to = byId.get(req.toId);
  if (!from || !to) return { allowed: false, reason: 'unknown node' };

  // immediate parent/child check (no skip-level)
  const immediate = from.parentId === req.toId || to.parentId === req.fromId;
  if (!immediate && !req.crossDepartment) {
    return { allowed: false, reason: 'skip-level route not allowed' };
  }

  // cross-department only through COO
  if (req.crossDepartment) {
    const fromDept = from.departmentId ?? from.id;
    const toDept = to.departmentId ?? to.id;
    if (fromDept !== toDept) {
      const cooInvolved = from.tier === 'COO' || to.tier === 'COO';
      // path through COO?
      const pathIncludesCoo = routePathIncludesCoo(byId, req.fromId, req.toId);
      if (!cooInvolved && !pathIncludesCoo) {
        return { allowed: false, reason: 'cross-department routing must go through COO' };
      }
    }
  }

  // direction: upward means to is parent; downward means to is child. If neither, reject unless cross-dept via COO handled
  if (!immediate && !(req.crossDepartment && (from.tier === 'COO' || to.tier === 'COO'))) {
    return { allowed: false, reason: 'unauthorized route' };
  }

  return { allowed: true };
}

function routePathIncludesCoo(byId: Map<string, HierarchyNode>, fromId: string, toId: string): boolean {
  // walk up from fromId to root
  const ancestors = new Set<string>();
  let cur = byId.get(fromId);
  while (cur) {
    if (cur.tier === 'COO') ancestors.add(cur.id);
    if (!cur.parentId) break;
    cur = byId.get(cur.parentId);
  }
  // check if toId's ancestors include a COO that is ancestor of from? simplified: any COO on either path
  let cur2 = byId.get(toId);
  while (cur2) {
    if (cur2.tier === 'COO' && ancestors.has(cur2.id)) return true;
    if (!cur2.parentId) break;
    cur2 = byId.get(cur2.parentId);
  }
  // also allow if a COO node is common ancestor
  return false;
}

// Delegation

export interface Scope {
  readonly items: string[];
  readonly version: number;
}

export interface DelegationResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function validateDelegation(parent: Scope, child: Scope): DelegationResult {
  const parentSet = new Set(parent.items);
  for (const item of child.items) {
    if (!parentSet.has(item)) return { allowed: false, reason: `scope expansion: ${item} not in parent scope` };
  }
  if (child.version < parent.version) return { allowed: false, reason: 'child scope version older than parent' };
  return { allowed: true };
}

// Reporting aggregation

export interface ChildReport {
  readonly nodeId: string;
  readonly status: string;
  readonly evidence: string[];
}

export interface AggregatedReport {
  readonly status: string;
  readonly evidence: string[];
  readonly childStatuses: Record<string, string>;
}

export function aggregateReports(reports: readonly ChildReport[]): AggregatedReport {
  const evidence: string[] = [];
  const childStatuses: Record<string, string> = {};
  for (const r of reports) {
    evidence.push(...r.evidence);
    childStatuses[r.nodeId] = r.status;
  }
  let status = 'completed';
  for (const r of reports) {
    if (r.status === 'cancelled') { status = 'cancelled'; break; }
    if (r.status === 'blocked' || r.status === 'failed') { status = 'blocked'; }
    else if (r.status !== 'completed' && status !== 'blocked') { status = 'in_progress'; }
  }
  if (reports.length === 0) status = 'completed';
  return { status, evidence, childStatuses };
}

// Conflict resolution and escalation

export interface EscalationPacket {
  readonly problem: string;
  readonly affectedTaskIds: string[];
  readonly version: number;
  readonly requester: string;
}

export interface EscalationResult {
  readonly routedTo: string;
  readonly blocked: boolean;
  readonly reason?: string;
}

export function routeEscalation(immediateAuthorityId: string, packet: EscalationPacket, parentAvailable: boolean, fallbackConfigured: boolean, fallbackId?: string): EscalationResult {
  void packet;
  if (parentAvailable) return { routedTo: immediateAuthorityId, blocked: false };
  if (fallbackConfigured && fallbackId) return { routedTo: fallbackId, blocked: false };
  return { routedTo: immediateAuthorityId, blocked: true, reason: 'parent unavailable and no configured fallback' };
}

// Failure, cancellation, recovery

export interface RetryPolicy {
  readonly maxRetries: number;
}

export function canRetry(policy: RetryPolicy, attempts: number): boolean {
  return attempts < policy.maxRetries;
}

export interface CancellationState {
  requested: boolean;
  acknowledged: boolean;
}

export function requestCancellation(state: CancellationState): CancellationState {
  return { requested: true, acknowledged: state.acknowledged };
}

export function acknowledgeCancellation(state: CancellationState): CancellationState {
  if (!state.requested) return state;
  return { requested: true, acknowledged: true };
}

export type RecoveryState = 'recovering' | 'recovered' | 'failed';

export interface RecoveryStatus {
  readonly state: RecoveryState;
  readonly retries: number;
}

// Identity lifecycle and audit

export type IdentityLifecycleState = 'planned' | 'active' | 'paused' | 'retiring' | 'archived';

export interface IdentityRecord {
  readonly id: string;
  readonly role: string;
  readonly state: IdentityLifecycleState;
  readonly nodeId?: string;
}

export interface AuditEvent {
  readonly type: string;
  readonly actor: string;
  readonly target: string;
  readonly data?: Record<string, unknown>;
  readonly at: string;
}

export function recordAuditEvent(type: string, actor: string, target: string, data?: Record<string, unknown>): AuditEvent {
  if (data) {
    return { type, actor, target, data: redactSensitive(data), at: new Date().toISOString() };
  }
  return { type, actor, target, at: new Date().toISOString() };
}

function redactSensitive(data: Record<string, unknown>): Record<string, unknown> {
  const sensitiveKeys = ['password', 'token', 'secret', 'key'];
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (sensitiveKeys.some((s) => k.toLowerCase().includes(s))) {
      result[k] = '[redacted]';
    } else {
      result[k] = v;
    }
  }
  return result;
}

export interface PermissionGate {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function checkPermission(actorRole: string, action: string, policyAllowed: boolean, hierarchyAllowed: boolean): PermissionGate {
  void actorRole; void action;
  // policy gates cannot be overridden by hierarchy
  if (!policyAllowed) return { allowed: false, reason: 'policy denied' };
  if (!hierarchyAllowed) return { allowed: false, reason: 'hierarchy denied' };
  return { allowed: true };
}
