import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOpenAIChatProvider } from '../src/openai-compatible.js';

function makeResponse(body: any, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    body: null,
  } as any;
}

describe('@virca/providers - openai-compatible (mock HTTP)', () => {
  it('request shape includes auth and body', async () => {
    let captured: any;
    const fetchImpl = async (url: any, init: any) => {
      captured = { url, init };
      return makeResponse({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2 } });
    };
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://example.com/v1/', apiKey: 'secret', fetchImpl: fetchImpl as any });
    const res = await provider.invoke({ modelId: 'gpt-test', prompt: 'hello', correlationId: 'c' });
    assert.equal(res.text, 'hi');
    assert.equal(captured.url, 'https://example.com/v1/chat/completions');
    assert.equal(captured.init.method, 'POST');
    assert.equal(captured.init.headers.Authorization, 'Bearer secret');
    const body = JSON.parse(captured.init.body);
    assert.equal(body.model, 'gpt-test');
    assert.deepEqual(body.messages, [{ role: 'user', content: 'hello' }]);
    assert.equal(body.max_tokens, 256);
  });

  it('normal response maps content, usage, finish reason', async () => {
    const fetchImpl = async () => makeResponse({ choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    const res = await provider.invoke({ modelId: 'm', prompt: 'q', correlationId: 'c' });
    assert.equal(res.text, 'answer');
    assert.equal(res.finishReason, 'stop');
    assert.deepEqual(res.usage, { inputTokens: 3, outputTokens: 4 });
  });

  it('tool calls are parsed', async () => {
    const fetchImpl = async () => makeResponse({ choices: [{ message: { content: '', tool_calls: [{ id: 't1', function: { name: 'fn', arguments: '{"a":1}' } }] }, finish_reason: 'tool_calls' }], usage: {} });
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    const res = await provider.invoke({ modelId: 'm', prompt: 'q', tools: [{ name: 'fn', description: 'd', parameters: { type: 'object' } }], correlationId: 'c' } as any);
    assert.ok(res.toolCalls && res.toolCalls.length === 1);
    const tc = res.toolCalls![0]!;
    assert.equal(tc.name, 'fn');
    assert.equal(tc.arguments, '{"a":1}');
  });

  it('streaming calls onChunk and returns text', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"b"}}]}\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n'));
        controller.close();
      },
    });
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      body: stream,
      json: async () => ({}),
    } as any);
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    const chunks: string[] = [];
    const res = await (provider as any).stream({ modelId: 'm', prompt: 'q', correlationId: 'c' }, (c: string) => chunks.push(c));
    assert.equal(res.text, 'ab');
    assert.deepEqual(chunks, ['a', 'b']);
  });

  it('HTTP error throws mapped provider error', async () => {
    const fetchImpl = async () => makeResponse({ error: 'boom' }, 401);
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    await assert.rejects(() => provider.invoke({ modelId: 'm', prompt: 'q', correlationId: 'c' }), (err: any) => err && err.code === 'AUTH');
  });

  it('malformed response body throws', async () => {
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      json: async () => { throw new Error('bad json'); },
      body: null,
    } as any);
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    await assert.rejects(() => provider.invoke({ modelId: 'm', prompt: 'q', correlationId: 'c' }), (err: any) => err && err.code === 'BAD_REQUEST');
  });

  it('network timeout throws timeout', async () => {
    const fetchImpl = async () => { throw new Error('AbortError: aborted'); };
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKey: 'k', fetchImpl: fetchImpl as any });
    await assert.rejects(() => provider.invoke({ modelId: 'm', prompt: 'q', correlationId: 'c' }), (err: any) => err && err.category === 'timeout');
  });

  it('missing api key throws clear error', async () => {
    const provider = createOpenAIChatProvider({ id: 'p', name: 'p', baseUrl: 'https://x', apiKeyEnv: 'MISSING_ENV_VAR_XYZ', fetchImpl: (async () => makeResponse({})) as any });
    await assert.rejects(() => provider.invoke({ modelId: 'm', prompt: 'q', correlationId: 'c' }), /Missing or empty environment variable/);
  });
});
