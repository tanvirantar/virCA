import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateHierarchyGraph,
  AssignmentManager,
  validateRoute,
  validateDelegation,
  aggregateReports,
  routeEscalation,
  canRetry,
  requestCancellation,
  acknowledgeCancellation,
  recordAuditEvent,
  checkPermission,
} from '../src/index.js';

describe('@virca/org hierarchy architecture', () => {
  it('validates a correct chain', () => {
    const nodes = [
      { id: 'u', tier: 'USER' as const },
      { id: 'c', tier: 'CEO' as const, parentId: 'u' },
      { id: 'o', tier: 'COO' as const, parentId: 'c' },
    ];
    const result = validateHierarchyGraph(nodes as any);
    assert.equal(result.valid, true);
  });

  it('detects cycle', () => {
    // cycle via mutual parents
    const bad = [{ id: 'a', tier: 'CEO' as const, parentId: 'b' }, { id: 'b', tier: 'USER' as const, parentId: 'a' }];
    const result = validateHierarchyGraph(bad as any);
    assert.equal(result.valid, false);
  });

  it('detects orphan', () => {
    const nodes = [{ id: 'c', tier: 'CEO' as const, parentId: 'missing' }];
    const result = validateHierarchyGraph(nodes as any);
    assert.equal(result.valid, false);
  });

  it('rejects multiple active owners', () => {
    const nodes = [
      { id: 'u', tier: 'USER' as const, ownerId: 'owner1' },
      { id: 'c', tier: 'CEO' as const, parentId: 'u', ownerId: 'owner1' },
    ];
    const result = validateHierarchyGraph(nodes as any);
    assert.equal(result.valid, false);
  });

  it('manages assignment transitions', () => {
    const mgr = new AssignmentManager();
    const a = mgr.create({ ownerId: 'w1', scope: ['task'], scopeVersion: 1 });
    mgr.transition(a.id, 'accepted', 'w1');
    mgr.transition(a.id, 'started', 'w1');
    const updated = mgr.get(a.id)!;
    assert.equal(updated.state, 'started');
    assert.equal(updated.history.length, 3);
  });

  it('rejects invalid transition', () => {
    const mgr = new AssignmentManager();
    const a = mgr.create({ ownerId: 'w1', scope: ['task'], scopeVersion: 1 });
    assert.throws(() => mgr.transition(a.id, 'completed', 'w1'));
  });

  it('validates route', () => {
    const nodes = [
      { id: 'u', tier: 'USER' as const },
      { id: 'c', tier: 'CEO' as const, parentId: 'u' },
      { id: 'o', tier: 'COO' as const, parentId: 'c' },
    ];
    const ok = validateRoute(nodes as any, { fromId: 'u', toId: 'c' });
    assert.equal(ok.allowed, true);
    const self = validateRoute(nodes as any, { fromId: 'u', toId: 'u' });
    assert.equal(self.allowed, false);
    const skip = validateRoute(nodes as any, { fromId: 'u', toId: 'o' });
    assert.equal(skip.allowed, false);
  });

  it('validates delegation subset', () => {
    const parent = { items: ['a', 'b'], version: 1 };
    const child = { items: ['a'], version: 2 };
    const result = validateDelegation(parent, child);
    assert.equal(result.allowed, true);
    const bad = validateDelegation(parent, { items: ['a', 'c'], version: 2 });
    assert.equal(bad.allowed, false);
  });

  it('aggregates reports', () => {
    const result = aggregateReports([
      { nodeId: 'a', status: 'completed', evidence: ['e1'] },
      { nodeId: 'b', status: 'blocked', evidence: ['e2'] },
    ]);
    assert.equal(result.status, 'blocked');
    assert.equal(result.evidence.length, 2);
  });

  it('routes escalation with fallback', () => {
    const packet = { problem: 'p', affectedTaskIds: ['t1'], version: 1, requester: 'u' };
    const result = routeEscalation('auth', packet, false, true, 'backup');
    assert.equal(result.routedTo, 'backup');
    assert.equal(result.blocked, false);
  });

  it('handles retry and cancellation', () => {
    assert.equal(canRetry({ maxRetries: 3 }, 2), true);
    assert.equal(canRetry({ maxRetries: 3 }, 3), false);
    const req = requestCancellation({ requested: false, acknowledged: false });
    assert.equal(req.requested, true);
    const ack = acknowledgeCancellation(req);
    assert.equal(ack.acknowledged, true);
  });

  it('records redacted audit event', () => {
    const event = recordAuditEvent('update', 'user', 'target', { password: 'secret', name: 'safe' });
    assert.equal((event.data as any).password, '[redacted]');
    assert.equal((event.data as any).name, 'safe');
  });

  it('checks permission with policy gate', () => {
    const result = checkPermission('admin', 'delete', false, true);
    assert.equal(result.allowed, false);
    const ok = checkPermission('admin', 'delete', true, true);
    assert.equal(ok.allowed, true);
  });
});
