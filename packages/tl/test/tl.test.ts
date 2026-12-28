import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createTL } from '../src/index.js';

describe('@virca/tl', () => {
  it('registers multiple workers', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1', defaultCapacity: 2 });
    tl.registerWorker('w1');
    tl.registerWorker('w2', 2);
    assert.equal(tl.listWorkers().length, 2);
  });
  it('refuses duplicate worker and invalid capacity', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1' });
    tl.registerWorker('w1');
    assert.throws(() => tl.registerWorker('w1'), (e: unknown) => e instanceof VirError);
    assert.throws(() => tl.registerWorker('w2', 0), (e: unknown) => e instanceof VirError);
  });
  it('enforces capacity and queues', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1', defaultCapacity: 1 });
    tl.registerWorker('w1', 1);
    tl.assignToWorker('w1', 'task1');
    assert.throws(() => tl.assignToWorker('w1', 'task2'), (e: unknown) => e instanceof VirError);
    tl.queueWork('task2');
    assert.deepEqual(tl.clearQueue(), ['task2']);
  });
  it('delegates to least loaded worker', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1', defaultCapacity: 2 });
    tl.registerWorker('w1', 2);
    tl.registerWorker('w2', 2);
    const a1 = tl.delegateWork('task1');
    const a2 = tl.delegateWork('task2');
    assert.notEqual(a1.childId, a2.childId);
  });
  it('reassigns work', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1', defaultCapacity: 2 });
    tl.registerWorker('w1', 2);
    tl.registerWorker('w2', 2);
    tl.assignToWorker('w1', 'task1');
    const r = tl.reassignWork('task1', 'w1', 'w2');
    assert.equal(r.from, 'w1');
    assert.equal(r.to, 'w2');
  });
  it('escalates to UL', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1' });
    const e = tl.escalate('boom', { workId: 'task1' }, 'failed');
    assert.equal(e.to, 'ul1');
  });
  it('rolls up and propagates failure', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1' });
    tl.registerWorker('w1');
    tl.registerWorker('w2');
    tl.assignToWorker('w1', 'task1');
    tl.assignToWorker('w2', 'task2');
    const onFail = tl.onWorkerFailure('w1', 'task1', 'boom');
    assert.equal(onFail.blocked, true);
    const r = tl.rollup();
    assert.equal(r.failed, 1);
    assert.equal(r.status, 'failed');
  });
  it('checks supervision authority', () => {
    const tl = createTL({ id: 'tl1', name: 'TL', teamId: 'team1', ulId: 'ul1' });
    assert.equal(tl.canSupervise('WORKER'), true);
    assert.equal(tl.canSupervise('TEAM'), false);
  });
});
