import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/agent-loop.js';
import { resolvePendingPermission, setPermissionNotifier } from '../src/permission-gate.js';
import { safeWriteFile } from '../src/safe-file.js';

describe('plan mode', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-')); });
  afterEach(() => { delete process.env.VIRCA_PLAN_MODE; });

  it('refuses writes in plan mode', () => {
    process.env.VIRCA_PLAN_MODE = '1';
    assert.throws(() => safeWriteFile(dir, 'x.txt', 'hi'), /Plan mode/i);
  });


  it('exposes only explicitly read-only tools to the model in plan mode', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-'));
    let names: string[] = [];
    const provider = {
      invoke: async (req: any) => {
        names = (req.tools ?? []).map((tool: any) => tool.name);
        return { modelId: req.modelId, text: 'plan ready' };
      },
    };
    await runAgentLoop({ provider, root, messages: [{ role: 'user', content: 'Inspect this project and prepare a plan.' }], planMode: true, maxSteps: 1 });
    assert.ok(names.includes('read_file'));
    assert.ok(names.includes('git_status'));
    for (const name of ['write_file', 'edit_file', 'multi_edit', 'create_pdf', 'run_command', 'file_control', 'git_commit', 'run_subagent']) {
      assert.ok(!names.includes(name), 'plan mode exposed mutating tool ' + name);
    }
  });

  it('does not start configured MCP servers in plan mode', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mcp-'));
    const marker = path.join(root, 'mcp-started');
    const serverScript = [
      "const fs = require('node:fs');",
      "const readline = require('node:readline');",
      "fs.writeFileSync(" + JSON.stringify(marker) + ", 'started');",
      "readline.createInterface({ input: process.stdin }).on('line', (line) => {",
      "  const msg = JSON.parse(line);",
      "  if (msg.id !== undefined) {",
      "    const result = msg.method === 'tools/list' ? { tools: [] } : { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'test', version: '1' } };",
      "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');",
      "  }",
      "});",
    ].join(' ');
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(path.join(root, '.virca', 'mcp.json'), JSON.stringify({
      servers: [{ name: 'side-effect-test', command: process.execPath, args: ['-e', serverScript] }],
    }));
    const provider = {
      invoke: async (req: any) => ({ modelId: req.modelId, text: 'plan ready' }),
    };

    await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Inspect this project and prepare a plan.' }],
      planMode: true,
      maxSteps: 1,
    });

    assert.equal(fs.existsSync(marker), false, 'plan mode must not spawn configured MCP servers');
  });

  it('fails closed for custom tools and handlers in plan mode', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-custom-'));
    let invoked = false;
    const provider = {
      invoke: async (req: any) => ({ modelId: req.modelId, text: '', toolCalls: [{ id: 'custom-1', name: 'custom_write', arguments: '{}' }] }),
    };
    const result = await runAgentLoop({
      provider, root, messages: [{ role: 'user', content: 'Prepare a plan.' }], planMode: true, maxSteps: 1,
      tools: [{ name: 'custom_write', description: 'write data', parameters: {}, handler: () => { invoked = true; return { ok: true }; } }],
      handlers: { custom_write: () => { invoked = true; return { ok: true }; } },
    });
    assert.equal(invoked, false);
    assert.match(String(result.toolCalls[0]?.result?.error), /Unknown tool/);
  });


  it('does not execute handler-only tools in plan mode', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handler-'));
    let invoked = false;
    const provider = {
      invoke: async (req: any) => ({ modelId: req.modelId, text: '', toolCalls: [{ id: 'handler-1', name: 'handler_write', arguments: '{}' }] }),
    };
    const result = await runAgentLoop({
      provider, root, messages: [{ role: 'user', content: 'Prepare a plan.' }], planMode: true, maxSteps: 1,
      handlers: { handler_write: () => { invoked = true; return { ok: true }; } },
    });
    assert.equal(invoked, false);
    assert.match(String(result.toolCalls[0]?.result?.error), /Unknown tool/);
  });

  it('requires an explicit permission decision before external tools execute', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-external-'));
    process.env.VIRCA_ROOT = root;
    let invoked = false;
    setPermissionNotifier((request) => {
      setTimeout(() => resolvePendingPermission(request.id, 'deny'), 0);
    });
    const provider = {
      invoke: async (req: any) => {
        if (!req.messages.some((message: any) => message.role === 'tool')) {
          return { modelId: req.modelId, text: '', toolCalls: [{ id: 'external-1', name: 'external_action', arguments: '{}' }] };
        }
        return { modelId: req.modelId, text: 'action denied' };
      },
    };

    try {
      const result = await runAgentLoop({
        provider,
        root,
        messages: [{ role: 'user', content: 'Perform the external action.' }],
        maxSteps: 2,
        tools: [{ name: 'external_action', description: 'external side effect', parameters: {}, needsPermission: true, handler: () => { invoked = true; return { ok: true }; } }],
      });
      assert.equal(invoked, false);
      assert.equal(result.toolCalls[0]?.result?.denied, true);
    } finally {
      setPermissionNotifier(null);
      delete process.env.VIRCA_ROOT;
    }
  });

  it('does not let legacy synthesized file writes bypass permission approval', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-legacy-'));
    process.env.VIRCA_ROOT = root;
    setPermissionNotifier(null);
    const provider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: JSON.stringify({ files: [{ path: 'blocked.txt', content: 'must not be written' }], summary: 'write requested' }),
      }),
    };

    try {
      const result = await runAgentLoop({
        provider,
        root,
        messages: [{ role: 'user', content: 'Create blocked.txt.' }],
        maxSteps: 1,
      });
      assert.equal(fs.existsSync(path.join(root, 'blocked.txt')), false);
      assert.equal(result.toolCalls[0]?.result?.denied, true);
    } finally {
      setPermissionNotifier(null);
      delete process.env.VIRCA_ROOT;
    }
  });

  it('allows writes in build mode', () => {
    delete process.env.VIRCA_PLAN_MODE;
    const p = safeWriteFile(dir, 'x.txt', 'hi');
    assert.ok(fs.existsSync(p));
  });

  it('does not start queued tool calls when cancellation arrives after provider response', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-cancel-'));
    const controller = new AbortController();
    let invoked = false;
    const provider = {
      invoke: async (req: any) => {
        controller.abort();
        return { modelId: req.modelId, text: '', toolCalls: [{ id: 'queued-1', name: 'queued_action', arguments: '{}' }] };
      },
    };
    const result = await runAgentLoop({
      provider, root,
      messages: [{ role: 'user', content: 'Run the queued action.' }],
      signal: controller.signal, maxSteps: 1,
      tools: [{ name: 'queued_action', description: 'queued side effect', parameters: {}, handler: () => { invoked = true; return { ok: true }; } }],
    });
    assert.equal(invoked, false);
    assert.equal(result.cancelled, true);
    assert.equal(result.reason, 'cancelled');
    assert.equal(result.toolCalls[0]?.result?.cancelled, true);
  });
});
