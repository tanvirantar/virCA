import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/agent-loop.js';
import { safeWriteFile } from '../src/safe-file.js';

describe('plan mode', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-')); });
  afterEach(() => { delete process.env.VIRCA_PLAN_MODE; });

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

  it('allows writes in build mode', () => {
    delete process.env.VIRCA_PLAN_MODE;
    const p = safeWriteFile(dir, 'x.txt', 'hi');
    assert.ok(fs.existsSync(p));
  });
});