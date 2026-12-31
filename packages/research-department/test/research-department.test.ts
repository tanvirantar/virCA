import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeQuestion,
  detectAmbiguity,
  defineScope,
  formulateHypothesis,
  planMethod,
  breakdownResearchTasks,
  verifySource,
  screenSourceAuthority,
  trackProvenance,
  trackAccess,
  requireEvidence,
  assertNoFabricatedSource,
  assertResearchNotImplementation,
  extractClaims,
  buildProvenanceChain,
  detectContradictions,
  assessEvidenceQuality,
  findEvidenceGaps,
  clusterThemes,
  triangulate,
  interpretQuantitative,
  synthesize,
  assessUncertainty,
  scoreOption,
  buildComparisonMatrix,
  checkFeasibility,
  recommendOption,
  sensitivityAnalysis,
  buildResearchReport,
  buildExecutiveSummary,
  buildHandoffPackage,
  checkCitationIntegrity,
} from '../src/index.js';

describe('@virca/research-department', () => {
  it('normalizes question', () => {
    const result = normalizeQuestion({ text: '  what is x?  ' });
    assert.equal(result.question, 'what is x?');
  });

  it('detects ambiguity', () => {
    const result = detectAmbiguity('no mark');
    assert.equal(result.ambiguous, true);
  });

  it('defines scope', () => {
    const result = defineScope({ included: ['a'], excluded: ['b'] });
    assert.deepEqual(result.included, ['a']);
  });

  it('formulates hypothesis', () => {
    const result = formulateHypothesis('H1');
    assert.equal(result.hypothesis, 'H1');
  });

  it('plans method', () => {
    const result = planMethod('search', ['papers']);
    assert.equal(result.method, 'search');
  });

  it('breaks down tasks', () => {
    const result = breakdownResearchTasks(['t1', 't2']);
    assert.equal(result.tasks.length, 2);
  });

  it('verifies source', () => {
    const result = verifySource({ id: 's1', title: 't', locator: 'url', verified: true });
    assert.equal(result.valid, true);
  });

  it('screens source authority', () => {
    const result = screenSourceAuthority({ authority: 0.8, relevance: 0.7 });
    assert.equal(result.accepted, true);
  });

  it('tracks provenance', () => {
    const result = trackProvenance('claim', 's1');
    assert.equal(result.sourceId, 's1');
  });

  it('tracks access', () => {
    const result = trackAccess('inaccessible');
    assert.equal(result.escalate, true);
  });

  it('requires evidence', () => {
    assert.throws(() => requireEvidence([]));
  });

  it('rejects fabricated source', () => {
    assert.throws(() => assertNoFabricatedSource([{ id: 'x', title: 't', locator: 'l', verified: false }]));
  });

  it('research does not take over implementation', () => {
    assert.throws(() => assertResearchNotImplementation('Engineering'));
  });

  it('extracts claims with provenance', () => {
    const source = { id: 's1', title: 't', text: 'Claim one. Claim two.', authority: 0.8 };
    const claims = extractClaims(source);
    assert.equal(claims.length, 2);
    assert.equal(claims[0]!.sourceId, 's1');
  });

  it('builds provenance chain', () => {
    const claims = [{ id: 'c1', text: 'x', sourceId: 's1', locator: 'l', confidence: 0.8 }];
    const result = buildProvenanceChain(claims);
    assert.equal(result.complete, true);
  });

  it('detects contradictions', () => {
    const claims = [
      { id: 'c1', text: 'The system is fast and reliable.', sourceId: 's1', locator: 'l', confidence: 0.8 },
      { id: 'c2', text: 'The system is not fast and not reliable.', sourceId: 's2', locator: 'l', confidence: 0.8 },
    ];
    const result = detectContradictions(claims);
    assert.equal(result.pairs.length, 1);
  });

  it('assesses evidence quality', () => {
    const claim = { id: 'c1', text: 'x', sourceId: 's1', locator: 'l', confidence: 0.8 };
    const source = { id: 's1', title: 't', text: 'x', authority: 0.7, publishedAt: '2024' };
    const result = assessEvidenceQuality(claim, source);
    assert.ok(result.score > 0.7);
  });

  it('finds evidence gaps', () => {
    const claims = [{ id: 'c1', text: 'about alpha', sourceId: 's1', locator: 'l', confidence: 0.8 }];
    const gaps = findEvidenceGaps(['alpha', 'beta'], claims);
    assert.deepEqual(gaps, ['beta']);
  });

  it('clusters themes', () => {
    const claims = [{ id: 'c1', text: 'performance is good', sourceId: 's1', locator: 'l', confidence: 0.8 }];
    const themes = clusterThemes(claims);
    assert.equal(themes.length, 1);
  });

  it('triangulates sources', () => {
    const sources = [
      { id: 's1', title: 'A', text: 'x', authority: 0.8 },
      { id: 's2', title: 'B', text: 'y', authority: 0.7 },
    ];
    const result = triangulate(sources);
    assert.ok(result.convergence >= 0);
  });

  it('interprets quantitative', () => {
    const result = interpretQuantitative([1, 2, 3]);
    assert.equal(result.mean, 2);
  });

  it('synthesizes answer', () => {
    const claims = [{ id: 'c1', text: 'x', sourceId: 's1', locator: 'l', confidence: 0.8 }];
    const result = synthesize('question', claims, []);
    assert.ok(result.answer.includes('supported'));
  });

  it('assesses uncertainty', () => {
    const claims = [{ id: 'c1', text: 'x', sourceId: 's1', locator: 'l', confidence: 0.8 }];
    const result = assessUncertainty(claims, 1);
    assert.ok(result.score > 0);
  });
  it('scores option', () => {
    const result = scoreOption({ optionId: 'a', criteriaScores: { speed: 8, cost: 6 } }, { speed: 0.6, cost: 0.4 });
    assert.ok(result.score > 0);
  });

  it('builds comparison matrix', () => {
    const options = [
      { optionId: 'a', criteriaScores: { speed: 8, cost: 6 } },
      { optionId: 'b', criteriaScores: { speed: 5, cost: 9 } },
    ];
    const matrix = buildComparisonMatrix(options, { speed: 0.5, cost: 0.5 });
    assert.equal(matrix.ranking.length, 2);
  });

  it('checks feasibility', () => {
    const result = checkFeasibility({
      constraints: [{ name: 'db', required: true }],
      resources: [{ name: 'db', available: true }],
      dependencies: [],
    });
    assert.equal(result.feasible, true);
  });

  it('recommends option', () => {
    const result = recommendOption(['a'], [], ['cond1']);
    assert.equal(result.recommendedOptionId, 'a');
  });

  it('sensitivity analysis', () => {
    const result = sensitivityAnalysis({ speed: 0.5 }, 0.1);
    assert.ok(result['speed']! > 0.5);
  });

  it('builds research report', () => {
    const report = buildResearchReport({
      question: 'q',
      method: 'm',
      findings: ['f1'],
      citations: ['c1'],
      limitations: ['l1'],
      confidence: 0.8,
    });
    assert.equal(report.sections.length, 6);
  });

  it('builds executive summary', () => {
    const summary = buildExecutiveSummary(['f1', 'f2'], 0.8);
    assert.ok(summary.includes('Summary'));
  });

  it('builds handoff package', () => {
    const pkg = buildHandoffPackage({
      recipient: 'Engineering',
      findings: ['f1'],
      openQuestions: ['q1'],
      confidence: 0.8,
      caveats: ['c'],
      nextSteps: ['n'],
    });
    assert.equal(pkg.recipient, 'Engineering');
  });

  it('checks citation integrity', () => {
    const result = checkCitationIntegrity(['c1'], ['claim c1']);
    assert.equal(result.missing.length, 0);
  });
});
