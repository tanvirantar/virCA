import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';
import { resolvePendingPermission, setPermissionNotifier } from '../src/permission-gate.js';

describe('pi parity', () => {
  beforeEach(() => {
    setPermissionNotifier((request) => {
      setTimeout(() => resolvePendingPermission(request.id, 'allow'), 0);
    });
  });
  afterEach(() => setPermissionNotifier(null));
  it('exposes the pi-class built-in tools', async () => {
    console.error('TEST START');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piparity-'));
    let names: string[] = [];
    const provider = {
      invoke: async (req: any) => {
        console.error('INVOKE CALLED', req.tools && req.tools.length);
        names = (req.tools || []).map((t: any) => t.name);
        console.error('NAMES:', names.join(','));
        return { modelId: req.modelId, text: 'ok' };
      },
    };
    await runAgentLoop({ provider, root, prompt: 'search code in src', maxSteps: 1, timeoutMs: 5000 });
    for (const n of ['read_file','write_file','edit_file','multi_edit','list_dir','glob','grep','run_command','file_control']) {
      assert.ok(names.includes(n), 'missing tool ' + n);
    }
  });

  it('runs a multi-step task and self-checks the result', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piparity2-'));
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [
            { id: '1', name: 'write_file', arguments: JSON.stringify({ path: 'note.txt', content: 'hello' }) },
            { id: '2', name: 'edit_file', arguments: JSON.stringify({ path: 'note.txt', old: 'hello', new: 'hello world' }) },
            { id: '3', name: 'run_command', arguments: JSON.stringify({ command: 'test -s note.txt' }) },
            { id: '4', name: 'create_pdf', arguments: JSON.stringify({ path: 'note.pdf', content: 'hello world' }) },
          ] };
        }
        return { modelId: req.modelId, text: 'done' };
      },
    };
    const r: any = await runAgentLoop({ provider, root, prompt: 'write edit run and pdf', maxSteps: 10, timeoutMs: 30000 });
    assert.equal(r.reason, 'completed');
    assert.ok(fs.existsSync(path.join(root, 'note.txt')));
    assert.equal(fs.readFileSync(path.join(root, 'note.txt'), 'utf8'), 'hello world');
    const pdf = fs.readFileSync(path.join(root, 'note.pdf'));
    assert.ok(pdf.length > 0 && pdf.toString('latin1').startsWith('%PDF'));
  });
});