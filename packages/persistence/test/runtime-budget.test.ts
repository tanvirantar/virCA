import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import { createPersistentRuntimeBudgetMonitor } from '../src/runtime-budget.js';

describe('persistent runtime budget', () => {
  it('persists measured usage and reservations across monitor instances', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-a', totalBudgetMs: 1000, totalBudgetTokens: 2000, now: () => 100 });
    assert.equal(first.reserve('pkg-a', 300, 400), true);
    assert.equal(first.reserve('pkg-b', 300, 400), true);
    first.record({ workerId: 'dept-a', status: 'success', durationMs: 250, tokensUsed: 350 }, 'pkg-a');
    const beforeRestart = first.snapshot();
    store.put('runtime_budget_runs', beforeRestart.id, {
      ...beforeRestart,
      reservations: beforeRestart.reservations.map((reservation) => ({ ...reservation, ownerId: 'previous-process' })),
    }, { replace: true });
    const restarted = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-a', totalBudgetMs: 1000, totalBudgetTokens: 2000, now: () => 200 });
    assert.equal(restarted.usage().consumedMs, 250);
    assert.equal(restarted.usage().consumedTokens, 350);
    assert.equal(restarted.usage().reservedMs, 300);
    assert.equal(restarted.usage().reservedTokens, 400);
    assert.equal(restarted.snapshot().reservations[0]?.state, 'uncertain');
    assert.equal(restarted.reserve('pkg-c', 500, 500), false);
  });

  it('rejects stale cross-instance budget writes using atomic revision CAS', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'cas-run', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    const second = createPersistentRuntimeBudgetMonitor({ store, runId: 'cas-run', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(first.reserve('first', 600, 600), true);
    assert.equal(second.reserve('second', 500, 500), false);
    assert.equal(second.usage().reservedMs, 600);
    assert.equal(second.reserve('second', 400, 400), true);
  });

  it('charges the reserved token estimate when provider usage is unavailable', () => {
    const monitor = createPersistentRuntimeBudgetMonitor({ store: createMemoryStore(), runId: 'unknown-usage', totalBudgetMs: 500, totalBudgetTokens: 600 });
    assert.equal(monitor.reserve('job', 100, 240), true);
    monitor.record({ workerId: 'w', status: 'success', durationMs: 80 }, 'job');
    assert.equal(monitor.usage().consumedMs, 80);
    assert.equal(monitor.usage().consumedTokens, 240);
  });

  it('does not mistake another monitor in the same process for a restart', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'same-process', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(first.reserve('live', 200, 200), true);
    const second = createPersistentRuntimeBudgetMonitor({ store, runId: 'same-process', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(second.listReservations()[0]?.state, 'active');
    first.record({ workerId: 'w', status: 'success', durationMs: 100, tokensUsed: 120 }, 'live');
    assert.equal(second.usage().consumedTokens, 120);
  });

  it('conservatively recovers uncertain work using measured usage', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-b', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(first.reserve('in-flight', 400, 350), true);
    const restarted = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-b', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(restarted.release('in-flight'), false);
    assert.throws(() => restarted.record({ workerId: 'w', status: 'success', durationMs: 10, tokensUsed: 10 }, 'in-flight'), /explicit recovery/);
    restarted.recoverUncertain('in-flight', 200, 180);
    assert.equal(restarted.usage().consumedMs, 200);
    assert.equal(restarted.usage().consumedTokens, 180);
    assert.equal(restarted.usage().reservedMs, 0);
    assert.equal(restarted.reserve('next', 700, 700), true);
  });

  it('persists department task linkage for COO restart recovery', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'recoverable-run', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    assert.equal(first.reserve('dispatch:pkg-1', 400, 500), true);
    first.attachTask('dispatch:pkg-1', { taskId: 'task-77', packageKey: 'pkg-1', departmentId: 'dept_engineering' });
    const restarted = createPersistentRuntimeBudgetMonitor({ store, runId: 'recoverable-run', totalBudgetMs: 1000, totalBudgetTokens: 1000 });
    const reservation = restarted.listReservations()[0];
    assert.equal(reservation?.state, 'uncertain');
    assert.equal(reservation?.taskId, 'task-77');
    assert.equal(reservation?.packageKey, 'pkg-1');
    assert.equal(reservation?.departmentId, 'dept_engineering');
    restarted.recoverUncertain('dispatch:pkg-1', 450, 550);
    assert.equal(restarted.listReservations().length, 0);
    assert.equal(restarted.usage().consumedMs, 450);
  });

  it('isolates run IDs and rejects mismatched limits or invalid persisted data', () => {
    const store = createMemoryStore();
    const first = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-c', totalBudgetMs: 100, totalBudgetTokens: 200 });
    first.record({ workerId: 'w', status: 'failure', durationMs: 10, tokensUsed: 20 });
    const other = createPersistentRuntimeBudgetMonitor({ store, runId: 'run-d', totalBudgetMs: 100, totalBudgetTokens: 200 });
    assert.equal(other.usage().consumedMs, 0);
    assert.throws(() => createPersistentRuntimeBudgetMonitor({ store, runId: 'run-c', totalBudgetMs: 101, totalBudgetTokens: 200 }), /limits/);
    assert.throws(() => first.record({ workerId: '', status: 'success', durationMs: 1 }), /metrics/);
    assert.throws(() => first.recoverUncertain('missing', 1, 1), /uncertain reservation/);
  });

  it('rejects persisted budget records with mismatched identity or duplicate reservations', () => {
    const store = createMemoryStore();
    const monitor = createPersistentRuntimeBudgetMonitor({ store, runId: 'identity-run', totalBudgetMs: 500, totalBudgetTokens: 500 });
    assert.equal(monitor.reserve('job', 50, 60), true);
    const snapshot = monitor.snapshot();
    store.put('runtime_budget_runs', snapshot.id, {
      ...snapshot,
      reservations: [...snapshot.reservations, { ...snapshot.reservations[0] }],
    }, { replace: true });
    assert.throws(() => monitor.snapshot(), /Invalid persisted budget reservation/);
    store.put('runtime_budget_runs', snapshot.id, { ...snapshot, runId: 'different-run' }, { replace: true });
    assert.throws(() => monitor.snapshot(), /Invalid persisted runtime budget fields/);
  });

  it('rejects an invalid clock before initializing or updating a budget', () => {
    const store = createMemoryStore();
    assert.throws(() => createPersistentRuntimeBudgetMonitor({
      store, runId: 'bad-clock', totalBudgetMs: 100, totalBudgetTokens: 100, now: () => Number.NaN,
    }), /clock/);
    assert.deepEqual(store.ids('runtime_budget_runs'), []);
    const monitor = createPersistentRuntimeBudgetMonitor({ store, runId: 'good-clock', totalBudgetMs: 100, totalBudgetTokens: 100 });
    assert.throws(() => createPersistentRuntimeBudgetMonitor({
      store, runId: 'good-clock', totalBudgetMs: 100, totalBudgetTokens: 100, now: () => -1,
    }).reserve('job', 1, 1), /clock/);
    assert.equal(monitor.usage().reservedMs, 0);
  });

  it('keeps persistent budget accounting after file-store recreation', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createFileStore } = await import('../src/store.js');
    const dir = await mkdtemp(join(tmpdir(), 'virca-budget-'));
    try {
      const first = createPersistentRuntimeBudgetMonitor({ store: createFileStore({ dir }), runId: 'disk-run', totalBudgetMs: 900, totalBudgetTokens: 900 });
      assert.equal(first.reserve('job-1', 200, 250), true);
      first.record({ workerId: 'w1', status: 'success', durationMs: 150, tokensUsed: 180 }, 'job-1');
      const second = createPersistentRuntimeBudgetMonitor({ store: createFileStore({ dir }), runId: 'disk-run', totalBudgetMs: 900, totalBudgetTokens: 900 });
      assert.equal(second.usage().consumedMs, 150);
      assert.equal(second.usage().consumedTokens, 180);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});


describe('runtime budget resource limits', () => {
  it('rejects oversized reservation identifiers and prevents unbounded reservation growth', () => {
    const monitor = createPersistentRuntimeBudgetMonitor({ store: createMemoryStore(), runId: 'bounded', totalBudgetMs: 1_000_000, totalBudgetTokens: 1_000_000 });
    assert.throws(() => monitor.reserve('x'.repeat(257), 1, 1), /unique ID/i);
    for (let i = 0; i < 1_000; i++) assert.equal(monitor.reserve('job-' + i, 0, 0), true);
    assert.throws(() => monitor.reserve('overflow', 0, 0), /unique ID/i);
  });
});
