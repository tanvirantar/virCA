import { VirError, generateId } from '@virca/core';
import { currentCorrelation } from '@virca/audit';
import type { RecordStore } from '@virca/persistence';
import { validateActor, type Actor, type ActorKind } from './subject.js';

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired' | 'consumed';

export interface Approval {
  id: string;
  action: string;
  resource: string;
  requestedBy: Actor;
  requiredApproverKind: ActorKind;
  status: ApprovalStatus;
  createdAt: number;
  expiresAt: number;
  decidedBy?: Actor;
  decidedAt?: number;
}

export interface CreateApprovalStoreOptions {
  clock?: () => number;
  audit?: { record: (input: any) => any };
  store?: RecordStore;
}

export interface ApprovalStore {
  request(input: {
    action: string;
    resource: string;
    requestedBy: Actor | unknown;
    requiredApproverKind: ActorKind;
    ttlMs: number;
  }): Approval;
  approve(id: string, approver: Actor | unknown): Approval;
  deny(id: string, approver: Actor | unknown): Approval;
  consume(id: string): Approval;
  get(id: string): Approval | undefined;
  list(filter?: { status?: ApprovalStatus }): readonly Approval[];
}

function fail(message: string): never {
  throw new VirError(message, { code: 'APPROVAL_ERROR', category: 'policy' as never, retryable: false });
}

function freezeApproval(a: Approval): Approval {
  return Object.freeze({ ...a, requestedBy: Object.freeze({ ...a.requestedBy, capabilities: Object.freeze([...a.requestedBy.capabilities]) }), decidedBy: a.decidedBy ? Object.freeze({ ...a.decidedBy, capabilities: Object.freeze([...a.decidedBy.capabilities]) }) : undefined }) as Approval;
}

function cloneApproval(a: Approval): Approval {
  return structuredClone(a);
}

export function createApprovalStore(options: CreateApprovalStoreOptions = {}): ApprovalStore {
  const clock = options.clock ?? (() => Date.now());
  const audit = options.audit;
  const backing = options.store;
  const COLLECTION = 'approvals';
const MAX_APPROVALS = 10_000;
const MAX_APPROVAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const store = new Map<string, Approval>();
  if (backing) {
    const persisted = backing.list(COLLECTION);
    if (persisted.length > MAX_APPROVALS) fail('Persisted approval store exceeds its supported capacity');
    for (const raw of persisted) {
      const ap = cloneApproval(raw as Approval);
      store.set(ap.id, ap);
    }
  }

  function persist(ap: Approval): void {
    if (!backing) return;
    backing.put(COLLECTION, ap.id, cloneApproval(ap), { replace: true });
  }

  function now(): number {
    return clock();
  }

  function getRaw(id: string): Approval | undefined {
    return store.get(id);
  }

  function refreshStatus(ap: Approval): Approval {
    if ((ap.status === 'pending' || ap.status === 'approved') && now() >= ap.expiresAt) {
      ap.status = 'expired';
    }
    return ap;
  }

  function auditEvent(action: string, approval: Approval, actor: string, outcome: string): void {
    if (!audit) return;
    try {
      audit.record({
        actor,
        action,
        target: `approval:${approval.id}`,
        outcome,
        correlationId: currentCorrelation() ?? generateId('cor'),
        details: { approvalId: approval.id, resource: approval.resource },
      });
    } catch {
      // ignore audit failures
    }
  }

  return {
    request(input) {
      if (!input || typeof input !== 'object' || typeof input.action !== 'string' || !input.action.trim() || input.action.length > 256 ||
          typeof input.resource !== 'string' || !input.resource.trim() || input.resource.length > 2048 ||
          !['user', 'ceo', 'coo', 'department', 'worker'].includes(input.requiredApproverKind)) fail('Approval request fields are invalid');
      const requestedBy = validateActor(input.requestedBy);
      const ttlMs = input.ttlMs;
      if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_APPROVAL_TTL_MS) fail('ttlMs must be an integer between 1 ms and 30 days');
      if (store.size >= MAX_APPROVALS) fail('Approval store has reached its supported capacity');
      const createdAt = now();
      if (!Number.isFinite(createdAt) || createdAt < 0 || !Number.isFinite(createdAt + ttlMs)) fail('Approval clock returned an invalid timestamp');
      const ap: Approval = {
        id: generateId('asn'),
        action: input.action,
        resource: input.resource,
        requestedBy,
        requiredApproverKind: input.requiredApproverKind,
        status: 'pending',
        createdAt,
        expiresAt: createdAt + ttlMs,
      };
      store.set(ap.id, ap);
      persist(ap);
      return freezeApproval(cloneApproval(ap));
    },
    approve(id, approverRaw) {
      const ap = getRaw(id);
      if (!ap) fail('Approval not found');
      refreshStatus(ap);
      const approver = validateActor(approverRaw);
      if (ap.status === 'expired') fail('Approval expired');
      if (ap.status !== 'pending') fail('Approval already decided');
      if (approver.kind !== ap.requiredApproverKind) fail('Approver kind not allowed');
      if (approver.id === ap.requestedBy.id) fail('Self-approval not allowed');
      ap.status = 'approved';
      ap.decidedBy = approver;
      ap.decidedAt = now();
      persist(ap);
      auditEvent('approval.approve', ap, approver.id, 'success');
      return freezeApproval(cloneApproval(ap));
    },
    deny(id, approverRaw) {
      const ap = getRaw(id);
      if (!ap) fail('Approval not found');
      refreshStatus(ap);
      const approver = validateActor(approverRaw);
      if (ap.status === 'expired') fail('Approval expired');
      if (ap.status !== 'pending') fail('Approval already decided');
      if (approver.kind !== ap.requiredApproverKind) fail('Approver kind not allowed');
      if (approver.id === ap.requestedBy.id) fail('Self-approval not allowed');
      ap.status = 'denied';
      ap.decidedBy = approver;
      ap.decidedAt = now();
      persist(ap);
      auditEvent('approval.deny', ap, approver.id, 'success');
      return freezeApproval(cloneApproval(ap));
    },
    consume(id) {
      const ap = getRaw(id);
      if (!ap) fail('Approval not found');
      refreshStatus(ap);
      if (ap.status === 'expired') fail('Approval expired');
      if (ap.status !== 'approved') fail('Approval not approved');
      ap.status = 'consumed';
      persist(ap);
      auditEvent('approval.consume', ap, ap.requestedBy.id, 'success');
      return freezeApproval(cloneApproval(ap));
    },
    get(id) {
      const ap = getRaw(id);
      if (!ap) return undefined;
      refreshStatus(ap);
      return freezeApproval(cloneApproval(ap));
    },
    list(filter) {
      if (filter?.status !== undefined && !['pending', 'approved', 'denied', 'expired', 'consumed'].includes(filter.status)) fail('Invalid approval status filter');
      if (store.size > MAX_APPROVALS) fail('Approval store exceeds its supported capacity');
      const out: Approval[] = [];
      for (const ap of store.values()) {
        refreshStatus(ap);
        if (filter?.status && ap.status !== filter.status) continue;
        out.push(freezeApproval(cloneApproval(ap)));
      }
      return Object.freeze(out);
    },
  };
}