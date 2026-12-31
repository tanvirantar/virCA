import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createAuditLog } from '@virca/audit';
import { createPolicyEngine } from '@virca/policy';
import {
  createWorkerEngine,
  extractReportedTokenUsage,
  runBounded,
  dispatch,
} from '../src/index.js';
import type { Worker } from '../src/types.js';

function makeWorker(overrides: Partial<Worker> = {}): Worker {
  return {
    id: 'w1',
    name: 'W1',
    capability: 'cap',
    validateInput: () => {},
    execute: async () => 'ok',
    ...overrides,
  };
}

describe('@virca/worker - engine', () => {
  it('success', async () => {
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'success');
    assert.equal(r.output, 'ok');
  });

  it('emits measured runtime metrics without trusting guessed token counts', async () => {
    const events: Array<{ workerId: string; status: string; durationMs: number; tokensUsed?: number }> = [];
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => ({ text: 'ok', usage: { total_tokens: 37 } }) }));
    const eng = createWorkerEngine({
      registry: reg,
      clock: (() => { let now = 100; return () => now++; })(),
      measureTokens: (output) => (output as { usage?: { total_tokens?: number } }).usage?.total_tokens,
      onMetrics: (metrics) => { events.push(metrics); },
    });
    const result = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'metrics', timeoutMs: 1000 });
    assert.equal(result.status, 'success');
    assert.equal(result.metrics?.workerId, 'w1');
    assert.equal(result.metrics?.tokensUsed, 37);
    assert.equal(events.length, 1);
    assert.equal(events[0]?.tokensUsed, 37);
    assert.ok((events[0]?.durationMs ?? -1) >= 0);
  });

  it('extracts only explicit provider-reported token usage by default', async () => {
    assert.equal(extractReportedTokenUsage({ usage: { total_tokens: 41 } }), 41);
    assert.equal(extractReportedTokenUsage({ tokenUsage: { inputTokens: 12, outputTokens: 9 } }), 21);
    assert.equal(extractReportedTokenUsage({ usage: { prompt_tokens: 7, completion_tokens: 8 } }), 15);
    assert.equal(extractReportedTokenUsage({ text: 'a long response with no usage metadata' }), undefined);
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => ({ text: 'done', usage: { input_tokens: 5, output_tokens: 6 } }) }));
    const result = await createWorkerEngine({ registry: reg }).run({
      workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'default-meter',
    });
    assert.equal(result.metrics?.tokensUsed, 11);
  });

  it('does not fail worker execution when metrics callback throws', async () => {
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg, onMetrics: () => { throw new Error('monitor unavailable'); } });
    const result = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'metrics-error' });
    assert.equal(result.status, 'success');
    assert.equal(result.metrics?.status, 'success');
  });

  it('input validation failure, execute not called', async () => {
    let called = false;
    const w = makeWorker({
      validateInput: () => { throw new VirError('bad input', { code: 'BAD', category: 'validation', retryable: false }); },
      execute: async () => { called = true; return 'x'; },
    });
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'failure');
    assert.equal(r.error?.category, 'validation');
    assert.equal(called, false);
  });

  it('thrown error normalized', async () => {
    const w = makeWorker({ execute: async () => { throw new Error('boom'); } });
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'failure');
    assert.equal(r.error?.category, 'execution');
  });

  it('timeout', async () => {
    const w = makeWorker({ execute: async () => new Promise(() => {}) });
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 50 });
    assert.equal(r.status, 'timeout');
  });

  it('cancellation', async () => {
    const w = makeWorker({ execute: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } });
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'cancelled');
  });

  it('does not start a worker when the parent signal is already aborted', async () => {
    let called = false;
    const controller = new AbortController();
    controller.abort();
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => { called = true; return 'x'; } }));
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', signal: controller.signal });
    assert.equal(r.status, 'cancelled');
    assert.equal(called, false);
  });

  it('relays parent cancellation to the worker and settles as cancelled', async () => {
    let workerSignal: AbortSignal | undefined;
    const controller = new AbortController();
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({
      execute: async (ctx) => {
        workerSignal = ctx.signal;
        return new Promise((_, reject) => {
          ctx.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        });
      },
    }));
    const eng = createWorkerEngine({ registry: reg });
    const pending = eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    const r = await pending;
    assert.equal(workerSignal?.aborted, true);
    assert.equal(r.status, 'cancelled');
  });

  it('rejects invalid timeout values without invoking the worker', async () => {
    let called = false;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => { called = true; return 'x'; } }));
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 0 });
    assert.equal(r.status, 'failure');
    assert.equal(r.error?.code, 'INVALID_TIMEOUT');
    assert.equal(called, false);
  });

  it('malformed output rejected', async () => {
    const w = makeWorker({ execute: async () => ({ status: 'bogus' }) });
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'failure');
  });

  it('denied actor blocked by policy', async () => {
    const policy = createPolicyEngine({ rules: [{ action: 'worker:run', resource: 'w1', allow: ['admin'] }] });
    const w = makeWorker();
    const reg = new Map<string, Worker>();
    reg.set('w1', w);
    const eng = createWorkerEngine({ registry: reg, policy });
    const r = await eng.run({ workerId: 'w1', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'failure');
    assert.equal((r.error?.category as unknown) as string, 'policy');
  });

  it('unknown worker rejected', async () => {
    const reg = new Map<string, Worker>();
    const eng = createWorkerEngine({ registry: reg });
    const r = await eng.run({ workerId: 'nope', input: 1, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    assert.equal(r.status, 'failure');
    assert.equal(r.error?.category, 'validation');
  });

  it('audit event per run without payload', async () => {
    const audit = createAuditLog();
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg, audit });
    const input = { secret: 'PAYLOAD' };
    await eng.run({ workerId: 'w1', input, actor: { kind: 'user', id: 'u', capabilities: [] }, correlationId: 'c', timeoutMs: 1000 });
    const events = audit.list();
    assert.equal(events.length, 1);
    const serialized = JSON.stringify(events);
    assert.equal(serialized.includes('PAYLOAD'), false);
  });
});

describe('@virca/worker - dispatch', () => {
  it('worker without worker:dispatch cannot dispatch', async () => {
    const reg = new Map<string, any>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg });
    const actor = { kind: 'worker', id: 'wk', capabilities: [] };
    await assert.rejects(
      () => dispatch(eng, 'w1', 1, actor, 'c', 1000),
      (err: unknown) => err instanceof VirError && ((err as VirError).category as unknown) === 'policy',
    );
  });

  it('dispatch forwards parent cancellation', async () => {
    const controller = new AbortController();
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({
      execute: async (ctx) => new Promise((_, reject) => {
        ctx.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      }),
    }));
    const eng = createWorkerEngine({ registry: reg });
    const actor = { kind: 'worker', id: 'wk', capabilities: ['worker:dispatch'] };
    const pending = dispatch(eng, 'w1', 1, actor, 'c', 1000, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    const result = await pending;
    assert.equal(result.status, 'cancelled');
  });

  it('worker with worker:dispatch can dispatch', async () => {
    const reg = new Map<string, any>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg });
    const actor = { kind: 'worker', id: 'wk', capabilities: ['worker:dispatch'] };
    const r = await dispatch(eng, 'w1', 1, actor, 'c', 1000);
    assert.equal(r.status, 'success');
  });
});

describe('@virca/worker - runBounded', () => {
  it('respects limit and keeps order', async () => {
    let concurrent = 0;
    let maxConcurrent = 0;
    const items = [1, 2, 3, 4, 5];
    const results = await runBounded(items, 2, async (item) => {
      concurrent++;
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
      await new Promise((r) => setTimeout(r, 20));
      concurrent--;
      return item * 10;
    });
    assert.equal(maxConcurrent, 2);
    assert.deepEqual(results, [10, 20, 30, 40, 50]);
  });
  it('rejects a result when cancellation races with output inspection', async () => {
    const controller = new AbortController();
    const stale = new Proxy({ value: 'must-not-publish' }, {
      has(target, property) {
        if (property === 'status') controller.abort();
        return Reflect.has(target, property);
      },
    });
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => stale }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'cancel-handoff-race',
      signal: controller.signal,
    });
    assert.equal(result.status, 'cancelled');
    assert.equal(result.output, undefined);
    assert.equal(result.error?.code, 'CANCELLED');
  });


  it('renews a durable lease during worker execution', async () => {
    let renewals = 0;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
      return 'completed';
    } }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'lease-heartbeat',
      lease: { intervalMs: 100, renew: () => { renewals++; } },
    });
    assert.equal(result.status, 'success');
    assert.ok(renewals >= 2);
    assert.equal(result.output, 'completed');
  });

  it('aborts worker and rejects its result when durable lease renewal fails', async () => {
    let renewals = 0;
    let workerAborted = false;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async (ctx) => new Promise((resolve) => {
      ctx.signal?.addEventListener('abort', () => { workerAborted = true; resolve('stale-result'); }, { once: true });
    }) }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'lease-loss',
      lease: {
        intervalMs: 100,
        renew: () => {
          renewals++;
          if (renewals >= 2) throw new Error('lease expired');
        },
      },
    });
    assert.equal(workerAborted, true);
    assert.equal(result.status, 'failure');
    assert.equal(result.output, undefined);
    assert.equal(result.error?.code, 'TASK_LEASE_LOST');
  });

  it('passes a lease guard through authorized dispatch', async () => {
    let renewals = 0;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker());
    const eng = createWorkerEngine({ registry: reg });
    const result = await dispatch(
      eng, 'w1', {}, { id: 'wk', capabilities: ['worker:dispatch'] }, 'lease-dispatch', 1000,
      undefined, { intervalMs: 1000, renew: () => { renewals++; } },
    );
    assert.equal(result.status, 'success');
    assert.equal(renewals, 1);
  });

  it('rejects a completed worker output if final lease confirmation fails', async () => {
    let renewals = 0;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => 'must-not-be-accepted' }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'handoff-lease-loss',
      lease: {
        intervalMs: 1000,
        renew: () => {
          renewals++;
          if (renewals >= 2) throw new Error('ownership changed at handoff');
        },
      },
    });
    assert.equal(renewals, 2);
    assert.equal(result.status, 'failure');
    assert.equal(result.output, undefined);
    assert.equal(result.error?.code, 'TASK_LEASE_LOST');
  });

  it('rejects invalid bounded concurrency limits', async () => {
    await assert.rejects(() => runBounded([1], 0, async (item) => item), VirError);
    await assert.rejects(() => runBounded([1], Number.NaN, async (item) => item), VirError);
    assert.deepEqual(await runBounded([], 2, async (item) => item), []);
  });

  it('stops scheduling after the first bounded batch failure and drains in-flight work', async () => {
    const started: number[] = [];
    let drained = false;
    await assert.rejects(
      () => runBounded([0, 1, 2, 3, 4], 2, async (item) => {
        started.push(item);
        if (item === 0) throw new Error('first worker failed');
        await new Promise((resolve) => setTimeout(resolve, 20));
        drained = true;
        return item;
      }),
      /first worker failed/,
    );
    assert.deepEqual(started, [0, 1]);
    assert.equal(drained, true);
  });

  it('validates dispatch arguments before invoking the engine', async () => {
    let invoked = false;
    const engine = { run: async () => {
      invoked = true;
      return { status: 'success' as const, durationMs: 0 };
    } };
    await assert.rejects(
      () => dispatch(engine, 'w1', {}, { capabilities: ['worker:dispatch'] }, 'c', 0),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_TIMEOUT',
    );
    assert.equal(invoked, false);
  });

  it('applies the worker timeout while the initial lease renewal is pending', async () => {
    let executed = false;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => { executed = true; return 'unexpected'; } }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'lease-renew-timeout',
      timeoutMs: 30,
      lease: { intervalMs: 100, renew: () => new Promise<void>(() => {}) },
    });
    assert.equal(result.status, 'timeout');
    assert.equal(executed, false);
  });

  it('propagates parent cancellation while the initial lease renewal is pending', async () => {
    let executed = false;
    const controller = new AbortController();
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => { executed = true; return 'unexpected'; } }));
    const eng = createWorkerEngine({ registry: reg });
    const pending = eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'lease-renew-cancel',
      timeoutMs: 1000, signal: controller.signal,
      lease: { intervalMs: 100, renew: () => new Promise<void>(() => {}) },
    });
    setTimeout(() => controller.abort(), 10);
    const result = await pending;
    assert.equal(result.status, 'cancelled');
    assert.equal(executed, false);
  });
  it('honors timeout while draining a pending heartbeat before handoff', async () => {
    let renewals = 0;
    const reg = new Map<string, Worker>();
    reg.set('w1', makeWorker({ execute: async () => {
      await new Promise((resolve) => setTimeout(resolve, 130));
      return 'must-not-hang';
    } }));
    const eng = createWorkerEngine({ registry: reg });
    const result = await eng.run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'heartbeat-drain-timeout',
      timeoutMs: 180,
      lease: { intervalMs: 100, renew: () => {
        renewals++;
        if (renewals >= 2) return new Promise<void>(() => {});
      } },
    });
    assert.ok(renewals >= 2);
    assert.equal(result.status, 'timeout');
    assert.equal(result.output, undefined);
    assert.equal(result.error?.code, 'TIMEOUT');
  });

});

describe('@virca/worker - output isolation and safety', () => {
  it('returns a defensive frozen output without freezing worker-owned objects', async () => {
    const original = { nested: { value: 'before' } };
    const registry = new Map<string, Worker>();
    registry.set('w1', makeWorker({ execute: async () => original }));
    const result = await createWorkerEngine({ registry }).run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'output-copy',
    });
    assert.equal(result.status, 'success');
    assert.notEqual(result.output, original);
    assert.equal(Object.isFrozen(original), false);
    original.nested.value = 'after';
    assert.equal((result.output as typeof original).nested.value, 'before');
    assert.equal(Object.isFrozen(result.output), true);
    assert.equal(Object.isFrozen((result.output as typeof original).nested), true);
  });

  it('rejects circular output without throwing from result freezing', async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const registry = new Map<string, Worker>();
    registry.set('w1', makeWorker({ execute: async () => circular }));
    const result = await createWorkerEngine({ registry }).run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'circular-output',
    });
    assert.equal(result.status, 'failure');
    assert.equal(result.output, undefined);
    assert.equal(result.error?.code, 'INVALID_OUTPUT');
  });

  it('rejects output accessors without invoking them', async () => {
    let invoked = false;
    const output: Record<string, unknown> = {};
    Object.defineProperty(output, 'secret', {
      enumerable: true,
      get() { invoked = true; return 'must-not-run'; },
    });
    const registry = new Map<string, Worker>();
    registry.set('w1', makeWorker({ execute: async () => output }));
    const result = await createWorkerEngine({ registry }).run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'accessor-output',
    });
    assert.equal(result.status, 'failure');
    assert.equal(invoked, false);
    assert.equal(result.error?.code, 'INVALID_OUTPUT');
  });

  it('bounds deeply nested and oversized worker output', async () => {
    let nested: Record<string, unknown> = { value: 'end' };
    for (let i = 0; i < 20; i++) nested = { child: nested };
    const registry = new Map<string, Worker>();
    registry.set('w1', makeWorker({ execute: async () => nested }));
    const result = await createWorkerEngine({ registry }).run({
      workerId: 'w1', input: {}, actor: { id: 'u' }, correlationId: 'deep-output',
    });
    assert.equal(result.status, 'failure');
    assert.equal(result.error?.code, 'OUTPUT_LIMIT_EXCEEDED');
  });
});
