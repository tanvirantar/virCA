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

describe('tool loop input safety', () => {
  it('rejects malformed and non-object arguments without invoking handlers', async () => {
    let calls = 0;
    const result = await runToolLoop({
      invoke: async (request: any) => {
        calls += 1;
        if (calls === 1) return { text: '', toolCalls: [
          { id: 'bad-json', name: 'mutate', arguments: '{' },
          { id: 'bad-shape', name: 'mutate', arguments: 'null' },
        ] };
        return { text: 'Rejected safely.' };
      },
      tools: [{ name: 'mutate' }],
      handlers: { mutate: () => { throw new Error('must not run'); } },
    });
    assert.equal(result.toolCalls.length, 2);
    assert.ok(result.messages.some((message: any) => message.content?.includes('INVALID_TOOL_ARGUMENTS')));
  });

  it('validates loop limits and duplicate tool definitions before invoking provider', async () => {
    let invoked = 0;
    const invoke = async () => { invoked += 1; return { text: 'ok' }; };
    await assert.rejects(() => runToolLoop({ invoke, tools: [], handlers: {}, maxRounds: 0 }), /maxRounds/);
    await assert.rejects(() => runToolLoop({ invoke, tools: [{ name: 'x' }, { name: 'x' }], handlers: {} }), /unique/);
    assert.equal(invoked, 0);
  });

  it('bounds fallback parsing and ignores duplicate tool-call identifiers', async () => {
    const parsed = (await import('../src/tool-loop.js')).parseFallbackToolCalls(
      '<tool_call>read_file {"path":"a"}</tool_call>'.repeat(100),
      [{ name: 'read_file' }],
    );
    assert.ok(parsed.length <= 32);
    let handled = 0;
    const result = await runToolLoop({
      invoke: async (request: any) => request.tools.length
        ? { text: '', toolCalls: [
            { id: 'same', name: 'read_file', arguments: '{}' },
            { id: 'same', name: 'read_file', arguments: '{}' },
          ] }
        : { text: 'done' },
      tools: [{ name: 'read_file' }],
      handlers: { read_file: () => { handled += 1; return 'ok'; } },
    });
    assert.equal(handled, 1);
    assert.equal(result.toolCalls.length, 1);
  });
});
