import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';
import { createVerifier } from '@virca/evidence';

function makeConfig(dir: string) {
  return { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 2, maxQueueDepth: 10, defaultTimeoutMs: 5000 }, providers: {}, org: { enabledDepartments: ['Engineering'] } } as any;
}

describe('e2e: verify', () => {
  it('completed run has evidence and verify gives clear pass', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-verify-'));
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
    const taskId = (res as any).taskIds[0];
    const verifier = createVerifier({ store: runtime.store });
    const v = verifier.verify({ taskId, requiredKinds: [] });
    assert.equal(v.status, 'passed');
    assert.ok(v.checks.some((c: any) => c.name === 'evidence present' && c.status === 'passed'));
  });

  it('task with no evidence gives clear failure reason', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-verify-none-'));
    const runtime = createRuntime({ config: makeConfig(dir) });
    const t = runtime.taskStore.create({ assignmentId: 'a', department: 'Engineering', capability: 'process', correlationId: 'c' });
    const verifier = createVerifier({ store: runtime.store });
    const v = verifier.verify({ taskId: t.id, requiredKinds: [] });
    assert.equal(v.status, 'failed');
    assert.ok(v.checks.some((c: any) => c.detail.includes('no evidence recorded')));
  });
});
