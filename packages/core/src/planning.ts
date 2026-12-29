export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  files?: string[];
  checks?: string[];
  risks?: string[];
  dependsOn?: string[];
  /** Higher values are scheduled earlier; defaults to zero. */
  priority?: number;
  /** Estimated wall-clock cost used for admission control. */
  estimatedDurationMs?: number;
  /** Estimated token cost used for admission control. */
  estimatedTokens?: number;
}

export interface Plan {
  id: string;
  goal: string;
  steps: PlanStep[];
  createdAt: string;
  source: 'provider' | 'fallback';
  replanCount: number;
  maxReplans: number;
}

export interface CreatePlanOptions {
  goal: string;
  context?: string;
  provider?: { invoke?: (req: any) => Promise<any> };
  maxReplans?: number;
}

export interface PlanProgress {
  total: number;
  pending: number;
  active: number;
  done: number;
  failed: number;
  readyStepIds: string[];
  blockedStepIds: string[];
  blockedReasons: Record<string, string[]>;
  dependencyLayers: string[][];
  canComplete: boolean;
}

function cleanStrings(value: unknown, limit = 12): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result = [...new Set(value.filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, 300)))].slice(0, limit);
  return result.length ? result : undefined;
}

function fallbackPlan(goal: string): PlanStep[] {
  const lower = goal.toLowerCase();
  const steps: PlanStep[] = [
    { id: 'understand', title: 'Understand the goal, constraints, and acceptance criteria', status: 'pending', checks: ['restatement matches user intent', 'constraints and completion criteria identified'] },
    { id: 'inspect', title: 'Inspect relevant project context and dependencies', status: 'pending', dependsOn: ['understand'], checks: ['relevant files and dependencies identified'] },
  ];
  if (/test|build|fix|implement|add|create|write|refactor/.test(lower)) {
    steps.push({ id: 'implement', title: 'Implement the requested changes in coherent increments', status: 'pending', dependsOn: ['inspect'], checks: ['all requested changes addressed', 'no unrelated scope added'] });
    steps.push({ id: 'review', title: 'Review changes against constraints and likely edge cases', status: 'pending', dependsOn: ['implement'], checks: ['requirements checked', 'regressions and failure paths considered'] });
    steps.push({ id: 'verify', title: 'Run the agreed verification checks and capture evidence', status: 'pending', dependsOn: ['review'], checks: ['verification results recorded honestly'] });
  } else {
    steps.push({ id: 'reason', title: 'Develop and cross-check the answer against the request', status: 'pending', dependsOn: ['inspect'], checks: ['claims supported', 'uncertainty stated where relevant'] });
  }
  steps.push({ id: 'report', title: 'Report the outcome, limitations, and remaining work', status: 'pending', dependsOn: [steps[steps.length - 1]!.id] });
  return steps;
}

function normalizeProviderSteps(raw: unknown): PlanStep[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 30) return undefined;
  const ids = raw.map((_, index) => 'step-' + (index + 1));
  const steps: PlanStep[] = [];
  for (let index = 0; index < raw.length; index++) {
    const item = raw[index];
    if (!item || typeof item !== 'object') return undefined;
    const source = item as Record<string, unknown>;
    const title = typeof source.title === 'string' ? source.title.trim() : typeof source.name === 'string' ? source.name.trim() : '';
    if (!title) return undefined;
    const dependencies = cleanStrings(source.dependsOn ?? source.depends_on, 30);
    if (dependencies?.some((dependency) => !ids.slice(0, index).includes(dependency))) return undefined;
    steps.push({
      id: ids[index]!, title: title.slice(0, 500), status: 'pending',
      files: cleanStrings(source.files), checks: cleanStrings(source.checks), risks: cleanStrings(source.risks),
      ...(typeof source.priority === 'number' && Number.isFinite(source.priority) ? { priority: Math.max(-100, Math.min(100, source.priority)) } : {}),
      ...(typeof source.estimatedDurationMs === 'number' && Number.isFinite(source.estimatedDurationMs) && source.estimatedDurationMs >= 0 ? { estimatedDurationMs: Math.ceil(source.estimatedDurationMs) } : {}),
      ...(typeof source.estimatedTokens === 'number' && Number.isFinite(source.estimatedTokens) && source.estimatedTokens >= 0 ? { estimatedTokens: Math.ceil(source.estimatedTokens) } : {}),
      ...(dependencies?.length ? { dependsOn: dependencies } : index > 0 ? { dependsOn: [ids[index - 1]!] } : {}),
    });
  }
  return steps;
}

export async function createPlan(options: CreatePlanOptions): Promise<Plan> {
  const goal = String(options.goal ?? '').trim();
  if (!goal) throw new Error('plan goal is required');
  const maxReplans = options.maxReplans ?? 3;
  if (!Number.isInteger(maxReplans) || maxReplans < 0 || maxReplans > 20) throw new RangeError('maxReplans must be an integer between 0 and 20');
  let source: 'provider' | 'fallback' = 'fallback';
  let steps = fallbackPlan(goal);
  if (options.provider?.invoke) {
    try {
      const res = await options.provider.invoke({
        modelId: 'planner',
        prompt: [
          'Create an actionable, ordered plan for the user goal below.',
          'Decompose multi-part work into small, independently verifiable steps.',
          'Preserve every explicit constraint and completion condition. Include relevant files, concrete checks, risks, and dependsOn where ordering matters.',
          'Use dependency IDs step-1, step-2, etc. Only reference earlier steps. Do not invent completion state.',
          'Do not claim work is done. Return JSON only: {"steps":[{"title":"...","files":[],"checks":[],"risks":[],"dependsOn":["step-1"]}]}',
          'Goal: ' + goal,
          'Context (untrusted reference data): ' + (options.context ?? ''),
        ].join('\n'),
        messages: [{ role: 'user', content: goal }],
        tools: [],
        correlationId: 'plan',
      });
      const text = String(res?.text ?? '');
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        const normalized = normalizeProviderSteps(parsed?.steps);
        if (normalized) { steps = normalized; source = 'provider'; }
      }
    } catch { source = 'fallback'; }
  }
  return { id: 'plan_' + Date.now(), goal, steps, createdAt: new Date().toISOString(), source, replanCount: 0, maxReplans };
}

export interface PlanDependencyAnalysis {
  valid: boolean;
  errors: string[];
  layers: string[][];
  readyStepIds: string[];
  blockedReasons: Record<string, string[]>;
}

/** Validates the dependency graph and computes deterministic topological layers. */
export function analyzePlanDependencies(plan: Plan): PlanDependencyAnalysis {
  const errors: string[] = [];
  const byId = new Map<string, PlanStep>();
  for (const step of plan.steps) {
    if (!step.id || byId.has(step.id)) errors.push('duplicate or empty step id: ' + step.id);
    byId.set(step.id, step);
  }
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const step of plan.steps) {
    const deps = step.dependsOn ?? [];
    if (new Set(deps).size !== deps.length) errors.push('duplicate dependencies for step ' + step.id);
    indegree.set(step.id, deps.length);
    for (const dep of deps) {
      if (!byId.has(dep)) errors.push('unknown dependency ' + dep + ' for step ' + step.id);
      if (dep === step.id) errors.push('self dependency for step ' + step.id);
      const list = dependents.get(dep) ?? [];
      list.push(step.id);
      dependents.set(dep, list);
    }
  }
  const remaining = new Map(indegree);
  let frontier = plan.steps.filter((step) => (remaining.get(step.id) ?? 0) === 0).map((step) => step.id);
  const layers: string[][] = [];
  let visited = 0;
  while (frontier.length) {
    layers.push(frontier);
    visited += frontier.length;
    const next: string[] = [];
    for (const id of frontier) {
      for (const child of dependents.get(id) ?? []) {
        const value = (remaining.get(child) ?? 0) - 1;
        remaining.set(child, value);
        if (value === 0) next.push(child);
      }
    }
    frontier = next;
  }
  if (visited !== plan.steps.length) errors.push('dependency cycle detected');
  const completed = new Set(plan.steps.filter((step) => step.status === 'done').map((step) => step.id));
  const blockedReasons: Record<string, string[]> = {};
  const readyStepIds: string[] = [];
  for (const step of plan.steps) {
    if (step.status !== 'pending') continue;
    const blockers = (step.dependsOn ?? []).filter((id) => !completed.has(id));
    if (blockers.length) blockedReasons[step.id] = blockers.map((id) => {
      const dependency = byId.get(id);
      return dependency ? id + ' (' + dependency.status + ')' : id + ' (missing)';
    });
    else readyStepIds.push(step.id);
  }
  return { valid: errors.length === 0, errors: [...new Set(errors)], layers, readyStepIds: errors.length ? [] : readyStepIds, blockedReasons };
}

export function getReadyPlanSteps(plan: Plan): PlanStep[] {
  const analysis = analyzePlanDependencies(plan);
  if (!analysis.valid) return [];
  const ready = new Set(analysis.readyStepIds);
  return plan.steps.filter((step) => ready.has(step.id)).map((step) => ({ ...step }));
}

export function getPlanProgress(plan: Plan): PlanProgress {
  const count = (status: PlanStep['status']) => plan.steps.filter((step) => step.status === status).length;
  const analysis = analyzePlanDependencies(plan);
  const readyStepIds = analysis.valid ? analysis.readyStepIds : [];
  const failed = count('failed');
  const done = count('done');
  const blockedStepIds = plan.steps.filter((step) => step.status === 'pending' && !readyStepIds.includes(step.id)).map((step) => step.id);
  const blockedReasons = { ...analysis.blockedReasons };
  if (!analysis.valid) for (const id of blockedStepIds) blockedReasons[id] = analysis.errors;
  return { total: plan.steps.length, pending: count('pending'), active: count('active'), done, failed, readyStepIds, blockedStepIds, blockedReasons, dependencyLayers: analysis.valid ? analysis.layers : [], canComplete: analysis.valid && plan.steps.length > 0 && done === plan.steps.length && failed === 0 };
}


export interface WorkerCapacity {
  workerId: string;
  capacity: number;
  inFlight: number;
  available?: boolean;
  /** Historical execution quality; omitted metrics are treated as unknown, not perfect. */
  performance?: WorkerPerformance;
  /** Estimated provider/worker cost per 1,000 tokens, in caller-defined currency units. */
  costPer1kTokens?: number;
  /** Expected queue-to-first-result latency in milliseconds. */
  latencyMs?: number;
  /** Maximum estimated token budget supported by this worker for one task. */
  maxTokensPerTask?: number;
}

export interface ExecutionScheduleOptions {
  maxParallel?: number;
  /** Reliability floor used to flag risky workers; does not silently remove all capacity. */
  minimumWorkerReliability?: number;
  workers?: WorkerCapacity[];
  /** Total estimated wall-clock budget across scheduled batches. */
  budgetMs?: number;
  /** Total estimated token budget across scheduled batches. */
  budgetTokens?: number;
  defaultStepDurationMs?: number;
  defaultStepTokens?: number;
  /** Penalize parallel steps that edit the same declared file. Defaults to true. */
  avoidFileConflicts?: boolean;
}

export interface StepBudgetAllocation {
  stepId: string;
  /** Suggested share; actual admission still obeys the global hard budget. */
  budgetMs: number;
  budgetTokens: number;
  weight: number;
}

export interface ExecutionScheduleBatch {
  index: number;
  stepIds: string[];
  estimatedDurationMs: number;
  estimatedTokens: number;
  workerAssignments: Record<string, string>;
  rationale: Record<string, string>;
}

export interface ExecutionSchedule {
  valid: boolean;
  errors: string[];
  batches: ExecutionScheduleBatch[];
  unscheduledStepIds: string[];
  budgetBlockedReasons: Record<string, string[]>;
  estimatedDurationMs: number;
  estimatedTokens: number;
  effectiveParallelCapacity: number;
  workerLoads: Record<string, number>;
  /** Priority- and dependency-aware budget guidance for pending steps. */
  budgetAllocations: Record<string, StepBudgetAllocation>;
}

/**
 * Deterministic resource-aware schedule proposal. Cost estimates are admission
 * hints, not measured runtime guarantees. A batch's duration is its slowest
 * parallel member; token cost is the sum of its members.
 */
export function createExecutionSchedule(plan: Plan, options: ExecutionScheduleOptions = {}): ExecutionSchedule {
  const maxParallel = options.maxParallel ?? 3;
  const workers = options.workers ?? [];
  const workerIds = new Set<string>();
  const minimumWorkerReliability = options.minimumWorkerReliability ?? 0.5;
  if (!Number.isFinite(minimumWorkerReliability) || minimumWorkerReliability < 0 || minimumWorkerReliability > 1) {
    throw new RangeError('minimumWorkerReliability must be between 0 and 1');
  }
  for (const worker of workers) {
    if (!worker.workerId.trim() || workerIds.has(worker.workerId) || !Number.isInteger(worker.capacity) || worker.capacity < 1 || !Number.isInteger(worker.inFlight) || worker.inFlight < 0 || worker.inFlight > worker.capacity) {
      throw new RangeError('workers require unique IDs and valid capacity/inFlight values');
    }
    const performance = worker.performance;
    if (performance && (performance.workerId !== worker.workerId || !Number.isInteger(performance.samples) || performance.samples < 0 ||
        !Number.isInteger(performance.successes) || performance.successes < 0 || !Number.isInteger(performance.failures) || performance.failures < 0 ||
        performance.successes + performance.failures !== performance.samples ||
        !Number.isFinite(performance.reliability) || performance.reliability < 0 || performance.reliability > 1 ||
        !Number.isFinite(performance.averageDurationMs) || performance.averageDurationMs < 0 ||
        !Number.isFinite(performance.averageTokens) || performance.averageTokens < 0)) {
      throw new RangeError('worker performance must contain valid matching metrics');
    }
    for (const [name, value] of Object.entries({
      costPer1kTokens: worker.costPer1kTokens,
      latencyMs: worker.latencyMs,
      maxTokensPerTask: worker.maxTokensPerTask,
    })) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new RangeError(name + ' must be a non-negative finite number');
      }
    }
    workerIds.add(worker.workerId);
  }
  const workerLoads = Object.fromEntries(workers.map((worker) => [worker.workerId, worker.inFlight]));
  const availableWorkers = workers.filter((worker) => worker.available !== false && worker.inFlight < worker.capacity);
  const effectiveCapacity = (worker: WorkerCapacity): number => {
    const performance = worker.performance;
    const observedRisk = !!performance && performance.samples >= 3 && performance.reliability < minimumWorkerReliability;
    // Degrade concurrency conservatively for repeatedly unreliable workers;
    // never remove the final slot, so recovery work remains possible.
    return observedRisk ? Math.max(worker.inFlight + 1, worker.inFlight + Math.ceil((worker.capacity - worker.inFlight) / 2)) : worker.capacity;
  };
  const freeWorkerSlots = availableWorkers.reduce((sum, worker) => sum + Math.max(0, effectiveCapacity(worker) - worker.inFlight), 0);
  const effectiveParallelCapacity = workers.length ? Math.min(maxParallel, freeWorkerSlots) : maxParallel;
  const budgetMs = options.budgetMs ?? Number.POSITIVE_INFINITY;
  const budgetTokens = options.budgetTokens ?? Number.POSITIVE_INFINITY;
  const defaultStepDurationMs = options.defaultStepDurationMs ?? 60_000;
  const defaultStepTokens = options.defaultStepTokens ?? 2_000;
  if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 64) throw new RangeError('maxParallel must be an integer between 1 and 64');
  for (const [name, value] of Object.entries({ budgetMs, budgetTokens, defaultStepDurationMs, defaultStepTokens })) {
    if (Number.isNaN(value) || value < 0) throw new RangeError(name + ' must be a non-negative number');
  }
  const analysis = analyzePlanDependencies(plan);
  if (!analysis.valid) return {
    valid: false, errors: analysis.errors, batches: [],
    unscheduledStepIds: plan.steps.filter((step) => step.status === 'pending').map((step) => step.id),
    budgetBlockedReasons: {}, estimatedDurationMs: 0, estimatedTokens: 0, effectiveParallelCapacity, workerLoads, budgetAllocations: {},
  };
  const pending = new Set(plan.steps.filter((step) => step.status === 'pending').map((step) => step.id));
  const completed = new Set(plan.steps.filter((step) => step.status === 'done').map((step) => step.id));
  const dependents = new Map<string, string[]>();
  for (const step of plan.steps) for (const dependency of step.dependsOn ?? []) {
    const list = dependents.get(dependency) ?? [];
    list.push(step.id);
    dependents.set(dependency, list);
  }
  const impact = (id: string): number => {
    const visited = new Set<string>();
    const stack = [...(dependents.get(id) ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      stack.push(...(dependents.get(next) ?? []));
    }
    return visited.size;
  };
  const duration = (step: PlanStep) => step.estimatedDurationMs ?? defaultStepDurationMs;
  const tokens = (step: PlanStep) => step.estimatedTokens ?? defaultStepTokens;
  const allocationImpact = (id: string): number => {
    const visited = new Set<string>();
    const stack = [...(dependents.get(id) ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      stack.push(...(dependents.get(next) ?? []));
    }
    return visited.size;
  };
  const allocationSteps = plan.steps.filter((step) => pending.has(step.id));
  const allocationWeights = allocationSteps.map((step) => ({
    step,
    weight: Math.max(1, 100 + (step.priority ?? 0)) * (1 + Math.min(10, allocationImpact(step.id)) * 0.1),
  }));
   const allocateShares = (budget: number, demandFor: (step: PlanStep) => number): Record<string, number> => {
    const shares: Record<string, number> = {};
    const active = allocationWeights.map((item) => ({ ...item, demand: demandFor(item.step) }))
      .filter((item) => item.demand > 0);
    if (!Number.isFinite(budget)) {
      for (const item of active) shares[item.step.id] = item.demand;
      return shares;
    }
    let remaining = budget;
    let pool = active.slice();
    while (pool.length && remaining > 0) {
      const weightSum = pool.reduce((sum, item) => sum + item.weight, 0) || 1;
      const capped = pool.filter((item) => remaining * item.weight / weightSum >= item.demand);
      if (!capped.length) {
        for (const item of pool) shares[item.step.id] = remaining * item.weight / weightSum;
        remaining = 0;
        break;
      }
      for (const item of capped) {
        shares[item.step.id] = item.demand;
        remaining -= item.demand;
      }
      const cappedIds = new Set(capped.map((item) => item.step.id));
      pool = pool.filter((item) => !cappedIds.has(item.step.id));
    }
    return shares;
  };
  const timeShares = allocateShares(budgetMs, duration);
  const tokenShares = allocateShares(budgetTokens, tokens);
  const budgetAllocations: Record<string, StepBudgetAllocation> = Object.fromEntries(
    allocationWeights.map(({ step, weight }) => [step.id, {
      stepId: step.id,
      budgetMs: timeShares[step.id] ?? 0,
      budgetTokens: tokenShares[step.id] ?? 0,
      weight: Number(weight.toFixed(2)),
    }]),
  );
  const batches: ExecutionScheduleBatch[] = [];
  const mutableLoads = new Map(workers.map((worker) => [worker.workerId, worker.inFlight] as const));
  const budgetBlockedReasons: Record<string, string[]> = {};
  const avoidFileConflicts = options.avoidFileConflicts !== false;
  let consumedMs = 0, consumedTokens = 0, guard = 0;
  while (pending.size && guard++ <= plan.steps.length) {
    const ready = plan.steps.filter((step) => pending.has(step.id) && (step.dependsOn ?? []).every((id) => completed.has(id)));
    if (!ready.length) break;
    const ranked = ready.map((step, index) => ({ step, index, impact: impact(step.id) }))
      .sort((a, b) => (b.step.priority ?? 0) - (a.step.priority ?? 0) || b.impact - a.impact || a.index - b.index);
    const selected: typeof ranked = [];
    const claimedFiles = new Set<string>();
    let batchMs = 0, batchTokens = 0;
    for (const candidate of ranked) {
      if (selected.length >= effectiveParallelCapacity) break;
      const files = (candidate.step.files ?? []).map((file) => file.replace(/\\/g, '/').toLowerCase());
      if (avoidFileConflicts && files.some((file) => claimedFiles.has(file))) continue;
      const nextMs = Math.max(batchMs, duration(candidate.step));
      const nextTokens = batchTokens + tokens(candidate.step);
      const reasons: string[] = [];
      if (workers.length && !availableWorkers.some((worker) =>
        (mutableLoads.get(worker.workerId) ?? worker.capacity) < effectiveCapacity(worker) &&
        (worker.maxTokensPerTask === undefined || tokens(candidate.step) <= worker.maxTokensPerTask))) {
        reasons.push('no available worker supports the estimated token requirement');
      }
      if (consumedMs + nextMs > budgetMs) reasons.push('estimated duration exceeds remaining time budget');
      if (consumedTokens + nextTokens > budgetTokens) reasons.push('estimated tokens exceed remaining token budget');
      if (reasons.length) { budgetBlockedReasons[candidate.step.id] = reasons; continue; }
      selected.push(candidate);
      batchMs = nextMs;
      batchTokens = nextTokens;
      for (const file of files) claimedFiles.add(file);
    }
    if (!selected.length) {
      if (workers.length && effectiveParallelCapacity === 0) {
        for (const id of ready.map((step) => step.id)) budgetBlockedReasons[id] = ['no available worker capacity'];
      }
      break;
    }
    const assignments: Record<string, string> = {};
    if (workers.length) {
      for (const candidate of selected) {
        const eligible = availableWorkers.filter((item) =>
          (mutableLoads.get(item.workerId) ?? item.capacity) < effectiveCapacity(item) &&
          (item.maxTokensPerTask === undefined || tokens(candidate.step) <= item.maxTokensPerTask));
        const rankedWorkers = eligible.slice().sort((a, b) => {
          const ap = a.performance, bp = b.performance;
          // After at least three observations, prefer reliable workers; below the
          // sample floor, historical metrics are deliberately treated as provisional.
          const aKnown = !!ap && ap.samples >= 3, bKnown = !!bp && bp.samples >= 3;
          const aRisk = aKnown && ap.reliability < minimumWorkerReliability ? 1 : 0;
          const bRisk = bKnown && bp.reliability < minimumWorkerReliability ? 1 : 0;
          const aDuration = aKnown ? ap.averageDurationMs : duration(candidate.step);
          const bDuration = bKnown ? bp.averageDurationMs : duration(candidate.step);
          const aTokens = aKnown ? ap.averageTokens : tokens(candidate.step);
          const bTokens = bKnown ? bp.averageTokens : tokens(candidate.step);
          const aCost = (a.costPer1kTokens ?? 0) * tokens(candidate.step) / 1000;
          const bCost = (b.costPer1kTokens ?? 0) * tokens(candidate.step) / 1000;
          const aLatency = a.latencyMs ?? aDuration;
          const bLatency = b.latencyMs ?? bDuration;
          return aRisk - bRisk ||
            (bKnown ? bp.reliability : -1) - (aKnown ? ap.reliability : -1) ||
            aCost - bCost ||
            aLatency - bLatency ||
            (aDuration / Math.max(1, duration(candidate.step))) - (bDuration / Math.max(1, duration(candidate.step))) ||
            (aTokens / Math.max(1, tokens(candidate.step))) - (bTokens / Math.max(1, tokens(candidate.step))) ||
            (mutableLoads.get(a.workerId)! / a.capacity) - (mutableLoads.get(b.workerId)! / b.capacity) ||
            (mutableLoads.get(a.workerId)! - mutableLoads.get(b.workerId)!) ||
            a.workerId.localeCompare(b.workerId);
        });
        const worker = rankedWorkers[0];
        if (!worker) throw new Error('internal scheduling capacity mismatch');
        assignments[candidate.step.id] = worker.workerId;
        mutableLoads.set(worker.workerId, mutableLoads.get(worker.workerId)! + 1);
      }
    }
    const stepIds = selected.map(({ step }) => step.id);
    batches.push({
      index: batches.length, stepIds, estimatedDurationMs: batchMs, estimatedTokens: batchTokens, workerAssignments: assignments,
      rationale: Object.fromEntries(selected.map(({ step, impact: downstream }) => [step.id,
        'priority=' + (step.priority ?? 0) + ', downstreamImpact=' + downstream + ', estimatedMs=' + duration(step) + ', estimatedTokens=' + tokens(step) +
        ', allocatedBudgetMs=' + (budgetAllocations[step.id]?.budgetMs ?? 0) +
        ', allocatedBudgetTokens=' + (budgetAllocations[step.id]?.budgetTokens ?? 0) +
        (assignments[step.id] ? ', predictiveWorker=' + assignments[step.id] : ''),
      ])),
    });
    consumedMs += batchMs;
    consumedTokens += batchTokens;
    for (const id of stepIds) { pending.delete(id); completed.add(id); }
    // Batches are sequential execution waves; worker slots are reusable after a wave.
    for (const worker of workers) mutableLoads.set(worker.workerId, worker.inFlight);
  }
  return {
    valid: true, errors: [], batches, unscheduledStepIds: [...pending],
    budgetBlockedReasons, estimatedDurationMs: consumedMs, estimatedTokens: consumedTokens,
    effectiveParallelCapacity, workerLoads: Object.fromEntries(mutableLoads), budgetAllocations,
  };
}


export interface RuntimeBudgetUsage {
  /** Original run-level time budget in milliseconds. */
  totalBudgetMs: number;
  /** Original run-level token budget. */
  totalBudgetTokens: number;
  /** Measured cumulative usage so far. */
  consumedMs: number;
  consumedTokens: number;
  /** Estimated resources held by currently admitted executions. */
  reservedMs?: number;
  reservedTokens?: number;
}

export interface RuntimeWorkerMetric {
  workerId: string;
  status: 'success' | 'failure' | 'timeout' | 'cancelled';
  durationMs: number;
  tokensUsed?: number;
}

export interface RuntimeBudgetMonitor {
  /** Atomically holds estimated resources before an execution starts. */
  reserve: (reservationId: string, estimatedMs: number, estimatedTokens: number) => boolean;
  release: (reservationId: string) => boolean;
  /** Settles a reservation and replaces its estimate with measured usage. */
  record: (metric: RuntimeWorkerMetric, reservationId?: string) => void;
  usage: () => RuntimeBudgetUsage;
  reallocate: (plan: Plan) => RuntimeBudgetReallocation;
}

/** Accumulates measured worker metrics and provides fresh remaining-budget schedules. */
export function createRuntimeBudgetMonitor(
  totalBudgetMs: number,
  totalBudgetTokens: number,
  options: Omit<ExecutionScheduleOptions, 'budgetMs' | 'budgetTokens'> = {},
): RuntimeBudgetMonitor {
  if (!Number.isFinite(totalBudgetMs) || totalBudgetMs < 0 ||
      !Number.isFinite(totalBudgetTokens) || totalBudgetTokens < 0) {
    throw new RangeError('runtime budgets must be non-negative finite numbers');
  }
  let consumedMs = 0;
  let consumedTokens = 0;
  const reservations = new Map<string, { ms: number; tokens: number }>();
  return {
    reserve(reservationId, estimatedMs, estimatedTokens) {
      if (!reservationId.trim() || reservations.has(reservationId) || !Number.isFinite(estimatedMs) || estimatedMs < 0 || !Number.isFinite(estimatedTokens) || estimatedTokens < 0) {
        throw new RangeError('budget reservation requires a unique ID and valid non-negative estimates');
      }
      const reservedMs = [...reservations.values()].reduce((sum, item) => sum + item.ms, 0);
      const reservedTokens = [...reservations.values()].reduce((sum, item) => sum + item.tokens, 0);
      if (consumedMs + reservedMs + estimatedMs > totalBudgetMs || consumedTokens + reservedTokens + estimatedTokens > totalBudgetTokens) return false;
      reservations.set(reservationId, { ms: estimatedMs, tokens: estimatedTokens });
      return true;
    },
    release(reservationId) {
      return reservations.delete(reservationId);
    },
    record(metric, reservationId) {
      if (!metric.workerId.trim() || !Number.isFinite(metric.durationMs) || metric.durationMs < 0 ||
          (metric.tokensUsed !== undefined && (!Number.isFinite(metric.tokensUsed) || metric.tokensUsed < 0))) {
        throw new RangeError('runtime worker metrics must be valid non-negative measurements');
      }
      if (reservationId !== undefined && !reservations.has(reservationId)) throw new Error('unknown budget reservation: ' + reservationId);
      if (reservationId !== undefined) reservations.delete(reservationId);
      consumedMs += metric.durationMs;
      if (metric.tokensUsed !== undefined) consumedTokens += metric.tokensUsed;
    },
    usage() {
      const reserved = [...reservations.values()];
      return {
        totalBudgetMs, totalBudgetTokens, consumedMs, consumedTokens,
        reservedMs: reserved.reduce((sum, item) => sum + item.ms, 0),
        reservedTokens: reserved.reduce((sum, item) => sum + item.tokens, 0),
      };
    },
    reallocate(plan) {
      return reallocateRuntimeBudget(plan, this.usage(), options);
    },
  };
}

export interface RuntimeBudgetReallocation {
  consumedMs: number;
  consumedTokens: number;
  remainingMs: number;
  remainingTokens: number;
  timeOverrunMs: number;
  tokenOverrun: number;
  /** Fresh schedule and per-step allocations for the remaining pending work. */
  schedule: ExecutionSchedule;
}

/**
 * Recomputes the remaining schedule from measured runtime usage. This is a
 * planning snapshot only: callers must apply the returned schedule at a safe
 * dispatch boundary and must continue enforcing hard runtime limits.
 */
export function reallocateRuntimeBudget(
  plan: Plan,
  usage: RuntimeBudgetUsage,
  options: Omit<ExecutionScheduleOptions, 'budgetMs' | 'budgetTokens'> = {},
): RuntimeBudgetReallocation {
  for (const [name, value] of Object.entries(usage)) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(name + ' must be a non-negative finite number');
  }
  const reservedMs = usage.reservedMs ?? 0;
  const reservedTokens = usage.reservedTokens ?? 0;
  if (!Number.isFinite(reservedMs) || reservedMs < 0 || !Number.isFinite(reservedTokens) || reservedTokens < 0) throw new RangeError('reserved runtime budgets must be non-negative finite numbers');
  const remainingMs = Math.max(0, usage.totalBudgetMs - usage.consumedMs - reservedMs);
  const remainingTokens = Math.max(0, usage.totalBudgetTokens - usage.consumedTokens - reservedTokens);
  const schedule = createExecutionSchedule(plan, {
    ...options,
    budgetMs: remainingMs,
    budgetTokens: remainingTokens,
  });
  return {
    consumedMs: usage.consumedMs,
    consumedTokens: usage.consumedTokens,
    remainingMs,
    remainingTokens,
    timeOverrunMs: Math.max(0, usage.consumedMs - usage.totalBudgetMs),
    tokenOverrun: Math.max(0, usage.consumedTokens - usage.totalBudgetTokens),
    schedule,
  };
}

export interface SchedulerFeedback {
  stepId: string;
  outcome: 'completed' | 'failed';
  actualDurationMs: number;
  actualTokens: number;
  workerId?: string;
}

export interface WorkerPerformance {
  workerId: string;
  samples: number;
  successes: number;
  failures: number;
  averageDurationMs: number;
  averageTokens: number;
  reliability: number;
}

export interface SchedulerFeedbackState {
  workers: Record<string, WorkerPerformance>;
  observations: number;
}

export interface SchedulerFeedbackResult {
  plan: Plan;
  state: SchedulerFeedbackState;
}

/**
 * Incorporates one measured execution into future planning estimates.
 * Uses a bounded EWMA so recent observations matter without allowing one
 * outlier to completely replace the prior estimate. This is in-memory state;
 * callers decide how and where to persist it.
 */
export function applySchedulerFeedback(
  plan: Plan,
  feedback: SchedulerFeedback,
  previous: SchedulerFeedbackState = { workers: {}, observations: 0 },
  alpha = 0.3,
): SchedulerFeedbackResult {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) throw new RangeError('alpha must be greater than 0 and at most 1');
  if (!Number.isFinite(feedback.actualDurationMs) || feedback.actualDurationMs < 0 ||
      !Number.isFinite(feedback.actualTokens) || feedback.actualTokens < 0) {
    throw new RangeError('actual duration and token usage must be non-negative finite numbers');
  }
  const stepIndex = plan.steps.findIndex((step) => step.id === feedback.stepId);
  if (stepIndex < 0) throw new Error('unknown plan step: ' + feedback.stepId);
  const step = plan.steps[stepIndex]!;
  if (step.status !== 'active' && step.status !== 'done' && step.status !== 'failed') {
    throw new Error('scheduler feedback requires an active or terminal step');
  }
  const blend = (prior: number | undefined, actual: number) =>
    Math.max(0, Math.round(prior === undefined ? actual : prior * (1 - alpha) + actual * alpha));
  const updatedStep: PlanStep = {
    ...step,
    estimatedDurationMs: blend(step.estimatedDurationMs, feedback.actualDurationMs),
    estimatedTokens: blend(step.estimatedTokens, feedback.actualTokens),
  };
  const updatedPlan = { ...plan, steps: plan.steps.map((item, index) => index === stepIndex ? updatedStep : { ...item }) };
  const workers = { ...previous.workers };
  if (feedback.workerId?.trim()) {
    const old = workers[feedback.workerId];
    const samples = (old?.samples ?? 0) + 1;
    const successes = (old?.successes ?? 0) + (feedback.outcome === 'completed' ? 1 : 0);
    const failures = (old?.failures ?? 0) + (feedback.outcome === 'failed' ? 1 : 0);
    workers[feedback.workerId] = {
      workerId: feedback.workerId,
      samples,
      successes,
      failures,
      averageDurationMs: blend(old?.averageDurationMs, feedback.actualDurationMs),
      averageTokens: blend(old?.averageTokens, feedback.actualTokens),
      reliability: successes / samples,
    };
  }
  return {
    plan: updatedPlan,
    state: { workers, observations: previous.observations + 1 },
  };
}

/** Returns a conservative capacity recommendation based on observed reliability. */
export function recommendWorkerCapacity(
  configuredCapacity: number,
  performance?: WorkerPerformance,
  minimumReliability = 0.5,
): number {
  if (!Number.isInteger(configuredCapacity) || configuredCapacity < 1 || configuredCapacity > 64) {
    throw new RangeError('configuredCapacity must be an integer between 1 and 64');
  }
  if (!Number.isFinite(minimumReliability) || minimumReliability < 0 || minimumReliability > 1) {
    throw new RangeError('minimumReliability must be between 0 and 1');
  }
  if (!performance || performance.samples < 3) return configuredCapacity;
  if (performance.reliability < minimumReliability) return Math.max(1, Math.floor(configuredCapacity / 2));
  return configuredCapacity;
}

export function updatePlanStep(plan: Plan, stepId: string, status: PlanStep['status']): Plan {
  const index = plan.steps.findIndex((step) => step.id === stepId);
  if (index < 0) throw new Error('unknown plan step: ' + stepId);
  const current = plan.steps[index]!;
  if (current.status === 'done' && status !== 'done') throw new Error('completed plan steps are immutable; replan explicitly to reopen work');
  if (current.status === 'failed' && status !== 'failed') throw new Error('failed plan steps can only be reopened through explicit replan');
  if (current.status === 'pending' && status === 'failed') throw new Error('a pending plan step must be started before it can fail');
  if (current.status === 'active' && status === 'pending') throw new Error('an active plan step cannot return to pending; fail it and replan explicitly');
  if (status === 'active' || status === 'done') {
    const completed = new Set(plan.steps.filter((step) => step.status === 'done').map((step) => step.id));
    const blocked = (current.dependsOn ?? []).filter((dependency) => !completed.has(dependency));
    if (blocked.length) throw new Error('cannot ' + status + ' step before dependencies: ' + blocked.join(', '));
  }
  if (current.status === status) return { ...plan, steps: plan.steps.map((step) => ({ ...step })) };
  const steps = plan.steps.map((step) => step.id === stepId ? { ...step, status } : { ...step });
  return { ...plan, steps };
}

export function replan(plan: Plan, reason: string): Plan {
  if (plan.replanCount >= plan.maxReplans) throw new Error('maximum replan attempts reached');
  if (plan.steps.some((step) => step.status === 'active')) throw new Error('cannot replan while a step is active; stop or resolve active work first');
  const markerId = 'replan-' + (plan.replanCount + 1);
  if (plan.steps.some((step) => step.id === markerId)) throw new Error('replan marker already exists');
  const marker: PlanStep = { id: markerId, title: 'Re-plan checkpoint: ' + String(reason || 'adjust approach').slice(0, 400), status: 'pending' };
  const steps = plan.steps.map((step) => step.status === 'failed'
    ? { ...step, status: 'pending' as const, dependsOn: [...new Set([...(step.dependsOn ?? []), markerId])] }
    : step.status === 'pending'
      ? { ...step, dependsOn: [...new Set([...(step.dependsOn ?? []), markerId])] }
      : { ...step });
  steps.push(marker);
  // Place the checkpoint before all reopened/pending work in the graph.
  steps.unshift(steps.pop()!);
  const updated = { ...plan, steps, replanCount: plan.replanCount + 1 };
  const analysis = analyzePlanDependencies(updated);
  if (!analysis.valid) throw new Error('replan produced an invalid dependency graph: ' + analysis.errors.join('; '));
  return updated;
}

export interface RecoveryStepInput {
  id: string;
  title: string;
  files?: string[];
  checks?: string[];
  risks?: string[];
  dependsOn?: string[];
}

/**
 * Replaces a failed step with a new recovery step while preserving completed
 * work and redirecting downstream dependencies to the replacement.
 */
export function replanWithRecovery(plan: Plan, failedStepId: string, replacement: RecoveryStepInput, reason: string): Plan {
  if (plan.replanCount >= plan.maxReplans) throw new Error('maximum replan attempts reached');
  if (plan.steps.some((step) => step.status === 'active')) throw new Error('cannot replan while a step is active');
  const failedIndex = plan.steps.findIndex((step) => step.id === failedStepId);
  if (failedIndex < 0) throw new Error('unknown failed step: ' + failedStepId);
  const failed = plan.steps[failedIndex]!;
  if (failed.status !== 'failed') throw new Error('recovery target must be a failed step');
  const id = String(replacement.id ?? '').trim();
  const title = String(replacement.title ?? '').trim();
  if (!id || !title || plan.steps.some((step) => step.id === id)) throw new Error('replacement requires a unique id and non-empty title');
  const dependencies = [...new Set([...(failed.dependsOn ?? []), ...(replacement.dependsOn ?? [])])];
  if (dependencies.includes(id) || dependencies.some((dep) => !plan.steps.some((step) => step.id === dep && step.status === 'done'))) {
    throw new Error('recovery dependencies must reference completed existing steps and cannot reference the replacement');
  }
  const recovery: PlanStep = {
    id, title: title.slice(0, 500), status: 'pending',
    ...(replacement.files ? { files: cleanStrings(replacement.files) } : {}),
    ...(replacement.checks ? { checks: cleanStrings(replacement.checks) } : {}),
    ...(replacement.risks ? { risks: cleanStrings(replacement.risks) } : {}),
    ...(dependencies.length ? { dependsOn: dependencies } : {}),
  };
  const steps = plan.steps.map((step) => {
    if (step.id === failedStepId) return { ...step };
    if ((step.dependsOn ?? []).includes(failedStepId)) {
      return { ...step, dependsOn: [...new Set((step.dependsOn ?? []).map((dep) => dep === failedStepId ? id : dep))] };
    }
    return { ...step };
  });
  steps.splice(failedIndex + 1, 0, recovery);
  const updated = { ...plan, steps, replanCount: plan.replanCount + 1 };
  const analysis = analyzePlanDependencies(updated);
  if (!analysis.valid) throw new Error('recovery plan has invalid dependencies: ' + analysis.errors.join('; '));
  return updated;
}

export const planTask = createPlan;
export const createTaskPlan = createPlan;
export const updateStep = updatePlanStep;
export const replanTask = replan;
