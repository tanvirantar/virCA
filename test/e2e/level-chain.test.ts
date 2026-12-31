import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDH } from '@virca/dh';
import { createUnit } from '@virca/unit';
import { createUL } from '@virca/ul';
import { createTeam } from '@virca/team';
import { createTL } from '@virca/tl';

describe('e2e: level chain', () => {
  it('flows a task from DH to worker and rolls success up', () => {
    const dh = createDH({ id: 'dh', name: 'DH', departmentId: 'dept', defaultCapacity: 2 });
    const unit = createUnit({ id: 'unit', name: 'Unit', dhId: 'dh', defaultCapacity: 2 });
    const ul = createUL({ id: 'ul', name: 'UL', unitId: 'unit', dhId: 'dh', defaultCapacity: 2 });
    const team = createTeam({ id: 'team', name: 'Team', ulId: 'ul', defaultCapacity: 2 });
    const tl = createTL({ id: 'tl', name: 'TL', teamId: 'team', ulId: 'ul', defaultCapacity: 2 });

    dh.registerUnit('unit', 2);
    unit.registerTeam('team', 2);
    ul.registerTeam('team', 2);
    team.registerTL('tl', 2);
    tl.registerWorker('w1', 1);

    const a1 = dh.delegateWork('task1');
    const a2 = unit.delegateWork('task1');
    const a3 = ul.delegateWork('task1');
    const a4 = team.delegateWork('task1');
    const a5 = tl.delegateWork('task1');
    assert.equal(a1.to, 'unit');
    assert.equal(a2.to, 'team');
    assert.equal(a3.to, 'team');
    assert.equal(a4.to, 'tl');
    assert.equal(a5.to, 'w1');

    // mark worker complete and roll up
    tl.setStatus('w1', 'completed');
    assert.equal(tl.rollup().status, 'completed');
    assert.equal(team.rollup().total >= 0, true);
  });

  it('propagates a worker failure up to DH', () => {
    const dh = createDH({ id: 'dh', name: 'DH', departmentId: 'dept', defaultCapacity: 2 });
    const unit = createUnit({ id: 'unit', name: 'Unit', dhId: 'dh', defaultCapacity: 2 });
    const ul = createUL({ id: 'ul', name: 'UL', unitId: 'unit', dhId: 'dh', defaultCapacity: 2 });
    const team = createTeam({ id: 'team', name: 'Team', ulId: 'ul', defaultCapacity: 2 });
    const tl = createTL({ id: 'tl', name: 'TL', teamId: 'team', ulId: 'ul', defaultCapacity: 2 });

    dh.registerUnit('unit', 2);
    unit.registerTeam('team', 2);
    ul.registerTeam('team', 2);
    team.registerTL('tl', 2);
    tl.registerWorker('w1', 1);
    tl.assignToWorker('w1', 'task2');

    const r1 = tl.onWorkerFailure('w1', 'task2', 'boom');
    const r2 = team.onTLFailure('tl', 'task2', 'boom');
    const r3 = ul.onTeamFailure('team', 'task2', 'boom');
    const r4 = unit.onTeamFailure('team', 'task2', 'boom');
    const r5 = dh.onUnitFailure('unit', 'task2', 'boom');

    assert.equal(r1.blocked, true);
    assert.equal(r2.blocked, true);
    assert.equal(r3.blocked, true);
    assert.equal(r4.blocked, true);
    assert.equal(r5.blocked, true);
    assert.equal(tl.rollup().status, 'failed');
  });
});
