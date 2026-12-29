import { VirError } from '@virca/core';
import type { Plan as CorePlan, RuntimeBudgetMonitor } from '@virca/core';
import { createScheduler, createGraph } from '@virca/scheduler';
import { getDepartmentRuntime } from './department-channel.js';
import type { Plan } from './coo.js';

export async function dispatchPlan(options: {
  plan: Plan;
  departments: unknown;
  assignmentByKey: Map<string, unknown>;
  concurrency: number;
  audit?: { record: (input: any) => any };
  clock?: () => number;
  signal?: AbortSignal;
  /** Optional live budget monitor. Admission is re-evaluated before package side effects. */
  runtimeBudget?: RuntimeBudgetMonitor & { attachTask?: (reservationId: string, input: { taskId: string; packageKey: string; departmentId: string }) => void };
  /** Core execution plan whose step IDs correspond to packageBudgetStepByKey values. */
  budgetPlan?: CorePlan;
  packageBudgetStepByKey?: ReadonlyMap<string, string>;
}): Promise<{
  results: Map<string, { status: any; report: unknown; approvals?: any[]; verification?: any; rollback?: any }>;
  approvals: any[];
  snapshot: { nodes: { id: string; state: string }[] };
}> {
  const { plan, departments, assignmentByKey, concurrency, audit, clock, signal, runtimeBudget, budgetPlan, packageBudgetStepByKey } = options;
  if ((runtimeBudget && !budgetPlan) || (budgetPlan && !runtimeBudget)) {
    throw new VirError('Runtime budget monitor and core budget plan must be supplied together', { code: 'INVALID_BUDGET_CONFIGURATION', category: 'validation', retryable: false });
  }
  if (runtimeBudget && plan.packages.some((pkg) => !packageBudgetStepByKey?.has(pkg.key))) {
    throw new VirError('Every dispatched package requires a budget step mapping when runtime budgeting is enabled', { code: 'INVALID_BUDGET_MAPPING', category: 'validation', retryable: false });
  }
  const clockFn = clock ?? (() => Date.now());

  const graph = createGraph();
  for (const pkg of plan.packages) {
    graph.addNode({ id: pkg.key, dependsOn: [...pkg.dependsOn] });
  }

  const results = new Map<string, { status: any; report: unknown; approvals?: any[]; verification?: any; rollback?: any }>();
  const completedBudgetSteps = new Set<string>();
  const activeBudgetSteps = new Set<string>();

  const runner = async (nodeId: string, ctx: { signal: AbortSignal }) => {
    const pkg = plan.packages.find((p) => p.key === nodeId)!;
    const assignment = assignmentByKey.get(nodeId);
    const runtime = getDepartmentRuntime(departments, pkg.departmentId)!;
    let startedAt: number | undefined;
    let measuredStatus: 'success' | 'failure' | 'timeout' | 'cancelled' = 'failure';
    let measuredTokens: number | undefined;
    let reservationHeld = false;
    let retainReservation = false;
    let releaseWithoutCharge = false;
    const reservationId = `dispatch:${nodeId}`;
    try {
      if (signal?.aborted) throw new Error('Plan cancelled before department execution');
      if (runtimeBudget && budgetPlan) {
        const stepId = packageBudgetStepByKey!.get(nodeId)!;
        const currentBudgetPlan: CorePlan = {
          ...budgetPlan,
          steps: budgetPlan.steps.map((step) => completedBudgetSteps.has(step.id) ? { ...step, status: 'done' as const }
            : activeBudgetSteps.has(step.id) ? { ...step, status: 'active' as const } : step),
        };
        const proposal = runtimeBudget.reallocate(currentBudgetPlan);
        const admitted = proposal.schedule.batches.some((batch) => batch.stepIds.includes(stepId));
        if (!admitted) {
          throw new VirError(`Runtime budget does not admit package ${nodeId}`, {
            code: 'RUNTIME_BUDGET_EXHAUSTED', category: 'execution', retryable: false,
          });
        }
        const budgetStep = budgetPlan.steps.find((step) => step.id === stepId);
        if (!budgetStep) throw new VirError(`Missing budget plan step ${stepId}`, {
          code: 'INVALID_BUDGET_MAPPING', category: 'validation', retryable: false,
        });
        const reserved = runtimeBudget.reserve(
          reservationId,
          budgetStep.estimatedDurationMs ?? 60_000,
          budgetStep.estimatedTokens ?? 2_000,
        );
        if (!reserved) throw new VirError(`Runtime budget reservation denied for package ${nodeId}`, {
          code: 'RUNTIME_BUDGET_EXHAUSTED', category: 'execution', retryable: false,
        });
        reservationHeld = true;
        activeBudgetSteps.add(stepId);
      }
      startedAt = clockFn();
      const res = await runtime.execute(assignment, pkg.capability, undefined, ctx.signal, (task) => {
        if (runtimeBudget?.attachTask && reservationHeld) {
          runtimeBudget.attachTask(reservationId, { taskId: task.taskId, packageKey: nodeId, departmentId: task.departmentId });
        }
      });
      const status = res.status;
      retainReservation = status === 'awaiting_approval' || status === 'recovery_required';
      releaseWithoutCharge = status === 'denied';
      measuredTokens = res.metrics?.tokensUsed;
      measuredStatus = status === 'completed' || status === 'completed_with_warnings' ? 'success'
        : status === 'cancelled' ? 'cancelled' : 'failure';
      results.set(nodeId, { status, report: res.departmentReport, approvals: res.approvals, verification: res.verification, rollback: res.rollback });
      // Only a completed department may unlock dependent plan packages.
      // Approval, denial, recovery, and failure states remain visible in results
      // while the scheduler marks this node non-successful and blocks dependents.
      if (status === 'completed' || status === 'completed_with_warnings') {
        const budgetStepId = packageBudgetStepByKey?.get(nodeId);
        if (budgetStepId) completedBudgetSteps.add(budgetStepId);
      }
      if (status !== 'completed' && status !== 'completed_with_warnings') {
        throw new VirError(`Department package ${nodeId} ended with status: ${status}`, {
          code: status === 'awaiting_approval' ? 'APPROVAL_REQUIRED' : status === 'recovery_required' ? 'RECOVERY_REQUIRED' : 'DEPARTMENT_NOT_COMPLETED',
          category: 'execution',
          retryable: false,
        });
      }
    } catch (err) {
      if (ctx.signal.aborted || signal?.aborted) measuredStatus = 'cancelled';
      if (!results.has(nodeId)) results.set(nodeId, { status: measuredStatus === 'cancelled' ? 'cancelled' : 'failed', report: null });
      throw err;
    } finally {
      const budgetStepId = packageBudgetStepByKey?.get(nodeId);
      if (budgetStepId) activeBudgetSteps.delete(budgetStepId);
      if (runtimeBudget && reservationHeld && retainReservation) {
        // Keep approval/interruption reservations attached to their durable task.
      } else if (runtimeBudget && reservationHeld && releaseWithoutCharge) {
        runtimeBudget.release(reservationId);
      } else if (runtimeBudget && startedAt !== undefined) {
        runtimeBudget.record({
          workerId: pkg.departmentId,
          status: measuredStatus,
          durationMs: Math.max(0, clockFn() - startedAt),
          ...(measuredTokens !== undefined ? { tokensUsed: measuredTokens } : {}),
        }, reservationHeld ? reservationId : undefined);
      } else if (runtimeBudget && reservationHeld) {
        runtimeBudget.release(reservationId);
      }
    }
    return results.get(nodeId);
  };

  // Atomic reservations prevent concurrent packages from claiming the same
  // remaining budget; budgeted dispatch can retain configured parallelism.
  const dispatchConcurrency = concurrency;
  const schedOpts: Record<string, unknown> = { graph, runner, concurrency: dispatchConcurrency, clock: clockFn, signal };
  if (audit) schedOpts.audit = audit;
  const scheduler = createScheduler(schedOpts as any);

  let snapshot: any;
  try {
    snapshot = await scheduler.run();
  } catch (err) {
    throw err instanceof VirError ? err : new VirError('Scheduler failed', { code: 'SCHEDULER_ERROR', category: 'execution', retryable: false, cause: err });
  }

  const allApprovals: any[] = [];
  for (const pkg of plan.packages) {
    const r = results.get(pkg.key);
    if (r?.approvals) {
      for (const a of r.approvals) {
        allApprovals.push({ ...a, departmentName: a.departmentName ?? pkg.departmentName });
      }
    }
  }

  return { results, approvals: allApprovals, snapshot };
}