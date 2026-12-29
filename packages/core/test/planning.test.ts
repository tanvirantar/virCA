import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, getPlanProgress, getReadyPlanSteps, updatePlanStep, replan } from '../src/index.js';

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
    const understood = updatePlanStep(plan, 'understand', 'done');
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

  it('re-plans on failure with a cap', async () => {
    let plan = await createPlan({ goal: 'x', maxReplans: 1 });
    const failed = { ...plan, steps: plan.steps.map((step) => ({ ...step, status: 'failed' as const })) };
    const r1 = replan(failed, 'step failed');
    assert.equal(r1.replanCount, 1);
    assert.equal(r1.steps.at(-1)?.id, 'replan-1');
    const r2 = replan(r1, 'again');
    assert.equal(r2.replanCount, 1);
  });
});
