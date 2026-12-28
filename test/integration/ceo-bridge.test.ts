import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';

describe('integration: CEO bridge to COO', () => {
  it('validates directive, reaches two departments, returns completed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-int-'));
    const config: any = {
      profile: 'test',
      persistence: { driver: 'file', dir },
      logging: { level: 'info' },
      limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 },
      providers: {},
      org: { enabledDepartments: ['Engineering', 'Quality'] },
    };
    const runtime = createRuntime({ config });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w1', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    seedDemoCapability({ runtime, department: 'Quality', capability: 'verify', worker: 'w2', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });

    runtime.ceo = createCEO({ runtime });

    const flow = createRequestFlow({ runtime });
    const raw = {
      id: (await import('@virca/core')).generateId('req'),
      metadata: (await import('@virca/contracts')).createContractMetadata({ correlationId: (await import('@virca/core')).generateId('cor') as any, createdAt: new Date().toISOString() }),
      input: { text: 'build a small tool and test it' },
    };
    const res = await flow.submit(raw);

    assert.equal(res.status, 'completed');
    assert.equal(res.departments.length, 2);
    const names = res.departments.map((d: any) => d.departmentName).sort();
    assert.deepEqual(names, ['Engineering', 'Quality']);
    for (const d of res.departments) {
      assert.ok(d.summary);
    }
    assert.ok(res.taskIds.length >= 2);

    const events = runtime.audit.list ? runtime.audit.list() : [];
    const reqEvent = events.find((e: any) => e.action === 'request');
    assert.ok(reqEvent);
    assert.equal((reqEvent as any).details?.directiveValidated, true);
  });
});
