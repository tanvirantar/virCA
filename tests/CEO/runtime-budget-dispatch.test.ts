import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRuntimeBudgetMonitor } from '@virca/core';
import { dispatchPlan } from '../../CEO/COO/execution-coordinator.js';

describe('COO live runtime budget admission', () => {
  test('rechecks remaining budget before dispatch and blocks work that no longer fits', async () => {
    let now = 0;
    let executions = 0;
    const monitor = createRuntimeBudgetMonitor(150, 1000);
    const plan = {
      id: 'coo-budget-plan',
      objective: 'Run two packages within budget',
      createdAt: new Date(0).toISOString(),
      packages: [
        { key: 'pkg-a', departmentId: 'dept_a', departmentName: 'A', capability: 'build', objective: 'A', dependsOn: [] },
        { key: 'pkg-b', departmentId: 'dept_b', departmentName: 'B', capability: 'build', objective: 'B', dependsOn: [] },
      ],
    };
    const budgetPlan = {
      id: 'core-budget-plan', goal: 'Run two steps', createdAt: new Date(0).toISOString(),
      source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [
        { id: 'step-a', title: 'A', status: 'pending' as const, estimatedDurationMs: 100, estimatedTokens: 100 },
        { id: 'step-b', title: 'B', status: 'pending' as const, estimatedDurationMs: 100, estimatedTokens: 100 },
      ],
    };
    const runtime = {
      execute: async () => {
        executions++;
        return { status: 'completed', departmentReport: { ok: true } };
      },
    };
    const result = await dispatchPlan({
      plan,
      departments: new Map([['dept_a', runtime], ['dept_b', runtime]]),
      assignmentByKey: new Map([['pkg-a', {}], ['pkg-b', {}]]),
      concurrency: 1,
      clock: () => { now += 100; return now; },
      runtimeBudget: monitor,
      budgetPlan,
      packageBudgetStepByKey: new Map([['pkg-a', 'step-a'], ['pkg-b', 'step-b']]),
    });
    assert.equal(executions, 1);
    assert.equal(result.snapshot.nodes.find((node) => node.id === 'pkg-a')?.state, 'completed');
    assert.equal(result.snapshot.nodes.find((node) => node.id === 'pkg-b')?.state, 'failed');
    assert.equal(monitor.usage().consumedMs, 100);
  });

  test('persists task linkage and keeps budget reserved while approval is pending', async () => {
    const base = createRuntimeBudgetMonitor(500, 500);
    const attached: Array<{ taskId: string; packageKey: string; departmentId: string }> = [];
    const monitor = Object.assign(base, {
      attachTask: (_reservationId: string, task: { taskId: string; packageKey: string; departmentId: string }) => attached.push(task),
    });
    const runtime = {
      execute: async (_assignment: unknown, _capability: string, _taskId: string, _signal: AbortSignal,
        onTaskCreated?: (task: { taskId: string; departmentId: string; capability: string }) => void) => {
        onTaskCreated?.({ taskId: 'task-approval-1', departmentId: 'dept_a', capability: 'build' });
        return { status: 'awaiting_approval', departmentReport: null };
      },
    };
    const plan = {
      id: 'approval-budget-plan', objective: 'Await approval', createdAt: new Date(0).toISOString(),
      packages: [{ key: 'pkg-a', departmentId: 'dept_a', departmentName: 'A', capability: 'build', objective: 'A', dependsOn: [] }],
    };
    const budgetPlan = {
      id: 'approval-core-plan', goal: 'Await approval', createdAt: new Date(0).toISOString(),
      source: 'fallback' as const, replanCount: 0, maxReplans: 1,
      steps: [{ id: 'step-a', title: 'A', status: 'pending' as const, estimatedDurationMs: 100, estimatedTokens: 120 }],
    };
    await dispatchPlan({
      plan, departments: new Map([['dept_a', runtime]]), assignmentByKey: new Map([['pkg-a', {}]]),
      concurrency: 1, runtimeBudget: monitor, budgetPlan,
      packageBudgetStepByKey: new Map([['pkg-a', 'step-a']]),
    });
    assert.deepEqual(attached, [{ taskId: 'task-approval-1', packageKey: 'pkg-a', departmentId: 'dept_a' }]);
    assert.equal(monitor.usage().reservedMs, 100);
    assert.equal(monitor.usage().reservedTokens, 120);
    assert.equal(monitor.usage().consumedMs, 0);
  });

  test('rejects incomplete runtime budget wiring before any department executes', async () => {
    let executions = 0;
    const runtime = { execute: async () => { executions++; return { status: 'completed' }; } };
    const plan = {
      id: 'invalid-budget-plan', objective: 'No work', createdAt: new Date(0).toISOString(),
      packages: [{ key: 'pkg-a', departmentId: 'dept_a', departmentName: 'A', capability: 'build', objective: 'A', dependsOn: [] }],
    };
    await assert.rejects(() => dispatchPlan({
      plan, departments: new Map([['dept_a', runtime]]), assignmentByKey: new Map([['pkg-a', {}]]),
      concurrency: 1, runtimeBudget: createRuntimeBudgetMonitor(100, 100),
    }), /must be supplied together/);
    assert.equal(executions, 0);
  });
});
