import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';

describe('integration: full organization', () => {
  it('Engineering, Quality and Security all complete with one correlation id', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-full-'));
    const config: any = {
      profile: 'test',
      persistence: { driver: 'file', dir },
      projectRoot: dir,
      logging: { level: 'info' },
      limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 },
      providers: {},
      org: { enabledDepartments: ['Engineering', 'Quality', 'Security'] },
    };
    const runtime = createRuntime({ config });
    seedOrganization({ runtime, departments: config.org.enabledDepartments });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    seedDemoCapability({ runtime, department: 'Quality', capability: 'verify', worker: 'wq', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    seedDemoCapability({ runtime, department: 'Security', capability: 'secure', worker: 'ws', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });

    runtime.ceo = createCEO({ runtime });

    const flow = createRequestFlow({ runtime });
    const core = await import('@virca/core');
    const contracts = await import('@virca/contracts');
    const raw = {
      id: core.generateId('req'),
      metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }),
      input: { text: 'build a tool, test it, and review security' },
    };
    const res = await flow.submit(raw);

    assert.equal(res.status, 'completed');
    assert.equal(res.departments.length, 3);
    const names = res.departments.map((d: any) => d.departmentName).sort();
    assert.deepEqual(names, ['Engineering', 'Quality', 'Security']);
    for (const d of res.departments) assert.ok(d.summary);

    const events = runtime.audit.list();
    const corrIds = new Set(events.map((e: any) => e.correlationId));
    assert.equal(corrIds.size, 1);
    assert.equal([...corrIds][0], res.correlationId);
  });
});
