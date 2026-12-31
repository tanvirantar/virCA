import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';

describe('steering messages delivered at safe point', () => {
  it('injects queued steering into the next model turn', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steer-'));
    let calls = 0;
    let sawSteering = false;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [
            { id: '1', name: 'write_file', arguments: JSON.stringify({ path: 'a.txt', content: 'hi' }) },
          ] };
        }
        sawSteering = (req.messages || []).some((m: any) => String(m.content || '').includes('Steering: do more'));
        return { modelId: req.modelId, text: 'done' };
      },
    };
    let queued = false;
    await runAgentLoop({
      provider, root, prompt: 'write a file', maxSteps: 10, timeoutMs: 30000,
      steeringMessages: () => queued ? [] : (queued = true, ['do more']),
    });
    assert.equal(sawSteering, true);
  });
});