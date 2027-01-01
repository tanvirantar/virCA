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

  it('persists the Always allow answer for the selected project and exact scope', async () => {
    const selectedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-always-root-'));
    savePermissionRules(selectedRoot, [{ effect: 'ask', tool: 'write', reason: 'ask write' } as any]);
    let prompted = 0;
    setPermissionNotifier((req) => {
      prompted++;
      setTimeout(() => resolvePendingPermission(req.id, 'always', selectedRoot), 5);
    });
    const first = await requestPermission({ tool: 'write', path: 'allowed/report.txt', root: selectedRoot });
    assert.equal(first, 'always');

    setPermissionNotifier(() => { prompted++; });
    const repeated = await requestPermission({ tool: 'write', path: 'allowed/report.txt', root: selectedRoot });
    assert.equal(repeated, 'allow');
    assert.equal(prompted, 1);

    const otherPath = await requestPermission({ tool: 'write', path: 'other/report.txt', root: selectedRoot });
    assert.equal(otherPath, 'deny');
    assert.equal(prompted, 2);
    fs.rmSync(selectedRoot, { recursive: true, force: true });
  });

  it('uses a per-request notifier without changing the global notifier', async () => {
    let prompted = false;
    const answer = await requestPermission(
      { tool: 'write', path: 'standalone.txt' },
      (req) => {
        prompted = true;
        setTimeout(() => resolvePendingPermission(req.id, 'allow'), 5);
      },
    );
    assert.equal(answer, 'allow');
    assert.equal(prompted, true);
  });

  it('matches generated exact command approvals case-sensitively', async () => {
    const selectedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-command-case-'));
    setPermissionNotifier((req) => {
      setTimeout(() => resolvePendingPermission(req.id, 'always', selectedRoot), 5);
    });
    const exact = 'node ./scripts/safe.js';
    const first = await requestPermission({ tool: 'bash', command: exact, root: selectedRoot });
    assert.equal(first, 'always');
    const repeated = await requestPermission({ tool: 'bash', command: exact, root: selectedRoot });
    assert.equal(repeated, 'allow');
    setPermissionNotifier((req) => {
      setTimeout(() => resolvePendingPermission(req.id, 'deny'), 5);
    });
    const caseChanged = await requestPermission({ tool: 'bash', command: 'node ./scripts/SAFE.js', root: selectedRoot });
    assert.equal(caseChanged, 'deny');
    fs.rmSync(selectedRoot, { recursive: true, force: true });
  });

  it('persists Always allow for every affected path without overriding deny rules', async () => {
    const selectedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-always-paths-'));
    savePermissionRules(selectedRoot, [
      { effect: 'ask', tool: 'file_control', reason: 'ask file control' },
      { effect: 'deny', tool: 'file_control', path: 'blocked/**', reason: 'blocked destination' },
    ] as any);
    setPermissionNotifier((req) => {
      setTimeout(() => resolvePendingPermission(req.id, 'always', selectedRoot), 5);
    });
    const first = await requestPermission({ tool: 'file_control', paths: ['safe/source.txt', 'safe/destination.txt'], root: selectedRoot });
    assert.equal(first, 'always');
    const repeated = await requestPermission({ tool: 'file_control', paths: ['safe/source.txt', 'safe/destination.txt'], root: selectedRoot });
    assert.equal(repeated, 'allow');
    const denied = await requestPermission({ tool: 'file_control', paths: ['safe/source.txt', 'blocked/destination.txt'], root: selectedRoot });
    assert.equal(denied, 'deny');
    fs.rmSync(selectedRoot, { recursive: true, force: true });
  });

  it('rules file wins over stale approval (deny beats allow)', async () => {
    // add a deny rule on top
    savePermissionRules(dir, [{ effect: 'deny', tool: 'write', path: 'secret.txt', reason: 'no' } as any, { effect: 'allow', tool: 'write', reason: 'allow all' } as any]);
    const ans = await requestPermission({ tool: 'write', path: 'secret.txt' });
    assert.equal(ans, 'deny');
  });

  it('denies file moves when the destination path is outside the allowed scope', async () => {
    savePermissionRules(dir, [
      { effect: 'allow', tool: 'file_control', reason: 'allow normal file control' },
      { effect: 'deny', tool: 'file_control', path: 'restricted/**', reason: 'destination restricted' },
    ] as any);
    let invoked = false;
    const provider = { invoke: async (req: any) => ({ modelId: req.modelId, text: '', toolCalls: [{ id: 'move-1', name: 'file_control', arguments: JSON.stringify({ action: 'move', path: 'safe/source.txt', target: 'restricted/destination.txt' }) }] }) };
    const result = await runAgentLoop({
      provider, root: dir, messages: [{ role: 'user', content: 'Move the file.' }], maxSteps: 1,
      tools: [{ name: 'file_control', description: 'move file', parameters: {}, needsPermission: true, handler: () => { invoked = true; return { ok: true }; } }],
    });
    assert.equal(invoked, false);
    assert.equal(result.toolCalls[0]?.result?.denied, true);
  });

  it('checks the output_file alias when requesting PDF creation permission', async () => {
    savePermissionRules(dir, [
      { effect: 'allow', tool: 'create_pdf', reason: 'allow PDF creation' },
      { effect: 'deny', tool: 'create_pdf', path: 'private/**', reason: 'private output denied' },
    ] as any);
    let invoked = false;
    const provider = { invoke: async (req: any) => ({ modelId: req.modelId, text: '', toolCalls: [{ id: 'pdf-1', name: 'create_pdf', arguments: JSON.stringify({ output_file: 'private/report.pdf', content: 'test' }) }] }) };
    const result = await runAgentLoop({
      provider, root: dir, messages: [{ role: 'user', content: 'Create the PDF.' }], maxSteps: 1,
      tools: [{ name: 'create_pdf', description: 'create PDF', parameters: {}, needsPermission: true, handler: () => { invoked = true; return { ok: true }; } }],
    });
    assert.equal(invoked, false);
    assert.equal(result.toolCalls[0]?.result?.denied, true);
  });
});
