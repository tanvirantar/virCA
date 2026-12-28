import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime } from '../src/create-runtime.js';
import { seedOrganization, seedDemoCapability } from '../src/bootstrap.js';
import { describeRuntime } from '../src/describe.js';
import { createDepartmentRuntime } from '@virca/department';
import { createPlanner, createCOO } from '@virca/coo';
import { validateDepartmentToCOOReport } from '@virca/contracts';

function makeConfig(profile: 'test' | 'development' = 'test', driver: 'memory' | 'file' = 'memory', dir?: string) {
  return {
    profile,
    persistence: { driver, dir: dir ?? '' },
    logging: { level: 'info' as const },
    limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 },
    providers: {},
    org: { enabledDepartments: ['Engineering'] },
  } as any;
}

describe('@virca/runtime - createRuntime', () => {
  it('builds with memory driver and stays silent in test profile', () => {
    const logs: string[] = [];
    const runtime = createRuntime({ config: makeConfig('test', 'memory'), sinks: { logger: { info: (m: any) => logs.push(String(m)) } } });
    assert.ok(runtime);
    assert.equal(runtime.config.profile, 'test');
    // no print beyond construction; logs may be empty
  });

  it('file driver writes into temp dir', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
    try {
      const runtime = createRuntime({ config: makeConfig('test', 'file', dir) });
      assert.ok(runtime.store);
      // write something
      runtime.store.put('t', 'k', { hello: 1 });
      const files = fs.readdirSync(dir);
      assert.ok(files.length > 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('@virca/runtime - bootstrap', () => {
  it('is idempotent', () => {
    const runtime = createRuntime({ config: makeConfig('test', 'memory') });
    const s1 = seedOrganization({ runtime });
    const s2 = seedOrganization({ runtime });
    assert.equal(s1.userId, s2.userId);
    assert.equal(s1.departments.length, s2.departments.length);
    assert.equal(runtime.org.list().filter((n: any) => n.tier === 'DEPARTMENT').length, 1);
  });

  it('seedDemoCapability is idempotent', () => {
    const runtime = createRuntime({ config: makeConfig('test', 'memory') });
    seedOrganization({ runtime });
    const c1 = seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const c2 = seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    assert.equal(c1.workerId, c2.workerId);
    assert.equal(runtime.workerRegistry.list().length, 1);
  });
});

describe('@virca/runtime - describeRuntime', () => {
  it('counts match', () => {
    const runtime = createRuntime({ config: makeConfig('test', 'memory') });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const desc = describeRuntime({ runtime });
    assert.equal(desc.counts.departments, 1);
    assert.equal(desc.counts.workers, 1);
    assert.equal(desc.counts.models, 1);
    assert.equal(desc.counts.providers, 1);
    assert.equal(desc.counts.capabilities, 1);
    assert.deepEqual(desc.enabledDepartments, ['Engineering']);
    assert.equal(desc.profile, 'test');
  });
});

describe('@virca/runtime - smoke run', () => {
  it('runs one work package through COO and gets completed with valid report', async () => {
    const runtime = createRuntime({ config: makeConfig('test', 'memory') });
    seedOrganization({ runtime });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });

    // department runtime
    const deptNode = runtime.org.list().find((n: any) => n.tier === 'DEPARTMENT' && n.name === 'Engineering')!;
    const deptRuntime = createDepartmentRuntime({
      org: runtime.org,
      catalog: runtime.capabilityCatalog,
      workers: runtime.workerRegistry,
      engine: runtime.workerEngine,
      tasks: runtime.taskStore,
      audit: runtime.audit,
      clock: runtime.clock,
    });

    const departments = new Map<string, any>();
    departments.set(deptNode!.id, deptRuntime);

    const planner = createPlanner({ org: runtime.org, catalog: runtime.capabilityCatalog, clock: runtime.clock });
    const coo = createCOO({ planner, departments, tasks: runtime.taskStore, audit: runtime.audit, clock: runtime.clock, concurrency: 2 });

    const plan = planner.plan({
      objective: 'smoke',
      acceptanceCriteria: ['done'],
      workPackages: [{ key: 'a', capability: 'process', objective: 'do a' }],
    });

    const result = await coo.run(plan);
    assert.equal(result.status, 'completed');
    const report = result.packages[0]!.report;
    // validate
    validateDepartmentToCOOReport(report);
    assert.ok(report);
  });
});

describe('@virca/runtime - hierarchy seeding', () => {
  it('seeds the full org chain', () => {
    const runtime = createRuntime({ config: makeConfig('test', 'memory') });
    seedOrganization({ runtime });
    const dept = runtime.org.list().find((n: any) => n.tier === 'DEPARTMENT');
    assert.ok(dept);
    const dh = runtime.org.children(dept.id).find((n: any) => n.tier === 'DH');
    assert.ok(dh);
    const unit = runtime.org.children(dh.id).find((n: any) => n.tier === 'UNIT');
    assert.ok(unit);
    const ul = runtime.org.children(unit.id).find((n: any) => n.tier === 'UL');
    assert.ok(ul);
    const team = runtime.org.children(ul.id).find((n: any) => n.tier === 'TEAM');
    assert.ok(team);
    const tl = runtime.org.children(team.id).find((n: any) => n.tier === 'TL');
    assert.ok(tl);
  });
});
