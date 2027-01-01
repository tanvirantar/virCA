import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeProvider } from '../src/fake.js';
import { createProviderRuntime } from '../src/runtime.js';
import { createModelRegistry } from '../src/model-registry.js';
import { createMemoryStore } from '@virca/persistence';

describe('provider streaming', () => {
  it('fake streaming provider yields multiple chunks', async () => {
    const fp = createFakeProvider({ streamChunks: ['a', 'b', 'c'] });
    const reg = createModelRegistry({ store: createMemoryStore() });
    try { reg.register({ modelId: 'm', providerId: 'fake', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } }); } catch { /* Test setup tolerates an existing registration. */ }
    const rt = createProviderRuntime({ models: reg, providers: [fp] });
    const chunks: string[] = [];
    const res = await rt.stream({ modelId: 'm', prompt: 'p', correlationId: 'c' }, (x) => chunks.push(x));
    assert.equal(chunks.length, 3);
    assert.equal(res.text, 'abc');
  });

  it('rejects streaming when the provider lacks any required model capability', async () => {
    const fp = createFakeProvider({ streamChunks: ['unexpected'] });
    (fp as any).capabilities = ['chat'];
    const reg = createModelRegistry({ store: createMemoryStore() });
    reg.register({ modelId: 'vision-tools', providerId: 'fake', apiModelId: 'm', capabilities: ['chat', 'vision'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } });
    const rt = createProviderRuntime({ models: reg, providers: [fp] });

    await assert.rejects(
      () => rt.stream({ modelId: 'vision-tools', prompt: 'p', correlationId: 'c' }, () => {}),
      (err: any) => err?.code === 'CAPABILITY_MISMATCH',
    );
  });

  it('fallback when provider does not stream', async () => {
    const fp = createFakeProvider({ responses: { p: 'hello' } });
    const reg = createModelRegistry({ store: createMemoryStore() });
    try { reg.register({ modelId: 'm', providerId: 'fake', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } }); } catch { /* Test setup tolerates an existing registration. */ }
    // remove stream method to simulate non-streaming
    (fp as any).stream = undefined;
    const rt = createProviderRuntime({ models: reg, providers: [fp] });
    const chunks: string[] = [];
    const res = await rt.stream({ modelId: 'm', prompt: 'p', correlationId: 'c' }, (x) => chunks.push(x));
    assert.equal(res.text, 'hello');
    assert.equal(chunks.length, 1);
  });

  it('reports usage exactly once for a non-streaming adapter used through stream()', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'non-stream', providerId: 'non-stream-provider', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 10, maxOutputTokens: 10 } });
    const provider = {
      id: 'non-stream-provider', name: 'Non-stream', capabilities: ['chat'],
      invoke: async () => ({ modelId: 'non-stream', text: 'ok', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } }),
    };
    const runtime = createProviderRuntime({ models, providers: [provider as any] });
    let calls = 0;
    (runtime as any).usageCallback = () => { calls++; };
    const result = await runtime.stream({ modelId: 'non-stream', prompt: 'p', correlationId: 'usage-once' }, () => {});
    assert.equal(result.text, 'ok');
    assert.equal(calls, 1);
  });

  it('does not switch to a fallback model after caller cancellation', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'primary', providerId: 'primary-provider', apiModelId: 'p', capabilities: ['chat'], limits: { maxInputTokens: 10, maxOutputTokens: 10 } });
    models.register({ modelId: 'backup', providerId: 'backup-provider', apiModelId: 'b', capabilities: ['chat'], limits: { maxInputTokens: 10, maxOutputTokens: 10 } });
    const primary = {
      id: 'primary-provider', name: 'Primary', capabilities: ['chat'],
      invoke: async () => ({ modelId: 'primary', text: '' }),
      stream: async (_request: any, _onChunk: any, signal?: AbortSignal) => new Promise<any>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    };
    const backup = { ...createFakeProvider({ streamChunks: ['must not run'] }), id: 'backup-provider' };
    const runtime = createProviderRuntime({ models, providers: [primary as any, backup] });
    const controller = new AbortController();
    const pending = runtime.stream({ modelId: 'primary', prompt: 'p', correlationId: 'cancel-fallback', options: { fallbackModelIds: ['backup'] } }, () => {}, controller.signal);
    controller.abort();
    await assert.rejects(() => pending);
    assert.equal(backup.calls.length, 0);
  });
});


describe('streaming rate-limit retry', () => {
  it('retries the primary stream once on RATE_LIMIT when no fallback is configured', async () => {
    const { VirError } = await import('@virca/core');
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'rate-limited', providerId: 'rate-provider', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 10, maxOutputTokens: 10 } });
    let attempts = 0;
    const provider = {
      id: 'rate-provider', name: 'Rate provider', capabilities: ['chat'],
      invoke: async () => ({ modelId: 'rate-limited', text: '' }),
      stream: async (_request: any, onChunk: (chunk: string) => void) => {
        attempts++;
        if (attempts === 1) throw new VirError('rate limited', { code: 'RATE_LIMIT', category: 'provider', retryable: true });
        onChunk('recovered');
        return { modelId: 'rate-limited', text: 'recovered' };
      },
    };
    const runtime = createProviderRuntime({ models, providers: [provider as any] });
    const chunks: string[] = [];
    const result = await runtime.stream({ modelId: 'rate-limited', prompt: 'p', correlationId: 'rate-limit-retry' }, (chunk) => chunks.push(chunk));
    assert.equal(attempts, 2);
    assert.equal(result.text, 'recovered');
    assert.deepEqual(chunks, ['recovered']);
  });
});
