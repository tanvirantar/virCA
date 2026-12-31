import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';

function makeConfig(dir: string) {
  return { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 2, maxQueueDepth: 10, defaultTimeoutMs: 5000 }, providers: {}, org: { enabledDepartments: ['Engineering'] } } as any;
}

describe('e2e: real flow', () => {
  it('complete request through CEO -> department -> worker succeeds', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-real-'));
    const runtime = createRuntime({ config: makeConfig(dir) });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
    const res = await flow.submit(raw);
    assert.equal(res.status, 'completed');
    assert.equal(res.departments.length, 1);
    assert.equal(res.departments[0]!.departmentName, 'Engineering');
    assert.equal(res.departments[0]!.status, 'completed');
    assert.ok(res.taskIds.length >= 1);
  });

  it('failure path: worker throws -> partial/failed and no false success', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-real-fail-'));
    const runtime = createRuntime({ config: makeConfig(dir) });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const w = runtime.workerRegistry.list()[0]!;
    runtime.workerEngineRegistry.set(w.id, { id: w.id, name: 'we', capability: 'process', validateInput() {}, async execute() { throw new Error('boom'); } } as any);
    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
    const res = await flow.submit(raw);
    assert.notEqual(res.status, 'completed');
    assert.ok(res.departments.some((d: any) => d.status !== 'completed'));
  });

  it('cancellation/timeout path: hanging worker fails department', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-real-cancel-'));
    const runtime = createRuntime({ config: makeConfig(dir) });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const w = runtime.workerRegistry.list()[0]!;
    runtime.workerEngineRegistry.set(w.id, { id: w.id, name: 'we', capability: 'process', validateInput() {}, async execute() { return new Promise(() => {}); } } as any);
    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
    const res = await flow.submit(raw);
    assert.notEqual(res.status, 'completed');
  });

  it('task state can be cancelled', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-real-state-'));
    const runtime = createRuntime({ config: makeConfig(dir) });
    const t = runtime.taskStore.create({ assignmentId: 'a', department: 'Engineering', capability: 'process', correlationId: 'c' });
    runtime.taskStore.setState(t.id, 'ready');
    const updated = runtime.taskStore.setState(t.id, 'cancelled');
    assert.equal(updated.state, 'cancelled');
  });
});
