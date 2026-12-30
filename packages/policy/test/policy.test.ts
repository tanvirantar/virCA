import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createAuditLog } from '@virca/audit';
import {
  validateActor,
  createPolicyEngine,
  createApprovalStore,
} from '../src/index.js';

describe('@virca/policy - subject', () => {
  it('valid actor', () => {
    const a = validateActor({ kind: 'user', id: 'u1', capabilities: ['read'] });
    assert.equal(a.kind, 'user');
  });
  it('invalid actor (blank id)', () => {
    assert.throws(() => validateActor({ kind: 'user', id: '  ', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
  });
  it('invalid actor (unknown kind)', () => {
    assert.throws(() => validateActor({ kind: 'admin', id: 'u1', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });
  it('invalid actor (duplicate caps)', () => {
    assert.throws(() => validateActor({ kind: 'user', id: 'u1', capabilities: ['x', 'x'] }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });
});

describe('@virca/policy - engine', () => {
  const rules = [
    { action: 'read', resource: 'doc', allow: ['user', 'reader'] },
    { action: 'write', resource: 'doc', allow: ['admin'], requiresApproval: true },
  ];

  it('deny by default (unknown action)', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'user', id: 'u1', capabilities: [] }, action: 'delete', resource: 'doc' });
    assert.equal(d.allowed, false);
    assert.equal(d.reason, 'no matching rule');
  });
  it('allow by kind', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'user', id: 'u1', capabilities: [] }, action: 'read', resource: 'doc' });
    assert.equal(d.allowed, true);
  });
  it('allow by capability', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'worker', id: 'w1', capabilities: ['reader'] }, action: 'read', resource: 'doc' });
    assert.equal(d.allowed, true);
  });
  it('worker without capability denied even when kind listed', () => {
    const rules2 = [{ action: 'read', resource: 'doc', allow: ['worker'] }];
    const eng = createPolicyEngine({ rules: rules2 });
    const d = eng.check({ actor: { kind: 'worker', id: 'w1', capabilities: [] }, action: 'read', resource: 'doc' });
    assert.equal(d.allowed, false);
  });
  it('requiresApproval surfaces', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'ceo', id: 'c1', capabilities: ['admin'] }, action: 'write', resource: 'doc' });
    assert.equal(d.allowed, true);
    assert.equal(d.requiresApproval, true);
  });
  it('unknown resource denied', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'user', id: 'u1', capabilities: [] }, action: 'read', resource: '' });
    assert.equal(d.allowed, false);
  });
  it('decision frozen', () => {
    const eng = createPolicyEngine({ rules });
    const d = eng.check({ actor: { kind: 'user', id: 'u1', capabilities: [] }, action: 'read', resource: 'doc' });
    assert.equal(Object.isFrozen(d), true);
  });
});

describe('@virca/policy - approvals', () => {
  it('approve then consume', () => {
    const t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    const approver = { kind: 'ceo', id: 'ceo1', capabilities: [] };
    const approved = store.approve(req.id, approver);
    assert.equal(approved.status, 'approved');
    const consumed = store.consume(req.id);
    assert.equal(consumed.status, 'consumed');
  });

  it('self-approval rejected', () => {
    const t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'ceo', id: 'ceo1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    assert.throws(() => store.approve(req.id, { kind: 'ceo', id: 'ceo1', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'policy');
      return true;
    });
  });

  it('wrong approver kind rejected', () => {
    const t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    assert.throws(() => store.approve(req.id, { kind: 'coo', id: 'coo1', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'policy');
      return true;
    });
  });

  it('double decide rejected', () => {
    const t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    store.approve(req.id, { kind: 'ceo', id: 'ceo1', capabilities: [] });
    assert.throws(() => store.deny(req.id, { kind: 'ceo', id: 'ceo2', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'policy');
      return true;
    });
  });

  it('expiry by fake clock', () => {
    let t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 100,
    });
    t = 2000;
    const got = store.get(req.id)!;
    assert.equal(got.status, 'expired');
    assert.throws(() => store.approve(req.id, { kind: 'ceo', id: 'ceo1', capabilities: [] }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('consumed approval cannot be reused', () => {
    const t = 1000;
    const clock = () => t;
    const store = createApprovalStore({ clock });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    store.approve(req.id, { kind: 'ceo', id: 'ceo1', capabilities: [] });
    store.consume(req.id);
    assert.throws(() => store.consume(req.id), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('audit receives decision events', () => {
    const t = 1000;
    const clock = () => t;
    const audit = createAuditLog();
    const store = createApprovalStore({ clock, audit });
    const req = store.request({
      action: 'write',
      resource: 'doc',
      requestedBy: { kind: 'user', id: 'u1', capabilities: [] },
      requiredApproverKind: 'ceo',
      ttlMs: 10000,
    });
    store.approve(req.id, { kind: 'ceo', id: 'ceo1', capabilities: [] });
    const events = audit.list();
    assert.ok(events.length >= 1);
  });
});

describe('approval input and storage bounds', () => {
  it('rejects malformed, oversized and excessive approval requests', () => {
    const store = createApprovalStore({ clock: () => 1000 });
    const base = { action: 'write', resource: 'doc', requestedBy: { kind: 'user', id: 'u1', capabilities: [] }, requiredApproverKind: 'ceo' as const };
    assert.throws(() => store.request({ ...base, action: 'x'.repeat(257), ttlMs: 1000 }), (error: any) => error instanceof VirError);
    assert.throws(() => store.request({ ...base, ttlMs: Number.POSITIVE_INFINITY }), (error: any) => error instanceof VirError);
    assert.throws(() => store.request({ ...base, ttlMs: 30 * 24 * 60 * 60 * 1000 + 1 }), (error: any) => error instanceof VirError);
    assert.throws(() => store.request({ ...base, resource: 'r'.repeat(2049), ttlMs: 1000 }), (error: any) => error instanceof VirError);
  });

  it('rejects invalid approval list filters', () => {
    const store = createApprovalStore();
    assert.throws(() => store.list({ status: 'unknown' as any }), (error: any) => error instanceof VirError);
  });
});
