import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestPermission, resolvePendingPermission, setPermissionNotifier, applyAlwaysAllow } from '../src/permission-gate.js';
import { savePermissionRules } from '../src/permissions.js';

describe('permission gate', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-'));
    process.env.VIRCA_ROOT = dir;
    process.env.VIRCA_PERMISSION_TIMEOUT_MS = '50';
    // default ask rule for write
    savePermissionRules(dir, [{ effect: 'ask', tool: 'write', reason: 'ask write' } as any]);
    setPermissionNotifier(null);
  });
  afterEach(() => { delete process.env.VIRCA_ROOT; delete process.env.VIRCA_PERMISSION_TIMEOUT_MS; setPermissionNotifier(null); });

  it('allow continues when notifier resolves allow', async () => {
    setPermissionNotifier((req) => {
      // auto-resolve
      setTimeout(() => resolvePendingPermission(req.id, 'allow'), 10);
    });
    const ans = await requestPermission({ tool: 'write', path: 'a.txt' });
    assert.equal(ans, 'allow');
  });

  it('deny continues when resolved deny', async () => {
    setPermissionNotifier((req) => {
      setTimeout(() => resolvePendingPermission(req.id, 'deny'), 10);
    });
    const ans = await requestPermission({ tool: 'write', path: 'a.txt' });
    assert.equal(ans, 'deny');
  });

  it('ignores invalid runtime answers and remains pending for a valid decision', async () => {
    setPermissionNotifier((req) => {
      assert.equal(resolvePendingPermission(req.id, 'sometimes' as any), false);
      setTimeout(() => resolvePendingPermission(req.id, 'allow'), 5);
    });
    assert.equal(await requestPermission({ tool: 'write', path: 'valid.txt' }), 'allow');
  });

  it('does not let a throwing logger prevent a permission decision from resolving', async () => {
    const { setPermissionLogger } = await import('../src/permission-gate.js');
    setPermissionLogger(() => { throw new Error('logger unavailable'); });
    setPermissionNotifier((req) => setTimeout(() => resolvePendingPermission(req.id, 'deny'), 5));
    try {
      assert.equal(await requestPermission({ tool: 'write', path: 'logged.txt' }), 'deny');
    } finally { setPermissionLogger(null); }
  });
  it('timeout denies', async () => {
    setPermissionNotifier(() => { /* never resolve */ });
    const ans = await requestPermission({ tool: 'write', path: 'a.txt' });
    assert.equal(ans, 'deny');
  });

  it('always allow writes rule', async () => {
    await applyAlwaysAllow({ tool: 'write', path: 'a.txt' });
    const rules = JSON.parse(fs.readFileSync(path.join(dir, '.virca', 'permissions.json'), 'utf8'));
    assert.ok(rules.rules.some((r: any) => r.effect === 'allow' && r.tool === 'write'));
  });

  it('always allow writes rule so next identical call does not prompt', async () => {
    let prompted = false;
    setPermissionNotifier(() => { prompted = true; });
    await applyAlwaysAllow({ tool: 'write', path: 'b.txt' });
    const ans = await requestPermission({ tool: 'write', path: 'b.txt' });
    assert.equal(ans, 'allow');
    assert.equal(prompted, false);
  });

  it('rules file wins over stale approval (deny beats allow)', async () => {
    // add a deny rule on top
    savePermissionRules(dir, [{ effect: 'deny', tool: 'write', path: 'secret.txt', reason: 'no' } as any, { effect: 'allow', tool: 'write', reason: 'allow all' } as any]);
    const ans = await requestPermission({ tool: 'write', path: 'secret.txt' });
    assert.equal(ans, 'deny');
  });
});