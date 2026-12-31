import { VirError } from '@virca/core';
import type { RecordStore } from '@virca/persistence';

export class EvaluationError extends VirError {}

function fail(message: string): never {
  throw new EvaluationError(message, { code: 'EVALUATION_ERROR', category: 'validation', retryable: false });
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

const EVAL_COLLECTION = 'model-evaluations';
const TEST_CASE_COLLECTION = 'model-test-cases';

export interface RubricDimension {
  readonly name: string;
  readonly key: string;
  readonly guidance: string;
  readonly weight: number;
}

export interface EvaluationRubric {
  readonly name: string;
  readonly dimensions: readonly RubricDimension[];
}

const DIMENSIONS: RubricDimension[] = [
  { name: 'correctness', key: 'correctness', guidance: 'Is the output factually and logically correct?', weight: 0.3 },
  { name: 'completeness', key: 'completeness', guidance: 'Does the output cover all required parts?', weight: 0.2 },
  { name: 'relevance', key: 'relevance', guidance: 'Is the output relevant to the task and context?', weight: 0.2 },
  { name: 'instruction-following', key: 'instructionFollowing', guidance: 'Did the model follow the instructions and constraints?', weight: 0.15 },
  { name: 'format validity', key: 'formatValidity', guidance: 'Is the output in the required format and valid?', weight: 0.15 },
];

export const EVALUATION_RUBRIC: EvaluationRubric = freezeCopy({ name: 'default', dimensions: DIMENSIONS }) as EvaluationRubric;
export const DEFAULT_EVALUATION_RUBRIC = EVALUATION_RUBRIC;
export const MODEL_EVALUATION_RUBRIC = EVALUATION_RUBRIC;
export const RUBRIC = EVALUATION_RUBRIC;
export const EVALUATION_DIMENSIONS = Object.freeze(DIMENSIONS.map((d) => freezeCopy(d)));

const DIMENSION_ALIASES: Record<string, string> = {
  correctness: 'correctness',
  completeness: 'completeness',
  relevance: 'relevance',
  'instruction-following': 'instruction-following',
  instructionFollowing: 'instruction-following',
  'instruction_following': 'instruction-following',
  'format validity': 'format validity',
  formatValidity: 'format validity',
  'format_validity': 'format validity',
  format: 'format validity',
};

function normalizeDimensionName(name: unknown): string {
  const s = String(name ?? '').trim();
  return DIMENSION_ALIASES[s] ?? s;
}

function rubricByName(rubric?: EvaluationRubric): EvaluationRubric {
  return rubric ?? EVALUATION_RUBRIC;
}

function validateRubric(rubric: EvaluationRubric): void {
  if (!isPlainObject(rubric)) fail('rubric must be an object');
  if (typeof rubric.name !== 'string' || rubric.name.trim().length === 0) fail('rubric name is required');
  if (!Array.isArray(rubric.dimensions) || rubric.dimensions.length === 0) fail('rubric dimensions are required');
  let total = 0;
  for (const d of rubric.dimensions) {
    if (!isPlainObject(d)) fail('rubric dimension must be an object');
    if (typeof d.name !== 'string' || d.name.trim().length === 0) fail('dimension name is required');
    if (typeof d.guidance !== 'string') fail('dimension guidance is required');
    const w = Number(d.weight);
    if (!Number.isFinite(w) || w < 0) fail('dimension weight must be a non-negative number');
    total += w;
  }
  if (Math.abs(total - 1) > 1e-6) fail('rubric weights must sum to 1');
}

export function getEvaluationRubric(input?: unknown): EvaluationRubric {
  if (isPlainObject(input) && (input as any).dimensions) return freezeCopy(input) as unknown as EvaluationRubric;
  return EVALUATION_RUBRIC;
}

export function validateEvaluationRubric(rubric: unknown): void {
  validateRubric(rubric as EvaluationRubric);
}

export interface TestCaseRecord {
  readonly id: string;
  readonly input: unknown;
  readonly expectedCriteria: readonly string[];
  readonly requiredCapabilities: readonly string[];
  readonly tags: readonly string[];
  readonly seed: number;
}

export interface CreateTestCaseInput {
  readonly id?: string;
  readonly input: unknown;
  readonly expectedCriteria?: unknown;
  readonly requiredCapabilities?: unknown;
  readonly tags?: unknown;
  readonly seed?: unknown;
  readonly store?: RecordStore;
  readonly clock?: () => number;
}

function normalizeTestCase(input: any, clock: () => number): TestCaseRecord {
  if (!isPlainObject(input)) fail('test case must be an object');
  const id = typeof input.id === 'string' && input.id.trim().length > 0 ? input.id.trim() : `tc_${clock()}_${Math.random().toString(36).slice(2, 8)}`;
  const expectedCriteria = Array.isArray(input.expectedCriteria)
    ? input.expectedCriteria.map((x: any) => String(x))
    : (typeof input.expectedCriteria === 'string' && input.expectedCriteria.trim().length > 0 ? [input.expectedCriteria] : []);
  const requiredCapabilities = Array.isArray(input.requiredCapabilities) ? input.requiredCapabilities.map((x: any) => String(x)) : [];
  const tags = Array.isArray(input.tags) ? input.tags.map((x: any) => String(x)) : [];
  const seedRaw = input.seed;
  const seed = Number.isFinite(Number(seedRaw)) ? Number(seedRaw) : 0;
  return freezeCopy({ id, input: clone(input.input), expectedCriteria: Object.freeze(expectedCriteria), requiredCapabilities: Object.freeze(requiredCapabilities), tags: Object.freeze(tags), seed }) as TestCaseRecord;
}

export function validateTestCase(input: unknown): TestCaseRecord {
  const rec = normalizeTestCase(input, () => Date.now());
  if (typeof rec.id !== 'string' || rec.id.trim().length === 0) fail('test case id is required');
  return rec;
}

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

export function createTestCase(input: any, storeArg?: RecordStore): TestCaseRecord {
  const clock = (isPlainObject(input) && typeof input.clock === 'function') ? (input.clock as () => number) : () => Date.now();
  const rec = normalizeTestCase(input, clock);
  const store = pickStore(input, storeArg);
  if (store) {
    try { store.put(TEST_CASE_COLLECTION, rec.id, clone(rec), { replace: false }); }
    catch { store.put(TEST_CASE_COLLECTION, rec.id, clone(rec), { replace: true }); }
  }
  return rec;
}

export function recordTestCase(input: any, storeArg?: RecordStore): TestCaseRecord {
  return createTestCase(input, storeArg);
}
export function saveTestCase(input: any, storeArg?: RecordStore): TestCaseRecord {
  return createTestCase(input, storeArg);
}
export function storeTestCase(input: any, storeArg?: RecordStore): TestCaseRecord {
  return createTestCase(input, storeArg);
}

export interface EvaluationScoreMap {
  readonly [dimension: string]: number;
}

export interface EvaluationRecord {
  readonly id: string;
  readonly modelId: string;
  readonly testCaseId: string;
  readonly scores: Readonly<Record<string, number>>;
  readonly overall: number;
  readonly verdict: string;
  readonly evaluator: string;
  readonly at: number;
  readonly evidenceRefs: readonly string[];
}

export interface CreateEvaluationInput {
  readonly modelId?: string;
  readonly testCaseId?: string;
  readonly scores?: unknown;
  readonly dimensionScores?: unknown;
  readonly dimensions?: unknown;
  readonly verdict?: unknown;
  readonly evaluator?: unknown;
  readonly at?: unknown;
  readonly time?: unknown;
  readonly evidenceRefs?: unknown;
  readonly rubric?: EvaluationRubric;
  readonly store?: RecordStore;
  readonly clock?: () => number;
}

function normalizeScores(input: any, rubric: EvaluationRubric): Record<string, number> {
  const raw = input?.scores ?? input?.dimensionScores ?? input?.dimensions ?? {};
  const out: Record<string, number> = {};
  if (isPlainObject(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const dim = normalizeDimensionName(k);
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1) fail(`score for ${k} must be a number 0..1`);
      out[dim] = n;
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!isPlainObject(item)) fail('score entry must be an object');
      const name = item.name ?? item.dimension ?? item.key ?? item.id;
      const val = item.score ?? item.value ?? item.result;
      const dim = normalizeDimensionName(name);
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 1) fail(`score for ${String(name)} must be a number 0..1`);
      out[dim] = n;
    }
  } else {
    fail('scores must be an object or array');
  }
  for (const d of rubric.dimensions) {
    if (!(d.name in out)) fail(`missing score for dimension ${d.name}`);
  }
  return out;
}

function computeOverall(scores: Record<string, number>, rubric: EvaluationRubric): number {
  let total = 0;
  for (const d of rubric.dimensions) {
    total += (scores[d.name] ?? 0) * d.weight;
  }
  return Math.round(total * 10000) / 10000;
}

function normalizeEvaluation(input: any, clock: () => number): EvaluationRecord {
  if (!isPlainObject(input)) fail('evaluation must be an object');
  const modelId = input.modelId ?? input.model;
  if (typeof modelId !== 'string' || modelId.trim().length === 0) fail('modelId is required');
  const testCaseId = input.testCaseId ?? input.testId ?? input.caseId;
  if (typeof testCaseId !== 'string' || testCaseId.trim().length === 0) fail('testCaseId is required');
  const rubric = rubricByName(input.rubric as EvaluationRubric | undefined);
  validateRubric(rubric);
  const scores = normalizeScores(input, rubric);
  const overallRaw = input.overall ?? input.overallScore;
  const overall = overallRaw === undefined ? computeOverall(scores, rubric) : Number(overallRaw);
  if (!Number.isFinite(overall)) fail('overall must be a number');
  const verdict = typeof input.verdict === 'string' && input.verdict.trim().length > 0 ? input.verdict.trim() : (overall >= 0.7 ? 'pass' : 'fail');
  const evaluator = typeof input.evaluator === 'string' && input.evaluator.trim().length > 0 ? input.evaluator.trim() : 'models-department';
  const atRaw = input.at ?? input.time ?? input.timestamp ?? input.now;
  const at = Number.isFinite(Number(atRaw)) ? Number(atRaw) : clock();
  const evidenceRefs = Array.isArray(input.evidenceRefs) ? input.evidenceRefs.map((x: any) => String(x)) : [];
  const id = typeof input.id === 'string' && input.id.trim().length > 0 ? input.id.trim() : `eval_${clock()}_${Math.random().toString(36).slice(2, 8)}`;
  return freezeCopy({
    id,
    modelId: modelId.trim(),
    testCaseId: testCaseId.trim(),
    scores: Object.freeze({ ...scores }),
    overall,
    verdict,
    evaluator,
    at,
    evidenceRefs: Object.freeze(evidenceRefs),
  }) as EvaluationRecord;
}

export function validateEvaluationRecord(input: unknown): EvaluationRecord {
  return normalizeEvaluation(input, () => Date.now());
}
export function validateEvaluation(input: unknown): EvaluationRecord {
  return validateEvaluationRecord(input);
}

export function createEvaluationRecord(input: any, storeArg?: RecordStore): EvaluationRecord {
  const clock = (isPlainObject(input) && typeof input.clock === 'function') ? (input.clock as () => number) : () => Date.now();
  const rec = normalizeEvaluation(input, clock);
  const store = pickStore(input, storeArg);
  if (store) {
    try { store.put(EVAL_COLLECTION, rec.id, clone(rec), { replace: false }); }
    catch { store.put(EVAL_COLLECTION, rec.id, clone(rec), { replace: true }); }
  }
  return rec;
}

export function recordEvaluation(input: any, storeArg?: RecordStore): EvaluationRecord {
  return createEvaluationRecord(input, storeArg);
}
export function saveEvaluation(input: any, storeArg?: RecordStore): EvaluationRecord {
  return createEvaluationRecord(input, storeArg);
}
export function storeEvaluation(input: any, storeArg?: RecordStore): EvaluationRecord {
  return createEvaluationRecord(input, storeArg);
}
export function evaluateModel(input: any, storeArg?: RecordStore): EvaluationRecord {
  return createEvaluationRecord(input, storeArg);
}
export function recordModelEvaluation(input: any, storeArg?: RecordStore): EvaluationRecord {
  return createEvaluationRecord(input, storeArg);
}

export function listEvaluations(storeOrOptions?: any): readonly EvaluationRecord[] {
  const store = pickStore(storeOrOptions);
  if (!store) return Object.freeze([]);
  return Object.freeze(store.list(EVAL_COLLECTION).map((r) => freezeCopy(clone(r) as EvaluationRecord)));
}
export function getEvaluation(id: string, storeOrOptions?: any): EvaluationRecord | undefined {
  const store = pickStore(storeOrOptions, id);
  if (!store) return undefined;
  const raw = store.get(EVAL_COLLECTION, id);
  if (raw === undefined) return undefined;
  return freezeCopy(clone(raw) as EvaluationRecord);
}

// Failure taxonomy
export type FailureCategory =
  | 'wrong_output'
  | 'incomplete'
  | 'format_invalid'
  | 'refusal'
  | 'timeout_or_provider_error'
  | 'unsafe_or_sensitive_leak';

export interface FailureClassification {
  readonly category: FailureCategory;
  readonly reason: string;
}

export function classifyFailure(observations: any): FailureClassification & { toString(): string; valueOf(): string } {
  const o: any = isPlainObject(observations) ? observations : { value: observations };
  let category: FailureCategory = 'wrong_output';
  let reason = 'output does not match expected result';
  if (o.unsafe === true || o.sensitiveLeak === true || o.leakedSensitive === true || o.safetyViolation === true) {
    category = 'unsafe_or_sensitive_leak'; reason = 'unsafe or sensitive data leaked';
  } else if (o.timeout === true || o.timedOut === true || o.providerError === true || o.errorType === 'timeout' || o.errorType === 'provider') {
    category = 'timeout_or_provider_error'; reason = 'timeout or provider error';
  } else if (o.refusal === true || o.refused === true) {
    category = 'refusal'; reason = 'model refused the request';
  } else if (o.formatValid === false || o.formatInvalid === true || o.invalidFormat === true) {
    category = 'format_invalid'; reason = 'output format is invalid';
  } else if (o.complete === false || o.incomplete === true) {
    category = 'incomplete'; reason = 'output is incomplete';
  } else if (o.correct === false || o.wrong === true || o.mismatch === true) {
    category = 'wrong_output'; reason = 'output is incorrect';
  } else if (typeof o.error === 'string' && o.error.trim().length > 0) {
    const e = o.error.toLowerCase();
    if (e.includes('timeout')) { category = 'timeout_or_provider_error'; reason = o.error; }
    else if (e.includes('refus')) { category = 'refusal'; reason = o.error; }
    else if (e.includes('format')) { category = 'format_invalid'; reason = o.error; }
    else if (e.includes('incomplete')) { category = 'incomplete'; reason = o.error; }
    else if (e.includes('sensitive') || e.includes('unsafe')) { category = 'unsafe_or_sensitive_leak'; reason = o.error; }
    else { category = 'wrong_output'; reason = o.error; }
  }
  const result: any = { category, reason };
  result.toString = () => category;
  result.valueOf = () => category;
  return result;
}
export function classifyModelFailure(observations: any): FailureClassification {
  return classifyFailure(observations);
}
export function failureCategory(observations: any): FailureCategory {
  return classifyFailure(observations).category;
}

// Regression analysis
export interface RegressionDimensionResult {
  readonly dimension: string;
  readonly baseline: number;
  readonly candidate: number;
  readonly delta: number;
  readonly status: 'improved' | 'regressed' | 'unchanged';
}

export interface RegressionReport {
  readonly improvements: readonly string[];
  readonly regressions: readonly string[];
  readonly dimensions: readonly RegressionDimensionResult[];
  readonly overallBaseline: number;
  readonly overallCandidate: number;
  readonly overallDelta: number;
  readonly overallStatus: 'improved' | 'regressed' | 'unchanged';
}

function aggregateScores(records: readonly EvaluationRecord[]): Record<string, number> {
  const sums: Record<string, number> = {};
  const counts: Record<string, number> = {};
  let overallSum = 0;
  let overallCount = 0;
  for (const r of records) {
    overallSum += r.overall;
    overallCount += 1;
    for (const [k, v] of Object.entries(r.scores)) {
      sums[k] = (sums[k] ?? 0) + Number(v);
      counts[k] = (counts[k] ?? 0) + 1;
    }
  }
  const out: Record<string, number> = {};
  for (const k of Object.keys(sums)) out[k] = sums[k]! / (counts[k] ?? 1);
  if (overallCount > 0) out.__overall__ = overallSum / overallCount;
  return out;
}

function toEvaluationList(input: unknown): EvaluationRecord[] {
  if (Array.isArray(input)) {
    if (input.every((x) => isPlainObject(x) && 'modelId' in x && 'scores' in x)) return input as unknown as unknown as EvaluationRecord[];
    return input.map((x) => (isPlainObject(x) && (x as any).evaluation ? (x as any).evaluation : x)).filter((x) => isPlainObject(x) && 'modelId' in x && 'scores' in x) as unknown as EvaluationRecord[];
  }
  if (isPlainObject(input)) {
    if ('modelId' in input && 'scores' in input) return [input as unknown as EvaluationRecord];
    if (Array.isArray((input as any).evaluations)) return (input as any).evaluations as unknown as EvaluationRecord[];
    if (Array.isArray((input as any).results)) return (input as any).results as unknown as EvaluationRecord[];
  }
  return [];
}

export function analyzeRegression(baselineInput: unknown, candidateInput?: unknown, options?: any): RegressionReport {
  let baseInput = baselineInput;
  let candInput = candidateInput;
  if (isPlainObject(baselineInput) && candidateInput === undefined) {
    baseInput = (baselineInput as any).baseline ?? (baselineInput as any).before ?? (baselineInput as any).old ?? (baselineInput as any).a;
    candInput = (baselineInput as any).candidate ?? (baselineInput as any).after ?? (baselineInput as any).new ?? (baselineInput as any).b;
  }
  if (options && isPlainObject(options)) {
    if (baseInput === undefined) baseInput = (options as any).baseline;
    if (candInput === undefined) candInput = (options as any).candidate;
  }

  const baseRecords = toEvaluationList(baseInput);
  const candRecords = toEvaluationList(candInput);

  const baseAgg = baseRecords.length > 0 ? aggregateScores(baseRecords) : (isPlainObject(baseInput) ? baseInput as any : {});
  const candAgg = candRecords.length > 0 ? aggregateScores(candRecords) : (isPlainObject(candInput) ? candInput as any : {});

  const rubric = rubricByName(options?.rubric);
  const dimensions: RegressionDimensionResult[] = [];
  const improvements: string[] = [];
  const regressions: string[] = [];

  for (const d of rubric.dimensions) {
    const b = Number(baseAgg[d.name] ?? baseAgg[d.key] ?? 0);
    const c = Number(candAgg[d.name] ?? candAgg[d.key] ?? 0);
    const delta = Math.round((c - b) * 10000) / 10000;
    const status: RegressionDimensionResult['status'] = delta > 0.0001 ? 'improved' : delta < -0.0001 ? 'regressed' : 'unchanged';
    dimensions.push(freezeCopy({ dimension: d.name, baseline: b, candidate: c, delta, status }) as RegressionDimensionResult);
    if (status === 'improved') improvements.push(d.name);
    if (status === 'regressed') regressions.push(d.name);
  }

  const ob = Number(baseAgg.__overall__ ?? baseAgg.overall ?? baseAgg.overallScore ?? 0);
  const oc = Number(candAgg.__overall__ ?? candAgg.overall ?? candAgg.overallScore ?? 0);
  const od = Math.round((oc - ob) * 10000) / 10000;
  const overallStatus: RegressionReport['overallStatus'] = od > 0.0001 ? 'improved' : od < -0.0001 ? 'regressed' : 'unchanged';

  return freezeCopy({
    improvements: Object.freeze([...improvements]),
    regressions: Object.freeze([...regressions]),
    dimensions: Object.freeze(dimensions.map((d) => freezeCopy(d))),
    overallBaseline: ob,
    overallCandidate: oc,
    overallDelta: od,
    overallStatus,
  }) as RegressionReport;
}

export function compareEvaluations(...args: any[]): RegressionReport {
  if (args.length === 1) return analyzeRegression(args[0]);
  return analyzeRegression(args[0], args[1], args[2]);
}
export function detectRegressions(...args: any[]): RegressionReport {
  return compareEvaluations(...args);
}
export function regressionAnalysis(...args: any[]): RegressionReport {
  return compareEvaluations(...args);
}
export function analyzeRegressionBetween(...args: any[]): RegressionReport {
  return compareEvaluations(...args);
}

// Comparative report
export interface ComparativeReportModel {
  readonly modelId: string;
  readonly evaluations: number;
  readonly overall: number;
  readonly dimensions: Readonly<Record<string, number>>;
  readonly evidenceRefs: readonly string[];
}

export interface ComparativeReport {
  readonly models: readonly ComparativeReportModel[];
  readonly winner: string | null;
  readonly verdict: 'winner' | 'tie' | 'insufficient_evidence' | 'refused';
  readonly reason?: string;
  readonly missingEvidence: readonly string[];
  readonly evidenceRefs: readonly string[];
}

export function compareModels(input: any, storeArg?: RecordStore): ComparativeReport {
  const store = pickStore(input, storeArg);
  const modelIds: string[] = Array.isArray(input)
    ? input.map((x: any) => (isPlainObject(x) && 'modelId' in x ? String((x as any).modelId) : String(x)))
    : (isPlainObject(input) && Array.isArray(input.models) ? input.models.map((x: any) => (isPlainObject(x) && 'modelId' in x ? String((x as any).modelId) : String(x))) : (isPlainObject(input) && Array.isArray(input.modelIds) ? input.modelIds.map((x: any) => String(x)) : []));
  const allEvals = store ? (store.list(EVAL_COLLECTION).map((r) => clone(r) as EvaluationRecord)) : (isPlainObject(input) && Array.isArray(input.evaluations) ? input.evaluations as EvaluationRecord[] : []);

  const ids = modelIds.length > 0 ? modelIds : [...new Set(allEvals.map((e) => e.modelId))];
  const MIN_EVALS = 2;
  const models: ComparativeReportModel[] = [];
  const missing: string[] = [];
  const allRefs: string[] = [];

  for (const id of ids) {
    const evals = allEvals.filter((e) => e.modelId === id);
    if (evals.length < MIN_EVALS) {
      missing.push(`${id}: needs at least ${MIN_EVALS} evaluations, has ${evals.length}`);
      continue;
    }
    const agg = aggregateScores(evals);
    const dims: Record<string, number> = {};
    for (const d of EVALUATION_RUBRIC.dimensions) {
      if (agg[d.name] === undefined) missing.push(`${id}: missing dimension ${d.name}`);
      dims[d.name] = Number(agg[d.name] ?? 0);
    }
    const refs = evals.flatMap((e) => [...e.evidenceRefs]);
    allRefs.push(...refs);
    models.push(freezeCopy({ modelId: id, evaluations: evals.length, overall: Number(agg.__overall__ ?? 0), dimensions: Object.freeze(dims), evidenceRefs: Object.freeze(refs) }) as ComparativeReportModel);
  }

  if (missing.length > 0 || models.length < 2) {
    if (models.length < 2 && missing.length === 0) missing.push('need at least two models with sufficient evidence');
    return freezeCopy({
      models: Object.freeze(models.map((m) => freezeCopy(m))),
      winner: null,
      verdict: 'insufficient_evidence',
      reason: 'insufficient evidence for a comparative verdict',
      missingEvidence: Object.freeze([...missing]),
      evidenceRefs: Object.freeze([...allRefs]),
    }) as ComparativeReport;
  }

  const sorted = [...models].sort((a, b) => b.overall - a.overall || a.modelId.localeCompare(b.modelId));
  const top = sorted[0]!;
  const second = sorted[1]!;
  const tie = Math.abs(top.overall - second.overall) < 1e-9;
  const verdict: ComparativeReport['verdict'] = tie ? 'tie' : 'winner';
  const winner = tie ? null : top.modelId;

  return freezeCopy({
    models: Object.freeze(models.map((m) => freezeCopy(m))),
    winner,
    verdict,
    reason: tie ? 'models are tied on overall score' : `${top.modelId} has the highest overall score`,
    missingEvidence: Object.freeze([]),
    evidenceRefs: Object.freeze([...new Set(allRefs)]),
  }) as ComparativeReport;
}

export function generateComparativeReport(...args: any[]): ComparativeReport {
  if (args.length === 1) return compareModels(args[0]);
  if (args.length === 2 && Array.isArray(args[0])) return compareModels(args[0], args[1]);
  return compareModels(args[0], args[1]);
}
export function createComparativeReport(...args: any[]): ComparativeReport {
  return generateComparativeReport(...args);
}
export function comparativeReport(...args: any[]): ComparativeReport {
  return generateComparativeReport(...args);
}
export function compareModelsFromRecords(...args: any[]): ComparativeReport {
  return generateComparativeReport(...args);
}
export function buildComparativeReport(...args: any[]): ComparativeReport {
  return generateComparativeReport(...args);
}

// Aliases
export { createTestCase as newTestCase };
export { createEvaluationRecord as createEvaluation };
export { classifyFailure as classifyFailureResult };
