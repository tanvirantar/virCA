import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRequest } from '@virca/flow';

describe('ceo routes prompts', () => {
  it('routes security prompt to Security', () => {
    const req: any = { input: { text: 'check security vulnerabilities' } };
    const a = analyzeRequest(req);
    assert.ok(a.deliverables.some((d: any) => d.description.includes('Security')));
  });

  it('routes data prompt to Data', () => {
    const req: any = { input: { text: 'analyze dataset' } };
    const a = analyzeRequest(req);
    assert.ok(a.deliverables.some((d: any) => d.description.includes('Data')));
  });
});

describe('coo persists work orders', () => {
  it('task store has a task after run', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ceo-'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ceow-'));
    const oldCwd = process.cwd();
    process.chdir(work);
    try {
      const { createRuntime, seedOrganization, seedDemoCapability } = await import('@virca/runtime');
      const { createRequestFlow } = await import('@virca/flow');
      const { createCEO } = await import('../../ceo-runtime-bridge.js');
      const { createFakeProvider } = await import('@virca/providers');
      const cfg = { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 2, maxQueueDepth: 10, defaultTimeoutMs: 5000 }, providers: {}, org: { enabledDepartments: ['Engineering'] } } as any;
      const runtime = createRuntime({ config: cfg });
      seedOrganization({ runtime, departments: ['Engineering'] });
      const provider = createFakeProvider({ handler: () => JSON.stringify({ files: [{ path: 'a.txt', content: 'x' }], summary: 'ok' }) });
      seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: provider });
      runtime.ceo = createCEO({ runtime });
      const flow = createRequestFlow({ runtime });
      const core = await import('@virca/core');
      const contracts = await import('@virca/contracts');
      const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a tool' } };
      const res = await flow.submit(raw);
      assert.equal(res.status, 'completed');
      assert.ok((runtime.taskStore.list() as any[]).length > 0);
    } finally {
      process.chdir(oldCwd);
    }
  });
});