import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestPermission, resolvePendingPermission, setPermissionNotifier, applyAlwaysAllow } from '../src/permission-gate.js';
import { savePermissionRules } from '../src/permissions.js';
import { runAgentLoop } from '../src/agent-loop.js';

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

  it('uses the explicitly selected project root for permission rules', async () => {
    const selectedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-selected-'));
    savePermissionRules(selectedRoot, [{ effect: 'allow', tool: 'mcp_write', reason: 'selected project rule' } as any]);
    const ans = await requestPermission({ tool: 'mcp_write', root: selectedRoot });
    assert.equal(ans, 'allow');
  });

  it('does not let legacy MCP call IDs bypass permission approval', async () => {
    let invoked = false;
    const provider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [{ id: 'legacy_mcp_1', name: 'mcp_write', arguments: '{}' }],
      }),
    };
    const result = await runAgentLoop({
      provider,
      root: dir,
      messages: [{ role: 'user', content: 'Run the MCP action.' }],
      maxSteps: 1,
      tools: [{
        name: 'mcp_write',
        description: 'MCP write',
        parameters: {},
        needsPermission: true,
        handler: () => { invoked = true; return { ok: true }; },
      }],
    });
    assert.equal(invoked, false);
    assert.equal(result.toolCalls[0]?.result?.denied, true);
  });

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