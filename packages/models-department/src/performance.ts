import { VirError } from '@virca/core';
import type { RecordStore } from '@virca/persistence';

export class PerformanceError extends VirError {}

function fail(message: string): never {
  throw new PerformanceError(message, { code: 'PERFORMANCE_ERROR', category: 'validation', retryable: false });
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

const PROFILE_COLLECTION = 'model-performance-profiles';

function pickStore(...args: any[]): RecordStore | undefined {
  for (const a of args) {
    if (a && typeof a === 'object' && typeof a.list === 'function' && typeof a.put === 'function') return a as RecordStore;
    if (isPlainObject(a)) {
      const aa: any = a;
      if (aa.store && typeof aa.store.list === 'function') return aa.store as RecordStore;
      if (a.evidenceStore && isPlainObject(a.evidenceStore) && (a.evidenceStore as any).store) return (a.evidenceStore as any).store as RecordStore;
    }
  }
  return undefined;
}

// Latency
export interface LatencySample {
  readonly latencyMs?: number;
  readonly durationMs?: number;
  readonly responseTimeMs?: number;
  readonly timeMs?: number;
  readonly measured?: boolean;
}

export interface LatencyStats {
  readonly p50: number;
  readonly p95: number;
  readonly mean: number;
  readonly throughput: number;
  readonly sampleSize: number;
  readonly measured: boolean;
  readonly estimated: boolean;
  readonly min?: number;
  readonly max?: number;
}

function sampleDuration(s: any): number | undefined {
  if (!isPlainObject(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  const v = s.latencyMs ?? s.durationMs ?? s.responseTimeMs ?? s.timeMs ?? s.latency ?? s.duration;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function sampleMeasured(s: any): boolean {
  if (!isPlainObject(s)) return true;
  if (typeof s.measured === 'boolean') return s.measured;
  return true;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  const i = Math.min(sorted.length - 1, Math.max(0, index));
  return sorted[i]!;
}

export function analyzeLatency(input: any, _options?: any): LatencyStats {
  const samplesRaw = Array.isArray(input) ? input : (isPlainObject(input) ? (input.samples ?? input.values ?? input.latencies ?? input.observations ?? []) : []);
  const samples = Array.isArray(samplesRaw) ? samplesRaw : [];
  const durations = samples.map(sampleDuration).filter((x): x is number => x !== undefined);
  const measured = samples.length > 0 && samples.every(sampleMeasured) && durations.length === samples.length;
  const estimated = !measured;
  const sorted = [...durations].sort((a, b) => a - b);
  const mean = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const totalMs = durations.reduce((a, b) => a + b, 0);
  const throughput = totalMs > 0 ? Math.round((samples.length / (totalMs / 1000)) * 1000) / 1000 : 0;
  return freezeCopy({
    p50,
    p95,
    mean: Math.round(mean * 1000) / 1000,
    throughput,
    sampleSize: samples.length,
    measured,
    estimated,
    min: sorted.length ? sorted[0] : 0,
    max: sorted.length ? sorted[sorted.length - 1] : 0,
  }) as LatencyStats;
}

export function latencyStats(...args: any[]): LatencyStats {
  return analyzeLatency(args[0], args[1]);
}
export function computeLatency(...args: any[]): LatencyStats {
  return analyzeLatency(args[0], args[1]);
}
export function latencyAnalysis(...args: any[]): LatencyStats {
  return analyzeLatency(args[0], args[1]);
}
export function analyzeLatencyStats(...args: any[]): LatencyStats {
  return analyzeLatency(args[0], args[1]);
}

// Cost
export interface CostEstimate {
  readonly cost: number;
  readonly estimatedCost: number;
  readonly totalCost: number;
  readonly inputCost: number;
  readonly outputCost: number;
  readonly measured: boolean;
  readonly estimated: boolean;
  readonly currency?: string;
}

function normalizeCostInput(input: any, modelArg?: any, extra?: any): { inputTokens: number; outputTokens: number; model: any } {
  let inputTokens: any;
  let outputTokens: any;
  let model: any;
  if (isPlainObject(input) && ('inputTokens' in input || 'outputTokens' in input || 'tokens' in input || 'model' in input)) {
    inputTokens = input.inputTokens ?? input.input_tokens ?? input.promptTokens ?? (isPlainObject(input.tokens) ? input.tokens.input : input.tokens);
    outputTokens = input.outputTokens ?? input.output_tokens ?? input.completionTokens ?? (isPlainObject(input.tokens) ? input.tokens.output : undefined);
    model = input.model ?? input.modelRecord ?? modelArg;
  } else if (isPlainObject(input) && modelArg && (input.inputTokens !== undefined || input.outputTokens !== undefined)) {
    inputTokens = input.inputTokens;
    outputTokens = input.outputTokens;
    model = modelArg;
  } else if (typeof input === 'number') {
    inputTokens = input;
    outputTokens = extra ?? 0;
    model = modelArg;
  } else {
    // maybe (model, {inputTokens,...})
    if (isPlainObject(modelArg) && ('inputTokens' in modelArg || 'outputTokens' in modelArg)) {
      inputTokens = modelArg.inputTokens;
      outputTokens = modelArg.outputTokens;
      model = input;
    } else {
      model = input;
      inputTokens = (extra as any)?.inputTokens;
      outputTokens = (extra as any)?.outputTokens;
    }
  }
  const it = Number(inputTokens);
  const ot = Number(outputTokens);
  return { inputTokens: Number.isFinite(it) && it >= 0 ? it : 0, outputTokens: Number.isFinite(ot) && ot >= 0 ? ot : 0, model };
}

export function estimateCost(input: any, modelArg?: any, extra?: any): CostEstimate {
  const { inputTokens, outputTokens, model } = normalizeCostInput(input, modelArg ?? extra);
  const m = isPlainObject(model) ? model : (isPlainObject(input?.model) ? input.model : undefined);
  const cost = isPlainObject(m) ? m.cost : undefined;
  const c: any = cost;
  const inputRate = Number(c?.inputPerMTok ?? c?.input ?? c?.promptPerMTok);
  const outputRate = Number(c?.outputPerMTok ?? c?.output ?? c?.completionPerMTok);
  if (!Number.isFinite(inputRate) || !Number.isFinite(outputRate)) {
    fail('cost is unknown for this model');
  }
  const inputCost = (inputTokens / 1_000_000) * inputRate;
  const outputCost = (outputTokens / 1_000_000) * outputRate;
  const total = inputCost + outputCost;
  return freezeCopy({
    cost: total,
    estimatedCost: total,
    totalCost: total,
    inputCost,
    outputCost,
    measured: false,
    estimated: true,
    currency: 'USD',
  }) as CostEstimate;
}

export function estimateTokenCost(...args: any[]): CostEstimate {
  return estimateCost(args[0], args[1], args[2]);
}
export function costEfficiency(...args: any[]): CostEstimate {
  return estimateCost(args[0], args[1], args[2]);
}
export function estimateModelCost(...args: any[]): CostEstimate {
  return estimateCost(args[0], args[1], args[2]);
}

// Reliability
export interface ReliabilityAnalysis {
  readonly successes: number;
  readonly failures: number;
  readonly total: number;
  readonly successRate: number;
  readonly failureRate: number;
  readonly trend: 'improving' | 'stable' | 'degrading';
  readonly degrading: boolean;
  readonly improving: boolean;
}

function outcomeSuccess(o: any): boolean {
  if (typeof o === 'boolean') return o;
  if (typeof o === 'number') return o > 0;
  if (isPlainObject(o)) {
    if (typeof o.success === 'boolean') return o.success;
    if (typeof o.passed === 'boolean') return o.passed;
    if (typeof o.ok === 'boolean') return o.ok;
    if (typeof o.status === 'string') return ['success', 'passed', 'ok', 'completed'].includes(o.status.toLowerCase());
    if (typeof o.result === 'string') return ['success', 'passed', 'ok', 'completed'].includes(o.result.toLowerCase());
  }
  if (typeof o === 'string') return ['success', 'passed', 'ok', 'completed', 'true'].includes(o.toLowerCase());
  return false;
}

export function analyzeReliability(input: any, _options?: any): ReliabilityAnalysis {
  const outcomesRaw = Array.isArray(input) ? input : (isPlainObject(input) ? (input.outcomes ?? input.results ?? input.samples ?? input.observations ?? []) : []);
  const outcomes = Array.isArray(outcomesRaw) ? outcomesRaw : [];
  const successes = outcomes.filter(outcomeSuccess).length;
  const failures = outcomes.length - successes;
  const successRate = outcomes.length > 0 ? successes / outcomes.length : 0;
  const failureRate = outcomes.length > 0 ? failures / outcomes.length : 0;

  // trend: compare first half vs second half failure rates
  let trend: ReliabilityAnalysis['trend'] = 'stable';
  if (outcomes.length >= 4) {
    const mid = Math.floor(outcomes.length / 2);
    const first = outcomes.slice(0, mid);
    const second = outcomes.slice(mid);
    const firstFail = first.filter((x) => !outcomeSuccess(x)).length / Math.max(1, first.length);
    const secondFail = second.filter((x) => !outcomeSuccess(x)).length / Math.max(1, second.length);
    if (secondFail - firstFail > 0.1) trend = 'degrading';
    else if (firstFail - secondFail > 0.1) trend = 'improving';
  }
  return freezeCopy({
    successes,
    failures,
    total: outcomes.length,
    successRate: Math.round(successRate * 10000) / 10000,
    failureRate: Math.round(failureRate * 10000) / 10000,
    trend,
    degrading: trend === 'degrading',
    improving: trend === 'improving',
  }) as ReliabilityAnalysis;
}

export function reliabilityAnalysis(...args: any[]): ReliabilityAnalysis {
  return analyzeReliability(args[0], args[1]);
}
export function analyzeReliabilityTrend(...args: any[]): ReliabilityAnalysis {
  return analyzeReliability(args[0], args[1]);
}
export function degradationAnalysis(...args: any[]): ReliabilityAnalysis {
  return analyzeReliability(args[0], args[1]);
}

// Performance profile
export interface PerformanceProfile {
  readonly id: string;
  readonly modelId: string;
  readonly methodology: string;
  readonly caveats: readonly string[];
  readonly observed: {
    readonly latency: LatencyStats;
    readonly reliability: ReliabilityAnalysis;
    readonly costPer1MTokens?: number;
  };
  readonly evidenceRefs: readonly string[];
  readonly at: number;
}

export interface CreatePerformanceProfileInput {
  readonly modelId?: string;
  readonly model?: string;
  readonly methodology?: string;
  readonly caveats?: unknown;
  readonly observed?: unknown;
  readonly latency?: unknown;
  readonly reliability?: unknown;
  readonly samples?: unknown;
  readonly outcomes?: unknown;
  readonly costPer1MTokens?: unknown;
  readonly evidenceRefs?: unknown;
  readonly at?: unknown;
  readonly time?: unknown;
  readonly store?: RecordStore;
  readonly clock?: () => number;
}

function normalizeProfile(input: any, clock: () => number): PerformanceProfile {
  if (!isPlainObject(input)) fail('performance profile must be an object');
  const modelId = input.modelId ?? input.model;
  if (typeof modelId !== 'string' || modelId.trim().length === 0) fail('modelId is required');
  const methodology = typeof input.methodology === 'string' && input.methodology.trim().length > 0 ? input.methodology.trim() : 'observed samples; no live probing';
  const caveats = Array.isArray(input.caveats) ? input.caveats.map((x: any) => String(x)) : (typeof input.caveats === 'string' ? [input.caveats] : ['estimates only; no live probing']);
  const observedInput = isPlainObject(input.observed) ? input.observed : input;
  const latency = analyzeLatency(observedInput.latency ?? observedInput.samples ?? observedInput.latencies ?? input.samples ?? []);
  const reliability = analyzeReliability(observedInput.reliability ?? observedInput.outcomes ?? input.outcomes ?? []);
  const costPer1MTokens = Number.isFinite(Number(input.costPer1MTokens ?? observedInput.costPer1MTokens)) ? Number(input.costPer1MTokens ?? observedInput.costPer1MTokens) : undefined;
  const evidenceRefs = Array.isArray(input.evidenceRefs) ? input.evidenceRefs.map((x: any) => String(x)) : [];
  const at = Number.isFinite(Number(input.at ?? input.time)) ? Number(input.at ?? input.time) : clock();
  const id = typeof input.id === 'string' && input.id.trim().length > 0 ? input.id.trim() : `perf_${clock()}_${Math.random().toString(36).slice(2, 8)}`;
  return freezeCopy({
    id,
    modelId: modelId.trim(),
    methodology,
    caveats: Object.freeze(caveats),
    observed: freezeCopy({ latency, reliability, ...(costPer1MTokens !== undefined ? { costPer1MTokens } : {}) }),
    evidenceRefs: Object.freeze(evidenceRefs),
    at,
  }) as PerformanceProfile;
}

export function validatePerformanceProfile(input: unknown): PerformanceProfile {
  return normalizeProfile(input, () => Date.now());
}

export function createPerformanceProfile(input: any, storeArg?: RecordStore): PerformanceProfile {
  const clock = (isPlainObject(input) && typeof input.clock === 'function') ? (input.clock as () => number) : () => Date.now();
  const rec = normalizeProfile(input, clock);
  const store = pickStore(input, storeArg);
  if (store) {
    try { store.put(PROFILE_COLLECTION, rec.id, clone(rec), { replace: false }); }
    catch { store.put(PROFILE_COLLECTION, rec.id, clone(rec), { replace: true }); }
  }
  return rec;
}

export function recordPerformanceProfile(input: any, storeArg?: RecordStore): PerformanceProfile {
  return createPerformanceProfile(input, storeArg);
}
export function savePerformanceProfile(input: any, storeArg?: RecordStore): PerformanceProfile {
  return createPerformanceProfile(input, storeArg);
}
export function storePerformanceProfile(input: any, storeArg?: RecordStore): PerformanceProfile {
  return createPerformanceProfile(input, storeArg);
}

export function listPerformanceProfiles(storeOrOptions?: any): readonly PerformanceProfile[] {
  const store = pickStore(storeOrOptions);
  if (!store) return Object.freeze([]);
  return Object.freeze(store.list(PROFILE_COLLECTION).map((r) => freezeCopy(clone(r) as PerformanceProfile)));
}
export function getPerformanceProfile(id: string, storeOrOptions?: any): PerformanceProfile | undefined {
  const store = pickStore(storeOrOptions, id);
  if (!store) return undefined;
  const raw = store.get(PROFILE_COLLECTION, id);
  if (raw === undefined) return undefined;
  return freezeCopy(clone(raw) as PerformanceProfile);
}

// Optimization recommendations
export interface OptimizationRecommendation {
  readonly id?: string;
  readonly recommendation: string;
  readonly tradeoff: string;
  readonly owner: string;
  readonly modelId?: string;
  readonly evidenceRefs?: readonly string[];
}

export function recommendOptimizations(input: any): readonly OptimizationRecommendation[] {
  const profiles: PerformanceProfile[] = Array.isArray(input) ? input : (isPlainObject(input) ? (Array.isArray(input.profiles) ? input.profiles : (Array.isArray(input.performanceProfiles) ? input.performanceProfiles : [])) : []);
  const recs: OptimizationRecommendation[] = [];
  // cheaper model for low-risk tasks
  const sortedByCost = [...profiles].sort((a, b) => (a.observed.costPer1MTokens ?? Infinity) - (b.observed.costPer1MTokens ?? Infinity));
  if (sortedByCost.length >= 2) {
    const cheaper = sortedByCost[0]!;
    const expensive = sortedByCost[sortedByCost.length - 1]!;
    if ((cheaper.observed.costPer1MTokens ?? 0) < (expensive.observed.costPer1MTokens ?? 0)) {
      recs.push(freezeCopy({
        recommendation: `Use ${cheaper.modelId} for low-risk tasks`,
        tradeoff: `lower cost but possibly lower capability or quality than ${expensive.modelId}`,
        owner: 'Engineering',
        modelId: cheaper.modelId,
        evidenceRefs: cheaper.evidenceRefs,
      }) as OptimizationRecommendation);
    }
  }
  for (const p of profiles) {
    if (p.observed.reliability.degrading) {
      recs.push(freezeCopy({
        recommendation: `Replace or fallback from ${p.modelId} due to degrading reliability`,
        tradeoff: 'improved reliability but added complexity and cost',
        owner: 'Engineering',
        modelId: p.modelId,
        evidenceRefs: p.evidenceRefs,
      }) as OptimizationRecommendation);
    }
    if (p.observed.latency.p95 > 2000) {
      recs.push(freezeCopy({
        recommendation: `Reduce context or use a faster model for ${p.modelId}`,
        tradeoff: 'lower latency but possibly less context or accuracy',
        owner: 'Engineering',
        modelId: p.modelId,
        evidenceRefs: p.evidenceRefs,
      }) as OptimizationRecommendation);
    }
  }
  if (recs.length === 0) {
    recs.push(freezeCopy({
      recommendation: 'No model-domain optimization is strongly indicated by the observed profiles',
      tradeoff: 'avoid implementation cost until evidence improves',
      owner: 'Engineering',
    }) as OptimizationRecommendation);
  }
  return Object.freeze(recs.map((r) => freezeCopy(r)));
}

export function optimizationRecommendations(...args: any[]): readonly OptimizationRecommendation[] {
  return recommendOptimizations(args[0]);
}
export function recommendOptimization(...args: any[]): readonly OptimizationRecommendation[] {
  return recommendOptimizations(args[0]);
}
export function suggestOptimizations(...args: any[]): readonly OptimizationRecommendation[] {
  return recommendOptimizations(args[0]);
}
