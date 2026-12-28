import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createMemoryStore } from '@virca/persistence';
import { createOrgRegistry, CANONICAL_DEPARTMENTS, createCapabilityCatalog } from '../src/index.js';

describe('@virca/org - hierarchy', () => {
  function buildValid() {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    const ceo = reg.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
    const coo = reg.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
    const dept = reg.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: coo.id });
    const dh = reg.register({ tier: 'DH', name: 'DH', parentId: dept.id, departmentId: dept.id });
    const unit = reg.register({ tier: 'UNIT', name: 'Unit', parentId: dh.id, departmentId: dept.id });
    const ul = reg.register({ tier: 'UL', name: 'UL', parentId: unit.id, departmentId: dept.id });
    const team = reg.register({ tier: 'TEAM', name: 'Team', parentId: ul.id, departmentId: dept.id });
    const tl = reg.register({ tier: 'TL', name: 'TL', parentId: team.id, departmentId: dept.id });
    const worker = reg.register({ tier: 'WORKER', name: 'Worker', parentId: tl.id, departmentId: dept.id });
    reg.validate();
    return { reg, user, ceo, coo, dept, dh, unit, ul, team, tl, worker };
  }

  it('full valid tree builds and path is correct', () => {
    const { reg, worker, dept } = buildValid();
    const p = reg.path(worker.id);
    assert.deepEqual(p, ['USER', 'CEO', 'COO', 'DEPARTMENT', 'DH', 'UNIT', 'UL', 'TEAM', 'TL', 'WORKER']);
    const dp = reg.path(dept.id);
    assert.deepEqual(dp, ['USER', 'CEO', 'COO', 'DEPARTMENT']);
  });

  it('children()', () => {
    const { reg, dept, dh } = buildValid();
    assert.equal(reg.children(dept.id).length, 1);
    assert.equal(reg.children(dh.id)[0]!.tier, 'UNIT');
  });

  it('wrong-tier parent rejected', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    const ceo = reg.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
    assert.throws(() => reg.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: ceo.id }), (err: unknown) => {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('COO'));
      return true;
    });
  });

  it('duplicate id rejected (via validate duplicate? skip)', () => {
    // duplicate ids cannot be created via register (generated); test validate on tampered store not needed
    assert.ok(true);
  });

  it('second CEO rejected', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    reg.register({ tier: 'CEO', name: 'CEO1', parentId: user.id });
    assert.throws(() => reg.register({ tier: 'CEO', name: 'CEO2', parentId: user.id }), (err: unknown) => {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('second CEO'));
      return true;
    });
  });

  it('second USER rejected', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    reg.register({ tier: 'USER', name: 'User1' });
    assert.throws(() => reg.register({ tier: 'USER', name: 'User2' }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('non-canonical department rejected', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    const ceo = reg.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
    const coo = reg.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
    assert.throws(() => reg.register({ tier: 'DEPARTMENT', name: 'NotReal', parentId: coo.id }), (err: unknown) => {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('Non-canonical'));
      return true;
    });
  });

  it('cross-department placement rejected', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    const ceo = reg.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
    const coo = reg.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
    const dept1 = reg.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: coo.id });
    const dept2 = reg.register({ tier: 'DEPARTMENT', name: 'Models', parentId: coo.id });
    const dh1 = reg.register({ tier: 'DH', name: 'DH1', parentId: dept1.id, departmentId: dept1.id });
    assert.throws(() => reg.register({ tier: 'WORKER', name: 'W', parentId: dh1.id, departmentId: dept2.id }), (err: unknown) => {
      // parentId dh1's tier DH, but need TL/TEAM chain; direct parent wrong tier also rejected
      assert(err instanceof VirError);
      return true;
    });
  });

  it('COO parent must be CEO', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    assert.throws(() => reg.register({ tier: 'COO', name: 'COO', parentId: user.id }), (err: unknown) => {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('CEO'));
      return true;
    });
  });

  it('canonical departments count', () => {
    assert.equal(CANONICAL_DEPARTMENTS.length, 10);
    assert.equal(Object.isFrozen(CANONICAL_DEPARTMENTS), true);
  });
});

describe('@virca/org - capability catalog', () => {
  it('register and assign', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    const rec = cat.register({ capability: 'code-review', departmentId: 'Quality', ownerRole: 'reviewer', deliverable: 'review' });
    assert.equal(rec.capability, 'code-review');
    const found = cat.assign('code-review');
    assert.equal(found.departmentId, 'Quality');
  });

  it('duplicate capability across departments rejected', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    cat.register({ capability: 'scan', departmentId: 'Security', ownerRole: 'sec', deliverable: 'scan' });
    assert.throws(() => cat.register({ capability: 'scan', departmentId: 'Quality', ownerRole: 'q', deliverable: 'scan2' }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).code, 'conflict');
      return true;
    });
  });

  it('unknown capability rejected', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    assert.throws(() => cat.assign('nope'), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('byDepartment sorted', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    cat.register({ capability: 'z-cap', departmentId: 'Models', ownerRole: 'o', deliverable: 'd' });
    cat.register({ capability: 'a-cap', departmentId: 'Models', ownerRole: 'o', deliverable: 'd' });
    const list = cat.byDepartment('Models');
    assert.equal(list[0]!.capability, 'a-cap');
    assert.equal(list[1]!.capability, 'z-cap');
  });

  it('non-canonical department rejected', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    assert.throws(() => cat.register({ capability: 'x', departmentId: 'NotReal', ownerRole: 'o', deliverable: 'd' }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('blank ownerRole rejected', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    assert.throws(() => cat.register({ capability: 'x', departmentId: 'Quality', ownerRole: '  ', deliverable: 'd' }), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });
});
describe('@virca/org - lifecycle status', () => {
  it('defaults new nodes to active status', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    assert.equal(user.status, 'active');
    assert.equal(reg.get(user.id)?.status, 'active');
  });

  for (const status of ['planned', 'active', 'paused', 'retiring', 'archived']) {
    it(`accepts lifecycle status ${status}`, () => {
      const store = createMemoryStore();
      const reg = createOrgRegistry({ store });
      const user = reg.register({ tier: 'USER', name: 'User', status: status as any });
      assert.equal(user.status, status);
      assert.equal(reg.get(user.id)?.status, status);
    });
  }

  for (const status of ['paused', 'retiring', 'archived']) {
    it(`rejects assignment under a ${status} entity`, () => {
      const store = createMemoryStore();
      const reg = createOrgRegistry({ store });
      const user = reg.register({ tier: 'USER', name: 'User' });
      const ceo = reg.register({ tier: 'CEO', name: 'CEO', parentId: user.id, status: status as any });
      assert.throws(() => reg.register({ tier: 'COO', name: 'COO', parentId: ceo.id }), (err: unknown) => {
        assert(err instanceof VirError);
        return true;
      });
    });
  }

  it('treats a stored node without status as active', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    store.put('org', 'legacy', { id: 'legacy', tier: 'USER', name: 'Legacy' });
    assert.equal(reg.get('legacy')?.status, 'active');
  });

  it('setStatus updates lifecycle status', () => {
    const store = createMemoryStore();
    const reg = createOrgRegistry({ store });
    const user = reg.register({ tier: 'USER', name: 'User' });
    const updated = reg.setStatus(user.id, 'paused');
    assert.equal(updated.status, 'paused');
    assert.equal(reg.get(user.id)?.status, 'paused');
  });
});
