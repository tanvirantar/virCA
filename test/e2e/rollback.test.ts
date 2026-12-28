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

describe('e2e: rollback', () => {
  it('restores file when worker fails and provides rollback data', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-rollback-'));
    const target = path.join(dir, 'changed.txt');
    fs.writeFileSync(target, 'original', 'utf8');

    const runtime = createRuntime({ config: makeConfig(dir) });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const w = runtime.workerRegistry.list()[0]!;
    runtime.workerEngineRegistry.set(w.id, {
      id: w.id,
      name: 'we',
      capability: 'process',
      validateInput() {},
      async execute() {
        fs.writeFileSync(target, 'changed', 'utf8');
        const err: any = new Error('boom');
        err.rollback = { files: [{ path: target, before: 'original' }] };
        throw err;
      },
    } as any);

    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
    const res = await flow.submit(raw);
    assert.notEqual(res.status, 'completed');
    assert.equal(fs.readFileSync(target, 'utf8'), 'original');
    const dept = (res as any).departments[0];
    assert.equal(dept.rollback?.available, true);
    assert.equal(dept.rollback?.restored?.length, 1);
  });

  it('records rollback unavailable when worker gives no rollback data', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-rollback-na-'));
    const target = path.join(dir, 'changed.txt');
    fs.writeFileSync(target, 'original', 'utf8');

    const runtime = createRuntime({ config: makeConfig(dir) });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const w = runtime.workerRegistry.list()[0]!;
    runtime.workerEngineRegistry.set(w.id, {
      id: w.id,
      name: 'we',
      capability: 'process',
      validateInput() {},
      async execute() {
        fs.writeFileSync(target, 'changed', 'utf8');
        return { status: 'failure', error: new Error('boom') };
      },
    } as any);

    runtime.ceo = createCEO({ runtime });
    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
    const res = await flow.submit(raw);
    assert.notEqual(res.status, 'completed');
    // file stays changed because no rollback data
    assert.equal(fs.readFileSync(target, 'utf8'), 'changed');
    const rollbackEvents = runtime.audit.list().filter((e: any) => e.action === 'department.rollback');
    assert.ok(rollbackEvents.length >= 1);
    assert.equal((rollbackEvents[0] as any).details?.available, false);
  });
});
