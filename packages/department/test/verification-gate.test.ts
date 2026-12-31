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

describe('@virca/department - verification gate', () => {
function allowProjectBash(root: string): void {
  const dir = path.join(root, '.virca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
}

  it('blocks completion when a check fails', async () => {
    const store = createMemoryStore();
    const org = createOrgRegistry({ store });
    const user = org.register({ tier: 'USER', name: 'User' });
    const ceo = org.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
    const coo = org.register({ tier: 'COO', name: 'COO', parentId: ceo.id });
    const dept = org.register({ tier: 'DEPARTMENT', name: 'Engineering', parentId: coo.id });
    const memStore = createMemoryStore();
    const catalog = createCapabilityCatalog({ store: createMemoryStore() });
    catalog.register({ capability: 'process', departmentId: 'Engineering', ownerRole: 'eng', deliverable: 'out' });
    const w = { id: createCanonicalId('wrk'), name: 'w1', capability: 'process', version: '1' };
    const workerReg = { find: (cap: string) => cap === 'process' ? [w] : [], get: (_id: string) => w, register: () => w, list: () => [w] } as any;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-gate-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }));
    const workerInstance: any = { id: w.id, name: 'w1', capability: 'process', validateInput() {}, async execute() { return { ok: true, cwd: root }; } };
    const registryMap = new Map<string, any>();
    registryMap.set(w.id, workerInstance);
    const engine = createWorkerEngine({ registry: registryMap });
    const tasks = createTaskStore({ store: memStore });
    const runtime = createDepartmentRuntime({ org, catalog, workers: workerReg, engine, tasks });

    const assignment = {
      id: createCanonicalId('asn'),
      requestId: createCanonicalId('req'),
      taskId: createCanonicalId('task'),
      departmentId: dept.id,
      objective: 'do work',
      deliverables: ['out'],
      constraints: [],
      metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: createCanonicalId('cor') },
    };

    const result: any = await runtime.execute(assignment, 'process');
    const t = tasks.get(result.taskId);
    assert.equal(result.status, 'failed');
    assert.equal((t as any).state, 'failed');
  });
});
