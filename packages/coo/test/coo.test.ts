import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createMemoryStore } from '@virca/persistence';
import { createOrgRegistry } from '@virca/org';
import { createCapabilityCatalog } from '@virca/org';
import { createTaskStore } from '@virca/taskstore';
import { createAuditLog } from '@virca/audit';
import { createDepartmentRuntime } from '@virca/department';
import { createPlanner, createCOO } from '../src/index.js';
import { createCanonicalId } from '@virca/contracts';

function buildOrg() {
  const store = createMemoryStore();
  const org = createOrgRegistry({ store });
  const user = org.register({ tier: 'USER', name: 'User' });
  const ceo = org.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
  const coo = org.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
  const dept = org.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: coo.id });
  const dh = org.register({ tier: 'DH', name: 'DH', parentId: dept.id, departmentId: dept.id });
  const unit = org.register({ tier: 'UNIT', name: 'Unit', parentId: dh.id, departmentId: dept.id });
  const ul = org.register({ tier: 'UL', name: 'UL', parentId: unit.id, departmentId: dept.id });
  const team = org.register({ tier: 'TEAM', name: 'Team', parentId: ul.id, departmentId: dept.id });
  const tl = org.register({ tier: 'TL', name: 'TL', parentId: team.id, departmentId: dept.id });
  org.register({ tier: 'WORKER', name: 'Worker', parentId: tl.id, departmentId: dept.id });
  return { org, dept };
}

function makeWorker() {
  return {
    id: createCanonicalId('wrk'),
    name: 'w',
    capability: 'x',
    validateInput() {},
    async execute() { return { ok: true }; },
  };
}

function makeEngine(failKeys: string[] = []) {
  return {
    run: async (input: any) => {
      const asn = input.input;
      const key = Array.isArray(asn?.deliverables) ? asn.deliverables[0] : '';
      if (failKeys.includes(key)) {
        return { status: 'failure', error: new VirError('boom', { code: 'FAIL', category: 'execution', retryable: false }), durationMs: 1 };
      }
      return { status: 'success', output: { ok: true }, durationMs: 1 };
    },
  } as any;
}

function setup(opts?: { failKeys?: string[] }) {
  const { org, dept } = buildOrg();
  const catalogStore = createMemoryStore();
  const catalog = createCapabilityCatalog({ store: catalogStore });
  catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
  catalog.register({ capability: 'analyze', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out2' });

  const w = makeWorker();
  const memStore = createMemoryStore();
  const tasks = createTaskStore({ store: memStore });
  const runtime = createDepartmentRuntime({
    org,
    catalog,
    workers: { find: (cap: string) => [ { id: w.id, name: 'w', capability: cap, version: '1' } ], get: () => ({ id: w.id }), register: () => ({ id: w.id }), list: () => [] } as any,
    engine: makeEngine(opts?.failKeys ?? []),
    tasks,
    audit: createAuditLog(),
  });

  const departments = new Map<string, any>();
  departments.set(dept.id, runtime);

  const planner = createPlanner({ org, catalog });
  const coo = createCOO({ planner, departments, tasks, audit: createAuditLog(), clock: () => Date.now() });
  return { org, dept, planner, coo, tasks };
}

describe('@virca/coo - planner', () => {
  it('plan maps capabilities to departments', () => {
    const { planner } = setup();
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'do a' },
        { key: 'b', capability: 'analyze', objective: 'do b', dependsOn: ['a'] },
      ],
    });
    assert.equal(plan.packages.length, 2);
    assert.equal(plan.packages[0]!.departmentName, 'Engineering');
    assert.equal(plan.packages[0]!.capability, 'process');
  });

  it('unknown capability rejected', () => {
    const { planner } = setup();
    assert.throws(() => planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [{ key: 'a', capability: 'nope', objective: 'x' }],
    }), (err: unknown) => err instanceof VirError);
  });

  it('duplicate key rejected', () => {
    const { planner } = setup();
    assert.throws(() => planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'x' },
        { key: 'a', capability: 'analyze', objective: 'y' },
      ],
    }), (err: unknown) => err instanceof VirError);
  });

  it('cycle rejected with path', () => {
    const { planner } = setup();
    assert.throws(() => planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'x', dependsOn: ['b'] },
        { key: 'b', capability: 'analyze', objective: 'y', dependsOn: ['a'] },
      ],
    }), (err: unknown) => {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('->'));
      return true;
    });
  });

  it('blank objective rejected', () => {
    const { planner } = setup();
    assert.throws(() => planner.plan({
      objective: '  ',
      acceptanceCriteria: ['done'],
      workPackages: [{ key: 'a', capability: 'process', objective: 'x' }],
    }), (err: unknown) => err instanceof VirError);
  });
});

describe('@virca/coo - assignment', () => {
  it('non-department assignment target rejected', () => {
    const { coo } = setup();
    const fakePlan = {
      id: createCanonicalId('res'),
      objective: 'x',
      createdAt: new Date().toISOString(),
      packages: [{ key: 'a', departmentId: 'unit_123', departmentName: 'U', capability: 'process', objective: 'x', dependsOn: [] }],
    } as any;
    assert.throws(() => coo.assign(fakePlan), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
  });
});

describe('@virca/coo - run', () => {
  it('completed status when all succeed', async () => {
    const { planner, coo } = setup();
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'do a' },
        { key: 'b', capability: 'analyze', objective: 'do b', dependsOn: ['a'] },
      ],
    });
    const result = await coo.run(plan);
    assert.equal(result.status, 'completed');
    assert.equal(result.packages.length, 2);
  });

  it('partial status when some fail', async () => {
    const { planner, coo } = setup({ failKeys: ['b'] });
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'do a' },
        { key: 'b', capability: 'analyze', objective: 'do b' },
      ],
    });
    const result = await coo.run(plan);
    assert.equal(result.status, 'partial');
  });

  it('failed status when none succeed', async () => {
    // override: use a setup where engine always fails
    const { planner: p2, coo: c2 } = setupWithAllFail();
    const plan2 = p2.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [{ key: 'a', capability: 'process', objective: 'do a' }],
    });
    const result = await c2.run(plan2);
    assert.equal(result.status, 'failed');
  });

  it('department failure does not stop independent work', async () => {
    const { planner, coo } = setup({ failKeys: ['a'] });
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'do a' },
        { key: 'b', capability: 'analyze', objective: 'do b' },
      ],
    });
    const result = await coo.run(plan);
    const b = result.packages.find((p: any) => p.key === 'b') as any;
    assert.equal(b!.status, 'completed');
  });

  it('reports validate against shared contract', async () => {
    const { planner, coo } = setup();
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [{ key: 'a', capability: 'process', objective: 'do a' }],
    });
    await coo.run(plan);
    const validated = coo.consolidate() as any[];
    assert.ok(Array.isArray(validated));
    assert.equal(validated.length, 1);
  });

  it('waits for dependencies', async () => {
    const { planner, coo } = setup();
    const plan = planner.plan({
      objective: 'build',
      acceptanceCriteria: ['done'],
      workPackages: [
        { key: 'a', capability: 'process', objective: 'do a' },
        { key: 'b', capability: 'analyze', objective: 'do b', dependsOn: ['a'] },
      ],
    });
    const result = await coo.run(plan);
    assert.equal(result.status, 'completed');
  });
});

function setupWithAllFail() {
  const { org, dept } = buildOrg();
  const catalogStore = createMemoryStore();
  const catalog = createCapabilityCatalog({ store: catalogStore });
  catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
  const w = makeWorker();
  const memStore = createMemoryStore();
  const tasks = createTaskStore({ store: memStore });
  const runtime = createDepartmentRuntime({
    org,
    catalog,
    workers: { find: (cap: string) => [ { id: w.id, name: 'w', capability: cap, version: '1' } ], get: () => ({ id: w.id }), register: () => ({ id: w.id }), list: () => [] } as any,
    engine: { run: async () => ({ status: 'failure', error: new VirError('boom', { code: 'FAIL', category: 'execution', retryable: false }), durationMs: 1 }) } as any,
    tasks,
    audit: createAuditLog(),
  });
  const departments = new Map<string, any>();
  departments.set(dept.id, runtime);
  const planner = createPlanner({ org, catalog });
  const coo = createCOO({ planner, departments, tasks, audit: createAuditLog(), clock: () => Date.now() });
  return { org, dept, planner, coo, tasks };
}
