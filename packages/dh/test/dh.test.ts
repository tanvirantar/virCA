import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createDH } from '../src/index.js';

describe('@virca/dh', () => {
  it('registers multiple units and tracks load', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1', defaultCapacity: 1 });
    const u1 = dh.registerUnit('u1');
    const u2 = dh.registerUnit('u2', 2);
    assert.equal(dh.listUnits().length, 2);
    assert.equal(u1.capacity, 1);
    assert.equal(u2.capacity, 2);
  });

  it('refuses duplicate unit and invalid capacity', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1' });
    dh.registerUnit('u1');
    assert.throws(() => dh.registerUnit('u1'), (e: unknown) => e instanceof VirError);
    assert.throws(() => dh.registerUnit('u2', 0), (e: unknown) => e instanceof VirError);
  });

  it('enforces capacity and queues overflow', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1', defaultCapacity: 1 });
    dh.registerUnit('u1', 1);
    dh.assignToUnit('u1', 'w1');
    assert.throws(() => dh.assignToUnit('u1', 'w2'), (e: unknown) => e instanceof VirError);
    dh.queueWork('w2');
    assert.deepEqual(dh.queuedWork(), ['w2']);
    assert.deepEqual(dh.clearQueue(), ['w2']);
  });

  it('delegates to least loaded unit', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1', defaultCapacity: 2 });
    dh.registerUnit('u1', 2);
    dh.registerUnit('u2', 2);
    const a1 = dh.delegateWork('w1');
    const a2 = dh.delegateWork('w2');
    assert.notEqual(a1.childId, a2.childId);
  });

  it('reassigns work between units', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1', defaultCapacity: 2 });
    dh.registerUnit('u1', 2);
    dh.registerUnit('u2', 2);
    dh.assignToUnit('u1', 'w1');
    const r = dh.reassignWork('w1', 'u1', 'u2');
    assert.equal(r.from, 'u1');
    assert.equal(r.to, 'u2');
    assert.equal(dh.findUnit('u1')?.load, 0);
    assert.equal(dh.findUnit('u2')?.load, 1);
  });

  it('escalates with structured context', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1' });
    const e = dh.escalate('boom', { workId: 'w1' }, 'failed');
    assert.equal(e.from, 'dh1');
    assert.equal(e.to, 'dept1');
    assert.equal(e.failedState, 'failed');
    assert.equal((e.context as any).workId, 'w1');
  });

  it('rolls up unit statuses and propagates failure', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1' });
    dh.registerUnit('u1');
    dh.registerUnit('u2');
    // mutate statuses via assign then failure
    dh.assignToUnit('u1', 'w1');
    dh.assignToUnit('u2', 'w2');
    const onFail = dh.onUnitFailure('u1', 'w1', 'boom');
    assert.equal(onFail.blocked, true);
    const r = dh.rollup();
    assert.equal(r.failed, 1);
    assert.equal(r.status, 'failed');
  });

  it('checks authority limits', () => {
    const dh = createDH({ id: 'dh1', name: 'DH', departmentId: 'dept1' });
    assert.equal(dh.canAssignTo('UNIT'), true);
    assert.equal(dh.canAssignTo('TEAM'), false);
  });
});
