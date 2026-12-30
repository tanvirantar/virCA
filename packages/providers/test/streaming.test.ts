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
    try { reg.register({ modelId: 'm', providerId: 'fake', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } }); } catch {}
    const rt = createProviderRuntime({ models: reg, providers: [fp] });
    const chunks: string[] = [];
    const res = await rt.stream({ modelId: 'm', prompt: 'p', correlationId: 'c' }, (x) => chunks.push(x));
    assert.equal(chunks.length, 3);
    assert.equal(res.text, 'abc');
  });

  it('times out a stream that ignores abort and suppresses its late chunks before fallback', async () => {
    const reg = createModelRegistry({ store: createMemoryStore() });
    reg.register({ modelId: 'primary', providerId: 'primary-provider', apiModelId: 'p', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } });
    reg.register({ modelId: 'backup', providerId: 'backup-provider', apiModelId: 'b', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } });
    const primary = {
      id: 'primary-provider', name: 'stalled stream', capabilities: ['chat'],
      invoke: async () => ({ modelId: 'primary', text: 'unused' }),
      stream: async (_request: any, onChunk: (chunk: string) => void) => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        onChunk('late-primary-chunk');
        return { modelId: 'primary', text: 'late-primary-chunk' };
      },
    };
    const backup = { ...createFakeProvider({ streamChunks: ['backup'] }), id: 'backup-provider' };
    const rt = createProviderRuntime({ models: reg, providers: [primary as any, backup], defaultTimeoutMs: 10 });
    const chunks: string[] = [];
    const result = await rt.stream(
      { modelId: 'primary', prompt: 'p', correlationId: 'stream-timeout', options: { fallbackModelIds: ['backup'] } },
      (chunk) => chunks.push(chunk),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(result.modelId, 'backup');
    assert.deepEqual(chunks, ['backup']);
  });

  it('stops waiting when caller cancels a stream whose provider ignores abort', async () => {
    const reg = createModelRegistry({ store: createMemoryStore() });
    reg.register({ modelId: 'm', providerId: 'fake', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } });
    const hanging = { ...createFakeProvider({}), stream: async () => new Promise<any>(() => {}) };
    const rt = createProviderRuntime({ models: reg, providers: [hanging as any], defaultTimeoutMs: 1000 });
    const controller = new AbortController();
    const pending = rt.stream({ modelId: 'm', prompt: 'p', correlationId: 'stream-cancel' }, () => {}, controller.signal);
    controller.abort();
    await assert.rejects(() => pending);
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
    try { reg.register({ modelId: 'm', providerId: 'fake', apiModelId: 'm', capabilities: ['chat'], limits: { maxInputTokens: 1, maxOutputTokens: 1 } }); } catch {}
    // remove stream method to simulate non-streaming
    (fp as any).stream = undefined;
    const rt = createProviderRuntime({ models: reg, providers: [fp] });
    const chunks: string[] = [];
    const res = await rt.stream({ modelId: 'm', prompt: 'p', correlationId: 'c' }, (x) => chunks.push(x));
    assert.equal(res.text, 'hello');
    assert.equal(chunks.length, 1);
  });
});