import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import { createCEO } from '../../ceo-runtime-bridge.js';
import { createVerifier } from '@virca/evidence';
import { createFakeProvider } from '@virca/providers';

function makeConfig(dir: string) {
  return { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 2, maxQueueDepth: 10, defaultTimeoutMs: 5000 }, providers: {}, org: { enabledDepartments: ['Engineering'] } } as any;
}

describe('e2e: run writes file and verifies', () => {
  it('fake provider JSON result writes a file and verify passes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-run-'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-work-'));
    const oldCwd = process.cwd();
    process.chdir(work);
    try {
      const provider = createFakeProvider({
        handler: () => JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'created hello.txt' }),
      });
      const runtime = createRuntime({ config: makeConfig(dir) });
      seedOrganization({ runtime, departments: ['Engineering'] });
      seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: provider });
      runtime.ceo = createCEO({ runtime });
      const flow = createRequestFlow({ runtime });
      const core = await import('@virca/core');
      const contracts = await import('@virca/contracts');
      const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'create a file hello.txt with the text hello' } };
      const res = await flow.submit(raw);
      assert.equal(res.status, 'completed');
      const filePath = path.join(work, 'hello.txt');
      assert.ok(fs.existsSync(filePath));
      assert.equal(fs.readFileSync(filePath, 'utf8'), 'hello');
      const taskId = (res as any).taskIds[0];
      const verifier = createVerifier({ store: runtime.store });
      const v = verifier.verify({ taskId, requiredKinds: [] });
      assert.equal(v.status, 'passed');
    } finally {
      process.chdir(oldCwd);
    }
  });

  it('unconfigured run fails clearly without printing completed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-unconfigured-'));
    fs.writeFileSync(path.join(dir, 'virCA.config.json'), JSON.stringify({
      profile: 'development',
      persistence: { driver: 'file', dir: '.virca' },
      logging: { level: 'info' },
      limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 },
      providers: {},
      org: { enabledDepartments: ['Engineering'] },
    }, null, 2));
    let failed = false;
    let stdout = '';
    let stderr = '';
    try {
      stdout = execFileSync(process.execPath, [path.resolve('/workspace/chats/609f29f213d4fdee599b4b0d/virca-repo/dist/packages/cli/src/main.js'), 'run', 'hello'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: any) {
      failed = true;
      stdout = e.stdout?.toString() ?? '';
      stderr = e.stderr?.toString() ?? '';
    }
    assert.equal(failed, true);
    assert.ok(!stdout.includes('completed'));
    assert.ok(stderr.includes('No model provider configured'));
  });
});
describe('e2e: engineering retry', () => {
  it('retries once after provider error then succeeds', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-retry-'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-workr-'));
    const oldCwd = process.cwd();
    process.chdir(work);
    try {
      let n = 0;
      const provider = createFakeProvider({
        handler: () => {
          n++;
          if (n === 1) throw new Error('boom');
          return JSON.stringify({ files: [{ path: 'retry.txt', content: 'ok' }], summary: 'done after retry' });
        },
      });
      const runtime = createRuntime({ config: makeConfig(dir) });
      seedOrganization({ runtime, departments: ['Engineering'] });
      seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: provider });
      runtime.ceo = createCEO({ runtime });
      const flow = createRequestFlow({ runtime });
      const core = await import('@virca/core');
      const contracts = await import('@virca/contracts');
      const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'create retry.txt' } };
      const res = await flow.submit(raw);
      assert.equal(res.status, 'completed');
      assert.ok(fs.existsSync(path.join(work, 'retry.txt')));
      assert.equal(provider.calls.length, 2);
    } finally {
      process.chdir(oldCwd);
    }
  });

  it('fails honestly when provider always errors', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fail-'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-workf-'));
    const oldCwd = process.cwd();
    process.chdir(work);
    try {
      const provider = createFakeProvider({ failures: ['unavailable', 'unavailable'] });
      const runtime = createRuntime({ config: makeConfig(dir) });
      seedOrganization({ runtime, departments: ['Engineering'] });
      seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'we', model: 'm', provider: 'fake', providerInstance: provider });
      runtime.ceo = createCEO({ runtime });
      const flow = createRequestFlow({ runtime });
      const core = await import('@virca/core');
      const contracts = await import('@virca/contracts');
      const raw = { id: core.generateId('req'), metadata: contracts.createContractMetadata({ correlationId: core.generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'create x.txt' } };
      const res = await flow.submit(raw);
      assert.notEqual(res.status, 'completed');
    } finally {
      process.chdir(oldCwd);
    }
  });
});
