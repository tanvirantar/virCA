import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createUnit } from '../src/index.js';

describe('@virca/unit', () => {
  it('registers multiple Unit Leaders', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 2 });
    unit.registerUL('ul1');
    unit.registerUL('ul2', 3);
    assert.equal(unit.listULs().length, 2);
    assert.equal(unit.findUL('ul2')?.capacity, 3);
  });

  it('refuses duplicate Unit Leaders and invalid capacity', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    unit.registerUL('ul1');
    assert.throws(() => unit.registerUL('ul1'), (error: unknown) => error instanceof VirError);
    assert.throws(() => unit.registerUL('ul2', 0), (error: unknown) => error instanceof VirError);
  });

  it('enforces UL capacity and queues work', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 1 });
    unit.registerUL('ul1');
    unit.assignToUL('ul1', 'w1');
    assert.throws(() => unit.assignToUL('ul1', 'w2'), (error: unknown) => error instanceof VirError);
    unit.queueWork('w2');
    assert.deepEqual(unit.clearQueue(), ['w2']);
  });

  it('delegates to the least-loaded Unit Leader', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    unit.registerUL('ul1');
    unit.registerUL('ul2');
    const first = unit.delegateWork('w1');
    const second = unit.delegateWork('w2');
    assert.notEqual(first.childId, second.childId);
  });

  it('round-robins equal-load Unit Leaders without starving a registered peer', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1', defaultCapacity: 4 });
    unit.registerUL('ul1', 4);
    unit.registerUL('ul2', 4);
    assert.deepEqual(
      [unit.delegateWork('w1').childId, unit.delegateWork('w2').childId, unit.delegateWork('w3').childId, unit.delegateWork('w4').childId],
      ['ul1', 'ul2', 'ul1', 'ul2'],
    );
  });

  it('reassigns work between Unit Leaders', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    unit.registerUL('ul1');
    unit.registerUL('ul2');
    unit.assignToUL('ul1', 'w1');
    const result = unit.reassignWork('w1', 'ul1', 'ul2');
    assert.equal(result.from, 'ul1');
    assert.equal(result.to, 'ul2');
  });

  it('rejects reassignment without reserved work and skips failed leaders', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    unit.registerUL('ul1');
    unit.registerUL('ul2');
    assert.throws(() => unit.reassignWork('w1', 'ul1', 'ul2'), (error: unknown) => error instanceof VirError);
    unit.assignToUL('ul1', 'w1');
    unit.onULFailure('ul1', 'w1', 'boom');
    assert.equal(unit.selectUL(), 'ul2');
  });

  it('escalates to the Department Head', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    const escalation = unit.escalate('boom', { workId: 'w1' }, 'failed');
    assert.equal(escalation.to, 'dh1');
    assert.equal(escalation.failedState, 'failed');
  });

  it('rolls up Unit Leader failures', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    unit.registerUL('ul1');
    unit.registerUL('ul2');
    unit.assignToUL('ul1', 'w1');
    unit.assignToUL('ul2', 'w2');
    const failure = unit.onULFailure('ul1', 'w1', 'boom');
    assert.equal(failure.blocked, true);
    assert.equal(failure.escalation?.to, 'dh1');
    const rollup = unit.rollup();
    assert.equal(rollup.failed, 1);
    assert.equal(rollup.status, 'failed');
  });

  it('only contains Unit Leaders, not Teams or Workers', () => {
    const unit = createUnit({ id: 'u1', name: 'Unit', dhId: 'dh1' });
    assert.equal(unit.canContain('UL'), true);
    assert.equal(unit.canContain('TEAM'), false);
    assert.equal(unit.canContain('WORKER'), false);
  });
});
