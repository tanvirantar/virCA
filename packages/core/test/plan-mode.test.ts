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

  it('rejects malformed and non-object tool arguments without invoking handlers', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-invalid-args-'));
    let invoked = 0;
    let calls = 0;
    const provider = {
      invoke: async (request: any) => {
        calls += 1;
        if (calls === 1) return { modelId: request.modelId, text: '', toolCalls: [{ id: 'bad-1', name: 'custom_action', arguments: '{' }] };
        if (calls === 2) return { modelId: request.modelId, text: '', toolCalls: [{ id: 'bad-2', name: 'custom_action', arguments: 'null' }] };
        return { modelId: request.modelId, text: 'Rejected invalid calls safely.' };
      },
    };
    const result = await runAgentLoop({
      provider, root, messages: [{ role: 'user', content: 'Run the custom action.' }],
      tools: [{ name: 'custom_action', description: 'Test action', parameters: { type: 'object', properties: {} }, handler: () => { invoked += 1; return { ok: true }; }, readOnly: true }],
      maxSteps: 4,
    });
    assert.equal(invoked, 0);
    assert.equal(result.toolCalls.length, 2);
    assert.ok(result.toolCalls.every((call: any) => call.result.code === 'INVALID_TOOL_ARGUMENTS'));
  });
  it('keeps tool execution reliable when UI observers throw', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-observer-error-'));
    let invoked = 0;
    const provider = { invoke: async (request: any) => ({
      modelId: request.modelId, text: '',
      toolCalls: [{ id: 'observer-1', name: 'observed_action', arguments: '{}' }],
    }) };
    const result = await runAgentLoop({
      provider, root, messages: [{ role: 'user', content: 'Run observed action.' }], maxSteps: 1,
      tools: [{ name: 'observed_action', description: 'observed action', parameters: {}, handler: () => { invoked += 1; return { ok: true }; } }],
      onToolCall: () => { throw new Error('UI disconnected'); },
      onToolResult: () => { throw new Error('UI disconnected'); },
    });
    assert.equal(invoked, 1);
    assert.equal(result.toolCalls[0]?.result?.ok, true);
  });
  it('refuses writes in plan mode', () => {
    process.env.VIRCA_PLAN_MODE = '1';
    assert.throws(() => safeWriteFile(dir, 'x.txt', 'hi'), /Plan mode/i);
  });


  it('exposes only read-only tools to the model in plan mode', async () => {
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

  it('fails closed for custom tools that are not explicitly marked read-only', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-custom-'));
    let invoked = false;
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) return { modelId: req.modelId, text: '', toolCalls: [{ id: 'mutate-1', name: 'custom_write', arguments: '{}' }] };
        return { modelId: req.modelId, text: 'plan complete' };
      },
    };
    const result = await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Prepare a plan.' }],
      planMode: true,
      maxSteps: 2,
      tools: [{ name: 'custom_write', description: 'write data', parameters: {}, handler: () => { invoked = true; return { ok: true }; } }],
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

  it('propagates parent cancellation into an active subagent', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-subagent-cancel-'));
    const controller = new AbortController();
    let calls = 0;
    const provider = {
      invoke: async (_req: any, signal?: AbortSignal) => {
        calls += 1;
        if (calls === 1) {
          return {
            modelId: 'test',
            text: '',
            toolCalls: [{ id: 'subagent-1', name: 'run_subagent', arguments: JSON.stringify({ agent: 'explore', task: 'Inspect the repository.' }) }],
          };
        }
        controller.abort();
        const error = new Error('cancelled');
        error.name = 'AbortError';
        throw error;
      },
    };

    const result = await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Delegate repository inspection.' }],
      signal: controller.signal,
      maxSteps: 2,
    });

    assert.equal(calls, 2);
    assert.equal(result.cancelled, true);
    assert.equal(result.reason, 'cancelled');
    assert.equal(result.toolCalls[0]?.result?.cancelled, true);
  });

  it('does not execute a tool when cancellation arrives while permission is pending', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-cancel-approval-'));
    process.env.VIRCA_ROOT = root;
    const controller = new AbortController();
    let invoked = false;
    setPermissionNotifier((request) => {
      controller.abort();
      setTimeout(() => resolvePendingPermission(request.id, 'allow'), 0);
    });
    const provider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [{ id: 'approval-race-1', name: 'protected_action', arguments: '{}' }],
      }),
    };

    try {
      const result = await runAgentLoop({
        provider,
        root,
        messages: [{ role: 'user', content: 'Perform the protected action.' }],
        signal: controller.signal,
        maxSteps: 1,
        tools: [{
          name: 'protected_action',
          description: 'protected side effect',
          parameters: {},
          needsPermission: true,
          handler: () => { invoked = true; return { ok: true }; },
        }],
      });
      assert.equal(invoked, false);
      assert.equal(result.cancelled, true);
      assert.equal(result.reason, 'cancelled');
      assert.equal(result.toolCalls[0]?.result?.cancelled, true);
    } finally {
      setPermissionNotifier(null);
      delete process.env.VIRCA_ROOT;
    }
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
      provider,
      root,
      messages: [{ role: 'user', content: 'Run the queued action.' }],
      signal: controller.signal,
      maxSteps: 1,
      tools: [{ name: 'queued_action', description: 'queued side effect', parameters: {}, handler: () => { invoked = true; return { ok: true }; } }],
    });

    assert.equal(invoked, false);
    assert.equal(result.cancelled, true);
    assert.equal(result.reason, 'cancelled');
    assert.equal(result.toolCalls[0]?.result?.cancelled, true);
  });

  it('aborts an in-flight provider request when the run deadline expires', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-timeout-'));
    let receivedSignal: AbortSignal | undefined;
    const provider = {
      invoke: async (_req: any, signal?: AbortSignal) => {
        receivedSignal = signal;
        return new Promise((_resolve, reject) => {
          const abort = () => {
            const error = new Error('provider request aborted');
            error.name = 'AbortError';
            reject(error);
          };
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        });
      },
    };

    const result = await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Wait for a provider response.' }],
      timeoutMs: 10,
      maxSteps: 1,
    });

    assert.ok(receivedSignal?.aborted);
    assert.equal(result.cancelled, false);
    assert.equal(result.reason, 'timeout');
  });

  it('enforces a per-run tool execution budget', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tool-budget-'));
    let executions = 0;
    const provider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [1, 2, 3].map((n) => ({ id: 'budget-' + n, name: 'counted_action', arguments: '{}' })),
      }),
    };

    const result = await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Run the counted actions.' }],
      maxSteps: 1,
      maxToolCalls: 2,
      tools: [{
        name: 'counted_action',
        description: 'count a tool execution',
        parameters: {},
        handler: () => { executions += 1; return { ok: true }; },
      }],
    });

    assert.equal(executions, 2);
    assert.equal(result.toolCalls.length, 3);
    assert.equal(result.toolCalls[2]?.result?.limited, true);
    assert.equal(result.reason, 'tool_call_limit');
  });

  it('treats an explicit zero tool limit as unlimited', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tool-unlimited-'));
    let executions = 0;
    const provider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [1, 2, 3].map((n) => ({ id: 'unlimited-' + n, name: 'counted_action', arguments: '{}' })),
      }),
    };

    const result = await runAgentLoop({
      provider,
      root,
      messages: [{ role: 'user', content: 'Run the counted actions.' }],
      maxSteps: 1,
      maxToolCalls: 0,
      tools: [{
        name: 'counted_action',
        description: 'count a tool execution',
        parameters: {},
        handler: () => { executions += 1; return { ok: true }; },
      }],
    });

    assert.equal(executions, 3);
    assert.equal(result.toolCalls.length, 3);
    assert.equal(result.reason, 'completed');
  });

  it('shares one execution budget with nested agent runs', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tool-shared-budget-'));
    const budget = { limit: 2, remaining: 2 };
    let childExecutions = 0;
    const childProvider = {
      invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [1, 2].map((n) => ({ id: 'child-' + n, name: 'child_action', arguments: '{}' })),
      }),
    };

    const parent = await runAgentLoop({
      provider: { invoke: async (req: any) => ({
        modelId: req.modelId,
        text: '',
        toolCalls: [{ id: 'delegate-1', name: 'delegate', arguments: '{}' }],
      }) },
      root,
      messages: [{ role: 'user', content: 'Delegate a bounded task.' }],
      maxSteps: 1,
      toolExecutionBudget: budget,
      tools: [{
        name: 'delegate',
        description: 'run a nested agent',
        parameters: {},
        handler: async () => {
          const child = await runAgentLoop({
            provider: childProvider,
            root,
            messages: [{ role: 'user', content: 'Run two child actions.' }],
            maxSteps: 1,
            toolExecutionBudget: budget,
            tools: [{
              name: 'child_action',
              description: 'count child action',
              parameters: {},
              handler: () => { childExecutions += 1; return { ok: true }; },
            }],
          });
          return { childReason: child.reason, childToolCalls: child.toolCalls.length };
        },
      }],
    });

    assert.equal(childExecutions, 1);
    assert.equal(parent.toolCalls[0]?.result?.childReason, 'tool_call_limit');
    assert.equal(parent.toolCalls[0]?.result?.childToolCalls, 2);
    assert.equal(budget.remaining, 0);
  });

  it('allows writes in build mode', () => {
    delete process.env.VIRCA_PLAN_MODE;
    const p = safeWriteFile(dir, 'x.txt', 'hi');
    assert.ok(fs.existsSync(p));
  });
});