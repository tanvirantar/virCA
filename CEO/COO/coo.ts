import { VirError } from '@virca/core';
import type { Plan as CorePlan, RuntimeBudgetMonitor } from '@virca/core';
import { validateCOOAssignment } from '@virca/contracts';

export interface PlanPackage {
  readonly key: string;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly capability: string;
  readonly objective: string;
  readonly dependsOn: readonly string[];
}

export interface Plan {
  readonly id: string;
  readonly objective: string;
  readonly createdAt: string;
  readonly packages: readonly PlanPackage[];
}

export interface Planner {
  plan(input: {
    objective: string;
    constraints?: readonly string[];
    acceptanceCriteria?: readonly string[];
    workPackages: Array<{ key: string; capability: string; objective: string; dependsOn?: string[] }>;
  }): Plan;
}

export interface COOAssignmentLike {
  id: string;
  requestId: string;
  taskId: string;
  departmentId: string;
  objective: string;
  deliverables: string[];
  constraints: string[];
  metadata: Record<string, unknown>;
}

export interface ConsolidatedPackageResult {
  readonly key: string;
  readonly departmentId: string;
  readonly status: 'completed' | 'failed' | 'blocked' | 'awaiting_approval' | 'denied' | 'recovery_required' | 'completed_with_warnings';
  readonly report: unknown;
  readonly verification?: { readonly status: string; readonly failedChecks: readonly string[] };
  readonly rollback?: { readonly attempted: boolean; readonly available: boolean; readonly restored: readonly string[]; readonly failed: readonly string[] };
}

export interface ConsolidatedResult {
  readonly planId: string;
  readonly packages: readonly ConsolidatedPackageResult[];
  readonly status: 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';
  readonly approvals?: readonly { readonly approvalId: string; readonly action: string; readonly resource: string; readonly departmentName?: string; readonly summary?: string }[];
}

export interface COO {
  assign(plan: Plan): readonly unknown[];
  run(plan: Plan, signal?: AbortSignal): Promise<ConsolidatedResult>;
  consolidate(input?: unknown): readonly unknown[];
}

import { isDepartmentId, getDepartmentRuntime } from './department-channel.js';
import { buildCOOAssignment } from './assignment-planner.js';
import { validateDependencyGraph } from './dependency-manager.js';
import { dispatchPlan } from './execution-coordinator.js';
import { determineHandoffStatus } from './result-coordinator.js';
import { aggregateReports } from './report-aggregator.js';

export function createCOO(options: {
  planner: { plan: (input: any) => Plan };
  departments: unknown;
  scheduler?: { create?: any };
  tasks?: any;
  audit?: { record: (input: any) => any };
  clock?: () => number;
  concurrency?: number;
  runtimeBudget?: RuntimeBudgetMonitor;
  budgetPlan?: CorePlan;
  packageBudgetStepByKey?: ReadonlyMap<string, string>;
}): COO {
  const departments = options.departments;
  const audit = options.audit;
  const clock = options.clock ?? (() => Date.now());
  const concurrency = options.concurrency ?? 4;

  let lastReports: unknown[] = [];

  const coo: COO = {
    assign(plan: Plan) {
      const assignments: unknown[] = [];
      for (const pkg of plan.packages) {
        if (!isDepartmentId(pkg.departmentId)) {
          throw new VirError('COO may address Departments only', { code: 'INVALID_TARGET', category: 'validation', retryable: false });
        }
        const runtime = getDepartmentRuntime(departments, pkg.departmentId);
        if (!runtime) {
          throw new VirError(`Unknown department: ${pkg.departmentId}`, { code: 'UNKNOWN_DEPARTMENT', category: 'validation', retryable: false });
        }
        const assignment = buildCOOAssignment(pkg, clock);
        const validated = validateCOOAssignment(assignment);
        assignments.push(validated);
      }
      return Object.freeze(assignments);
    },
    async run(plan: Plan, signal?: AbortSignal) {
      validateDependencyGraph(plan.packages as any, plan.packages as any);
      const assignments = this.assign(plan) as any[];
      const assignmentByKey = new Map<string, any>();
      plan.packages.forEach((pkg, i) => {
        assignmentByKey.set(pkg.key, assignments[i]);
      });

      const dispatchResult = await dispatchPlan({
        plan,
        departments,
        assignmentByKey,
        concurrency,
        ...(audit ? { audit } : {}),
        clock,
        ...(signal ? { signal } : {}),
        ...(options.runtimeBudget ? { runtimeBudget: options.runtimeBudget } : {}),
        ...(options.budgetPlan ? { budgetPlan: options.budgetPlan } : {}),
        ...(options.packageBudgetStepByKey ? { packageBudgetStepByKey: options.packageBudgetStepByKey } : {}),
      });

      const results = dispatchResult.results;
      const allApprovals = dispatchResult.approvals;

      // mark blocked/failed nodes
      for (const n of dispatchResult.snapshot.nodes) {
        if ((n.state === 'blocked' || n.state === 'cancelled') && !results.has(n.id)) {
          results.set(n.id, { status: 'failed', report: null });
        }
        if (n.state === 'failed' && !results.has(n.id)) {
          results.set(n.id, { status: 'failed', report: null });
        }
      }
      for (const pkg of plan.packages) {
        if (!results.has(pkg.key)) {
          results.set(pkg.key, { status: 'failed', report: null });
        }
      }

      const packageResults: ConsolidatedPackageResult[] = plan.packages.map((pkg) => {
        const r = results.get(pkg.key)!;
        return Object.freeze({
          key: pkg.key,
          departmentId: pkg.departmentId,
          status: r.status,
          report: r.report,
          verification: r.verification ? Object.freeze({ status: r.verification.status, failedChecks: Object.freeze(r.verification.failedChecks ?? []) }) : undefined,
          rollback: r.rollback ? Object.freeze({ attempted: r.rollback.attempted, available: r.rollback.available, restored: Object.freeze(r.rollback.restored ?? []), failed: Object.freeze(r.rollback.failed ?? []) }) : undefined,
        }) as ConsolidatedPackageResult;
      });

      const overall = determineHandoffStatus(packageResults) as 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';

      lastReports = packageResults.map((r) => r.report).filter(Boolean);

      const consolidated: ConsolidatedResult = {
        planId: plan.id,
        packages: Object.freeze(packageResults),
        status: overall,
        approvals: Object.freeze(allApprovals),
      };
      return Object.freeze(consolidated) as ConsolidatedResult;
    },
    consolidate(input?: unknown) {
      const reports = Array.isArray(input) ? input : lastReports;
      return aggregateReports(reports);
    },
  };

  return coo;
}
