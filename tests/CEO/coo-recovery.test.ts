import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRuntimeBudgetMonitor } from '@virca/core';
import { createCOO } from '../../CEO/COO/coo.js';

function makeMonitor(reservations: Array<{
  id: string; state: 'active' | 'uncertain'; estimatedMs: number; estimatedTokens: number; taskId?: string; departmentId?: string;
}>) {
  const base = createRuntimeBudgetMonitor(10_000, 10_000);
  const reconciled: Array<{ reservationId: string; actualMs: number; actualTokens: number }> = [];
  const monitor = Object.assign(base, {
    listReservations: () => reservations,
    recoverUncertain: (reservationId: string, actualMs: number, actualTokens: number) => {
      reconciled.push({ reservationId, actualMs, actualTokens });
    },
  });
  return { monitor, reconciled };
}

describe('COO interrupted execution recovery', () => {
  test('requires explicit authorization before retrying an interrupted task', async () => {
    const task = { id: 'task-1', state: 'blocked', resumeState: { recovery: { status: 'interrupted' } } };
    let executions = 0;
    const { monitor, reconciled } = makeMonitor([{
      id: 'dispatch:pkg-1', state: 'uncertain', estimatedMs: 300, estimatedTokens: 400,
      taskId: 'task-1', departmentId: 'dept_engineering',
    }]);
    const coo = createCOO({
      planner: { plan: (input: any) => input },
      departments: new Map([['dept_engineering', { execute: async () => { executions++; return { status: 'completed' }; } }]]),
      tasks: { get: () => task, recoverOnStartup: () => {}, authorizeRecoveryRetry: () => { (task.resumeState.recovery as any).decision = 'retry'; } },
      runtimeBudget: monitor,
    });
    const result = await coo.recoverInterrupted();
    assert.equal(result[0]?.status, 'recovery_authorization_required');
    assert.equal(executions, 0);
    assert.equal(reconciled.length, 0);
  });

  test('resumes the existing authorized task and reconciles original estimate plus resumed usage', async () => {
    const task = { id: 'task-2', state: 'blocked', resumeState: { recovery: { status: 'interrupted' } } };
    let executions = 0;
    let now = 100;
    const { monitor, reconciled } = makeMonitor([{
      id: 'dispatch:pkg-2', state: 'uncertain', estimatedMs: 300, estimatedTokens: 400,
      taskId: 'task-2', departmentId: 'dept_engineering',
    }]);
    const coo = createCOO({
      planner: { plan: (input: any) => input },
      departments: new Map([['dept_engineering', { execute: async (taskId: string) => {
        executions++;
        assert.equal(taskId, 'task-2');
        return { status: 'completed', metrics: { tokensUsed: 25 } };
      } }]]),
      tasks: {
        get: () => task,
        recoverOnStartup: () => {},
        authorizeRecoveryRetry: () => { task.resumeState.recovery.decision = 'retry'; },
      },
      runtimeBudget: monitor,
      clock: () => { now += 50; return now; },
    });
    const result = await coo.recoverInterrupted({ authorizeRetry: true });
    assert.equal(executions, 1);
    assert.equal(result[0]?.status, 'completed');
    assert.deepEqual(reconciled, [{ reservationId: 'dispatch:pkg-2', actualMs: 350, actualTokens: 425 }]);
  });

  test('requires explicit authorization before retrying a failed task', async () => {
    const task = { id: 'task-failed', state: 'failed' };
    let executions = 0;
    const { monitor, reconciled } = makeMonitor([{
      id: 'dispatch:pkg-failed', state: 'uncertain', estimatedMs: 120, estimatedTokens: 210,
      taskId: 'task-failed', departmentId: 'dept_engineering',
    }]);
    const coo = createCOO({
      planner: { plan: (input: any) => input },
      departments: new Map([['dept_engineering', { execute: async () => { executions++; return { status: 'completed' }; } }]]),
      tasks: { get: () => task, authorizeRecoveryRetry: () => {} },
      runtimeBudget: monitor,
    });
    const result = await coo.recoverInterrupted();
    assert.equal(result[0]?.status, 'failure_authorization_required');
    assert.equal(executions, 0);
    assert.equal(reconciled.length, 0);
  });

  test('does not run global startup recovery while reconciling a live task', async () => {
    const task = { id: 'task-live', state: 'running' };
    let startupRecoveryCalls = 0;
    let executions = 0;
    const { monitor, reconciled } = makeMonitor([{
      id: 'dispatch:pkg-live', state: 'uncertain', estimatedMs: 120, estimatedTokens: 210,
      taskId: 'task-live', departmentId: 'dept_engineering',
    }]);
    const coo = createCOO({
      planner: { plan: (input: any) => input },
      departments: new Map([['dept_engineering', { execute: async () => { executions++; return { status: 'completed' }; } }]]),
      tasks: { get: () => task, recoverOnStartup: () => { startupRecoveryCalls++; } },
      runtimeBudget: monitor,
    });
    const result = await coo.recoverInterrupted();
    assert.equal(result[0]?.status, 'startup_recovery_required');
    assert.equal(startupRecoveryCalls, 0);
    assert.equal(executions, 0);
    assert.equal(reconciled.length, 0);
  });

  test('reconciles already completed tasks at their reservation estimate', async () => {
    const task = { id: 'task-3', state: 'completed' };
    const { monitor, reconciled } = makeMonitor([{
      id: 'dispatch:pkg-3', state: 'uncertain', estimatedMs: 120, estimatedTokens: 210,
      taskId: 'task-3', departmentId: 'dept_engineering',
    }]);
    const coo = createCOO({
      planner: { plan: (input: any) => input },
      departments: new Map([['dept_engineering', { execute: async () => { throw new Error('must not rerun completed task'); } }]]),
      tasks: { get: () => task, recoverOnStartup: () => {} },
      runtimeBudget: monitor,
    });
    const result = await coo.recoverInterrupted();
    assert.equal(result[0]?.status, 'completed_reconciled_at_estimate');
    assert.deepEqual(reconciled, [{ reservationId: 'dispatch:pkg-3', actualMs: 120, actualTokens: 210 }]);
  });
});
