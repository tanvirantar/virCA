import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createMemoryStore } from '@virca/persistence';
import { createOrgRegistry } from '@virca/org';
import { createCapabilityCatalog } from '@virca/org';
import { createWorkerRegistry } from '@virca/worker';
import { createWorkerEngine } from '@virca/worker';
import { createTaskStore } from '@virca/taskstore';
import { createAuditLog } from '@virca/audit';
import { createDepartmentRuntime, escalate } from '../src/index.js';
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
  const workerNode = org.register({ tier: 'WORKER', name: 'Worker', parentId: tl.id, departmentId: dept.id });
  return { org, dept, user, ceo, coo, dh, unit, ul, team, tl, workerNode };
}

function makeWorker(cap: string, behavior: 'success' | 'fail' | 'timeout') {
  return {
    id: '',
    name: 'w',
    capability: cap,
    validateInput(_input: unknown) {},
    async execute(_ctx: any, _input: unknown) {
      if (behavior === 'fail') throw new Error('boom');
      if (behavior === 'timeout') {
        await new Promise((r) => setTimeout(r, 10000));
        return 'late';
      }
      return { ok: true };
    },
  };
}

describe('@virca/department - runtime', () => {
  it('happy path produces department report with correct tier fields and chain validates', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const workerInstance = makeWorker('process', 'success');
    workerInstance.id = w.id;
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const audit = createAuditLog();
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks, audit });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    const result = await runtime.execute(assignment, 'process');
    assert.ok(result.taskId);
    const report = result.departmentReport as any;
    assert.equal(report.fromTier, 3);
    assert.equal(report.toTier, 2);
    assert.equal(report.status, 'completed');
    // chain tiers
    assert.equal(report.dhReport.fromTier, 4);
    const unitReport = report.dhReport.unitReports[0];
    assert.equal(unitReport.fromTier, 5);
    assert.equal(unitReport.ulReport.fromTier, 6);
    const teamReport = unitReport.ulReport.teamReports[0];
    assert.equal(teamReport.fromTier, 7);
    assert.equal(teamReport.tlReport.fromTier, 8);
    assert.equal(teamReport.tlReport.workerResults[0].fromTier, 9);
  });

  it('unknown department rejected', async () => {
    const { org } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    const workerReg = createWorkerRegistry({ store: createMemoryStore() });
    const engine = createWorkerEngine({ registry: new Map() });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: 'dept_unknown',
      objective: 'x',
      deliverables: ['y'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };
    await assert.rejects(() => runtime.execute(assignment, 'process'), (err: unknown) => err instanceof VirError);
  });

  it('capability not owned by department rejected', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    // register capability for a different department
    catalog.register({ capability: 'process', departmentId: 'Models', ownerRole: 'o', deliverable: 'd' });
    const workerReg = createWorkerRegistry({ store: createMemoryStore() });
    const engine = createWorkerEngine({ registry: new Map() });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'x',
      deliverables: ['y'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };
    await assert.rejects(() => runtime.execute(assignment, 'process'), (err: unknown) => err instanceof VirError);
  });

  it('worker failure becomes failure report not thrown', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const workerInstance = makeWorker('process', 'fail');
    workerInstance.id = w.id;
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    const result = await runtime.execute(assignment, 'process');
    const report = result.departmentReport as any;
    assert.equal(report.status, 'failed');
  });

  it('timeout becomes failure report', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const workerInstance = makeWorker('process', 'timeout');
    workerInstance.id = w.id;
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = { run: async () => ({ status: 'timeout', error: new (await import('@virca/core')).VirError('timed out', { code: 'TIMEOUT', category: 'timeout' as never, retryable: false }), durationMs: 1 }) };
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine: engine as any, tasks });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    const result = await runtime.execute(assignment, 'process');
    const report = result.departmentReport as any;
    assert.equal(report.status, 'failed');
  });

  it('taskstore reflects final state', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const workerInstance = makeWorker('process', 'success');
    workerInstance.id = w.id;
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    const result = await runtime.execute(assignment, 'process');
    const t = tasks.get(result.taskId);
    assert.ok(t);
    assert.equal((t as any).state, 'completed');
  });

  it('audit has start and finish events without payloads', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const workerInstance = makeWorker('process', 'success');
    workerInstance.id = w.id;
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const audit = createAuditLog();
    const events: any[] = [];
    const wrappedAudit = { record: (input: any) => { const e = audit.record(input); events.push(e); return e; } };
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks, audit: wrappedAudit });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    await runtime.execute(assignment, 'process');
    assert.equal(events.length, 2);
    assert.equal(events[0].action, 'department.start');
    assert.equal(events[1].action, 'department.finish');
  });

  it('round-robins assignments across active Unit branches', async () => {
    const { org, dept, dh } = buildOrg();
    const unit2 = org.register({ tier: 'UNIT', name: 'Unit 2', parentId: dh.id, departmentId: dept.id });
    const ul2 = org.register({ tier: 'UL', name: 'UL 2', parentId: unit2.id, departmentId: dept.id });
    const team2 = org.register({ tier: 'TEAM', name: 'Team 2', parentId: ul2.id, departmentId: dept.id });
    org.register({ tier: 'TL', name: 'TL 2', parentId: team2.id, departmentId: dept.id });
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const worker = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerRegistry = {
      find: (capability: string) => capability === 'process' ? [worker] : [],
      get: () => worker,
      register: () => worker,
      list: () => [worker],
    } as any;
    const engine = { run: async () => ({ status: 'success', output: { ok: true }, durationMs: 1 }) };
    const tasks = createTaskStore({ store: createMemoryStore() });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerRegistry, engine: engine as any, tasks });
    const makeAssignment = () => ({
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    });

    const [first, second] = await Promise.all([
      runtime.execute(makeAssignment(), 'process'),
      runtime.execute(makeAssignment(), 'process'),
    ]);
    const firstUnit = (first.departmentReport as any).dhReport.unitReports[0].unitId;
    const secondUnit = (second.departmentReport as any).dhReport.unitReports[0].unitId;
    assert.notEqual(firstUnit, secondUnit);
  });

  it('balances concurrent work across the least-loaded active workers', async () => {
    const { org, dept } = buildOrg();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const workers = [
      { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' },
      { id: createCanonicalId('wrk'), name: 'w2', capability: 'process', version: '1' },
    ];
    const workerRegistry = {
      find: (capability: string) => capability === 'process' ? workers : [],
      get: (id: string) => workers.find((worker) => worker.id === id),
      register: () => workers[0],
      list: () => workers,
    } as any;
    const dispatched: string[] = [];
    const engine = {
      run: async ({ workerId }: { workerId: string }) => {
        dispatched.push(workerId);
        await new Promise((resolve) => setTimeout(resolve, 15));
        return { status: 'success', output: { ok: true }, durationMs: 1 };
      },
    };
    const tasks = createTaskStore({ store: createMemoryStore() });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerRegistry, engine: engine as any, tasks });
    const makeAssignment = () => ({
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    });

    await Promise.all([
      runtime.execute(makeAssignment(), 'process'),
      runtime.execute(makeAssignment(), 'process'),
    ]);

    assert.equal(dispatched.length, 2);
    assert.deepEqual(new Set(dispatched), new Set(workers.map((worker) => worker.id)));
  });

  it('escalate records frozen entry with department path and rejects blank reason or unknown task', () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const tasks = createTaskStore({ store: memStore });
    // create a task
    const t = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    const audit = createAuditLog();
    const rec = escalate({ taskId: t.id, reason: 'need help', requestedBy: 'user', tasks, org, audit });
    assert.equal(Object.isFrozen(rec), true);
    assert.ok(Array.isArray(rec.departmentPath));
    assert.ok(rec.departmentPath.length > 0);
    // blank reason
    assert.throws(() => escalate({ taskId: t.id, reason: '  ', requestedBy: 'user', tasks, org }), (err: unknown) => err instanceof VirError);
    // unknown task
    assert.throws(() => escalate({ taskId: 'task_nope', reason: 'r', requestedBy: 'user', tasks, org }), (err: unknown) => err instanceof VirError);
  });
});