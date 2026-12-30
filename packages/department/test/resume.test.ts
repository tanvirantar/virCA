import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryStore } from '@virca/persistence';
import { createOrgRegistry } from '@virca/org';
import { createCapabilityCatalog } from '@virca/org';
import { createWorkerEngine } from '@virca/worker';
import { createTaskStore } from '@virca/taskstore';
import { createDepartmentRuntime } from '../src/index.js';
import { createCanonicalId } from '@virca/contracts';

function buildOrg() {
  const store = createMemoryStore();
  const org = createOrgRegistry({ store });
  const user = org.register({ tier: 'USER', name: 'User' });
  const ceo = org.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
  const coo = org.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
  const dept = org.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: coo.id });
  org.register({ tier: 'DH', name: 'DH', parentId: dept.id, departmentId: dept.id });
  return { org, dept };
}

function allowProjectBash(root: string): void {
  const dir = path.join(root, '.virca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
}

describe('@virca/department - resume', () => {
  it('resumes a failed task, writes a file, and runs verification', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-resume-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
    let calls = 0;
    const workerInstance: any = { id: w.id, name: 'w1', capability: 'process', validateInput() {}, async execute() { calls++; fs.writeFileSync(path.join(root, 'out.txt'), 'done'); return { ok: true, cwd: root }; } };
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });

    const task = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    tasks.setState(task.id, 'ready');
    tasks.setState(task.id, 'running');
    tasks.setState(task.id, 'failed');

    const res: any = await runtime.resume(task.id);
    assert.equal(res.status, 'completed');
    assert.equal(calls, 1);
    assert.ok(fs.existsSync(path.join(root, 'out.txt')));
  });

  it('skips a step that is already done', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-resume-skip-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
    let calls = 0;
    const workerInstance: any = { id: w.id, name: 'w1', capability: 'process', validateInput() {}, async execute() { calls++; return { ok: true, cwd: root }; } };
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });

    const task = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    tasks.setState(task.id, 'ready');
    tasks.setState(task.id, 'running');
    tasks.setResult(task.id, { ok: true, cwd: root });
    tasks.setResumeState(task.id, { goal: 'g', plan: task.plan, completedSteps: ['change'], filesChanged: [], pendingApprovals: [], resumable: true });
    tasks.setState(task.id, 'failed');

    const res: any = await runtime.resume(task.id);
    assert.equal(calls, 0);
    assert.ok(res.status === 'completed' || res.status === 'completed_with_warnings');
  });

  it('re-runs verification for completed-with-warnings work without repeating the worker change', async () => {
    const { org, dept } = buildOrg();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-resume-verify-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
    let calls = 0;
    const workerInstance: any = { id: w.id, name: 'w1', capability: 'process', validateInput() {}, async execute() { calls++; return { ok: true, cwd: root }; } };
    const engine = createWorkerEngine({ registry: new Map([[w.id, workerInstance]]) });
    const tasks = createTaskStore({ store: createMemoryStore() });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const task = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    tasks.setState(task.id, 'ready');
    tasks.setState(task.id, 'running');
    tasks.setResult(task.id, { ok: true, cwd: root });
    tasks.setResumeState(task.id, { goal: 'verify completed work', completedSteps: ['change'], filesChanged: [], pendingApprovals: [], resumable: true, verificationStatus: 'unknown' });
    tasks.setState(task.id, 'completed');
    const resumed: any = await runtime.resume(task.id);
    assert.equal(calls, 0);
    assert.equal(resumed.status, 'completed');
    assert.equal(tasks.get(task.id)?.verificationStatus, 'passed');
  });

  it('requires an explicit retry decision after startup interruption recovery', async () => {
    const { org, dept } = buildOrg();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    let calls = 0;
    const workerInstance: any = { id: w.id, name: 'w1', capability: 'process', validateInput() {}, async execute() { calls++; return { ok: true }; } };
    const engine = createWorkerEngine({ registry: new Map([[w.id, workerInstance]]) });
    const tasks = createTaskStore({ store: createMemoryStore(), clock: () => 1000 });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const task = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    tasks.setState(task.id, 'ready');
    tasks.setState(task.id, 'running');
    tasks.recoverOnStartup();

    const gated = await runtime.resume(task.id);
    assert.equal(gated.status, 'recovery_required');
    assert.equal(calls, 0);

    tasks.authorizeRecoveryRetry(task.id);
    const resumed = await runtime.resume(task.id);
    assert.equal(resumed.status, 'completed_with_warnings');
    assert.equal(calls, 1);
  });

  it('stops at a pending approval', async () => {
    const { org, dept } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const engine = createWorkerEngine({ registry: new Map() });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const task = tasks.create({ assignmentId: createCanonicalId('asn'), department: dept.id, capability: 'process', correlationId: createCanonicalId('cor') });
    tasks.setState(task.id, 'ready');
    tasks.setState(task.id, 'running');
    tasks.setState(task.id, 'blocked');
    tasks.setResumeState(task.id, { goal: 'g', plan: task.plan, completedSteps: [], filesChanged: [], pendingApprovals: [{ approvalId: 'a1' }], resumable: true });
    const res: any = await runtime.resume(task.id);
    assert.equal(res.status, 'awaiting_approval');
  });

  it('reports a missing task plainly', async () => {
    const { org } = buildOrg();
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    const workerReg = { find: () => [], get: () => null, register: () => null, list: () => [] } as any;
    const engine = createWorkerEngine({ registry: new Map() });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });
    const res: any = await runtime.resume('nope');
    assert.equal(res.status, 'missing');
  });
});
