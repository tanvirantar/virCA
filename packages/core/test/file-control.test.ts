import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';
import { resolvePendingPermission, setPermissionNotifier } from '../src/permission-gate.js';

describe('file control tool', () => {
  beforeEach(() => {
    setPermissionNotifier((request) => {
      setTimeout(() => resolvePendingPermission(request.id, 'allow'), 0);
    });
  });
  afterEach(() => setPermissionNotifier(null));
  it('creates, copies, renames and deletes files and folders', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-'));
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [
            { id: '1', name: 'file_control', arguments: JSON.stringify({ action: 'mkdir', path: 'a/b' }) },
            { id: '2', name: 'write_file', arguments: JSON.stringify({ path: 'a/b/x.txt', content: 'hi' }) },
            { id: '3', name: 'file_control', arguments: JSON.stringify({ action: 'copy', path: 'a/b/x.txt', target: 'a/c/y.txt' }) },
          ] };
        }
        if (calls === 2) {
          return { modelId: req.modelId, text: '', toolCalls: [
            { id: '4', name: 'file_control', arguments: JSON.stringify({ action: 'rename', path: 'a/c/y.txt', target: 'a/c/z.txt' }) },
            { id: '5', name: 'file_control', arguments: JSON.stringify({ action: 'delete', path: 'a/b' }) },
          ] };
        }
        return { modelId: req.modelId, text: 'done' };
      },
    };
    const r: any = await runAgentLoop({ provider, root, prompt: 'create file note.txt', maxSteps: 10, timeoutMs: 30000 });
    assert.equal(r.reason, 'completed');
    assert.ok(fs.existsSync(path.join(root, 'a/c/z.txt')));
    assert.ok(!fs.existsSync(path.join(root, 'a/b')));
    assert.equal(fs.readFileSync(path.join(root, 'a/c/z.txt'), 'utf8'), 'hi');
  });

  it('refuses paths outside the root', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fc2-'));
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [
            { id: '1', name: 'file_control', arguments: JSON.stringify({ action: 'mkdir', path: '../escape' }) },
          ] };
        }
        return { modelId: req.modelId, text: 'done' };
      },
    };
    const r: any = await runAgentLoop({ provider, root, prompt: 'delete file', maxSteps: 5, timeoutMs: 30000 });
    const fc = r.toolCalls.find((t: any) => t.name === 'file_control');
    assert.ok(fc && fc.result);
    assert.equal(fc.result.denied, true, 'path traversal must be rejected by the permission gate before tool execution');
    assert.equal(fs.existsSync(path.resolve(root, '../escape')), false, 'rejected path must not create anything outside the project root');
  });
});