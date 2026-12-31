import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, updatePlanStep, replan } from '../src/index.js';

describe('planning', () => {
  it('generates ordered steps and persists source fallback', async () => {
    const plan: any = await createPlan({ goal: 'add feature' });
    assert.ok(Array.isArray(plan.steps));
    assert.ok(plan.steps.length >= 2);
    assert.equal(plan.source, 'fallback');
  });

  it('updates step status', async () => {
    const plan: any = await createPlan({ goal: 'x' });
    const updated: any = updatePlanStep(plan, plan.steps[0].id, 'done');
    assert.equal(updated.steps[0].status, 'done');
  });

  it('re-plans on failure capped', async () => {
    let plan: any = await createPlan({ goal: 'x', maxReplans: 1 });
    const failed = { ...plan, steps: plan.steps.map((s: any) => ({ ...s, status: 'failed' })) };
    const r1: any = replan(failed, 'step failed');
    assert.equal(r1.replanCount, 1);
    const r2: any = replan(r1, 'again');
    assert.equal(r2.replanCount, 1);
  });
});
