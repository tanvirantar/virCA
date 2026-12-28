import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createUL } from '../src/index.js';

describe('@virca/ul', () => {
  it('registers multiple teams', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1', defaultCapacity: 2 });
    ul.registerTeam('t1');
    ul.registerTeam('t2', 3);
    assert.equal(ul.listTeams().length, 2);
  });
  it('refuses duplicate team and invalid capacity', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1' });
    ul.registerTeam('t1');
    assert.throws(() => ul.registerTeam('t1'), (e: unknown) => e instanceof VirError);
    assert.throws(() => ul.registerTeam('t2', 0), (e: unknown) => e instanceof VirError);
  });
  it('enforces capacity and queues', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1', defaultCapacity: 1 });
    ul.registerTeam('t1', 1);
    ul.assignToTeam('t1', 'w1');
    assert.throws(() => ul.assignToTeam('t1', 'w2'), (e: unknown) => e instanceof VirError);
    ul.queueWork('w2');
    assert.deepEqual(ul.clearQueue(), ['w2']);
  });
  it('delegates to least loaded team', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1', defaultCapacity: 2 });
    ul.registerTeam('t1', 2);
    ul.registerTeam('t2', 2);
    const a1 = ul.delegateWork('w1');
    const a2 = ul.delegateWork('w2');
    assert.notEqual(a1.childId, a2.childId);
  });
  it('reassigns work', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1', defaultCapacity: 2 });
    ul.registerTeam('t1', 2);
    ul.registerTeam('t2', 2);
    ul.assignToTeam('t1', 'w1');
    const r = ul.reassignWork('w1', 't1', 't2');
    assert.equal(r.from, 't1');
    assert.equal(r.to, 't2');
  });
  it('escalates to DH', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1' });
    const e = ul.escalate('boom', { workId: 'w1' }, 'failed');
    assert.equal(e.to, 'dh1');
  });
  it('rolls up and propagates failure', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1' });
    ul.registerTeam('t1');
    ul.registerTeam('t2');
    ul.assignToTeam('t1', 'w1');
    ul.assignToTeam('t2', 'w2');
    const onFail = ul.onTeamFailure('t1', 'w1', 'boom');
    assert.equal(onFail.blocked, true);
    const r = ul.rollup();
    assert.equal(r.failed, 1);
    assert.equal(r.status, 'failed');
  });
  it('checks delegation authority', () => {
    const ul = createUL({ id: 'ul1', name: 'UL', unitId: 'unit1', dhId: 'dh1' });
    assert.equal(ul.canDelegateTo('TEAM'), true);
    assert.equal(ul.canDelegateTo('WORKER'), false);
  });
});
