import { VirError, generateId } from '@virca/core';
import { currentCorrelation } from '@virca/audit';
import { validateCOOAssignment } from '@virca/contracts';
import {
  validateWorkerToTLReport,
  validateTLToTeamReport,
  validateTeamToULReport,
  validateULToUnitReport,
  validateUnitToDHReport,
  validateDHToDepartmentReport,
  validateDepartmentToCOOReport,
} from '@virca/contracts';
import type { OrgRegistry } from '@virca/org';
import type { CapabilityCatalog } from '@virca/org';
import type { WorkerRegistry } from '@virca/worker';
import type { WorkerExecutionResult } from '@virca/worker';
import type { TaskStore } from '@virca/taskstore';
import type { RecordStore } from '@virca/persistence';
import fs from 'node:fs';
import path from 'node:path';
import { createMemoryStore } from '@virca/persistence';
import { createPolicyEngine, createApprovalStore, defaultPolicyRules } from '@virca/policy';
import type { PolicyEngine, ApprovalStore } from '@virca/policy';
import { createEvidenceStore, createVerifier, createQualityGate } from '@virca/evidence';
import { createModelRegistry, createModelSelector } from '@virca/models-department';
import { createDH } from '@virca/dh';
import { createUnit } from '@virca/unit';
import { createUL } from '@virca/ul';
import { createTeam } from '@virca/team';
import { createTL } from '@virca/tl';

export interface DepartmentRuntimeOptions {
  org: OrgRegistry;
  catalog: CapabilityCatalog;
  workers: WorkerRegistry;
  engine: { run: (input: any) => Promise<WorkerExecutionResult>; };
  tasks: TaskStore;
  store?: RecordStore;
  audit?: { record: (input: any) => any };
  clock?: () => number;
  modelsDepartmentRegistry?: ReturnType<typeof createModelRegistry>;
  policy?: PolicyEngine;
  approvals?: ApprovalStore;
}

export interface DepartmentExecutionResult {
  taskId: string;
  departmentReport: ReturnType<typeof validateDepartmentToCOOReport>;
  status: 'completed' | 'failed' | 'awaiting_approval' | 'denied' | 'completed_with_warnings' | 'recovery_required';
  approvalId?: string;
  approvals?: readonly { approvalId: string; action: string; resource: string; departmentName: string; summary: string }[];
  verification?: { status: string; failedChecks: string[] };
  rollback?: { attempted: boolean; available: boolean; restored: string[]; failed: string[] };
  metrics?: { workerId: string; durationMs: number; tokensUsed?: number };
}

function fail(message: string): never {
  throw new VirError(message, { code: 'DEPARTMENT_ERROR', category: 'validation', retryable: false });
}

function toNormalizedError(err: unknown, correlationId: string): Record<string, unknown> {
  if (err instanceof VirError) {
    return {
      code: err.code,
      category: err.category,
      message: err.message,
      retryable: err.retryable,
      correlationId,
    };
  }
  return {
    code: 'WORKER_ERROR',
    category: 'execution',
    message: err instanceof Error ? err.message : String(err),
    retryable: false,
    correlationId,
  };
}

function iso(clock: () => number): string {
  return new Date(clock()).toISOString();
}

export function createDepartmentRuntime(options: DepartmentRuntimeOptions) {
  const org = options.org;
  const catalog = options.catalog;
  const workers = options.workers;
  const engine = options.engine;
  const tasks = options.tasks;
  const audit = options.audit;
  const clock = options.clock ?? (() => Date.now());
  const store = options.store ?? createMemoryStore();
  const policy = options.policy ?? createPolicyEngine({ rules: [...defaultPolicyRules] });
  const approvals = options.approvals ?? createApprovalStore({ store, clock, ...(audit ? { audit } : {}) });
  const evidenceStore = createEvidenceStore({ store, clock });
  const verifier = createVerifier({ store });
  const qualityGate = createQualityGate({ verifier, ...(audit ? { audit } : {}), store });
  const modelsRegistry = options.modelsDepartmentRegistry ?? createModelRegistry({ store, clock, ...(audit ? { audit } : {}) });
  const modelSelector = createModelSelector({ registry: modelsRegistry });
  // Per-runtime in-flight accounting keeps concurrent assignments balanced.
  // WorkerRegistry.find() already filters to active workers.
  const workerInFlight = new Map<string, number>();
  const workerCursor = new Map<string, number>();

  function selectAvailableWorker(capability: string, candidates: Array<{ id: string }>): { id: string } {
    if (candidates.length === 0) {
      throw new VirError(`No active worker for capability: ${capability}`, { code: 'NO_WORKER', category: 'validation', retryable: false });
    }
    const minimum = Math.min(...candidates.map((candidate) => workerInFlight.get(candidate.id) ?? 0));
    const leastLoaded = candidates.filter((candidate) => (workerInFlight.get(candidate.id) ?? 0) === minimum);
    const cursor = workerCursor.get(capability) ?? 0;
    const selected = leastLoaded[cursor % leastLoaded.length]!;
    workerCursor.set(capability, cursor + 1);
    return selected;
  }


  function auditEvent(action: string, details: Record<string, unknown>): void {
    if (!audit) return;
    try {
      audit.record({
        actor: 'department-runtime',
        action,
        target: String(details.departmentId ?? details.taskId ?? 'department'),
        outcome: 'success',
        correlationId: currentCorrelation() ?? generateId('cor'),
        details,
      });
    } catch {
      // ignore
    }
  }

  // Round-robin among active peers at each parent/tier boundary.
  // This avoids permanently pinning all work to the first registered branch.
  const hierarchyCursor = new Map<string, number>();
  const hierarchyInFlight = new Map<string, number>();
  function findChildByTier(parentId: string, tier: string): string | undefined {
    const eligible = org.children(parentId)
      .filter((node) => node.tier === tier && node.status === 'active')
      .sort((a, b) => a.id.localeCompare(b.id));
    if (eligible.length === 0) return undefined;
    const minimum = Math.min(...eligible.map((node) => hierarchyInFlight.get(node.id) ?? 0));
    const leastLoaded = eligible.filter((node) => (hierarchyInFlight.get(node.id) ?? 0) === minimum);
    const key = parentId + ':' + tier;
    const cursor = hierarchyCursor.get(key) ?? 0;
    const selected = leastLoaded[cursor % leastLoaded.length]!;
    hierarchyCursor.set(key, cursor + 1);
    return selected.id;
  }

  function assertHierarchyAvailable(departmentId: string): void {
    let parentId = departmentId;
    for (const tier of ['DH', 'UNIT', 'UL', 'TEAM', 'TL']) {
      const child = org.children(parentId)
        .filter((node) => node.tier === tier && node.status === 'active')
        .sort((a, b) => a.id.localeCompare(b.id))[0];
      if (!child) {
        fail(`Missing active ${tier} immediately below ${parentId}`);
      }
      parentId = child.id;
    }
  }

  function resolveChainIds(departmentId: string): {
    dhId: string;
    unitId: string;
    ulId: string;
    teamId: string;
    tlId: string;
  } {
    const deptNode = org.get(departmentId);
    if (!deptNode) fail(`Unknown department: ${departmentId}`);
    // Never invent hierarchy IDs: every delegation boundary must resolve to a
    // registered, active immediate child in the canonical seven-tier chain.
    const dhId = findChildByTier(departmentId, 'DH');
    if (!dhId) fail(`Department ${departmentId} has no active Department Head`);
    const unitId = findChildByTier(dhId, 'UNIT');
    if (!unitId) fail(`Department Head ${dhId} has no active Unit`);
    const ulId = findChildByTier(unitId, 'UL');
    if (!ulId) fail(`Unit ${unitId} has no active Unit Leader`);
    const teamId = findChildByTier(ulId, 'TEAM');
    if (!teamId) fail(`Unit Leader ${ulId} has no active Team`);
    const tlId = findChildByTier(teamId, 'TL');
    if (!tlId) fail(`Team ${teamId} has no active Team Leader`);
    return { dhId, unitId, ulId, teamId, tlId };
  }

  function reserveHierarchy(chain: ReturnType<typeof resolveChainIds>): void {
    for (const id of [chain.dhId, chain.unitId, chain.ulId, chain.teamId, chain.tlId]) {
      hierarchyInFlight.set(id, (hierarchyInFlight.get(id) ?? 0) + 1);
    }
  }

  function releaseHierarchy(chain: ReturnType<typeof resolveChainIds>): void {
    for (const id of [chain.dhId, chain.unitId, chain.ulId, chain.teamId, chain.tlId]) {
      const remaining = Math.max(0, (hierarchyInFlight.get(id) ?? 1) - 1);
      if (remaining === 0) hierarchyInFlight.delete(id);
      else hierarchyInFlight.set(id, remaining);
    }
  }

  async function execute(...args: unknown[]): Promise<DepartmentExecutionResult> {
    const parentSignal = args[3] instanceof AbortSignal ? args[3] as AbortSignal : undefined;
    const onTaskCreated = typeof args[4] === 'function' ? args[4] as (task: { taskId: string; departmentId: string; capability: string }) => void : undefined;
    // Resume by task id when called with a string first argument.
    if (typeof args[0] === 'string') {
      const tid = args[0] as string;
      const existing = tasks.get(tid);
      if (!existing) {
        return Object.freeze({ taskId: tid, departmentReport: null, status: 'missing' as any }) as any;
      }
      const reconstructed = {
        id: existing.assignmentId ?? existing.id,
        requestId: generateId('req'),
        taskId: existing.id,
        departmentId: existing.department,
        objective: existing.goal ?? 'resume task',
        deliverables: ['out'],
        constraints: [],
        metadata: { contractVersion: '1.0.0', createdAt: new Date().toISOString(), correlationId: existing.correlationId },
      };
      return execute(reconstructed, existing.capability, tid, parentSignal, onTaskCreated);
    }

    // parse args
    let assignmentInput: unknown = args[0];
    let capability: string | undefined = typeof args[1] === 'string' ? (args[1] as string) : undefined;
    const existingTaskId: string | undefined = typeof args[2] === 'string' ? (args[2] as string) : undefined;
    const isResume = !!existingTaskId;
    if (assignmentInput && typeof assignmentInput === 'object' && !Array.isArray(assignmentInput)) {
      const o = assignmentInput as Record<string, unknown>;
      if (o.assignment && typeof o.assignment === 'object') {
        capability = capability ?? (typeof o.capability === 'string' ? (o.capability as string) : undefined);
        assignmentInput = o.assignment;
      } else if (typeof o.capability === 'string') {
        capability = capability ?? (o.capability as string);
      }
    }

    // 1. validate assignment
    let assignment: ReturnType<typeof validateCOOAssignment>;
    try {
      assignment = validateCOOAssignment(assignmentInput);
    } catch (err) {
      throw err instanceof VirError ? err : new VirError('Invalid assignment', { code: 'INVALID_ASSIGNMENT', category: 'validation', retryable: false, cause: err });
    }

    const departmentId = String(assignment.departmentId);
    const deptNode = org.get(departmentId);
    if (!deptNode || deptNode.tier !== 'DEPARTMENT') {
      throw new VirError(`Unknown department: ${departmentId}`, { code: 'UNKNOWN_DEPARTMENT', category: 'validation', retryable: false });
    }

    if (!capability) {
      throw new VirError('Capability is required', { code: 'MISSING_CAPABILITY', category: 'validation', retryable: false });
    }
    // capability owned by department?
    const capRec = catalog.assign(capability);
    if (capRec.departmentId !== deptNode.name) {
      throw new VirError(`Capability not owned by department: ${capability}`, { code: 'CAPABILITY_NOT_OWNED', category: 'validation', retryable: false });
    }

    // Validate the complete canonical hierarchy before creating or mutating a task.
    // This prevents malformed org trees from leaving orphaned running tasks.
    assertHierarchyAvailable(departmentId);

    // 2. pick active worker
    const candidates = workers.find(capability);
    if (!candidates || candidates.length === 0) {
      throw new VirError(`No active worker for capability: ${capability}`, { code: 'NO_WORKER', category: 'validation', retryable: false });
    }
    let workerId = candidates[0]!.id;

    const correlationId = (typeof assignment.metadata?.correlationId === 'string' ? assignment.metadata.correlationId : generateId('cor'));

    // create or reuse task
    let task: any;
    if (isResume) {
      task = tasks.get(existingTaskId!);
      if (!task) throw new VirError(`Task not found: ${existingTaskId}`, { code: 'NOT_FOUND', category: 'not_found' as any, retryable: false });
    } else {
      task = tasks.create({
        assignmentId: String(assignment.id),
        department: departmentId,
        capability,
        correlationId,
      });
    }

    onTaskCreated?.({ taskId: task.id, departmentId, capability });
    auditEvent('department.start', { taskId: task.id, departmentId, capability });

    if (isResume) {
      if (task.state === 'completed' && task.verificationStatus === 'passed') {
        return Object.freeze({ taskId: task.id, departmentReport: null, status: 'completed' as const, verification: { status: 'passed', failedChecks: [] } }) as any;
      }
      const pendingApprovals = Array.isArray(task.pendingApprovals) ? task.pendingApprovals : [];
      const recovery = task.resumeState && typeof task.resumeState === 'object'
        ? (task.resumeState as Record<string, any>).recovery
        : undefined;
      if (task.state === 'blocked' && recovery?.status === 'interrupted' && recovery?.decision !== 'retry') {
        return Object.freeze({
          taskId: task.id,
          departmentReport: null,
          status: 'recovery_required' as const,
        });
      }
      if (task.state === 'blocked' && pendingApprovals.length > 0) {
        return Object.freeze({ taskId: task.id, departmentReport: null, status: 'awaiting_approval' as const, approvals: pendingApprovals }) as any;
      }
    }

    // create and persist a structured plan (deterministic fallback if no provider)
    try {
      const { createPlan } = await import('@virca/core');
      if (!isResume) {
        const plan = await createPlan({ goal: String(assignment?.requestId ?? capability), context: String(capability) });
        tasks.setPlan(task.id, plan);
        tasks.setResumeState(task.id, { goal: plan.goal, plan, completedSteps: [], filesChanged: [], pendingApprovals: [], resumable: true });
      } else {
        const plan = task.plan;
        if (plan) {
          try { tasks.setResumeState(task.id, { goal: plan.goal ?? task.goal, plan, completedSteps: Array.isArray(task.completedSteps) ? task.completedSteps : [], filesChanged: Array.isArray(task.filesChanged) ? task.filesChanged : [], pendingApprovals: Array.isArray(task.pendingApprovals) ? task.pendingApprovals : [], resumable: true }); } catch {}
        } else {
          const newPlan = await createPlan({ goal: String(assignment?.requestId ?? capability), context: String(capability) });
          tasks.setPlan(task.id, newPlan);
          tasks.setResumeState(task.id, { goal: newPlan.goal, plan: newPlan, completedSteps: [], filesChanged: [], pendingApprovals: [], resumable: true });
        }
      }
    } catch { /* ignore planning errors */ }

    // state transitions
    if (isResume) {
      if (task.state === 'failed' || task.state === 'blocked' || task.state === 'cancelled' ||
          (task.state === 'completed' && task.resumable === true && task.verificationStatus !== 'passed')) {
        try { task = tasks.reopen(task.id); } catch {}
      }
      if (task.state === 'ready' || task.state === 'blocked') { try { tasks.setState(task.id, 'ready'); } catch {} }
      try { tasks.setState(task.id, 'running'); } catch {}
    } else {
      tasks.setState(task.id, 'ready');
      tasks.setState(task.id, 'running');
    }
    try { tasks.recordProgress(task.id, 'started'); } catch {}

    const departmentName = String(org.get(departmentId)?.name ?? departmentId);
    const actor = { kind: 'department' as const, id: departmentId, capabilities: [capability] };

    // policy enforcement before running
    const approvedApproval = approvals.list().find((a) =>
      a.action === capability &&
      a.resource === capability &&
      a.requestedBy.id === departmentId &&
      a.status === 'approved',
    );
    if (approvedApproval) {
      try { approvals.consume(approvedApproval.id); } catch { /* already consumed */ }
    } else {
      const deniedApproval = approvals.list().find((a) =>
        a.action === capability &&
        a.resource === capability &&
        a.requestedBy.id === departmentId &&
        a.status === 'denied',
      );
      if (deniedApproval) {
        tasks.setState(task.id, 'blocked');
        return Object.freeze({ taskId: task.id, departmentReport: null as any, status: 'denied' as const });
      }
      const decision = policy.check({ actor, action: capability, resource: capability });
      if (!decision.allowed && decision.reason !== 'no matching rule') {
        if (decision.requiresApproval) {
          const approval = approvals.request({
            action: capability,
            resource: capability,
            requestedBy: actor,
            requiredApproverKind: 'user',
            ttlMs: 300000,
          });
          tasks.setState(task.id, 'blocked');
          const approvalInfo = {
            approvalId: approval.id,
            action: capability,
            resource: capability,
            departmentName,
            summary: `Approval required for ${capability}`,
          };
          auditEvent('department.approval.requested', { taskId: task.id, departmentId, capability, approvalId: approval.id });
          return Object.freeze({
            taskId: task.id,
            departmentReport: null as any,
            status: 'awaiting_approval' as const,
            approvalId: approval.id,
            approvals: [approvalInfo],
          });
        }
        // direct denial
        const err = new VirError(`Policy denied: ${decision.reason}`, { code: 'POLICY_DENIED', category: 'policy' as never, retryable: false });
        tasks.setError(task.id, { code: 'POLICY_DENIED', category: 'policy', message: err.message, retryable: false, correlationId });
        tasks.setState(task.id, 'failed');
        throw err;
      }
    }

    // Reserve a real active hierarchy path before dispatch so concurrent work can balance across branches.
    const chainIds = resolveChainIds(departmentId);
    reserveHierarchy(chainIds);
    let workerResult: { status: string; output?: unknown; error?: unknown; metrics?: { workerId: string; durationMs: number; tokensUsed?: number } };
    const __completedSteps = new Set(Array.isArray(task.completedSteps) ? task.completedSteps : []);
    const __skipWorker = isResume && __completedSteps.has('change') && task.result !== undefined;
    const __skipVerify = isResume && __completedSteps.has('verify') &&
      task.verificationStatus === 'passed' && task.verification !== undefined;
    try {
    // model selection
    let selectedModelId: string | undefined;
    let selectionError: unknown;
    let selectionDecision: any;
    const selectionTask = {
      requiredCapabilities: [capability],
      minContextTokens: 0,
      sensitivity: (task as any)?.sensitivity,
      budget: (task as any)?.budget,
      preferredProvider: (task as any)?.preferredProvider,
      excludedModels: (task as any)?.excludedModels ?? [],
    };
    const activeModels = modelsRegistry.list({ status: 'active' });
    if (activeModels.length === 0) {
      selectionDecision = undefined;
    } else {
      try {
        selectionDecision = modelSelector.select(selectionTask);
        selectedModelId = selectionDecision.modelId;
      } catch (err) {
        selectionError = err;
      }
    }
    if (selectionDecision && !selectionError) {
      try {
        evidenceStore.record({
          taskId: task.id,
          kind: 'check',
          summary: `selected model ${selectedModelId}`,
          reference: JSON.stringify(selectionDecision),
          producedBy: departmentName,
        });
      } catch {
        // ignore
      }
    }

    // run worker
    if (__skipWorker) {
      workerResult = { status: 'success', output: task.result };
    } else if (selectionError) {
      workerResult = { status: 'failure', error: selectionError };
    } else {
      try {
        workerId = selectAvailableWorker(capability, candidates).id;
        workerInFlight.set(workerId, (workerInFlight.get(workerId) ?? 0) + 1);
        try {
          const r = await engine.run({
            workerId,
            input: selectedModelId ? { ...assignment, modelId: selectedModelId } : assignment,
            actor: { kind: 'department', id: departmentId, capabilities: [capability] },
            correlationId,
            timeoutMs: 30000,
            ...(parentSignal ? { signal: parentSignal } : {}),
          });
          workerResult = { status: r.status, output: r.output, error: r.error, metrics: r.metrics ? { workerId: r.metrics.workerId, durationMs: r.metrics.durationMs, ...(r.metrics.tokensUsed !== undefined ? { tokensUsed: r.metrics.tokensUsed } : {}) } : undefined };
        } finally {
          const remaining = Math.max(0, (workerInFlight.get(workerId) ?? 1) - 1);
          if (remaining === 0) workerInFlight.delete(workerId);
          else workerInFlight.set(workerId, remaining);
        }
      } catch (err) {
        workerResult = { status: 'failure', error: err };
      }
    }

    } finally {
      // Always release branch reservations, including selection and dispatch errors.
      releaseHierarchy(chainIds);
    }

    const completedAt = iso(clock);
    let failed = workerResult.status !== 'success';

    // normalize error
    let normalizedErr: Record<string, unknown> | undefined;
    if (failed && workerResult.error) {
      normalizedErr = toNormalizedError(workerResult.error, correlationId) as Record<string, unknown>;
    }

    // Save a real rollback snapshot for touched project files.
    if (!__skipWorker) try {
      const sources = [workerResult.output, workerResult.error, (workerResult.error as any)?.cause];
      let snapshotFiles: any[] = [];
      let snapshotRoot: string | undefined;
      for (const src of sources) {
        const out = (src ?? {}) as Record<string, unknown>;
        const nested = (out as any)?.output;
        const candidates = [
          (out as any)?.rollback?.files,
          (out as any)?.changes,
          nested?.rollback?.files,
          nested?.changes,
        ];
        for (const c of candidates) {
          if (Array.isArray(c)) { snapshotFiles = c; break; }
        }
        if (snapshotFiles.length) {
          const explicit = (out as any)?.cwd ?? (out as any)?.root ?? (out as any)?.projectRoot ?? nested?.cwd ?? nested?.root ?? nested?.projectRoot;
          if (explicit) {
            snapshotRoot = String(explicit);
          } else {
            // Derive a common root from absolute paths when possible.
            const paths = snapshotFiles.map((f: any) => String(f?.path ?? f?.file ?? '')).filter(Boolean);
            const absolute = paths.filter((p: string) => path.isAbsolute(p));
            if (absolute.length > 0 && absolute.length === paths.length) {
              // Use the deepest common directory.
              let common = path.dirname(absolute[0] as string);
              for (const p of absolute.slice(1)) {
                while (!p.startsWith(common + path.sep) && p !== common) {
                  common = path.dirname(common);
                  if (common === path.dirname(common)) break;
                }
              }
              snapshotRoot = common;
            } else {
              snapshotRoot = process.cwd();
            }
          }
          break;
        }
        if (!snapshotRoot) {
          snapshotRoot = String((out as any)?.cwd ?? (out as any)?.root ?? nested?.cwd ?? nested?.root ?? process.cwd());
        }
      }
      if (snapshotFiles.length > 0) {
        const { saveRollbackSnapshot } = await import('@virca/core');
        const projectRoot = (snapshotRoot ?? process.cwd()) as string;
        const snapshotPath = saveRollbackSnapshot(projectRoot, task.id, snapshotFiles);
        try { tasks.setRollbackSnapshot(task.id, snapshotPath, projectRoot); } catch { /* ignore */ }
      }
    } catch {
      // ignore snapshot errors
    }

    // Build reports against the hierarchy path reserved before worker dispatch.

    // Exercise the complete Department → DH → Unit → UL → Team → TL → Worker chain.
    const dh = createDH({ id: chainIds.dhId, name: 'DH', departmentId, defaultCapacity: 4 });
    const unit = createUnit({ id: chainIds.unitId, name: 'Unit', dhId: chainIds.dhId, defaultCapacity: 4 });
    const ul = createUL({ id: chainIds.ulId, name: 'UL', unitId: chainIds.unitId, dhId: chainIds.dhId, defaultCapacity: 4 });
    const team = createTeam({ id: chainIds.teamId, name: 'Team', ulId: chainIds.ulId, defaultCapacity: 4 });
    const tl = createTL({ id: chainIds.tlId, name: 'TL', teamId: chainIds.teamId, ulId: chainIds.ulId, defaultCapacity: 4 });

    dh.registerUnit(chainIds.unitId, 4);
    unit.registerUL(chainIds.ulId, 4);
    ul.registerTeam(chainIds.teamId, 4);
    team.registerTL(chainIds.tlId, 4);
    tl.registerWorker(workerId, 1);

    // Delegate strictly one tier at a time; no leader may be skipped.
    dh.delegateWork(task.id);
    unit.delegateWork(task.id);
    ul.delegateWork(task.id);
    team.delegateWork(task.id);
    tl.delegateWork(task.id);

    if (failed) {
      const failureReason = String(normalizedErr?.message ?? 'worker failed');
      tl.onWorkerFailure(workerId, task.id, failureReason);
      team.onTLFailure(chainIds.tlId, task.id, failureReason);
      ul.onTeamFailure(chainIds.teamId, task.id, failureReason);
      unit.onULFailure(chainIds.ulId, task.id, failureReason);
      dh.onUnitFailure(chainIds.unitId, task.id, failureReason);
    } else {
      // Roll successful completion upward through every immediate parent.
      tl.setStatus(workerId, 'completed');
      team.setStatus(chainIds.tlId, 'completed');
      ul.setStatus(chainIds.teamId, 'completed');
      unit.setStatus(chainIds.ulId, 'completed');
      dh.setStatus(chainIds.unitId, 'completed');
    }

    const metadata = {
      contractVersion: '1.0.0',
      createdAt: new Date(clock()).toISOString(),
      correlationId,
    };

    const workerStatus = failed ? 'failed' : 'succeeded';
    const workerToTL = validateWorkerToTLReport({
      fromTier: 9,
      toTier: 8,
      workerId,
      taskId: task.id,
      assignmentId: assignment.id,
      status: workerStatus,
      output: failed ? undefined : workerResult.output,
      errors: failed && normalizedErr ? [normalizedErr] : [],
      completedAt,
      metadata,
    });

    const tlStatus = failed ? 'failed' : 'completed';
    const tlToTeam = validateTLToTeamReport({
      fromTier: 8,
      toTier: 7,
      teamId: chainIds.teamId,
      tlTitle: 'TL',
      status: tlStatus,
      workerResults: [workerToTL],
      artifacts: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    const teamToUL = validateTeamToULReport({
      fromTier: 7,
      toTier: 6,
      teamId: chainIds.teamId,
      unitId: chainIds.unitId,
      status: failed ? 'failed' : 'completed',
      tlReport: tlToTeam,
      deliverables: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    const ulToUnit = validateULToUnitReport({
      fromTier: 6,
      toTier: 5,
      unitId: chainIds.unitId,
      ulTitle: 'UL',
      status: failed ? 'failed' : 'completed',
      teamReports: [teamToUL],
      deliverables: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    const unitToDH = validateUnitToDHReport({
      fromTier: 5,
      toTier: 4,
      unitId: chainIds.unitId,
      departmentId,
      status: failed ? 'failed' : 'completed',
      ulReport: ulToUnit,
      deliverables: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    const dhToDept = validateDHToDepartmentReport({
      fromTier: 4,
      toTier: 3,
      departmentId,
      dhTitle: 'DH',
      status: failed ? 'failed' : 'completed',
      unitReports: [unitToDH],
      deliverables: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    const deptStatus = failed ? 'failed' : 'completed';
    const departmentReport = validateDepartmentToCOOReport({
      fromTier: 3,
      toTier: 2,
      departmentId,
      cooAssignmentId: assignment.id,
      taskId: task.id,
      requestId: assignment.requestId,
      status: deptStatus,
      dhReport: dhToDept,
      deliverables: [],
      errors: failed && normalizedErr ? [normalizedErr] : [],
      summary: failed ? 'failed' : 'completed',
      completedAt,
      metadata,
    });

    // record automatic evidence for this worker/department step
    try {
      evidenceStore.record({
        taskId: task.id,
        kind: 'check',
        summary: `worker ${workerId} ${workerResult.status}`,
        reference: JSON.stringify({ status: workerResult.status, hasOutput: !!workerResult.output }),
        producedBy: departmentName,
      });
    } catch {
      // ignore
    }

    // record evidence from worker result
    let verification: { status: string; failedChecks: string[] } = { status: 'inconclusive', failedChecks: [] };
    if (!failed) {
      const output = (workerResult.output ?? {}) as Record<string, unknown>;
      const recordedKinds = new Set<string>();
      const artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
      for (const a of artifacts) {
        evidenceStore.record({ taskId: task.id, kind: 'artifact', summary: String(a), reference: String(a), producedBy: String(workerId) });
        recordedKinds.add('artifact');
      }
      const commands = Array.isArray(output.commands) ? output.commands : [];
      for (const c of commands) {
        const cmd = typeof c === 'string' ? c : String((c as any)?.command ?? c);
        const exitCode = typeof c === 'object' && c !== null ? (c as any).exitCode : 0;
        evidenceStore.record({ taskId: task.id, kind: 'command', summary: `${cmd} (exit ${exitCode})`, reference: `exitCode=${exitCode}`, producedBy: String(workerId) });
        recordedKinds.add('command');
      }
      const tests = Array.isArray(output.tests) ? output.tests : [];
      for (const t of tests) {
        const name = typeof t === 'string' ? t : String((t as any)?.name ?? t);
        const status = typeof t === 'object' && t !== null ? String((t as any).status ?? '') : '';
        evidenceStore.record({ taskId: task.id, kind: 'test', summary: `${name}: ${status}`.trim(), reference: status, producedBy: String(workerId) });
        recordedKinds.add('test');
      }
      // Real verification of project check commands.
      let realVerification: any = null;
      if (!failed) {
        try {
          const { runVerification } = await import('@virca/core');
          const verifyRoot = (workerResult.output as any)?.cwd ?? (workerResult.output as any)?.root ?? (workerResult.output as any)?.projectRoot ?? (task as any)?.projectRoot ?? (task as any)?.cwd;
          if (__skipVerify) {
            realVerification = { status: task.verificationStatus ?? 'passed', failedChecks: [] };
          } else if (!verifyRoot) { realVerification = null; } else {
          realVerification = runVerification(verifyRoot);
          try { tasks.setVerification(task.id, realVerification); } catch { /* ignore */ }
          for (const cmd of (realVerification.commands ?? [])) {
            try {
              evidenceStore.record({ taskId: task.id, kind: 'command', summary: `${cmd.name}: ${cmd.status} (exit ${cmd.exitCode})`, reference: String(cmd.output || cmd.reason || ''), producedBy: String(workerId) });
              recordedKinds.add('command');
            } catch { /* ignore */ }
          }
          if (realVerification.status === 'failed') {
            failed = true;
            normalizedErr = toNormalizedError(new Error(`verification failed: ${(realVerification.failedChecks || []).join(', ')}`), correlationId) as Record<string, unknown>;
          }
        }
        } catch (err) {
          // ignore verification runner errors
        }
      }
      if (selectionDecision) recordedKinds.add('check');
      const requiredKinds = [...recordedKinds] as any;
      try {
        const v = qualityGate.gate({
          taskId: task.id,
          requiredKinds,
          producerDepartment: departmentName,
          verifierDepartment: departmentName === 'Quality' ? 'Engineering' : 'Quality',
        });
        verification = realVerification
          ? { status: realVerification.status, failedChecks: realVerification.failedChecks }
          : {
              status: v.status,
              failedChecks: v.checks.filter((c: any) => c.status !== 'passed').map((c: any) => c.name),
            };
      } catch {
        verification = { status: 'failed', failedChecks: ['quality gate'] };
      }
    }

    // rollback handling for failed runs
    const rollback = { attempted: false, available: false, restored: [] as string[], failed: [] as string[] };
    if (failed) {
      const sources = [workerResult.output, workerResult.error, (workerResult.error as any)?.cause];
      let rollbackFiles: any[] = [];
      for (const src of sources) {
        const out = (src ?? {}) as Record<string, unknown>;
        const nested = (out as any)?.output;
        const candidates = [
          (out as any)?.rollback?.files,
          (out as any)?.changes,
          nested?.rollback?.files,
          nested?.changes,
        ];
        for (const c of candidates) {
          if (Array.isArray(c)) { rollbackFiles = c; break; }
        }
        if (rollbackFiles.length) break;
      }
      if (rollbackFiles.length > 0) {
        rollback.attempted = true;
        rollback.available = true;
        for (const f of rollbackFiles) {
          try {
            const filePath = path.resolve(String((f as any).path));
            const before = (f as any).before;
            if (before === null || before === undefined) {
              if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            } else {
              fs.mkdirSync(path.dirname(filePath), { recursive: true });
              fs.writeFileSync(filePath, String(before), 'utf8');
            }
            rollback.restored.push(String((f as any).path));
          } catch {
            rollback.failed.push(String((f as any)?.path ?? 'unknown'));
          }
        }
      }
      // record rollback outcome in evidence and audit
      try {
        evidenceStore.record({
          taskId: task.id,
          kind: 'review',
          summary: rollback.attempted ? `restored ${rollback.restored.length} file(s)` : 'rollback unavailable',
          reference: JSON.stringify(rollback),
          producedBy: departmentName,
        });
      } catch {
        // ignore
      }
      auditEvent('department.rollback', {
        taskId: task.id,
        departmentId,
        available: rollback.available,
        restored: rollback.restored,
        failed: rollback.failed,
      });
    }

    // task store updates
    if (failed) {
      if (normalizedErr) tasks.setError(task.id, normalizedErr);
      tasks.setState(task.id, 'failed');
    } else {
      tasks.setResult(task.id, workerResult.output);
      tasks.setState(task.id, 'completed');
    }

    // persist resume state with completed steps
    try {
      const plan = task.plan;
      const completed = new Set(Array.isArray(task.completedSteps) ? task.completedSteps : []);
      completed.add('inspect');
      if (!failed) completed.add('change');
      if (verification.status === 'passed') completed.add('verify');
      completed.add('report');
      tasks.setResumeState(task.id, {
        goal: plan?.goal ?? task.goal,
        plan,
        completedSteps: [...completed],
        filesChanged: Array.isArray(task.filesChanged) ? task.filesChanged : [],
        pendingApprovals: Array.isArray(task.pendingApprovals) ? task.pendingApprovals : [],
        verificationStatus: verification.status,
        lastError: failed ? ((normalizedErr as any)?.message ?? "failed") : null,
        snapshotId: task.snapshotId ?? task.snapshotPath,
        resumable: failed || verification.status !== 'passed',
      });
    } catch { /* ignore */ }

    const finalStatus = failed
      ? 'failed'
      : verification.status === 'passed'
        ? 'completed'
        : verification.status === 'failed'
          ? 'failed'
          : 'completed_with_warnings';

    auditEvent('department.finish', { taskId: task.id, departmentId, status: finalStatus });

    return Object.freeze({ taskId: task.id, departmentReport, status: finalStatus as any, verification, rollback: failed ? rollback : { attempted: false, available: false, restored: [], failed: [] }, ...(workerResult.metrics ? { metrics: workerResult.metrics } : {}) });

    auditEvent('department.finish', { taskId: task.id, departmentId, status: deptStatus });

    return Object.freeze({ taskId: task.id, departmentReport, status: (failed ? 'failed' : 'completed') as 'completed' | 'failed' });
  }

  return { execute, resume: (taskId: string) => execute(taskId) };
}

