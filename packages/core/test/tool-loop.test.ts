import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runToolLoop } from '../src/index.js';

describe('tool loop', () => {
  it('calls read_file then finishes', async () => {
    let calls = 0;
    const provider = {
      invoke: async (req: any) => {
        calls += 1;
        if (calls === 1) {
          return { modelId: req.modelId, text: '', toolCalls: [{ id: '1', name: 'read_file', arguments: JSON.stringify({ path: 'a.txt' }) }], finishReason: 'tool_calls' };
        }
        return { modelId: req.modelId, text: 'done', finishReason: 'stop' };
      },
    };
    const result: any = await runToolLoop({
      invoke: provider.invoke,
      modelId: 'm',
      prompt: 'read',
      tools: [{ name: 'read_file', parameters: { type: 'object' } }],
      handlers: { read_file: async () => ({ content: "hello" }) },
      maxRounds: 5,
    });
    assert.equal(result.text, 'done');
    assert.equal(result.finished, true);
    assert.equal(result.rounds, 1);
  });
});
