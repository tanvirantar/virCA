import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createMemoryStore } from '@virca/persistence';
import { createRuntime } from '@virca/runtime';
import { createCapabilityCatalog } from '@virca/org';
import { seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '../src/flow.js';
import { analyzeRequest } from '../src/analyze.js';
import { createContractMetadata } from '@virca/contracts';
import { createCanonicalId } from '@virca/contracts';

function makeConfig() {
  return {
    profile: 'test',
    persistence: { driver: 'memory', dir: '' },
    logging: { level: 'info' },
    limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 },
    providers: {},
    org: { enabledDepartments: ['Engineering'] },
  } as any;
}

function makeRequest(text: string) {
  const correlationId = createCanonicalId('cor');
  return {
    id: createCanonicalId('req'),
    metadata: createContractMetadata({ correlationId, createdAt: new Date().toISOString() }),
    input: { text },
  };
}

describe('@virca/flow - analyze', () => {
  it('blank text rejected', () => {
    const req = { id: createCanonicalId('req'), metadata: createContractMetadata({ correlationId: createCanonicalId('cor'), createdAt: new Date().toISOString() }), input: { text: '   ' } } as any;
    assert.throws(() => analyzeRequest(req), (err: unknown) => err instanceof VirError);
  });

  it('keyword analysis maps capabilities', () => {
    const store = createMemoryStore();
    const cat = createCapabilityCatalog({ store });
    cat.register({ capability: 'verify', departmentId: 'Quality', ownerRole: 'q', deliverable: 'd' });
    cat.register({ capability: 'design', departmentId: 'Creative', ownerRole: 'c', deliverable: 'd' });
    cat.register({ capability: 'secure', departmentId: 'Security', ownerRole: 's', deliverable: 'd' });
    cat.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'e', deliverable: 'd' });

    const req = makeRequest('please test the design and security');
    const a1 = analyzeRequest(req as any, cat);
    const a2 = analyzeRequest(req as any, cat);
    // deterministic
    assert.deepEqual(a1, a2);
    const caps = a1.deliverables.map((d: any) => d.capability).sort();
    assert.ok(caps.includes('verify'));
    assert.ok(caps.includes('design'));
    assert.ok(caps.includes('secure'));
  });

  it('default deliverable when nothing matches', () => {
    const store2 = createMemoryStore();
    const cat = createCapabilityCatalog({ store: store2 });
    cat.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'e', deliverable: 'd' });
    const req = makeRequest('hello world');
    const a = analyzeRequest(req as any, cat);
    assert.equal(a.deliverables.length, 1);
    assert.equal(a.deliverables[0]!.capability, 'process');
  });
});

describe('@virca/flow - submit', () => {
  it('invalid request rejected before anything runs', async () => {
    const runtime = createRuntime({ config: makeConfig() });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const flow = createRequestFlow({ runtime });
    await assert.rejects(() => flow.submit({}), (err: unknown) => err instanceof VirError);
  });

  it('blank text rejected', async () => {
    const runtime = createRuntime({ config: makeConfig() });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const flow = createRequestFlow({ runtime });
    const req = makeRequest('   ');
    await assert.rejects(() => flow.submit(req), (err: unknown) => err instanceof VirError);
  });

  it('end-to-end submit returns completed with one department entry and task id', async () => {
    const runtime = createRuntime({ config: makeConfig() });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const flow = createRequestFlow({ runtime });
    const req = makeRequest('build a feature');
    const res = await flow.submit(req);
    assert.equal(res.status, 'completed');
    assert.equal(res.departments.length, 1);
    assert.ok(res.taskIds.length >= 1);
    assert.equal(Object.isFrozen(res), true);
  });

  it('failing worker produces status failed with failure summary and does not throw', async () => {
    const runtime = createRuntime({ config: makeConfig() });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    // replace worker with failing one
    const workerId = runtime.workerRegistry.list()[0]!.id;
    runtime.workerEngineRegistry.set(workerId, {
      id: workerId,
      name: 'w',
      capability: 'process',
      validateInput() {},
      async execute() { throw new Error('boom'); },
    } as any);

    const flow = createRequestFlow({ runtime });
    const req = makeRequest('build a feature');
    const res = await flow.submit(req);
    assert.equal(res.status, 'failed');
    assert.ok(res.summary.includes('failed'));
    assert.equal(Object.isFrozen(res), true);
  });

  it('audit has one request event carrying correlation id and no request text', async () => {
    const events: any[] = [];
    const recordingAudit = { record: (input: any) => { events.push({ ...input }); return input; }, list: () => events };
    const runtime = createRuntime({ config: makeConfig(), sinks: { audit: recordingAudit as any } });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const flow = createRequestFlow({ runtime });
    const req = makeRequest('secret text should not appear');
    await flow.submit(req);
    const reqEvents = events.filter((e) => e.action === 'request');
    assert.equal(reqEvents.length, 1);
    assert.ok(reqEvents[0]!.correlationId);
    const serialized = JSON.stringify(reqEvents[0]);
    assert.ok(!serialized.includes('secret text'));
  });
});
