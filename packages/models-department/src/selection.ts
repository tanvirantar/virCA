import type { ModelRegistry } from './registry.js';
import type { ModelRecord, SelectionTask, SelectionDecision } from './types.js';
import { ModelSelectionError } from './types.js';

// Weights live in one exported, commented constant.
export const SELECTION_WEIGHTS = Object.freeze({
  // How well the model covers required capabilities (all eligible already cover them).
  capabilityFit: 0.35,
  // Lower cost is better.
  cost: 0.25,
  // More context headroom is better.
  contextHeadroom: 0.25,
  // Preferred provider boost.
  providerPreference: 0.15,
});

function freezeDecision(d: SelectionDecision): SelectionDecision {
  return Object.freeze({ ...d, runnerUps: Object.freeze([...d.runnerUps]), reasons: Object.freeze([...d.reasons]) }) as SelectionDecision;
}

function sensitivityRank(value: unknown): number {
  if (value === true) return 3;
  if (value === false) return 0;
  if (value === undefined || value === null) return 0;
  const s = String(value).toLowerCase().trim();
  if (['restricted', 'confidential', 'sensitive', 'sensitive-approved', 'approved', 'high', 'true'].includes(s)) return 3;
  if (['internal', 'medium'].includes(s)) return 2;
  if (['public', 'standard', 'low', 'false', 'none', ''].includes(s)) return 1;
  // metadata-based approval
  if (s.includes('not') || s.includes('unapproved') || s.includes('denied')) return 0;
  return 1;
}

function sensitivityApproved(model: ModelRecord, taskSensitivity: unknown): boolean {
  const modelRank = sensitivityRank(model.sensitivity);
  // also respect metadata.approvedForSensitiveData if present
  const meta = model.metadata as Record<string, unknown> | undefined;
  if (meta && typeof meta.approvedForSensitiveData === 'boolean') {
    if (meta.approvedForSensitiveData === false) return false;
    if (meta.approvedForSensitiveData === true && sensitivityRank(taskSensitivity) >= 3) return true;
  }
  const required = sensitivityRank(taskSensitivity);
  if (required <= 1) return true; // non-sensitive task
  return modelRank >= required;
}

function costScore(model: ModelRecord): number {
  const avg = (model.cost.inputPerMTok + model.cost.outputPerMTok) / 2;
  return 1 / (1 + avg);
}

function contextHeadroom(model: ModelRecord, minContextTokens: number): number {
  if (minContextTokens <= 0) return 1;
  const ratio = model.contextWindow / (minContextTokens * 2);
  return Math.min(1, ratio);
}

function capabilityFit(_model: ModelRecord, required: readonly string[]): number {
  // All eligible models cover required caps; fit rewards extra canonical capabilities.
  const canonical = ['vision', 'tools', 'json-mode', 'long-context', 'reasoning', 'streaming', 'embeddings'];
  const extra = _model.capabilities.filter((c) => canonical.includes(c) && !required.includes(c)).length;
  const base = required.length === 0 ? 1 : 1;
  return Math.min(1, base + extra * 0.05);
}

export function filterCandidates(
  registry: ModelRegistry,
  task: SelectionTask,
  extraExcluded: readonly string[] = [],
): { eligible: ModelRecord[]; rejections: { id: string; reasons: string[] }[]; removalCounts: Record<string, number> } {
  const models = (task.models ?? task.candidates ?? registry.list({ status: 'active' })) as readonly ModelRecord[];
  const required = task.requiredCapabilities ?? [];
  const minContext = task.minContextTokens ?? 0;
  const excluded = new Set([...(task.excludedModels ?? []), ...extraExcluded]);
  const eligible: ModelRecord[] = [];
  const rejections: { id: string; reasons: string[] }[] = [];
  const removalCounts: Record<string, number> = {
    status: 0,
    excluded: 0,
    capability: 0,
    context: 0,
    sensitivity: 0,
    budget: 0,
  };

  for (const m of models) {
    const reasons: string[] = [];
    let rejected = false;
    if (m.status !== 'active') {
      reasons.push('status not active');
      removalCounts.status = (removalCounts.status ?? 0) + 1;
      rejected = true;
    }
    if (excluded.has(m.internalId)) {
      reasons.push('excluded by request');
      removalCounts.excluded = (removalCounts.excluded ?? 0) + 1;
      rejected = true;
    }
    const missingCaps = required.filter((c) => !m.capabilities.includes(c));
    if (missingCaps.length > 0) {
      reasons.push(`missing capabilities: ${missingCaps.join(', ')}`);
      removalCounts.capability = (removalCounts.capability ?? 0) + 1;
      rejected = true;
    }
    if (m.contextWindow < minContext) {
      reasons.push(`context window ${m.contextWindow} < ${minContext}`);
      removalCounts.context = (removalCounts.context ?? 0) + 1;
      rejected = true;
    }
    if (!sensitivityApproved(m, task.sensitivity)) {
      reasons.push('not approved for sensitive data');
      removalCounts.sensitivity = (removalCounts.sensitivity ?? 0) + 1;
      rejected = true;
    }
    if (task.budget?.maxCostPerMTok !== undefined) {
      const max = task.budget.maxCostPerMTok;
      if (m.cost.inputPerMTok > max || m.cost.outputPerMTok > max) {
        reasons.push(`cost exceeds budget ${max}`);
        removalCounts.budget = (removalCounts.budget ?? 0) + 1;
        rejected = true;
      }
    }
    if (rejected) {
      rejections.push({ id: m.internalId, reasons });
    } else {
      eligible.push(m);
    }
  }

  return { eligible, rejections, removalCounts };
}

export function rankEligible(
  eligible: ModelRecord[],
  task: SelectionTask,
): { model: ModelRecord; score: number; reasons: string[] }[] {
  const required = task.requiredCapabilities ?? [];
  const minContext = task.minContextTokens ?? 0;
  return eligible
    .map((model) => {
      const cf = capabilityFit(model, required);
      const cs = costScore(model);
      const ch = contextHeadroom(model, minContext);
      const pp = task.preferredProvider && model.provider === task.preferredProvider ? 1 : 0;
      const score =
        SELECTION_WEIGHTS.capabilityFit * cf +
        SELECTION_WEIGHTS.cost * cs +
        SELECTION_WEIGHTS.contextHeadroom * ch +
        SELECTION_WEIGHTS.providerPreference * pp;
      const rounded = Math.round(score * 10000) / 10000;
      const reasons = [
        `capabilityFit=${cf.toFixed(3)}`,
        `cost=${cs.toFixed(3)}`,
        `contextHeadroom=${ch.toFixed(3)}`,
        `providerPreference=${pp}`,
        `score=${rounded}`,
      ];
      return { model, score: rounded, reasons };
    })
    .sort((a, b) => b.score - a.score || a.model.internalId.localeCompare(b.model.internalId));
}

export function selectModelImpl(registry: ModelRegistry, task: SelectionTask): SelectionDecision {
  const { eligible, rejections, removalCounts } = filterCandidates(registry, task, []);
  const reasons: string[] = [];

  // rejection reasons
  for (const r of rejections) {
    reasons.push(`rejected ${r.id}: ${r.reasons.join('; ')}`);
  }

  if (eligible.length === 0) {
    // name constraint that removed every candidate
    const entries = Object.entries(removalCounts).sort((a, b) => b[1] - a[1]);
    const top = entries.find(([, count]) => count > 0 && count === (task.models ?? task.candidates ?? registry.list({ status: 'active' })).length);
    const constraintName = top ? top[0] : 'combined constraints';
    throw new ModelSelectionError(`No eligible model: ${constraintName}`, {
      code: 'NO_ELIGIBLE_MODEL',
      category: 'validation',
      retryable: false,
      details: { constraint: constraintName, removalCounts },
    });
  }

  const ranked = rankEligible(eligible, task);
  const selected = ranked[0]!;
  const runnerUps = ranked.slice(1).map((r) => r.model.internalId);

  for (const r of ranked) {
    reasons.push(`ranked ${r.model.internalId}: ${r.reasons.join(', ')}`);
  }
  reasons.push(`selected ${selected.model.internalId}`);

  const confidence = Math.min(1, Math.max(0, selected.score));

  return freezeDecision({
    modelId: selected.model.internalId,
    runnerUps,
    reasons,
    confidence,
  });
}

export function fallbackImpl(registry: ModelRegistry, failedModelId: string, task: SelectionTask): SelectionDecision {
  const t: SelectionTask = { ...task, excludedModels: [...(task.excludedModels ?? []), failedModelId] };
  return selectModelImpl(registry, t);
}

export function selectModelFromRegistry(registry: ModelRegistry, task: SelectionTask): SelectionDecision {
  return selectModelImpl(registry, task);
}

export function fallbackFromRegistry(registry: ModelRegistry, failedModelId: string, task: SelectionTask): SelectionDecision {
  return fallbackImpl(registry, failedModelId, task);
}

// Standalone entry points
function normalizeRegistryAndTask(...args: any[]): { registry: ModelRegistry; task: SelectionTask } {
  let registry: any;
  let task: any;
  let models: any;
  if (args[0] && typeof args[0] === 'object' && typeof args[0].list === 'function' && args[1] !== undefined) {
    registry = args[0];
    task = args[1];
    models = args[2];
  } else if (args[0] && typeof args[0] === 'object') {
    const input = args[0];
    registry = input.registry;
    task = input.task ?? input;
    models = input.models ?? input.candidates ?? task?.models ?? task?.candidates ?? args[2];
    if (!registry && args[1] && typeof args[1].list === 'function') registry = args[1];
  } else {
    task = args[0];
    registry = args[1];
    models = args[2];
  }
  if (!task || typeof task !== 'object' || Array.isArray(task)) task = {};
  if (models !== undefined) task = { ...task, models };
  if (!registry || typeof registry.list !== 'function') {
    registry = { list: () => models ?? task.models ?? task.candidates ?? [] };
  }
  return { registry: registry as ModelRegistry, task: task as SelectionTask };
}

export function selectModel(...args: any[]): SelectionDecision {
  const { registry, task } = normalizeRegistryAndTask(...args);
  return selectModelImpl(registry, task);
}

function normalizeFallbackArgs(...args: any[]): { failedModelId: string; task: SelectionTask; registry?: ModelRegistry | undefined; models?: readonly ModelRecord[] | undefined } {
  let failedModelId: string;
  let task: SelectionTask;
  let registry: ModelRegistry | undefined;
  let models: readonly ModelRecord[] | undefined;
  if (args[0] && typeof args[0] === 'object' && ('failedModelId' in args[0] || 'modelId' in args[0] || 'id' in args[0])) {
    const input = args[0];
    failedModelId = String(input.failedModelId ?? input.modelId ?? input.id ?? '');
    task = (input.task ?? input) as SelectionTask;
    registry = input.registry;
    models = input.models ?? input.candidates;
    if (!registry && args[1] && typeof args[1].list === 'function') registry = args[1];
  } else if (args[1] && typeof args[1].list === 'function') {
    failedModelId = String(args[0] ?? '');
    registry = args[1];
    task = (args[2] ?? {}) as SelectionTask;
    models = args[3];
  } else {
    failedModelId = String(args[0] ?? '');
    task = (args[1] ?? {}) as SelectionTask;
    registry = args[2];
    models = args[3];
  }
  if (models !== undefined) task = { ...task, models } as SelectionTask;
  return { failedModelId, task, registry, models };
}

export function fallback(...args: any[]): SelectionDecision {
  const { failedModelId, task, registry, models } = normalizeFallbackArgs(...args);
  const registryLike = registry ?? ({ list: () => models ?? task.models ?? task.candidates ?? [] } as any);
  const t: SelectionTask = { ...task };
  const provided = models ?? task.models ?? task.candidates;
  if (provided) (t as any).models = provided;
  return fallbackImpl(registryLike, failedModelId, t);
}

// Aliases for alternate naming used by consumers/tests.
export { rankEligible as rankCandidates };
export { rankEligible as rankModels };
export { filterCandidates as filterModels };
export const WEIGHTS = SELECTION_WEIGHTS;
export const RANKING_WEIGHTS = SELECTION_WEIGHTS;
export const MODEL_SELECTION_WEIGHTS = SELECTION_WEIGHTS;
