import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectPackageManager, installPackages } from '../src/index.js';

describe('install', () => {
  it('detects npm by default', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-install-'));
    assert.equal(detectPackageManager(root), 'npm');
  });

  it('detects pnpm from lockfile', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-install-'));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
    assert.equal(detectPackageManager(root), 'pnpm');
  });

  it('reports failure honestly', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-install-'));
    const policy: any = await import('@virca/policy');
    const persistence: any = await import('@virca/persistence');
    const approvals = policy.createApprovalStore({ store: persistence.createMemoryStore() });
    const actor = { kind: 'worker', id: 'install', capabilities: [] };
    const cmd = 'npm install this-package-does-not-exist-xyz123';
    const ap = approvals.request({ action: 'shell.exec', resource: cmd, requestedBy: actor, requiredApproverKind: 'user', ttlMs: 300000 });
    const approver = { kind: 'user', id: 'u', capabilities: [] };
    approvals.approve(ap.id, approver);
    const res: any = installPackages(root, ['this-package-does-not-exist-xyz123'], { approvals, requestedBy: actor, timeoutMs: 20000, env: { ...process.env, npm_config_offline: 'true' } });
    assert.equal(res.success, false);
    assert.notEqual(res.exitCode, 0);
  });
});
