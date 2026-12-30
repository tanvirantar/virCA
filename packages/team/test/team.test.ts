import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createTeam } from '../src/index.js';

describe('@virca/team', () => {
  it('registers multiple TLs', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1', defaultCapacity: 2 });
    t.registerTL('tl1');
    t.registerTL('tl2', 3);
    assert.equal(t.listTLs().length, 2);
  });
  it('refuses duplicate TL and invalid capacity', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1' });
    t.registerTL('tl1');
    assert.throws(() => t.registerTL('tl1'), (e: unknown) => e instanceof VirError);
    assert.throws(() => t.registerTL('tl2', 0), (e: unknown) => e instanceof VirError);
  });
  it('enforces capacity and queues', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1', defaultCapacity: 1 });
    t.registerTL('tl1', 1);
    t.assignToTL('tl1', 'w1');
    assert.throws(() => t.assignToTL('tl1', 'w2'), (e: unknown) => e instanceof VirError);
    t.queueWork('w2');
    assert.deepEqual(t.clearQueue(), ['w2']);
  });
  it('delegates to least loaded TL', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1', defaultCapacity: 2 });
    t.registerTL('tl1', 2);
    t.registerTL('tl2', 2);
    const a1 = t.delegateWork('w1');
    const a2 = t.delegateWork('w2');
    assert.notEqual(a1.childId, a2.childId);
  });
  it('round-robins equal-load Team Leaders', () => {
    const team = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1', defaultCapacity: 4 });
    team.registerTL('tl1', 4);
    team.registerTL('tl2', 4);
    assert.deepEqual(
      [team.delegateWork('w1').childId, team.delegateWork('w2').childId, team.delegateWork('w3').childId, team.delegateWork('w4').childId],
      ['tl1', 'tl2', 'tl1', 'tl2'],
    );
  });
  it('reassigns work', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1', defaultCapacity: 2 });
    t.registerTL('tl1', 2);
    t.registerTL('tl2', 2);
    t.assignToTL('tl1', 'w1');
    const r = t.reassignWork('w1', 'tl1', 'tl2');
    assert.equal(r.from, 'tl1');
    assert.equal(r.to, 'tl2');
  });
  it('rejects reassignment without reserved work and skips failed leaders', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1' });
    t.registerTL('tl1');
    t.registerTL('tl2');
    assert.throws(() => t.reassignWork('w1', 'tl1', 'tl2'), (e: unknown) => e instanceof VirError);
    t.assignToTL('tl1', 'w1');
    t.onTLFailure('tl1', 'w1', 'boom');
    assert.equal(t.selectTL(), 'tl2');
  });

  it('rejects non-integer default and child capacities', () => {
    assert.throws(() => createTeam({ id: 'team2', name: 'Team', ulId: 'ul1', defaultCapacity: 1.5 }), (e: unknown) => e instanceof VirError);
    const t = createTeam({ id: 'team3', name: 'Team', ulId: 'ul1' });
    assert.throws(() => t.registerTL('tl1', 1.5), (e: unknown) => e instanceof VirError);
  });

  it('escalates to UL', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1' });
    const e = t.escalate('boom', { workId: 'w1' }, 'failed');
    assert.equal(e.to, 'ul1');
  });
  it('rolls up and propagates failure', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1' });
    t.registerTL('tl1');
    t.registerTL('tl2');
    t.assignToTL('tl1', 'w1');
    t.assignToTL('tl2', 'w2');
    const onFail = t.onTLFailure('tl1', 'w1', 'boom');
    assert.equal(onFail.blocked, true);
    const r = t.rollup();
    assert.equal(r.failed, 1);
    assert.equal(r.status, 'failed');
  });
  it('checks containment', () => {
    const t = createTeam({ id: 'team1', name: 'Team', ulId: 'ul1' });
    assert.equal(t.canContain('TL'), true);
    assert.equal(t.canContain('WORKER'), false);
  });
});
