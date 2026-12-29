import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, getPlanProgress, getReadyPlanSteps, updatePlanStep, replan, replanWithRecovery, analyzePlanDependencies, createExecutionSchedule, createRuntimeBudgetMonitor, reallocateRuntimeBudget, applySchedulerFeedback, recommendWorkerCapacity } from '../src/index.js';

describe('planning', () => {
  it('generates ordered steps and persists source fallback', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    assert.ok(Array.isArray(plan.steps));
    assert.ok(plan.steps.length >= 4);
    assert.equal(plan.source, 'fallback');
    assert.deepEqual(getReadyPlanSteps(plan).map((step) => step.id), ['understand']);
  });

  it('updates step status and exposes progress only when dependencies are complete', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    assert.throws(() => updatePlanStep(plan, 'inspect', 'done'), /dependencies/);
    const started = updatePlanStep(plan, 'understand', 'active');
    assert.deepEqual(getReadyPlanSteps(started).map((step) => step.id), []);
    const understood = updatePlanStep(started, 'understand', 'done');
    assert.deepEqual(getReadyPlanSteps(understood).map((step) => step.id), ['inspect']);
    const inspected = updatePlanStep(understood, 'inspect', 'done');
    assert.equal(getPlanProgress(inspected).done, 2);
    assert.equal(getPlanProgress(inspected).canComplete, false);
  });

  it('rejects unknown steps and prevents reopening completed work implicitly', async () => {
    const plan = await createPlan({ goal: 'explain a concept' });
    assert.throws(() => updatePlanStep(plan, 'missing', 'done'), /unknown plan step/);
    const done = updatePlanStep(plan, 'understand', 'done');
    assert.throws(() => updatePlanStep(done, 'understand', 'pending'), /immutable/);
  });

  it('validates provider plans and keeps only backward dependencies', async () => {
    const valid = await createPlan({
      goal: 'implement feature',
      provider: { invoke: async () => ({ text: JSON.stringify({ steps: [
        { title: 'Inspect', checks: ['read source'] },
        { title: 'Implement', dependsOn: ['step-1'], checks: ['review diff'] },
      ] }) }) },
    });
    assert.equal(valid.source, 'provider');
    assert.deepEqual(valid.steps[1]!.dependsOn, ['step-1']);

    const invalid = await createPlan({
      goal: 'implement feature',
      provider: { invoke: async () => ({ text: JSON.stringify({ steps: [
        { title: 'Implement', dependsOn: ['step-2'] },
      ] }) }) },
    });
    assert.equal(invalid.source, 'fallback');
  });

  it('rejects empty goals and invalid replan limits', async () => {
    await assert.rejects(() => createPlan({ goal: '  ' }), /goal is required/);
    await assert.rejects(() => createPlan({ goal: 'x', maxReplans: -1 }), /maxReplans/);
  });

  it('re-plans on failure with a cap and explicitly rejects exceeding it', async () => {
    let plan = await createPlan({ goal: 'x', maxReplans: 1 });
    plan = updatePlanStep(plan, 'understand', 'active');
    plan = updatePlanStep(plan, 'understand', 'failed');
    const next = replan(plan, 'step failed');
    assert.equal(next.replanCount, 1);
    assert.equal(next.steps.at(-1)?.id, 'replan-1');
    assert.equal(next.steps[0]?.status, 'pending');
    assert.throws(() => replan(next, 'again'), /maximum replan/);
  });

  it('reports blocked steps separately from ready steps', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    const progress = getPlanProgress(plan);
    assert.deepEqual(progress.readyStepIds, ['understand']);
    assert.ok(progress.blockedStepIds.includes('inspect'));
    assert.equal(progress.canComplete, false);
  });

  it('does not allow an active step to bypass dependencies or silently reset', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    assert.throws(() => updatePlanStep(plan, 'inspect', 'active'), /dependencies/);
    const active = updatePlanStep(plan, 'understand', 'active');
    assert.throws(() => updatePlanStep(active, 'understand', 'pending'), /cannot return to pending/);
    const failed = updatePlanStep(active, 'understand', 'failed');
    assert.throws(() => updatePlanStep(failed, 'understand', 'active'), /explicit replan/);
  });

  it('analyses dependency layers and explains blocked steps', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    const progress = getPlanProgress(plan);
    assert.deepEqual(progress.dependencyLayers.slice(0, 3), [['understand'], ['inspect'], ['implement']]);
    assert.ok(progress.blockedStepIds.includes('inspect'));
    assert.match(progress.blockedReasons.inspect?.[0] ?? '', /understand \(pending\)/);
    const done = updatePlanStep(plan, 'understand', 'done');
    assert.deepEqual(getReadyPlanSteps(done).map((step) => step.id), ['inspect']);
  });

  it('fails closed for missing dependencies, self references, and cycles', async () => {
    const base = await createPlan({ goal: 'explain a concept' });
    const missing = { ...base, steps: [{ ...base.steps[0]!, dependsOn: ['absent'] }] };
    assert.deepEqual(getReadyPlanSteps(missing), []);
    assert.equal(getPlanProgress(missing).canComplete, false);
    const self = { ...base, steps: [{ ...base.steps[0]!, dependsOn: [base.steps[0]!.id] }] };
    assert.deepEqual(getReadyPlanSteps(self), []);
    const cycle = { ...base, steps: base.steps.map((step, index) => ({ ...step, dependsOn: [base.steps[(index + 1) % base.steps.length]!.id] })) };
    assert.deepEqual(getReadyPlanSteps(cycle), []);
  });

  it('places a replan checkpoint before all pending work and rejects active work', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    const replanned = replan(plan, 'new evidence changed approach');
    assert.deepEqual(getReadyPlanSteps(replanned).map((step) => step.id), ['replan-1']);
    assert.ok(replanned.steps.filter((step) => step.id !== 'replan-1').every((step) => (step.dependsOn ?? []).includes('replan-1') || step.status === 'done'));
    assert.throws(() => replan(updatePlanStep(plan, 'understand', 'active'), 'cannot stop'), /active/);
  });

  it('replaces a failed step and redirects downstream dependencies without reopening completed work', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    const started = updatePlanStep(plan, 'understand', 'active');
    const failed = updatePlanStep(started, 'understand', 'failed');
    const recovered = replanWithRecovery(failed, 'understand', {
      id: 'understand-retry', title: 'Understand requirements using clarified input',
      checks: ['constraints confirmed'],
    }, 'initial understanding was incomplete');
    assert.equal(recovered.steps.find((step) => step.id === 'understand')?.status, 'failed');
    assert.equal(recovered.steps.find((step) => step.id === 'understand-retry')?.status, 'pending');
    assert.deepEqual(recovered.steps.find((step) => step.id === 'inspect')?.dependsOn, ['understand-retry']);
    assert.deepEqual(getReadyPlanSteps(recovered).map((step) => step.id), ['understand-retry']);
    assert.equal(analyzePlanDependencies(recovered).valid, true);
  });

  it('rejects recovery for non-failed steps, invalid dependencies, and duplicate IDs', async () => {
    const plan = await createPlan({ goal: 'add feature' });
    assert.throws(() => replanWithRecovery(plan, 'understand', { id: 'retry', title: 'Retry' }, 'reason'), /failed/);
    const started = updatePlanStep(plan, 'understand', 'active');
    const failed = updatePlanStep(started, 'understand', 'failed');
    assert.throws(() => replanWithRecovery(failed, 'understand', { id: 'inspect', title: 'Duplicate' }, 'reason'), /unique/);
    assert.throws(() => replanWithRecovery(failed, 'understand', { id: 'retry', title: 'Retry', dependsOn: ['not-found'] }, 'reason'), /completed existing steps/);
  });

  it('prioritizes high-value work and schedules independent steps in parallel', async () => {
    const plan = await createPlan({ goal: 'explain a concept' });
    const parallelPlan = {
      ...plan,
      steps: [
        { id: 'base', title: 'Base', status: 'pending' as const, priority: 0 },
        { id: 'urgent', title: 'Urgent', status: 'pending' as const, priority: 10 },
        { id: 'normal', title: 'Normal', status: 'pending' as const, priority: 1 },
      ],
    };
    const schedule = createExecutionSchedule(parallelPlan, { maxParallel: 2 });
    assert.deepEqual(schedule.batches[0]?.stepIds, ['urgent', 'normal']);
    assert.deepEqual(schedule.batches[1]?.stepIds, ['base']);
    assert.deepEqual(schedule.unscheduledStepIds, []);
  });

  it('separates same-file work and respects dependency waves and capacity', async () => {
    const plan = {
      id: 'conflicts', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 2,
      steps: [
        { id: 'a', title: 'A', status: 'pending' as const, files: ['src/shared.ts'] },
        { id: 'b', title: 'B', status: 'pending' as const, files: ['src/shared.ts'] },
        { id: 'c', title: 'C', status: 'pending' as const, files: ['src/other.ts'] },
        { id: 'd', title: 'D', status: 'pending' as const, dependsOn: ['a'] },
      ],
    };
    const schedule = createExecutionSchedule(plan, { maxParallel: 2 });
    assert.deepEqual(schedule.batches[0]?.stepIds, ['a', 'c']);
    assert.deepEqual(schedule.batches[1]?.stepIds, ['b', 'd']);
    assert.throws(() => createExecutionSchedule(plan, { maxParallel: 0 }), /maxParallel/);
  });

  it('does not schedule invalid graphs and reports unscheduled work', async () => {
    const plan = {
      id: 'bad', goal: 'bad', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'x', title: 'X', status: 'pending' as const, dependsOn: ['missing'] }],
    };
    const schedule = createExecutionSchedule(plan);
    assert.equal(schedule.valid, false);
    assert.deepEqual(schedule.batches, []);
    assert.deepEqual(schedule.unscheduledStepIds, ['x']);
  });

  it('admits work within time and token budgets using parallel batch costs', async () => {
    const plan = {
      id: 'budget', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'a', title: 'A', status: 'pending' as const, priority: 5, estimatedDurationMs: 80, estimatedTokens: 600 },
        { id: 'b', title: 'B', status: 'pending' as const, priority: 4, estimatedDurationMs: 50, estimatedTokens: 500 },
        { id: 'c', title: 'C', status: 'pending' as const, priority: 1, estimatedDurationMs: 30, estimatedTokens: 300 },
      ],
    };
    const schedule = createExecutionSchedule(plan, { maxParallel: 2, budgetMs: 100, budgetTokens: 900 });
    assert.deepEqual(schedule.batches[0]?.stepIds, ['a', 'c']);
    assert.equal(schedule.batches.length, 1);
    assert.equal(schedule.estimatedDurationMs, 80);
    assert.equal(schedule.estimatedTokens, 900);
    assert.deepEqual(schedule.unscheduledStepIds, ['b']);
    assert.match(schedule.budgetBlockedReasons.b?.join(' '), /remaining/);
  });

  it('uses defaults for missing estimates and rejects invalid resource budgets', async () => {
    const plan = {
      id: 'defaults', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    const schedule = createExecutionSchedule(plan, { budgetMs: 100, budgetTokens: 100, defaultStepDurationMs: 40, defaultStepTokens: 50 });
    assert.equal(schedule.estimatedDurationMs, 40);
    assert.equal(schedule.estimatedTokens, 50);
    assert.throws(() => createExecutionSchedule(plan, { budgetTokens: -1 }), /non-negative/);
    assert.throws(() => createExecutionSchedule(plan, { defaultStepTokens: Number.NaN }), /non-negative/);
  });

  it('keeps an individually over-budget task unscheduled with a clear reason', async () => {
    const plan = {
      id: 'oversized', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'large', title: 'Large', status: 'pending' as const, estimatedTokens: 500 }],
    };
    const schedule = createExecutionSchedule(plan, { budgetTokens: 100 });
    assert.deepEqual(schedule.unscheduledStepIds, ['large']);
    assert.match(schedule.budgetBlockedReasons.large?.[0] ?? '', /token budget/);
    assert.equal(schedule.estimatedTokens, 0);
  });

  it('limits parallel work to free worker slots and assigns least-loaded workers', async () => {
    const plan = {
      id: 'workers', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'a', title: 'A', status: 'pending' as const },
        { id: 'b', title: 'B', status: 'pending' as const },
        { id: 'c', title: 'C', status: 'pending' as const },
      ],
    };
    const schedule = createExecutionSchedule(plan, {
      maxParallel: 3,
      workers: [
        { workerId: 'busy', capacity: 2, inFlight: 1 },
        { workerId: 'free', capacity: 2, inFlight: 0 },
      ],
    });
    assert.equal(schedule.effectiveParallelCapacity, 3);
    assert.deepEqual(schedule.batches[0]?.stepIds, ['a', 'b', 'c']);
    assert.deepEqual(schedule.batches[0]?.workerAssignments, { a: 'free', b: 'busy', c: 'free' });
    assert.deepEqual(schedule.workerLoads, { busy: 1, free: 0 });
  });

  it('does not schedule when every worker is unavailable or at capacity', async () => {
    const plan = {
      id: 'no-workers', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    const schedule = createExecutionSchedule(plan, {
      workers: [
        { workerId: 'full', capacity: 1, inFlight: 1 },
        { workerId: 'offline', capacity: 2, inFlight: 0, available: false },
      ],
    });
    assert.equal(schedule.effectiveParallelCapacity, 0);
    assert.deepEqual(schedule.batches, []);
    assert.deepEqual(schedule.unscheduledStepIds, ['a']);
    assert.match(schedule.budgetBlockedReasons.a?.[0] ?? '', /no available worker/);
  });

  it('validates worker identity and load snapshots', async () => {
    const plan = {
      id: 'worker-validation', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    assert.throws(() => createExecutionSchedule(plan, { workers: [
      { workerId: 'same', capacity: 1, inFlight: 0 },
      { workerId: 'same', capacity: 1, inFlight: 0 },
    ] }), /unique IDs/);
    assert.throws(() => createExecutionSchedule(plan, { workers: [
      { workerId: 'bad', capacity: 1, inFlight: 2 },
    ] }), /valid capacity/);
  });

  it('updates task estimates from measured execution using bounded EWMA', async () => {
    const plan = {
      id: 'feedback', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'done' as const, estimatedDurationMs: 100, estimatedTokens: 1000 }],
    };
    const result = applySchedulerFeedback(plan, {
      stepId: 'a', outcome: 'completed', actualDurationMs: 200, actualTokens: 500, workerId: 'worker-a',
    });
    assert.equal(result.plan.steps[0]?.estimatedDurationMs, 130);
    assert.equal(result.plan.steps[0]?.estimatedTokens, 850);
    assert.deepEqual(result.state.workers['worker-a'], {
      workerId: 'worker-a', samples: 1, successes: 1, failures: 0,
      averageDurationMs: 200, averageTokens: 500, reliability: 1,
    });
    assert.equal(result.state.observations, 1);
  });

  it('tracks worker reliability and recommends conservative capacity after repeated failures', async () => {
    const plan = {
      id: 'reliability', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'failed' as const }],
    };
    let state = { workers: {}, observations: 0 };
    for (let index = 0; index < 3; index++) {
      const result = applySchedulerFeedback(plan, {
        stepId: 'a', outcome: 'failed', actualDurationMs: 100 + index * 10,
        actualTokens: 50, workerId: 'unstable',
      }, state);
      state = result.state;
    }
    assert.equal(state.workers['unstable']?.failures, 3);
    assert.equal(state.workers['unstable']?.reliability, 0);
    assert.equal(recommendWorkerCapacity(4, state.workers['unstable']), 2);
    assert.equal(recommendWorkerCapacity(4), 4);
  });

  it('rejects invalid feedback, unknown steps and invalid reliability settings', async () => {
    const plan = {
      id: 'feedback-invalid', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    assert.throws(() => applySchedulerFeedback(plan, {
      stepId: 'a', outcome: 'completed', actualDurationMs: 1, actualTokens: 1,
    }), /active or terminal/);
    assert.throws(() => applySchedulerFeedback(plan, {
      stepId: 'missing', outcome: 'failed', actualDurationMs: 1, actualTokens: 1,
    }), /unknown plan step/);
    const done = { ...plan, steps: [{ ...plan.steps[0]!, status: 'done' as const }] };
    assert.throws(() => applySchedulerFeedback(done, {
      stepId: 'a', outcome: 'completed', actualDurationMs: -1, actualTokens: 1,
    }), /non-negative finite/);
    assert.throws(() => applySchedulerFeedback(done, {
      stepId: 'a', outcome: 'completed', actualDurationMs: 1, actualTokens: 1,
    }, undefined, 2), /alpha/);
    assert.throws(() => recommendWorkerCapacity(0), /configuredCapacity/);
    assert.throws(() => recommendWorkerCapacity(2, undefined, 2), /minimumReliability/);
  });

  it('routes work toward reliable and faster workers using learned performance', () => {
    const plan = {
      id: 'predictive', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const, estimatedDurationMs: 1000, estimatedTokens: 500 }],
    };
    const schedule = createExecutionSchedule(plan, {
      workers: [
        { workerId: 'unreliable', capacity: 1, inFlight: 0, performance: {
          workerId: 'unreliable', samples: 5, successes: 1, failures: 4, averageDurationMs: 400, averageTokens: 200, reliability: 0.2,
        } },
        { workerId: 'reliable', capacity: 1, inFlight: 0, performance: {
          workerId: 'reliable', samples: 5, successes: 5, failures: 0, averageDurationMs: 700, averageTokens: 300, reliability: 1,
        } },
      ],
    });
    assert.equal(schedule.batches[0]?.workerAssignments.a, 'reliable');
    assert.match(schedule.batches[0]?.rationale.a ?? '', /predictiveWorker=reliable/);
  });

  it('uses performance only after a minimum sample floor and validates snapshots', () => {
    const plan = {
      id: 'predictive-floor', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    const provisional = createExecutionSchedule(plan, {
      workers: [
        { workerId: 'a-worker', capacity: 1, inFlight: 0, performance: {
          workerId: 'a-worker', samples: 2, successes: 0, failures: 2, averageDurationMs: 1, averageTokens: 1, reliability: 0,
        } },
        { workerId: 'b-worker', capacity: 1, inFlight: 0 },
      ],
    });
    assert.equal(provisional.batches[0]?.workerAssignments.a, 'a-worker');
    assert.throws(() => createExecutionSchedule(plan, { minimumWorkerReliability: 2 }), /minimumWorkerReliability/);
    assert.throws(() => createExecutionSchedule(plan, { workers: [{
      workerId: 'bad', capacity: 1, inFlight: 0, performance: {
        workerId: 'different', samples: 3, successes: 3, failures: 0, averageDurationMs: 1, averageTokens: 1, reliability: 1,
      },
    }] }), /matching metrics/);
  });


  it('adapts parallel capacity to repeated worker failures without removing recovery capacity', () => {
    const plan = {
      id: 'adaptive-capacity', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: Array.from({ length: 8 }, (_, index) => ({ id: 's' + index, title: 'Step ' + index, status: 'pending' as const })),
    };
    const schedule = createExecutionSchedule(plan, {
      maxParallel: 8,
      minimumWorkerReliability: 0.5,
      workers: [
        { workerId: 'unstable', capacity: 4, inFlight: 0, performance: {
          workerId: 'unstable', samples: 5, successes: 1, failures: 4, averageDurationMs: 100, averageTokens: 50, reliability: 0.2,
        } },
        { workerId: 'healthy', capacity: 4, inFlight: 0, performance: {
          workerId: 'healthy', samples: 5, successes: 5, failures: 0, averageDurationMs: 100, averageTokens: 50, reliability: 1,
        } },
      ],
    });
    assert.equal(schedule.effectiveParallelCapacity, 6);
    assert.equal(schedule.batches[0]?.stepIds.length, 6);
    assert.equal(Object.values(schedule.batches[0]?.workerAssignments ?? {}).filter((id) => id === 'unstable').length, 2);
    assert.equal(Object.values(schedule.batches[0]?.workerAssignments ?? {}).filter((id) => id === 'healthy').length, 4);
  });

  it('keeps configured concurrency for unknown or insufficient worker history', () => {
    const plan = {
      id: 'adaptive-unknown', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }, { id: 'b', title: 'B', status: 'pending' as const }],
    };
    const schedule = createExecutionSchedule(plan, {
      maxParallel: 2,
      workers: [{ workerId: 'new-worker', capacity: 2, inFlight: 0 }],
    });
    assert.equal(schedule.effectiveParallelCapacity, 2);
  });


  it('selects workers using cost and latency after reliability, and respects token capability', () => {
    const plan = {
      id: 'cost-aware', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'large', title: 'Large task', status: 'pending' as const, estimatedDurationMs: 1000, estimatedTokens: 4000 }],
    };
    const schedule = createExecutionSchedule(plan, {
      workers: [
        { workerId: 'cheap-slow', capacity: 1, inFlight: 0, costPer1kTokens: 0.1, latencyMs: 900, maxTokensPerTask: 5000 },
        { workerId: 'fast-expensive', capacity: 1, inFlight: 0, costPer1kTokens: 0.8, latencyMs: 100, maxTokensPerTask: 5000 },
        { workerId: 'too-small', capacity: 1, inFlight: 0, costPer1kTokens: 0.01, latencyMs: 10, maxTokensPerTask: 1000 },
      ],
    });
    assert.equal(schedule.batches[0]?.workerAssignments.large, 'cheap-slow');
    assert.equal(schedule.unscheduledStepIds.length, 0);
  });

  it('leaves tasks unscheduled when no worker can meet their token requirement', () => {
    const plan = {
      id: 'token-capability', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'huge', title: 'Huge task', status: 'pending' as const, estimatedTokens: 9000 }],
    };
    const schedule = createExecutionSchedule(plan, {
      workers: [{ workerId: 'small-context', capacity: 2, inFlight: 0, maxTokensPerTask: 4000 }],
    });
    assert.deepEqual(schedule.batches, []);
    assert.deepEqual(schedule.unscheduledStepIds, ['huge']);
    assert.match(schedule.budgetBlockedReasons.huge?.[0] ?? '', /token requirement/);
  });

  it('rejects invalid worker cost, latency and token capability metadata', () => {
    const plan = {
      id: 'worker-cost-validation', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    assert.throws(() => createExecutionSchedule(plan, { workers: [
      { workerId: 'bad-cost', capacity: 1, inFlight: 0, costPer1kTokens: -1 },
    ] }), /costPer1kTokens/);
    assert.throws(() => createExecutionSchedule(plan, { workers: [
      { workerId: 'bad-latency', capacity: 1, inFlight: 0, latencyMs: Number.NaN },
    ] }), /latencyMs/);
    assert.throws(() => createExecutionSchedule(plan, { workers: [
      { workerId: 'bad-context', capacity: 1, inFlight: 0, maxTokensPerTask: -10 },
    ] }), /maxTokensPerTask/);
  });


  it('allocates constrained budgets by priority and downstream impact', () => {
    const plan = {
      id: 'dynamic-budget', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'critical', title: 'Critical', status: 'pending' as const, priority: 50, estimatedTokens: 600, estimatedDurationMs: 600 },
        { id: 'ordinary', title: 'Ordinary', status: 'pending' as const, priority: 0, estimatedTokens: 600, estimatedDurationMs: 600 },
        { id: 'dependent', title: 'Dependent', status: 'pending' as const, priority: 0, dependsOn: ['ordinary'], estimatedTokens: 600, estimatedDurationMs: 600 },
      ],
    };
    const schedule = createExecutionSchedule(plan, { budgetTokens: 900, budgetMs: 900 });
    const allocations = schedule.budgetAllocations;
    assert.ok(allocations.critical!.budgetTokens > allocations.ordinary!.budgetTokens);
    assert.ok(allocations.ordinary!.budgetTokens > 0);
    assert.equal(Object.values(allocations).reduce((sum, item) => sum + item.budgetTokens, 0), 900);
    assert.equal(Object.values(allocations).reduce((sum, item) => sum + item.budgetMs, 0), 900);
  });

  it('caps dynamic allocations at demand when the global budget is sufficient', () => {
    const plan = {
      id: 'budget-surplus', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'a', title: 'A', status: 'pending' as const, estimatedTokens: 100, estimatedDurationMs: 50 },
        { id: 'b', title: 'B', status: 'pending' as const, estimatedTokens: 200, estimatedDurationMs: 80 },
      ],
    };
    const schedule = createExecutionSchedule(plan, { budgetTokens: 1000, budgetMs: 1000 });
    assert.equal(schedule.budgetAllocations.a?.budgetTokens, 100);
    assert.equal(schedule.budgetAllocations.b?.budgetTokens, 200);
    assert.equal(schedule.budgetAllocations.a?.budgetMs, 50);
    assert.equal(schedule.budgetAllocations.b?.budgetMs, 80);
  });

  it('returns no allocations for an invalid dependency graph', () => {
    const plan = {
      id: 'invalid-budget-graph', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const, dependsOn: ['missing'] }],
    };
    const schedule = createExecutionSchedule(plan);
    assert.deepEqual(schedule.budgetAllocations, {});
  });


  it('redistributes unused budget from small tasks without exceeding task demand', () => {
    const plan = {
      id: 'budget-redistribution', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'small', title: 'Small', status: 'pending' as const, estimatedTokens: 100, estimatedDurationMs: 100 },
        { id: 'large', title: 'Large', status: 'pending' as const, estimatedTokens: 900, estimatedDurationMs: 900 },
      ],
    };
    const schedule = createExecutionSchedule(plan, { budgetTokens: 500, budgetMs: 500 });
    assert.equal(schedule.budgetAllocations.small?.budgetTokens, 100);
    assert.equal(schedule.budgetAllocations.large?.budgetTokens, 400);
    assert.equal(schedule.budgetAllocations.small?.budgetMs, 100);
    assert.equal(schedule.budgetAllocations.large?.budgetMs, 400);
  });


  it('reallocates only the remaining runtime budget after measured usage', () => {
    const plan = {
      id: 'runtime-reallocate', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'a', title: 'A', status: 'done' as const, estimatedTokens: 200, estimatedDurationMs: 100 },
        { id: 'b', title: 'B', status: 'pending' as const, estimatedTokens: 500, estimatedDurationMs: 300, priority: 20 },
        { id: 'c', title: 'C', status: 'pending' as const, estimatedTokens: 500, estimatedDurationMs: 300 },
      ],
    };
    const result = reallocateRuntimeBudget(plan, {
      totalBudgetMs: 1000, totalBudgetTokens: 1500, consumedMs: 400, consumedTokens: 600,
    });
    assert.equal(result.remainingMs, 600);
    assert.equal(result.remainingTokens, 900);
    assert.equal(result.timeOverrunMs, 0);
    assert.equal(result.tokenOverrun, 0);
    assert.deepEqual(result.schedule.unscheduledStepIds, []);
    assert.equal(result.schedule.budgetAllocations.b?.budgetTokens! + result.schedule.budgetAllocations.c?.budgetTokens!, 900);
  });

  it('reports overruns and prevents further scheduling after a budget is exhausted', () => {
    const plan = {
      id: 'runtime-overrun', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'pending', title: 'Pending', status: 'pending' as const, estimatedTokens: 100 }],
    };
    const result = reallocateRuntimeBudget(plan, {
      totalBudgetMs: 100, totalBudgetTokens: 100, consumedMs: 120, consumedTokens: 150,
    });
    assert.equal(result.remainingMs, 0);
    assert.equal(result.remainingTokens, 0);
    assert.equal(result.timeOverrunMs, 20);
    assert.equal(result.tokenOverrun, 50);
    assert.deepEqual(result.schedule.batches, []);
    assert.deepEqual(result.schedule.unscheduledStepIds, ['pending']);
  });

  it('rejects invalid runtime usage snapshots', () => {
    const plan = {
      id: 'runtime-invalid', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'a', title: 'A', status: 'pending' as const }],
    };
    assert.throws(() => reallocateRuntimeBudget(plan, {
      totalBudgetMs: 100, totalBudgetTokens: 100, consumedMs: -1, consumedTokens: 0,
    }), /consumedMs/);
    assert.throws(() => reallocateRuntimeBudget(plan, {
      totalBudgetMs: Number.NaN, totalBudgetTokens: 100, consumedMs: 0, consumedTokens: 0,
    }), /totalBudgetMs/);
  });


  it('feeds measured worker telemetry into live remaining-budget schedules', () => {
    const monitor = createRuntimeBudgetMonitor(1000, 2000);
    monitor.record({ workerId: 'worker-a', status: 'success', durationMs: 250, tokensUsed: 400 });
    monitor.record({ workerId: 'worker-b', status: 'failure', durationMs: 150, tokensUsed: 100 });
    const usage = monitor.usage();
    assert.equal(usage.consumedMs, 400);
    assert.equal(usage.consumedTokens, 500);
    const plan = {
      id: 'live-monitor', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'remaining', title: 'Remaining', status: 'pending' as const, estimatedDurationMs: 300, estimatedTokens: 700 }],
    };
    const result = monitor.reallocate(plan);
    assert.equal(result.remainingMs, 600);
    assert.equal(result.remainingTokens, 1500);
    assert.equal(result.schedule.budgetAllocations.remaining?.budgetTokens, 700);
  });

  it('rejects invalid telemetry and invalid initial runtime budgets', () => {
    assert.throws(() => createRuntimeBudgetMonitor(-1, 100), /runtime budgets/);
    const monitor = createRuntimeBudgetMonitor(100, 100);
    assert.throws(() => monitor.record({ workerId: '', status: 'success', durationMs: 1 }), /runtime worker metrics/);
    assert.throws(() => monitor.record({ workerId: 'w', status: 'success', durationMs: Number.NaN }), /runtime worker metrics/);
    assert.throws(() => monitor.record({ workerId: 'w', status: 'success', durationMs: 1, tokensUsed: -2 }), /runtime worker metrics/);
  });


  it('atomically reserves parallel runtime budget and releases unused reservations', () => {
    const monitor = createRuntimeBudgetMonitor(1000, 1000);
    assert.equal(monitor.reserve('pkg-a', 600, 600), true);
    assert.equal(monitor.reserve('pkg-b', 500, 500), false);
    assert.equal(monitor.reserve('pkg-c', 300, 300), true);
    assert.equal(monitor.usage().reservedMs, 900);
    assert.equal(monitor.usage().reservedTokens, 900);
    assert.equal(monitor.reserve('pkg-d', 200, 100), false);
    assert.equal(monitor.release('pkg-c'), true);
    assert.equal(monitor.reserve('pkg-d', 300, 300), true);
    monitor.record({ workerId: 'dept-a', status: 'success', durationMs: 450, tokensUsed: 420 }, 'pkg-a');
    const usage = monitor.usage();
    assert.equal(usage.consumedMs, 450);
    assert.equal(usage.consumedTokens, 420);
    assert.equal(usage.reservedMs, 300);
    assert.equal(usage.reservedTokens, 300);
    assert.throws(() => monitor.record({ workerId: 'dept-b', status: 'success', durationMs: 10 }, 'unknown'), /unknown budget reservation/);
  });

  it('subtracts in-flight reservations from reallocated remaining budgets', () => {
    const monitor = createRuntimeBudgetMonitor(1000, 1000);
    assert.equal(monitor.reserve('in-flight', 400, 350), true);
    const plan = {
      id: 'reserved-budget', goal: 'work', createdAt: new Date(0).toISOString(), source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'pending', title: 'Pending', status: 'pending' as const, estimatedDurationMs: 500, estimatedTokens: 500 }],
    };
    const result = monitor.reallocate(plan);
    assert.equal(result.remainingMs, 600);
    assert.equal(result.remainingTokens, 650);
    assert.equal(result.schedule.budgetAllocations.pending?.budgetMs, 500);
    assert.equal(result.schedule.budgetAllocations.pending?.budgetTokens, 500);
  });

});
