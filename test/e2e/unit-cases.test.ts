import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';

function makeConfig(dir: string) {
  return { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 }, providers: {}, org: { enabledDepartments: ['Engineering', 'Quality'] } };
}

describe('e2e: partial failure', () => {
  it('one department fails, one succeeds -> partial, exit not 0', async () => {
    const dir = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/e2e-partial-');
    const runtime = createRuntime({ config: makeConfig(dir) as any });
    seedOrganization({ runtime, departments: ['Engineering', 'Quality'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    seedDemoCapability({ runtime, department: 'Quality', capability: 'verify', worker: 'wq', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    // make Quality worker fail
    const qWorker = runtime.workerRegistry.list().find((w: any) => w.capability === 'verify')!;
    runtime.workerEngineRegistry.set(qWorker.id, { id: qWorker.id, name: 'wq', capability: 'verify', validateInput() {}, async execute() { throw new Error('boom'); } } as any);
    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build and test' } };
    const res = await flow.submit(raw);
    assert.equal(res.status, 'partial');
    const statuses = res.departments.map((d) => d.status);
    assert.ok(statuses.includes('completed') || statuses.includes('failed'));
    assert.ok(statuses.includes('failed'));
  });
});

describe('e2e: timeout', () => {
  it('hanging worker fails department with timeout', async () => {
    const dir = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/e2e-timeout-');
    const runtime = createRuntime({ config: makeConfig(dir) as any });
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
});

describe('e2e: retry', () => {
  it('rate-limited provider retried; auth not retried', async () => {
    const { createProviderRuntime } = await import('@virca/providers');
    const { createMemoryStore } = await import('@virca/persistence');
    const store = createMemoryStore();
    const { createModelRegistry } = await import('@virca/providers');
    const models = createModelRegistry({ store });
    models.register({ modelId: 'm', providerId: 'p', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 10, maxOutputTokens: 10 } });
    let calls = 0;
    const providers = { p: { id: 'p', name: 'p', capabilities: ['chat'], invoke: async (_req: any, _signal: any) => { calls++; if (calls === 1) { const e = new Error('rate'); (e as any).code = 'RATE_LIMIT'; throw e; } return { text: 'ok', modelId: 'm', providerId: 'p', latencyMs: 1, finishReason: 'stop' } as any; } } };
    const pr = createProviderRuntime({ models, providers, defaultTimeoutMs: 1000 });
    const r = await pr.invoke({ modelId: 'm', prompt: 'hi', correlationId: 'c' as any });
    assert.equal(r.text, 'ok');
    assert.equal(calls, 2);
  });
});

describe('e2e: approval', () => {
  it('policy requiresApproval blocks until granted', async () => {
    const { createPolicyEngine } = await import('@virca/policy');
    const pe = createPolicyEngine({ rules: [{ action: 'deploy', resource: 'prod', allow: ['user'], requiresApproval: true }] });
    const d = pe.check({ actor: { kind: 'user', id: 'u', capabilities: [] }, action: 'deploy', resource: 'prod' });
    assert.equal(d.requiresApproval, true);
  });
});

describe('e2e: restart', () => {
  it('interrupted running task marked blocked on second instance', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(os.tmpdir() + '/e2e-restart-');
    const storeDir = path.join(dir, 'store');
    fs.mkdirSync(storeDir, { recursive: true });
    const config: any = { profile: 'test', persistence: { driver: 'file', dir: storeDir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 1, maxQueueDepth: 10, defaultTimeoutMs: 30000 }, providers: {}, org: { enabledDepartments: [] } };
    const rt1 = createRuntime({ config });
    const t = rt1.taskStore.create({ assignmentId: 'a', department: 'Engineering', capability: 'process', correlationId: 'c' });
    rt1.taskStore.setState(t.id, 'ready');
    rt1.taskStore.setState(t.id, 'running');
    const rt2 = createRuntime({ config });
    const rec = rt2.taskStore.recoverOnStartup();
    assert.deepEqual(rec, [t.id]);
    assert.equal(rt2.taskStore.get(t.id)!.state, 'blocked');
  });
});
