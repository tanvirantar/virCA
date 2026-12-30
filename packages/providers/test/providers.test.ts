import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createMemoryStore } from '@virca/persistence';
import { createAuditLog } from '@virca/audit';
import { createModelRegistry } from '../src/model-registry.js';
import { createFakeProvider } from '../src/fake.js';
import { createProviderRuntime } from '../src/runtime.js';
import { normalizeProviderError } from '../src/errors.js';

describe('@virca/providers - fake', () => {
  it('deterministic response and call ledger', async () => {
    const fp = createFakeProvider({ responses: { hello: 'world' } });
    const res = await fp.invoke({ modelId: 'm', prompt: 'hello', correlationId: 'c1' });
    assert.equal(res.text, 'world');
    assert.equal(fp.calls.length, 1);
    assert.equal(fp.calls[0]!.prompt, 'hello');
  });

  it('handler support', async () => {
    const fp = createFakeProvider({ handler: (r) => `echo:${r.prompt}` });
    const res = await fp.invoke({ modelId: 'm', prompt: 'hi', correlationId: 'c' });
    assert.equal(res.text, 'echo:hi');
  });

  it('abort stops the call', async () => {
    const fp = createFakeProvider({});
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => fp.invoke({ modelId: 'm', prompt: 'hi', correlationId: 'c' }, ac.signal),
      (err: unknown) => err instanceof Error,
    );
  });
});

describe('@virca/providers - runtime', () => {
  function setup(providerOpts: Parameters<typeof createFakeProvider>[0] = {}) {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({
      modelId: 'm1',
      providerId: 'fake',
      apiModelId: 'fake-1',
      capabilities: ['chat'],
      limits: { maxInputTokens: 100, maxOutputTokens: 50 },
    });
    const fp = createFakeProvider(providerOpts);
    const providers = [fp];
    return { models, fp, providers };
  }

  it('rejects invalid timeout and fallback configuration before provider execution', async () => {
    const { models, providers } = setup();
    const rt = createProviderRuntime({ models, providers });
    for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 300_001]) {
      await assert.rejects(
        () => rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'bad-timeout', options: { timeoutMs } }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_PROVIDER_TIMEOUT',
      );
    }
    for (const fallbackModelIds of ['backup' as any, [''] as any, Array.from({ length: 9 }, (_, index) => 'm' + index)]) {
      await assert.rejects(
        () => rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'bad-fallback', options: { fallbackModelIds } }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_PROVIDER_FALLBACKS',
      );
    }
    assert.equal(providers[0]!.calls.length, 0);
  });

  it('rejects invalid runtime default timeout at construction', () => {
    const { models, providers } = setup();
    assert.throws(
      () => createProviderRuntime({ models, providers, defaultTimeoutMs: 0 }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_PROVIDER_TIMEOUT',
    );
  });

  it('unknown model rejected', async () => {
    const { models, providers } = setup();
    const rt = createProviderRuntime({ models, providers });
    await assert.rejects(
      () => rt.invoke({ modelId: 'nope', prompt: 'hi', correlationId: 'c' }),
      (err: unknown) => err instanceof VirError && (err as VirError).category === 'validation',
    );
  });

  it('capability mismatch rejected', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({
      modelId: 'm1',
      providerId: 'fake',
      apiModelId: 'fake-1',
      capabilities: ['chat', 'vision'],
      limits: { maxInputTokens: 100, maxOutputTokens: 50 },
    });
    const fp = createFakeProvider({});
    (fp as { capabilities: string[] }).capabilities = ['chat'];
    const rt = createProviderRuntime({ models, providers: [fp] });
    await assert.rejects(
      () => rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'c' }),
      (err: unknown) => err instanceof VirError && (err as VirError).code === 'CAPABILITY_MISMATCH',
    );
  });

  it('caller cancellation promptly settles an invoke whose provider ignores abort', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'm1', providerId: 'fake', apiModelId: 'fake-1', capabilities: ['chat'], limits: { maxInputTokens: 100, maxOutputTokens: 50 } });
    const hanging = { id: 'fake', name: 'Hanging', capabilities: ['chat'], invoke: () => new Promise<never>(() => {}) };
    const rt = createProviderRuntime({ models, providers: [hanging as any], defaultTimeoutMs: 5000 });
    const controller = new AbortController();
    const pending = rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'cancel-invoke' }, controller.signal);
    controller.abort();
    await assert.rejects(() => pending, (err: unknown) => err instanceof VirError && err.category === 'timeout');
  });

  it('timeout produces category timeout', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({
      modelId: 'm1',
      providerId: 'fake',
      apiModelId: 'fake-1',
      capabilities: ['chat'],
      limits: { maxInputTokens: 100, maxOutputTokens: 50 },
    });
    const hanging = {
      id: 'fake',
      name: 'Hanging',
      capabilities: ['chat'],
      invoke: () => new Promise<never>(() => {}),
    };
    const rt = createProviderRuntime({ models, providers: [hanging as any], defaultTimeoutMs: 50 });
    await assert.rejects(
      () => rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'c' }),
      (err: unknown) => err instanceof VirError && (err as VirError).category === 'timeout',
    );
  });

  it('rate_limit retried once then succeeds', async () => {
    const { models, providers } = setup({ failWith: ['rate_limit'] });
    const rt = createProviderRuntime({ models, providers });
    const res = await rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'c' });
    assert.equal(res.modelId, 'm1');
    // fake recorded 2 calls
    const fp = providers[0]!;
    assert.equal(fp.calls.length, 2);
  });

  it('auth not retried', async () => {
    const { models, providers } = setup({ failWith: 'auth' });
    const rt = createProviderRuntime({ models, providers });
    await assert.rejects(
      () => rt.invoke({ modelId: 'm1', prompt: 'hi', correlationId: 'c' }),
      (err: unknown) => err instanceof VirError && (err as VirError).code === 'AUTH',
    );
    const fp = providers[0]!;
    assert.equal(fp.calls.length, 1);
  });

  it('falls back to the next configured model after a retryable provider failure', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'primary', providerId: 'primary-provider', apiModelId: 'p', capabilities: ['chat'], limits: { maxInputTokens: 100, maxOutputTokens: 50 } });
    models.register({ modelId: 'backup', providerId: 'backup-provider', apiModelId: 'b', capabilities: ['chat'], limits: { maxInputTokens: 100, maxOutputTokens: 50 } });
    const primary = { ...createFakeProvider({ failWith: 'unavailable' }), id: 'primary-provider' };
    const backup = { ...createFakeProvider({ responses: { hello: 'backup response' } }), id: 'backup-provider' };
    const rt = createProviderRuntime({ models, providers: [primary, backup] });
    const res = await rt.invoke({ modelId: 'primary', prompt: 'hello', correlationId: 'fallback-test', options: { fallbackModelIds: ['backup'] } });
    assert.equal(res.text, 'backup response');
    assert.equal(res.modelId, 'backup');
  });

  it('does not fall back after a non-retryable authentication failure', async () => {
    const store = createMemoryStore();
    const models = createModelRegistry({ store });
    models.register({ modelId: 'primary', providerId: 'primary-provider', apiModelId: 'p', capabilities: ['chat'], limits: { maxInputTokens: 100, maxOutputTokens: 50 } });
    models.register({ modelId: 'backup', providerId: 'backup-provider', apiModelId: 'b', capabilities: ['chat'], limits: { maxInputTokens: 100, maxOutputTokens: 50 } });
    const primary = { ...createFakeProvider({ failWith: 'auth' }), id: 'primary-provider' };
    const backup = { ...createFakeProvider({ responses: { hello: 'must not be used' } }), id: 'backup-provider' };
    const rt = createProviderRuntime({ models, providers: [primary, backup] });
    await assert.rejects(() => rt.invoke({ modelId: 'primary', prompt: 'hello', correlationId: 'no-fallback', options: { fallbackModelIds: ['backup'] } }), (err: unknown) => err instanceof VirError && err.code === 'AUTH');
    assert.equal(backup.calls.length, 0);
  });
  it('audit has one event per attempt and no prompt text', async () => {
    const { models, providers } = setup({ failWith: ['rate_limit'] });
    const audit = createAuditLog();
    const rt = createProviderRuntime({ models, providers, audit });
    const prompt = 'SECRET_PROMPT_TEXT';
    await rt.invoke({ modelId: 'm1', prompt, correlationId: 'c' });
    const events = audit.list();
    assert.equal(events.length, 2);
    const serialized = JSON.stringify(events);
    assert.equal(serialized.includes(prompt), false);
  });
});

describe('@virca/providers - errors', () => {
  it('normalizeProviderError maps timeout', () => {
    const e = normalizeProviderError(new Error('request timeout'));
    assert.equal(e.category, 'timeout');
  });
  it('normalizeProviderError maps auth', () => {
    const e = normalizeProviderError({ status: 401, message: 'unauthorized' });
    assert.equal(e.category, 'provider');
    assert.equal(e.code, 'AUTH');
  });
});