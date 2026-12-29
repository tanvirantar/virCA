import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import { createPersistentSchedulerIntelligenceStore } from '../src/scheduler-intelligence.js';

describe('persistent scheduler intelligence', () => {
  it('persists learned step estimates and worker metrics across store instances', () => {
    const store = createMemoryStore();
    let now = 1000;
    const first = createPersistentSchedulerIntelligenceStore({ store, now: () => now });
    first.recordFeedback({
      projectId: 'project-a', planId: 'plan-1', stepId: 'step-1',
      outcome: 'completed', actualDurationMs: 1200, actualTokens: 800, workerId: 'worker-a',
    });
    now += 100;
    first.recordFeedback({
      projectId: 'project-a', planId: 'plan-1', stepId: 'step-1',
      outcome: 'failed', actualDurationMs: 1800, actualTokens: 1000, workerId: 'worker-a',
    });
    const restarted = createPersistentSchedulerIntelligenceStore({ store, now: () => now });
    const estimate = restarted.getStepEstimate({ projectId: 'project-a', planId: 'plan-1', stepId: 'step-1' });
    const worker = restarted.getWorkerPerformance({ projectId: 'project-a', workerId: 'worker-a' });
    assert.equal(estimate?.samples, 2);
    assert.equal(estimate?.estimatedDurationMs, 1380);
    assert.equal(estimate?.estimatedTokens, 860);
    assert.equal(worker?.samples, 2);
    assert.equal(worker?.successes, 1);
    assert.equal(worker?.failures, 1);
    assert.equal(worker?.reliability, 0.5);
  });

  it('isolates project metrics and returns sorted bounded worker summaries', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => 5000 });
    for (const workerId of ['worker-a', 'worker-b']) {
      intelligence.recordFeedback({
        projectId: 'project-a', planId: 'plan', stepId: workerId,
        outcome: workerId === 'worker-a' ? 'failed' : 'completed',
        actualDurationMs: 100, actualTokens: 20, workerId,
      });
    }
    intelligence.recordFeedback({
      projectId: 'project-b', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 10, actualTokens: 10, workerId: 'worker-c',
    });
    const listed = intelligence.listWorkerPerformance({ projectId: 'project-a' });
    assert.deepEqual(listed.map((item) => item.workerId), ['worker-b', 'worker-a']);
    assert.equal(intelligence.listWorkerPerformance({ projectId: 'project-a', limit: 1 }).length, 1);
    assert.equal(intelligence.listWorkerPerformance({ projectId: 'project-b' }).length, 1);
    assert.equal(intelligence.getWorkerPerformance({ projectId: 'project-a', workerId: 'worker-c' }), undefined);
  });

  it('does not retain prompts or task outputs in persistent scheduler records', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => 5000 });
    intelligence.recordFeedback({
      projectId: 'project-a', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 10, actualTokens: 20, workerId: 'worker-a',
    });
    const serialized = JSON.stringify([
      store.list('scheduler_worker_performance'),
      store.list('scheduler_step_estimates'),
    ]);
    assert.equal(serialized.includes('prompt'), false);
    assert.equal(serialized.includes('output'), false);
    assert.equal(serialized.includes('secret'), false);
  });

  it('validates feedback, identities and list limits', () => {
    const intelligence = createPersistentSchedulerIntelligenceStore({ store: createMemoryStore(), now: () => 5000 });
    assert.throws(() => intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: -1, actualTokens: 1,
    }), /non-negative finite/);
    assert.throws(() => intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 1, actualTokens: 1, alpha: 0,
    }), /alpha/);
    assert.throws(() => intelligence.listWorkerPerformance({ projectId: 'p', limit: 0 }), /limit/);
    assert.throws(() => intelligence.getStepEstimate({ projectId: '', planId: 'plan', stepId: 'step' }), /projectId/);
  });

  it('prunes stale worker and step estimates', () => {
    const store = createMemoryStore();
    let now = 1000;
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => now });
    intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 1, actualTokens: 1, workerId: 'w',
    });
    now += 91 * 24 * 60 * 60 * 1000;
    assert.equal(intelligence.pruneExpired(), 2);
    assert.equal(intelligence.getStepEstimate({ projectId: 'p', planId: 'plan', stepId: 'step' }), undefined);
    assert.equal(intelligence.getWorkerPerformance({ projectId: 'p', workerId: 'w' }), undefined);
  });

  it('does not prune a record whose revision changed after the prune snapshot', () => {
    const store = createMemoryStore();
    let now = 1000;
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => now });
    const initial = intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 10, actualTokens: 20,
    }).estimate;
    now += 91 * 24 * 60 * 60 * 1000;
    const original = store.compareAndDelete.bind(store);
    let injected = false;
    store.compareAndDelete = (collection, id, expectedRevision) => {
      if (!injected && collection === 'scheduler_step_estimates') {
        injected = true;
        const current = store.get(collection, id) as Record<string, unknown>;
        assert.equal(store.compareAndSwap(collection, id, expectedRevision, { ...current, revision: expectedRevision + 1, updatedAt: now }), true);
        assert.equal(original(collection, id, expectedRevision), false);
        return false;
      }
      return original(collection, id, expectedRevision);
    };
    assert.equal(intelligence.pruneExpired(), 0);
    assert.equal(store.get('scheduler_step_estimates', initial.id) !== undefined, true);
  });

  it('hydrates a plan with persisted estimates without changing unrelated steps', () => {
    const intelligence = createPersistentSchedulerIntelligenceStore({ store: createMemoryStore(), now: () => 5000 });
    intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'a',
      outcome: 'completed', actualDurationMs: 123, actualTokens: 456,
    });
    const plan = {
      id: 'plan', goal: 'goal',
      steps: [
        { id: 'a', title: 'A', estimatedDurationMs: 10, estimatedTokens: 20 },
        { id: 'b', title: 'B' },
      ],
    };
    const hydrated = intelligence.applyEstimates(plan, 'p');
    assert.equal(hydrated.steps[0]?.estimatedDurationMs, 123);
    assert.equal(hydrated.steps[0]?.estimatedTokens, 456);
    assert.equal(hydrated.steps[1]?.estimatedDurationMs, undefined);
    assert.equal(plan.steps[0]?.estimatedDurationMs, 10);
  });

  it('advances persisted revisions on every feedback update', () => {
    const store = createMemoryStore();
    const first = createPersistentSchedulerIntelligenceStore({ store, now: () => 1000 });
    const second = createPersistentSchedulerIntelligenceStore({ store, now: () => 2000 });
    const initial = first.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 100, actualTokens: 50, workerId: 'w',
    });
    assert.equal(initial.estimate.revision, 1);
    assert.equal(initial.worker?.revision, 1);
    const updated = second.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'failed', actualDurationMs: 200, actualTokens: 100, workerId: 'w',
    });
    assert.equal(updated.estimate.revision, 2);
    assert.equal(updated.worker?.revision, 2);
    const persisted = store.get('scheduler_step_estimates', updated.estimate.id) as { samples: number };
    assert.equal(persisted.samples, 2);
  });

  it('rejects corrupt persisted worker metrics instead of blending invalid state', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => 3000 });
    const initial = intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 100, actualTokens: 50, workerId: 'w',
    });
    store.put('scheduler_worker_performance', initial.worker!.id, {
      ...initial.worker!, successes: -1, revision: initial.worker!.revision + 1,
    });
    assert.throws(() => intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step-2',
      outcome: 'completed', actualDurationMs: 100, actualTokens: 50, workerId: 'w',
    }), /Invalid worker performance fields/);
  });

  it('rejects persisted metrics whose identity does not match their storage key', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => 4000 });
    const saved = intelligence.recordFeedback({
      projectId: 'project-a', planId: 'plan-a', stepId: 'step-a',
      outcome: 'completed', actualDurationMs: 12, actualTokens: 8, workerId: 'worker-a',
    });
    store.put('scheduler_worker_performance', saved.worker!.id, {
      ...saved.worker!, workerId: 'worker-b', revision: saved.worker!.revision + 1,
    }, { replace: true });
    assert.throws(() => intelligence.listWorkerPerformance({ projectId: 'project-a' }), /Invalid worker performance fields/);
  });

  it('rejects an invalid persistence clock before writing feedback', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => Number.NaN });
    assert.throws(() => intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 10, actualTokens: 20,
    }), /clock/);
    assert.equal(store.list('scheduler_step_estimates').length, 0);
  });

  it('retries a feedback update after a competing CAS writer wins', () => {
    const store = createMemoryStore();
    const intelligence = createPersistentSchedulerIntelligenceStore({ store, now: () => 3000 });
    intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'completed', actualDurationMs: 100, actualTokens: 50,
    });
    const originalCas = store.compareAndSwap.bind(store);
    let injected = false;
    store.compareAndSwap = (collection, id, expectedRevision, value) => {
      if (!injected && collection === 'scheduler_step_estimates' && expectedRevision === 1) {
        injected = true;
        const current = store.get(collection, id) as Record<string, unknown>;
        assert.equal(originalCas(collection, id, 1, { ...current, revision: 2, samples: 2 }), true);
        return false;
      }
      return originalCas(collection, id, expectedRevision, value);
    };
    const updated = intelligence.recordFeedback({
      projectId: 'p', planId: 'plan', stepId: 'step',
      outcome: 'failed', actualDurationMs: 200, actualTokens: 100,
    });
    assert.equal(injected, true);
    assert.equal(updated.estimate.revision, 3);
    assert.equal(updated.estimate.samples, 3);
  });
});
