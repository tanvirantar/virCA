import { VirError } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import { createEvidenceStore } from '@virca/evidence';

export class PromptEngineeringError extends VirError {}

function fail(message: string): never {
  throw new PromptEngineeringError(message, { code: 'PROMPT_ERROR', category: 'validation', retryable: false });
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const k of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[k]);
    }
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item);
    }
  }
  return value;
}

function freezeCopy<T>(value: T): T {
  return deepFreeze(clone(value));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (isPlainObject(value)) {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.task === 'string') return value.task;
    if (typeof value.description === 'string') return value.description;
    return JSON.stringify(value);
  }
  return String(value ?? '');
}

function asModel(value: unknown): { contextWindow: number; maxOutputTokens: number } {
  if (isPlainObject(value)) {
    const cw = Number(value.contextWindow);
    const mo = Number(value.maxOutputTokens);
    if (Number.isFinite(cw) && cw > 0 && Number.isFinite(mo) && mo > 0) {
      return { contextWindow: Math.floor(cw), maxOutputTokens: Math.floor(mo) };
    }
  }
  return { contextWindow: 8192, maxOutputTokens: 1024 };
}

// Deterministic token estimate. Kept as one function so it can be swapped later.
export function estimateTokens(text: string): number {
  const s = String(text ?? '');
  if (s.length === 0) return 0;
  // Simple, deterministic char/4 estimate with a floor of 1 for non-empty text.
  return Math.max(1, Math.ceil(s.length / 4));
}

export interface PromptBudget {
  readonly inputLimit: number;
  readonly reservedOutput: number;
  readonly safetyMargin: number;
  readonly remainingForContext: number;
}

export interface AllocateContextOptions {
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly systemText: string;
  readonly taskText: string;
  readonly safetyMarginRatio?: number;
}

export function allocateContext(options: AllocateContextOptions): PromptBudget {
  const cw = Number(options.contextWindow);
  const mo = Number(options.maxOutputTokens);
  if (!Number.isFinite(cw) || cw <= 0) fail('contextWindow must be a positive number');
  if (!Number.isFinite(mo) || mo <= 0) fail('maxOutputTokens must be a positive number');
  const ratio = options.safetyMarginRatio === undefined ? 0.1 : Number(options.safetyMarginRatio);
  if (!Number.isFinite(ratio) || ratio < 0 || ratio >= 1) fail('safetyMarginRatio must be between 0 and 1');
  const safetyMargin = Math.ceil(cw * ratio);
  const reservedOutput = Math.floor(mo);
  const inputLimit = Math.max(0, Math.floor(cw) - reservedOutput - safetyMargin);
  const systemTokens = estimateTokens(options.systemText);
  const taskTokens = estimateTokens(options.taskText);
  const remainingForContext = inputLimit - systemTokens - taskTokens;
  if (remainingForContext < 0) {
    fail('system and task text do not fit in the token budget');
  }
  return freezeCopy({ inputLimit, reservedOutput, safetyMargin, remainingForContext }) as PromptBudget;
}

export interface ContextItem {
  readonly id: string;
  readonly text: string;
  readonly relevance: number;
  readonly kind?: string;
  readonly recency?: number;
  readonly timestamp?: number;
  readonly order?: number;
}

export interface PromptSections {
  readonly system: string;
  readonly task: string;
  readonly context: string;
  readonly outputFormat: string;
}

export interface BuildPromptResult {
  readonly sections: PromptSections;
  readonly includedContextIds: readonly string[];
  readonly droppedContextIds: readonly string[];
  readonly budget: PromptBudget;
  readonly notes: readonly string[];
}

export interface BuildPromptOptions {
  readonly task: unknown;
  readonly model: unknown;
  readonly contextItems?: readonly ContextItem[];
  readonly template?: string;
  readonly systemText?: string;
  readonly outputFormat?: string;
  readonly store?: RecordStore;
  readonly evidenceStore?: ReturnType<typeof createEvidenceStore>;
  readonly clock?: () => number;
  readonly taskId?: string;
  readonly producedBy?: string;
  readonly variants?: readonly unknown[];
}

function recencyOf(item: ContextItem, index: number): number {
  if (typeof item.recency === 'number') return item.recency;
  if (typeof item.timestamp === 'number') return item.timestamp;
  if (typeof item.order === 'number') return item.order;
  return index;
}

function validateContextItem(item: unknown, index: number): ContextItem {
  if (!isPlainObject(item)) fail(`context item ${index} must be an object`);
  const id = item.id;
  if (typeof id !== 'string' || id.trim().length === 0) fail(`context item ${index} id is required`);
  const text = item.text;
  if (typeof text !== 'string') fail(`context item ${index} text is required`);
  const relevance = Number(item.relevance);
  if (!Number.isFinite(relevance) || relevance < 0 || relevance > 1) fail(`context item ${index} relevance must be between 0 and 1`);
  return {
    id: id.trim(),
    text,
    relevance,
    ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
    ...(typeof item.recency === 'number' ? { recency: item.recency } : {}),
    ...(typeof item.timestamp === 'number' ? { timestamp: item.timestamp } : {}),
    ...(typeof item.order === 'number' ? { order: item.order } : {}),
  };
}

const TEMPLATES: Record<string, string> = Object.freeze({
  default: [
    'Role: {role}',
    'Task: {task}',
    'Constraints: {constraints}',
    'Context: {context}',
    'Output format: {outputFormat}',
  ].join('\n'),
  'structured-output': [
    'Role: {role}',
    'Task: {task}',
    'Constraints: {constraints}',
    'Context: {context}',
    'Output format: {outputFormat}',
    'Return a valid JSON object only.',
  ].join('\n'),
  review: [
    'Role: {role}',
    'Task: {task}',
    'Constraints: {constraints}',
    'Context: {context}',
    'Output format: {outputFormat}',
    'Review the result for correctness and completeness.',
  ].join('\n'),
}) as Record<string, string>;

export const PROMPT_TEMPLATES = Object.freeze({ ...TEMPLATES });

export function renderTemplate(name: string, vars: Record<string, unknown>): string {
  if (typeof name !== 'string' || !(name in TEMPLATES)) fail(`unknown template: ${String(name)}`);
  if (!isPlainObject(vars)) fail('template vars must be an object');
  const template = TEMPLATES[name]!;
  const missing: string[] = [];
  const rendered = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    if (!(key in vars)) {
      missing.push(key);
      return `{${key}}`;
    }
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
  if (missing.length > 0) fail(`missing template placeholder: ${missing.join(', ')}`);
  return rendered;
}

export type PromptFamily = 'openai' | 'anthropic' | 'google' | 'generic';

export interface AdaptedPrompt {
  readonly text: string;
  readonly family: PromptFamily;
  readonly notes: readonly string[];
}

export function adaptPrompt(prompt: unknown, family: PromptFamily): AdaptedPrompt {
  const text = isPlainObject(prompt) ? [
    (prompt as any).sections?.system,
    (prompt as any).sections?.task,
    (prompt as any).sections?.context,
    (prompt as any).sections?.outputFormat,
  ].filter(Boolean).join('\n\n') : asText(prompt);
  const notes: string[] = [];
  let out = text;
  if (family === 'generic') {
    notes.push('no changes for generic family');
  } else if (family === 'openai') {
    if (!/json/i.test(out)) {
      out = out + '\nJSON mode: return valid JSON when a structured response is requested.';
      notes.push('added JSON-mode instruction line');
    } else {
      notes.push('JSON-mode instruction already present');
    }
  } else if (family === 'anthropic') {
    out = out.replace(/^/gm, '');
    notes.push('retained heading style for anthropic');
    if (out.length > 12000) {
      out = out.slice(0, 12000);
      notes.push('truncated instruction text to 12000 characters');
    }
  } else if (family === 'google') {
    if (out.length > 8000) {
      out = out.slice(0, 8000);
      notes.push('truncated instruction text to 8000 characters');
    } else {
      notes.push('instruction length within google cap');
    }
  } else {
    fail(`unknown prompt family: ${String(family)}`);
  }
  return freezeCopy({ text: out, family, notes }) as AdaptedPrompt;
}

export interface VariantOutcomeRecord {
  readonly id: string;
  readonly variantId: string;
  readonly modelId: string;
  readonly taskKind: string;
  readonly passed: boolean;
  readonly notes: readonly string[];
  readonly time: number;
}

const VARIANT_COLLECTION = 'prompt-variant-outcomes';

function getVariantStore(options: any): RecordStore | undefined {
  if (!options) return undefined;
  if (options.store) return options.store as RecordStore;
  if (options.evidenceStore && options.evidenceStore.store) return options.evidenceStore.store as RecordStore;
  return undefined;
}

function getClock(options: any): () => number {
  return typeof options?.clock === 'function' ? options.clock : () => Date.now();
}

export function recordVariantOutcome(input: {
  readonly variantId: string;
  readonly modelId: string;
  readonly taskKind: string;
  readonly passed: boolean;
  readonly notes?: readonly string[];
  readonly store?: RecordStore;
  readonly clock?: () => number;
}, storeArg?: RecordStore): VariantOutcomeRecord {
  const store = input.store ?? storeArg ?? getVariantStore(input);
  if (!store) fail('store is required to record variant outcome');
  if (typeof input.variantId !== 'string' || input.variantId.trim().length === 0) fail('variantId is required');
  if (typeof input.modelId !== 'string' || input.modelId.trim().length === 0) fail('modelId is required');
  if (typeof input.taskKind !== 'string' || input.taskKind.trim().length === 0) fail('taskKind is required');
  const clock = input.clock ?? getClock(input);
  const rec: VariantOutcomeRecord = {
    id: `var_${clock()}_${Math.random().toString(36).slice(2, 8)}`,
    variantId: input.variantId,
    modelId: input.modelId,
    taskKind: input.taskKind,
    passed: Boolean(input.passed),
    notes: Object.freeze([...(input.notes ?? [])]),
    time: clock(),
  };
  store.put(VARIANT_COLLECTION, rec.id, clone(rec), { replace: false });
  return freezeCopy(rec) as VariantOutcomeRecord;
}

export interface VariantComparison {
  readonly a: { readonly passed: number; readonly total: number };
  readonly b: { readonly passed: number; readonly total: number };
  readonly verdict: 'a_better' | 'b_better' | 'tie' | 'insufficient_evidence';
}

const MIN_VARIANT_SAMPLES = 3;

export function compareVariants(variantIdA: string, variantIdB: string, storeArg?: RecordStore, options?: { store?: RecordStore; clock?: () => number }): VariantComparison {
  const store = options?.store ?? storeArg ?? getVariantStore(options);
  if (!store) fail('store is required to compare variants');
  const all = store.list(VARIANT_COLLECTION).map((r) => clone(r) as VariantOutcomeRecord);
  const aOutcomes = all.filter((r) => r.variantId === variantIdA);
  const bOutcomes = all.filter((r) => r.variantId === variantIdB);
  const aPassed = aOutcomes.filter((r) => r.passed).length;
  const bPassed = bOutcomes.filter((r) => r.passed).length;
  if (aOutcomes.length < MIN_VARIANT_SAMPLES || bOutcomes.length < MIN_VARIANT_SAMPLES) {
    return freezeCopy({ a: { passed: aPassed, total: aOutcomes.length }, b: { passed: bPassed, total: bOutcomes.length }, verdict: 'insufficient_evidence' }) as VariantComparison;
  }
  const aRate = aPassed / aOutcomes.length;
  const bRate = bPassed / bOutcomes.length;
  let verdict: VariantComparison['verdict'] = 'tie';
  if (aRate > bRate) verdict = 'a_better';
  else if (bRate > aRate) verdict = 'b_better';
  return freezeCopy({ a: { passed: aPassed, total: aOutcomes.length }, b: { passed: bPassed, total: bOutcomes.length }, verdict }) as VariantComparison;
}

export function buildPrompt(options: BuildPromptOptions): BuildPromptResult {
  const taskText = asText(options.task);
  const model = asModel(options.model);
  const systemText = options.systemText ?? 'You are a helpful assistant.';
  const outputFormat = options.outputFormat ?? 'text';
  const budget = allocateContext({
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
    systemText,
    taskText,
    safetyMarginRatio: 0.1,
  });

  const items = (options.contextItems ?? []).map((it, i) => validateContextItem(it, i));
  // relevance first, then recency, stable ties by id.
  const ordered = items
    .map((item, index) => ({ item, index, recency: recencyOf(item, index) }))
    .sort((a, b) => b.item.relevance - a.item.relevance || b.recency - a.recency || a.item.id.localeCompare(b.item.id));

  const included: ContextItem[] = [];
  const dropped: string[] = [];
  const notes: string[] = [];
  let used = 0;
  const limit = budget.remainingForContext;
  for (const entry of ordered) {
    const tokens = estimateTokens(entry.item.text);
    if (used + tokens <= limit) {
      included.push(entry.item);
      used += tokens;
    } else {
      dropped.push(entry.item.id);
      notes.push(`dropped ${entry.item.id}: lowest relevance did not fit (${tokens} tokens)`);
    }
  }
  // included order by original relevance/recency rule
  included.sort((a, b) => {
    const ai = items.indexOf(a);
    const bi = items.indexOf(b);
    const ar = recencyOf(a, ai >= 0 ? ai : 0);
    const br = recencyOf(b, bi >= 0 ? bi : 0);
    return b.relevance - a.relevance || br - ar || a.id.localeCompare(b.id);
  });

  const contextText = included.map((i) => i.text).join('\n\n');
  const templateName = options.template ?? 'default';
  const system = renderTemplate(templateName, {
    role: 'assistant',
    task: taskText,
    constraints: 'Follow the provided context.',
    context: contextText,
    outputFormat,
  });

  const includedIds = included.map((i) => i.id);
  const result: BuildPromptResult = {
    sections: freezeCopy({ system, task: taskText, context: contextText, outputFormat }) as PromptSections,
    includedContextIds: Object.freeze([...includedIds]) as readonly string[],
    droppedContextIds: Object.freeze([...dropped]) as readonly string[],
    budget,
    notes: Object.freeze([...notes]) as readonly string[],
  };
  const frozen = freezeCopy(result) as BuildPromptResult;

  // Write a check evidence entry when a store is available.
  const store = options.store ?? ((options as any).evidence && (options as any).evidence.store) ?? undefined;
  const evidenceStore = options.evidenceStore ?? (store ? createEvidenceStore({ store, clock: options.clock ?? (() => Date.now()) }) : undefined);
  if (evidenceStore) {
    const taskId = options.taskId ?? `task_${Date.now()}`;
    try {
      evidenceStore.record({
        taskId,
        kind: 'check',
        summary: `prompt built: included ${includedIds.length}, dropped ${dropped.length}`,
        reference: JSON.stringify({ includedContextIds: includedIds, droppedContextIds: dropped, budget }),
        producedBy: options.producedBy ?? 'prompt-context',
      });
    } catch {
      // ignore evidence write failures
    }
  }

  return frozen;
}
