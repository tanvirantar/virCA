import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createUnit } from '../src/index.js';

describe('@virca/unit', () => {
  it('registers multiple teams', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 2 });
    u.registerTeam('t1');
    u.registerTeam('t2', 3);
    assert.equal(u.listTeams().length, 2);
    assert.equal(u.findTeam('t2')?.capacity, 3);
  });
  it('refuses duplicate team and invalid capacity', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    u.registerTeam('t1');
    assert.throws(() => u.registerTeam('t1'), (e: unknown) => e instanceof VirError);
    assert.throws(() => u.registerTeam('t2', 0), (e: unknown) => e instanceof VirError);
  });
  it('enforces capacity and queues', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 1 });
    u.registerTeam('t1', 1);
    u.assignToTeam('t1', 'w1');
    assert.throws(() => u.assignToTeam('t1', 'w2'), (e: unknown) => e instanceof VirError);
    u.queueWork('w2');
    assert.deepEqual(u.clearQueue(), ['w2']);
  });
  it('delegates to least loaded team', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 2 });
    u.registerTeam('t1', 2);
    u.registerTeam('t2', 2);
    const a1 = u.delegateWork('w1');
    const a2 = u.delegateWork('w2');
    assert.notEqual(a1.childId, a2.childId);
  });
  it('reassigns work', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 2 });
    u.registerTeam('t1', 2);
    u.registerTeam('t2', 2);
    u.assignToTeam('t1', 'w1');
    const r = u.reassignWork('w1', 't1', 't2');
    assert.equal(r.from, 't1');
    assert.equal(r.to, 't2');
  });
  it('escalates to DH', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    const e = u.escalate('boom', { workId: 'w1' }, 'failed');
    assert.equal(e.to, 'dh1');
    assert.equal(e.failedState, 'failed');
  });
  it('rolls up and propagates failure', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    u.registerTeam('t1');
    u.registerTeam('t2');
    u.assignToTeam('t1', 'w1');
    u.assignToTeam('t2', 'w2');
    const onFail = u.onTeamFailure('t1', 'w1', 'boom');
    assert.equal(onFail.blocked, true);
    const r = u.rollup();
    assert.equal(r.failed, 1);
    assert.equal(r.status, 'failed');
  });
  it('checks containment', () => {
    const u = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    assert.equal(u.canContain('TEAM'), true);
    assert.equal(u.canContain('WORKER'), false);
  });
});
