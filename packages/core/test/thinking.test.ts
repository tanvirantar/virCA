import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';

describe('thinking level reaches provider request', () => {
  it('sends thinking in the request body', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'think-'));
    let seen: any;
    const provider = {
      invoke: async (req: any) => { seen = req; return { modelId: req.modelId, text: 'ok' }; },
    };
    await runAgentLoop({ provider, root, prompt: 'search code in src', thinking: 'high', maxSteps: 1, timeoutMs: 5000 });
    assert.equal(seen.thinking, 'high');
  });
});