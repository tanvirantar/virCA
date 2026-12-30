import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import { createAuditLog } from '@virca/audit';
import { createGraph } from '../src/graph.js';
import { createScheduler } from '../src/scheduler.js';

describe('@virca/scheduler - graph', () => {
  it('duplicate rejected', () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    assert.throws(() => g.addNode({ id: 'a' }), (err: unknown) => err instanceof VirError);
  });
  it('unknown dependency rejected', () => {
    const g = createGraph();
    g.addNode({ id: 'a', dependsOn: ['x'] });
    assert.throws(() => g.validate(), (err: unknown) => err instanceof VirError);
  });
  it('self dependency rejected', () => {
    const g = createGraph();
    g.addNode({ id: 'a', dependsOn: ['a'] });
    assert.throws(() => g.validate(), (err: unknown) => err instanceof VirError);
  });
  it('cycle rejected with path', () => {
    const g = createGraph();
    g.addNode({ id: 'a', dependsOn: ['b'] });
    g.addNode({ id: 'b', dependsOn: ['a'] });
    try {
      g.validate();
      assert.fail('should throw');
    } catch (err) {
      assert(err instanceof VirError);
      assert((err as VirError).message.includes('a'));
      assert((err as VirError).message.includes('b'));
      assert((err as VirError).message.includes('->'));
    }
  });
  it('topological order valid', () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    g.addNode({ id: 'b', dependsOn: ['a'] });
    const v = g.validate();
    assert.equal(v.order.indexOf('a') < v.order.indexOf('b'), true);
    assert.deepEqual([...v.ready], ['a']);
    assert.equal(Object.isFrozen(v), true);
  });
});

describe('@virca/scheduler - scheduler', () => {
  function makeGraph() {
    const g = createGraph();
    g.addNode({ id: 'a' });
    g.addNode({ id: 'b' });
    g.addNode({ id: 'c', dependsOn: ['a'] });
    return g;
  }

  it('independent nodes run in parallel up to limit', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    g.addNode({ id: 'b' });
    g.addNode({ id: 'c' });
    let concurrent = 0;
    let maxC = 0;
    const runner = async (nodeId: string) => {
      concurrent++;
      if (concurrent > maxC) maxC = concurrent;
      await new Promise((r) => setTimeout(r, 30));
      concurrent--;
      return nodeId;
    };
    const sched = createScheduler({ graph: g, runner, concurrency: 2 });
    const snap = await sched.run();
    assert.equal(maxC, 2);
    assert.equal(snap.nodes.every((n) => n.state === 'completed'), true);
  });

  it('dependent node waits', async () => {
    const g = makeGraph();
    const order: string[] = [];
    const runner = async (nodeId: string) => {
      order.push(nodeId);
      await new Promise((r) => setTimeout(r, 10));
      return nodeId;
    };
    const sched = createScheduler({ graph: g, runner, concurrency: 2 });
    await sched.run();
    assert.equal(order.indexOf('a') < order.indexOf('c'), true);
  });

  it('failed dependency blocks dependents', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    g.addNode({ id: 'b', dependsOn: ['a'] });
    const runner = async (nodeId: string) => {
      if (nodeId === 'a') throw new Error('fail');
      return nodeId;
    };
    const sched = createScheduler({ graph: g, runner, concurrency: 2 });
    const snap = await sched.run();
    const a = snap.nodes.find((n) => n.id === 'a')!;
    const b = snap.nodes.find((n) => n.id === 'b')!;
    assert.equal(a.state, 'failed');
    assert.equal(b.state, 'blocked');
  });

  it('retry only for retryable errors and attempt cap', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    let attempts = 0;
    const runner = async (_nodeId: string, _ctx: { attempt: number }) => {
      attempts++;
      if (attempts < 3) throw Object.assign(new Error('retryable'), { retryable: true });
      return 'ok';
    };
    const retryPolicy = { retryable: (e: unknown) => (e as { retryable?: boolean }).retryable === true, maxAttempts: 3 };
    const sched = createScheduler({ graph: g, runner, concurrency: 1, retryPolicy });
    const snap = await sched.run();
    const a = snap.nodes.find((n) => n.id === 'a')!;
    assert.equal(a.state, 'completed');
    assert.equal(a.attempts, 3);
  });

  it('retry cap respected (no infinite)', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    const runner = async () => { throw Object.assign(new Error('retryable'), { retryable: true }); };
    const retryPolicy = { retryable: (e: unknown) => (e as { retryable?: boolean }).retryable === true, maxAttempts: 2 };
    const sched = createScheduler({ graph: g, runner, concurrency: 1, retryPolicy });
    const snap = await sched.run();
    const a = snap.nodes.find((n) => n.id === 'a')!;
    assert.equal(a.state, 'failed');
    assert.equal(a.attempts, 2);
  });

  it('idempotency key stable across retries', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    const keys: string[] = [];
    let attempts = 0;
    const runner = async (_nodeId: string, ctx: { idempotencyKey: string }) => {
      keys.push(ctx.idempotencyKey);
      attempts++;
      if (attempts < 2) throw Object.assign(new Error('retryable'), { retryable: true });
      return 'ok';
    };
    const retryPolicy = { retryable: () => true, maxAttempts: 2 };
    const sched = createScheduler({ graph: g, runner, concurrency: 1, retryPolicy });
    await sched.run();
    assert.equal(keys[0], keys[1]);
  });

  it('pause and resume', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    g.addNode({ id: 'b' });
    const started: string[] = [];
    const runner = async (nodeId: string) => {
      started.push(nodeId);
      await new Promise((r) => setTimeout(r, 50));
      return nodeId;
    };
    const sched = createScheduler({ graph: g, runner, concurrency: 1 });
    const runPromise = sched.run();
    // pause after a bit
    await new Promise((r) => setTimeout(r, 10));
    sched.pause();
    assert.equal(sched.snapshot().state, 'paused');
    sched.resume();
    await runPromise;
    assert.equal(sched.snapshot().state, 'completed');
  });

  it('cancel aborts running nodes', async () => {
    const g = createGraph();
    g.addNode({ id: 'a' });
    const runner = async (nodeId: string, ctx: { signal: AbortSignal }) => {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 1000);
        ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
      });
      return nodeId;
    };
    const sched = createScheduler({ graph: g, runner, concurrency: 1 });
    const runPromise = sched.run();
    await new Promise((r) => setTimeout(r, 20));
    sched.cancel();
    const snap = await runPromise;
    const a = snap.nodes.find((n) => n.id === 'a')!;
    assert.equal(a.state, 'cancelled');
  });

  it('parent abort cancels running work and prevents queued nodes from starting', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'first' });
    graph.addNode({ id: 'second' });
    const controller = new AbortController();
    const started: string[] = [];
    const scheduler = createScheduler({
      graph,
      concurrency: 1,
      signal: controller.signal,
      runner: async (id, ctx) => {
        started.push(id);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 500);
          ctx.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
        });
      },
    });
    const pending = scheduler.run();
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    const snapshot = await pending;
    assert.equal(snapshot.state, 'cancelled');
    assert.deepEqual(started, ['first']);
    assert.equal(snapshot.nodes.find((node) => node.id === 'second')?.state, 'cancelled');
  });

  it('does not mark a late successful runner completed after cancellation', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'slow' });
    const controller = new AbortController();
    const scheduler = createScheduler({
      graph,
      concurrency: 1,
      signal: controller.signal,
      // Deliberately ignores the signal and resolves successfully after abort.
      runner: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return 'late-success';
      },
    });
    const pending = scheduler.run();
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    const snapshot = await pending;
    assert.equal(snapshot.state, 'cancelled');
    assert.equal(snapshot.nodes.find((node) => node.id === 'slow')?.state, 'cancelled');
  });

  it('final snapshot complete and frozen', async () => {
    const g = makeGraph();
    const runner = async (nodeId: string) => nodeId;
    const sched = createScheduler({ graph: g, runner, concurrency: 2 });
    const snap = await sched.run();
    assert.equal(Object.isFrozen(snap), true);
    assert.equal(snap.nodes.length, 3);
    assert.equal(snap.nodes.every((n) => n.state === 'completed'), true);
  });

  it('audit event per state change', async () => {
    const audit = createAuditLog();
    const g = createGraph();
    g.addNode({ id: 'a' });
    const runner = async () => 'ok';
    const sched = createScheduler({ graph: g, runner, concurrency: 1, audit });
    await sched.run();
    assert.ok(audit.list().length > 0);
  });

  it('restores completed nodes and safely requeues interrupted nodes with stable idempotency keys', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'done' });
    graph.addNode({ id: 'interrupted', dependsOn: ['done'] });
    const recovered: string[] = [];
    const resumed = createScheduler({
      graph,
      concurrency: 1,
      resumeFrom: {
        state: 'running',
        nodes: [
          { id: 'done', state: 'completed', attempts: 1 },
          { id: 'interrupted', state: 'running', attempts: 2 },
        ],
      },
      runner: async (id, context) => {
        recovered.push(id);
        assert.equal(context.attempt, 3);
        assert.equal(context.idempotencyKey, id);
      },
    });
    const snapshot = await resumed.run();
    assert.deepEqual(recovered, ['interrupted']);
    assert.equal(snapshot.nodes.find((node) => node.id === 'done')?.attempts, 1);
    assert.equal(snapshot.nodes.find((node) => node.id === 'interrupted')?.state, 'completed');
  });

  it('rejects recovery snapshots from a different graph', () => {
    const graph = createGraph();
    graph.addNode({ id: 'expected' });
    assert.throws(() => createScheduler({
      graph,
      concurrency: 1,
      resumeFrom: { state: 'running', nodes: [{ id: 'foreign', state: 'completed', attempts: 1 }] },
      runner: async () => undefined,
    }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_RECOVERY_SNAPSHOT');
  });

  it('publishes snapshots after state transitions', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'checkpointed' });
    const checkpoints: string[] = [];
    const scheduler = createScheduler({
      graph,
      concurrency: 1,
      onSnapshot: (snapshot) => checkpoints.push(snapshot.nodes[0]!.state),
      runner: async () => undefined,
    });
    await scheduler.run();
    assert.ok(checkpoints.includes('running'));
    assert.ok(checkpoints.includes('completed'));
  });

  it('rejects malformed recovery node states and unsafe attempt counts', () => {
    const graph = createGraph();
    graph.addNode({ id: 'safe' });
    for (const prior of [
      { id: 'safe', state: 'unknown' as any, attempts: 0 },
      { id: 'safe', state: 'completed' as const, attempts: Number.MAX_SAFE_INTEGER + 1 },
      { id: 'safe', state: 'completed' as const, attempts: 0, error: 42 as any },
    ]) {
      assert.throws(() => createScheduler({
        graph, concurrency: 1,
        resumeFrom: { state: 'running', nodes: [prior] },
        runner: async () => undefined,
      }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_RECOVERY_SNAPSHOT');
    }
  });

  it('fails closed and settles workers when snapshot persistence fails', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'not-started' });
    let invoked = false;
    const scheduler = createScheduler({
      graph,
      concurrency: 1,
      onSnapshot: (snapshot) => {
        if (snapshot.nodes.some((node) => node.state === 'running')) throw new Error('disk unavailable');
      },
      runner: async () => { invoked = true; },
    });
    await assert.rejects(scheduler.run(), (error: unknown) =>
      error instanceof VirError && error.code === 'SCHEDULER_CHECKPOINT_FAILED');
    assert.equal(invoked, false);
    assert.equal(scheduler.snapshot().state, 'failed');
  });

  it('rejects concurrent or repeated run calls', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'slow' });
    const scheduler = createScheduler({
      graph, concurrency: 1,
      runner: async (_id, context) => {
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        assert.equal(context.signal.aborted, false);
      },
    });
    const first = scheduler.run();
    await assert.rejects(scheduler.run(), (error: unknown) =>
      error instanceof VirError && error.code === 'SCHEDULER_ALREADY_STARTED');
    await first;
    await assert.rejects(scheduler.run(), (error: unknown) =>
      error instanceof VirError && error.code === 'SCHEDULER_ALREADY_STARTED');
  });

});
describe('@virca/scheduler - graph input bounds', () => {
  it('rejects malformed, duplicate, and oversized dependency input', () => {
    const graph = createGraph();
    assert.throws(() => graph.addNode({ id: ' ' }), /Node id/);
    assert.throws(() => graph.addNode({ id: 'a', dependsOn: ['b', 'b'] }), (error: any) => error.code === 'DUPLICATE_DEPENDENCY');
    assert.throws(() => graph.addNode({ id: 'b', dependsOn: [42] as any }), /Dependency ids/);
    assert.throws(() => graph.addNode({ id: 'c', dependsOn: Array.from({ length: 129 }, (_, i) => 'd' + i) }), /at most 128/);
  });

  it('detects deep dependency cycles without recursive stack growth', () => {
    const graph = createGraph();
    const count = 3000;
    graph.addNode({ id: 'n0', dependsOn: ['n1'] });
    for (let index = 1; index < count - 1; index++) {
      graph.addNode({ id: 'n' + index, dependsOn: ['n' + (index + 1)] });
    }
    graph.addNode({ id: 'n' + (count - 1), dependsOn: ['n0'] });
    assert.throws(() => graph.validate(), (error: any) => error.code === 'CYCLE');
  });

  it('rejects graph node count beyond the resource budget', () => {
    const graph = createGraph();
    for (let index = 0; index < 10_000; index++) graph.addNode({ id: 'n' + index });
    assert.throws(() => graph.addNode({ id: 'overflow' }), (error: any) => error.code === 'GRAPH_LIMIT_EXCEEDED');
  });
});

describe('@virca/scheduler - lifecycle and configuration boundaries', () => {
  it('rejects invalid concurrency and retry policy at construction', () => {
    const graph = createGraph();
    graph.addNode({ id: 'one' });
    assert.throws(() => createScheduler({ graph, runner: async () => undefined, concurrency: 0 }), (error: any) => error.code === 'INVALID_CONCURRENCY');
    assert.throws(() => createScheduler({ graph, runner: async () => undefined, concurrency: 1.5 }), (error: any) => error.code === 'INVALID_CONCURRENCY');
    assert.throws(() => createScheduler({ graph, runner: async () => undefined, concurrency: 65 }), (error: any) => error.code === 'INVALID_CONCURRENCY');
    assert.throws(() => createScheduler({ graph, runner: async () => undefined, concurrency: 1, retryPolicy: { retryable: () => true, maxAttempts: 0 } }), (error: any) => error.code === 'INVALID_RETRY_POLICY');
  });

  it('keeps terminal scheduler state stable when lifecycle controls are called late', async () => {
    const graph = createGraph();
    graph.addNode({ id: 'one' });
    const scheduler = createScheduler({ graph, runner: async () => undefined, concurrency: 1 });
    const completed = await scheduler.run();
    scheduler.pause();
    scheduler.resume();
    scheduler.cancel();
    assert.equal(scheduler.snapshot().state, 'completed');
    assert.equal(completed.state, 'completed');
  });
});
