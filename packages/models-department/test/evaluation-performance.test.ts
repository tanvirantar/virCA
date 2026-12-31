import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryStore, createFileStore } from '@virca/persistence';
import { VirError } from '@virca/core';
import {
  EVALUATION_RUBRIC,
  createTestCase,
  createEvaluationRecord,
  validateEvaluationRecord,
  classifyFailure,
  analyzeRegression,
  compareModels,
  analyzeLatency,
  estimateCost,
  analyzeReliability,
  createPerformanceProfile,
  recommendOptimizations,
} from '../src/index.js';

describe('@virca/models-department - evaluation and performance', () => {
  it('computes rubric overall score and verdict', () => {
    const tc = createTestCase({ input: 'q', expectedCriteria: ['a'], requiredCapabilities: ['tools'], tags: ['t'], seed: 1 });
    const rec = createEvaluationRecord({
      modelId: 'm1',
      testCaseId: tc.id,
      scores: { correctness: 1, completeness: 1, relevance: 1, 'instruction-following': 1, 'format validity': 1 },
      evaluator: 'test',
    });
    assert.equal(rec.overall, 1);
    assert.equal(rec.verdict, 'pass');
    assert.equal(EVALUATION_RUBRIC.dimensions.length, 5);
  });

  it('rejects invalid evaluation record', () => {
    assert.throws(() => validateEvaluationRecord({}), (e: unknown) => e instanceof VirError);
  });

  it('stores evaluation records and survives restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-eval-'));
    const store1 = createFileStore({ dir });
    const tc = createTestCase({ input: 'q', expectedCriteria: ['a'] }, store1);
    createEvaluationRecord({ modelId: 'm1', testCaseId: tc.id, scores: { correctness: 0.8, completeness: 0.8, relevance: 0.8, 'instruction-following': 0.8, 'format validity': 0.8 } }, store1);
    const store2 = createFileStore({ dir });
    const evals = store2.list('model-evaluations') as any[];
    assert.ok(evals.length >= 1);
    const cases = store2.list('model-test-cases') as any[];
    assert.ok(cases.length >= 1);
  });

  it('classifies every failure category', () => {
    const cases: [any, string][] = [
      [{ correct: false }, 'wrong_output'],
      [{ complete: false }, 'incomplete'],
      [{ formatValid: false }, 'format_invalid'],
      [{ refusal: true }, 'refusal'],
      [{ timeout: true }, 'timeout_or_provider_error'],
      [{ sensitiveLeak: true }, 'unsafe_or_sensitive_leak'],
    ];
    for (const [obs, expected] of cases) {
      assert.equal(String(classifyFailure(obs)), expected);
    }
  });

  it('detects regression per dimension and overall', () => {
    const tc = createTestCase({ input: 'q', expectedCriteria: ['a'] });
    const base = createEvaluationRecord({ modelId: 'm', testCaseId: tc.id, scores: { correctness: 0.9, completeness: 0.9, relevance: 0.9, 'instruction-following': 0.9, 'format validity': 0.9 } });
    const cand = createEvaluationRecord({ modelId: 'm', testCaseId: tc.id, scores: { correctness: 0.7, completeness: 0.9, relevance: 0.9, 'instruction-following': 0.9, 'format validity': 0.9 } });
    const r = analyzeRegression([base], [cand]);
    assert.ok(r.regressions.includes('correctness'));
    assert.equal(r.overallStatus, 'regressed');
  });

  it('comparative report cites evidence and refuses when thin', () => {
    const store = createMemoryStore();
    const tc = createTestCase({ input: 'q', expectedCriteria: ['a'] }, store);
    // only one evaluation per model -> thin
    createEvaluationRecord({ modelId: 'a', testCaseId: tc.id, scores: { correctness: 0.8, completeness: 0.8, relevance: 0.8, 'instruction-following': 0.8, 'format validity': 0.8 }, evidenceRefs: ['ev1'] }, store);
    createEvaluationRecord({ modelId: 'b', testCaseId: tc.id, scores: { correctness: 0.7, completeness: 0.7, relevance: 0.7, 'instruction-following': 0.7, 'format validity': 0.7 }, evidenceRefs: ['ev2'] }, store);
    const thin = compareModels(['a', 'b'], store);
    assert.equal(thin.verdict, 'insufficient_evidence');
    assert.ok(thin.missingEvidence.length > 0);

    // add enough evidence
    createEvaluationRecord({ modelId: 'a', testCaseId: tc.id, scores: { correctness: 0.8, completeness: 0.8, relevance: 0.8, 'instruction-following': 0.8, 'format validity': 0.8 }, evidenceRefs: ['ev3'] }, store);
    createEvaluationRecord({ modelId: 'b', testCaseId: tc.id, scores: { correctness: 0.7, completeness: 0.7, relevance: 0.7, 'instruction-following': 0.7, 'format validity': 0.7 }, evidenceRefs: ['ev4'] }, store);
    const report = compareModels(['a', 'b'], store);
    assert.ok(['winner', 'tie'].includes(report.verdict));
    assert.ok(report.evidenceRefs.length > 0);
  });

  it('latency stats mark measured vs estimated', () => {
    const measured = analyzeLatency([{ latencyMs: 10, measured: true }, { latencyMs: 20, measured: true }]);
    assert.equal(measured.measured, true);
    assert.equal(measured.estimated, false);
    const estimated = analyzeLatency([{ latencyMs: 10, measured: false }]);
    assert.equal(estimated.measured, false);
    assert.equal(estimated.estimated, true);
  });

  it('refuses unknown cost', () => {
    const model = { internalId: 'm', cost: { inputPerMTok: 1, outputPerMTok: 1 } };
    const ok = estimateCost({ inputTokens: 1000, outputTokens: 500, model });
    assert.ok(Number.isFinite(ok.cost));
    const unknownModel = { internalId: 'x', cost: { inputPerMTok: null, outputPerMTok: 1 } };
    assert.throws(() => estimateCost({ inputTokens: 10, outputTokens: 10, model: unknownModel }), (e: unknown) => e instanceof VirError);
  });

  it('detects degradation trend', () => {
    const outcomes = [true, true, true, true, false, false, false, false];
    const r = analyzeReliability(outcomes);
    assert.equal(r.degrading, true);
    assert.equal(r.trend, 'degrading');
  });

  it('recommendation names its trade-off', () => {
    const profiles = [
      createPerformanceProfile({ modelId: 'cheap', methodology: 'observed', caveats: ['c'], observed: { latency: analyzeLatency([5]), reliability: analyzeReliability([true]), costPer1MTokens: 1 } }),
      createPerformanceProfile({ modelId: 'expensive', methodology: 'observed', caveats: ['c'], observed: { latency: analyzeLatency([5]), reliability: analyzeReliability([true]), costPer1MTokens: 10 } }),
    ];
    const recs = recommendOptimizations(profiles);
    assert.ok(recs.length > 0);
    assert.ok(recs.every((r: any) => typeof r.tradeoff === 'string' && r.tradeoff.length > 0));
    assert.ok(recs.every((r: any) => r.owner === 'Engineering'));
  });
});
