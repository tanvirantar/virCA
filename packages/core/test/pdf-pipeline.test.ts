import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';
import { resolvePendingPermission, setPermissionNotifier } from '../src/permission-gate.js';

describe('pdf pipeline (agent)', () => {
  beforeEach(() => {
    setPermissionNotifier((request) => {
      setTimeout(() => resolvePendingPermission(request.id, 'allow'), 0);
    });
  });
  afterEach(() => setPermissionNotifier(null));
  it('creates a real PDF with Welcome via create_pdf', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfpipe-'));
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [{ id: 'c1', name: 'create_pdf', arguments: JSON.stringify({ path: 'welcome.pdf', content: 'Welcome message' }) }] };
        }
        return { modelId: req.modelId, text: 'Created welcome.pdf.' };
      },
    };
    const r: any = await runAgentLoop({ provider, root, prompt: 'make a pdf with welcome message', maxSteps: 10, timeoutMs: 30000 });
    assert.match(String(r.finalText), /created|welcome/i);
    const pdfPath = path.join(root, 'welcome.pdf');
    assert.ok(fs.existsSync(pdfPath), 'pdf file should exist');
    const buf = fs.readFileSync(pdfPath);
    assert.ok(buf.toString('latin1').startsWith('%PDF'), 'should be a valid PDF');
    assert.ok(buf.toString('latin1').includes('Welcome'), 'PDF should contain Welcome');
  });

  it('pushes back a lazy model to use tools', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfpipe-'));
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls <= 2) {
          return { modelId: req.modelId, text: 'You need to npm install pdfkit and run a script yourself.' };
        }
        if (calls === 3) {
          return { modelId: req.modelId, text: '', toolCalls: [{ id: 'c2', name: 'create_pdf', arguments: JSON.stringify({ path: 'welcome.pdf', content: 'Welcome' }) }] };
        }
        return { modelId: req.modelId, text: 'Created welcome.pdf.' };
      },
    };
    const r: any = await runAgentLoop({ provider, root, prompt: 'make a pdf with welcome message', maxSteps: 10, timeoutMs: 30000 });
    assert.ok(calls >= 3, 'pushback should have forced additional model calls');
    const pdfPath = path.join(root, 'welcome.pdf');
    assert.ok(fs.existsSync(pdfPath), 'pdf file should exist after pushback');
    assert.match(String(r.finalText), /created|welcome/i);
  });
});