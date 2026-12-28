import { VirError, generateId } from '@virca/core';
import { validateUserRequest } from '@virca/contracts';
import { runWithCorrelation } from '@virca/audit';
import { createDepartmentRuntime } from '@virca/department';
import { createPlanner, createCOO } from '@virca/coo';
import { analyzeRequest } from './analyze.js';
import type { Runtime } from '@virca/runtime';

export interface FlowResponse {
  readonly requestId: string;
  readonly correlationId: string;
  readonly status: 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';
  readonly summary: string;
  readonly departments: readonly { readonly departmentName: string; readonly status: string; readonly summary: string; readonly verification?: { readonly status: string; readonly failedChecks: readonly string[] }; readonly rollback?: { readonly attempted: boolean; readonly available: boolean; readonly restored: readonly string[]; readonly failed: readonly string[] } }[];
  readonly taskIds: readonly string[];
  readonly approvals?: readonly { readonly approvalId: string; readonly action: string; readonly resource: string; readonly departmentName: string; readonly summary: string }[];
  readonly verification?: readonly { readonly status: string; readonly failedChecks: readonly string[] }[];
}

export function createRequestFlow(options: { runtime: Runtime }) {
  const runtime = options.runtime;

  function getDepartmentsMap() {
    const map = new Map<string, any>();
    const org = runtime.org;
    const catalog = runtime.capabilityCatalog;
    for (const n of org.list()) {
      if (n.tier !== 'DEPARTMENT') continue;
      const dr = createDepartmentRuntime({
        org,
        catalog,
        workers: runtime.workerRegistry,
        engine: runtime.workerEngine,
        tasks: runtime.taskStore,
        store: runtime.store,
        audit: runtime.audit,
        clock: runtime.clock,
        policy: runtime.policy,
        approvals: runtime.approvals,
      });
      map.set(n.id, dr);
    }
    return map;
  }

  async function submit(rawRequest: unknown): Promise<FlowResponse> {
    // 1. validate request fail-closed
    let request;
    try {
      request = validateUserRequest(rawRequest);
    } catch (err) {
      throw err instanceof VirError ? err : new VirError('Invalid request', { code: 'INVALID_REQUEST', category: 'validation', retryable: false, cause: err });
    }

    const correlationId = generateId('cor');
    // ensure request metadata? The validated request already has metadata. Use its id.
    const requestId = request.id;

    if ((runtime as any).ceo) {
      const r = await (runtime as any).ceo.handle(rawRequest);
      return r as FlowResponse;
    }

    const result = await runWithCorrelation(correlationId, async () => {
      // analyze
      const analyzed = analyzeRequest(request as any, runtime.capabilityCatalog);

      // plan
      const planner = createPlanner({ org: runtime.org, catalog: runtime.capabilityCatalog, clock: runtime.clock });
      const workPackages = analyzed.deliverables.map((d, i) => ({
        key: d.key,
        capability: d.capability,
        objective: d.description,
        dependsOn: i > 0 ? [analyzed.deliverables[i - 1]!.key] : [],
      }));

      let plan;
      try {
        plan = planner.plan({
          objective: analyzed.objective,
          constraints: [...analyzed.constraints],
          acceptanceCriteria: [],
          workPackages,
        });
      } catch (err) {
        throw err instanceof VirError ? err : new VirError('Planning failed', { code: 'PLAN_ERROR', category: 'validation', retryable: false, cause: err });
      }

      // run
      const departments = getDepartmentsMap();
      const coo = createCOO({ planner, departments, tasks: runtime.taskStore, audit: runtime.audit, clock: runtime.clock, concurrency: runtime.config.limits.maxTaskConcurrency });
      const runResult = await coo.run(plan);

      // build response
      const planByKey = new Map(plan.packages.map((p: any) => [p.key, p]));
      const deptEntries = runResult.packages.map((pkg: any) => {
        const planPkg = planByKey.get(pkg.key);
        const report = pkg.report as any;
        return {
          departmentName: planPkg?.departmentName ?? 'Unknown',
          status: pkg.status,
          summary: report?.summary ?? String(pkg.status),
          verification: pkg.verification ? { status: pkg.verification.status, failedChecks: [...(pkg.verification.failedChecks ?? [])] } : undefined,
          rollback: pkg.rollback ? { attempted: pkg.rollback.attempted, available: pkg.rollback.available, restored: [...(pkg.rollback.restored ?? [])], failed: [...(pkg.rollback.failed ?? [])] } : undefined,
        };
      });

      const taskIds = runResult.packages
        .map((pkg: any) => pkg.report?.taskId)
        .filter(Boolean);

      const approvals = (runResult.approvals ?? []).map((a: any) => ({
        approvalId: String(a.approvalId),
        action: String(a.action),
        resource: String(a.resource),
        departmentName: String(a.departmentName ?? 'Unknown'),
        summary: String(a.summary ?? 'Approval required'),
      }));

      const status = runResult.status as 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';
      const summary = `Request ${requestId} ${status}.`;

      const response: FlowResponse = {
        requestId: String(requestId),
        correlationId,
        status,
        summary,
        departments: Object.freeze(deptEntries.map((d) => Object.freeze(d))) as any,
        taskIds: Object.freeze(taskIds),
        approvals: Object.freeze(approvals.map((a) => Object.freeze(a))),
      };

      // audit event
      try {
        runtime.audit.record({
          actor: 'flow',
          action: 'request',
          target: String(requestId),
          outcome: (status === 'completed' || status === 'completed_with_warnings') ? 'success' : 'failure',
          correlationId,
          details: { status },
        });
      } catch {
        // ignore
      }

      return Object.freeze(response) as FlowResponse;
    });

    return result as FlowResponse;
  }

  return { submit };
}