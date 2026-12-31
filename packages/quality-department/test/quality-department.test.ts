import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateQualityRules,
  normalizeAcceptanceCriteria,
  detectAcceptanceGaps,
  classifyRiskAndAssurance,
  computeQualityMetric,
  checkProcessCompliance,
  selectTestLayers,
  buildTestCaseSpec,
  generateTestFixture,
  checkContractTest,
  buildNonFunctionalTestPlan,
  buildEnvironmentReadiness,
  buildTestRunPlan,
  buildExploratorySession,
  summarizeExploratoryFindings,
  selectRegressionTests,
  buildEvidenceRecord,
  checkReproducibility,
  normalizeDefect,
  dedupeDefects,
  scoreSeverityImpact,
  triageDefect,
  sortTriage,
  checkRootCauseEvidence,
  buildQualityImprovementPlan,
  evaluateQualityGate,
  buildTraceabilityMatrix,
  buildResidualRiskReport,
  buildQualityDashboard,
  checkQualityRecordClosure,
  defineAuditScope,
  selectAuditSample,
  evaluateAuditFindings,
  trackCorrectiveAction,
  checkCorrectiveActions,
  clusterLessons,
  reviewAssuranceProgram,
} from '../src/index.js';

describe('@virca/quality-department', () => {
  it('validates quality rules', () => {
    const result = validateQualityRules([{ id: 'r1', statement: 'must x', testable: true }]);
    assert.equal(result.valid, true);
  });

  it('normalizes acceptance criteria', () => {
    const result = normalizeAcceptanceCriteria([{ id: 'a1', text: '  text  ', owner: 'o', evidence: 'e' }]);
    assert.equal(result[0]!.text, 'text');
  });

  it('detects acceptance gaps', () => {
    const normalized = normalizeAcceptanceCriteria([{ id: 'a1', text: 'maybe do x' }]);
    const gaps = detectAcceptanceGaps(normalized);
    assert.ok(gaps.length > 0);
  });

  it('classifies risk and assurance', () => {
    const result = classifyRiskAndAssurance('high');
    assert.equal(result.testDepth, 'deep');
  });

  it('computes quality metric', () => {
    const metric = computeQualityMetric('coverage', 90, 80);
    assert.equal(metric.withinLimit, false);
  });

  it('checks process compliance', () => {
    const result = checkProcessCompliance({ hasEvidence: true, hasReview: true, hasOwner: true, documented: true });
    assert.equal(result.compliant, true);
  });

  it('selects test layers', () => {
    const layers = selectTestLayers({ hasUnitLogic: true, hasIntegrations: true, hasUI: false, hasContracts: true, hasNfr: false });
    assert.deepEqual(layers, ['unit', 'integration', 'contract']);
  });

  it('builds test case spec', () => {
    const spec = buildTestCaseSpec({ id: 't1', title: 'title', steps: ['step1'], expectedResults: ['result1'] });
    assert.equal(spec.id, 't1');
  });

  it('generates test fixture', () => {
    const fixture = generateTestFixture('f1', { name: 'test', password: 'secret' }, ['password']);
    assert.equal(fixture.data.password, '***');
  });

  it('checks contract test', () => {
    const result = checkContractTest({ request: { id: '1' }, response: { status: 'ok' }, requestSchema: ['id'], responseSchema: ['status'] });
    assert.equal(result.valid, true);
  });

  it('builds nonfunctional test plan', () => {
    const plan = buildNonFunctionalTestPlan({ performanceThresholdMs: 200, securityChecks: ['auth'], accessibilityLevel: 'AA' });
    assert.equal(plan.accessibilityLevel, 'AA');
  });

  it('builds environment readiness', () => {
    const result = buildEnvironmentReadiness([{ name: 'node', ready: true }, { name: 'db', ready: false }]);
    assert.equal(result.ready, false);
  });

  it('builds test run plan', () => {
    const plan = buildTestRunPlan('suite', ['a', 'b'], true, 2);
    assert.equal(plan.retries, 2);
  });

  it('builds exploratory session', () => {
    const session = buildExploratorySession('charter', 30, ['finding1']);
    assert.equal(session.findings.length, 1);
  });

  it('summarizes exploratory findings', () => {
    const result = summarizeExploratoryFindings([{ charter: 'c', durationMinutes: 10, findings: ['f1', 'f2'] }]);
    assert.equal(result.totalFindings, 2);
  });

  it('selects regression tests', () => {
    const result = selectRegressionTests(['file.ts'], { 'file.ts': ['t1'] });
    assert.deepEqual(result.selectedTests, ['t1']);
  });

  it('builds evidence record', () => {
    const record = buildEvidenceRecord('e1', 'content', true);
    assert.equal(record.verified, true);
  });

  it('checks reproducibility', () => {
    const result = checkReproducibility([{ id: 'e1', hash: 'abc', reproducible: true, verified: true }]);
    assert.equal(result.reproducible, true);
  });

  it('normalizes defect', () => {
    const result = normalizeDefect({ id: 'd1', title: '  bug  ', description: '  desc  ' });
    assert.equal(result.title, 'bug');
  });

  it('dedupes defects', () => {
    const defects = [
      { id: 'd1', title: 'bug', description: 'desc' },
      { id: 'd2', title: 'bug', description: 'desc' },
    ];
    const result = dedupeDefects(defects);
    assert.equal(result[1]!.duplicateOf, 'd1');
  });

  it('scores severity impact', () => {
    const result = scoreSeverityImpact('d1', 'high', 5);
    assert.equal(result.impactScore, 35);
  });

  it('triages defect', () => {
    const result = triageDefect('d1', 'critical', 'owner', 'route');
    assert.equal(result.priority, 1);
  });

  it('sorts triage', () => {
    const decisions = [
      { defectId: 'd1', owner: 'o', priority: 3, route: 'r' },
      { defectId: 'd2', owner: 'o', priority: 1, route: 'r' },
    ];
    const result = sortTriage(decisions);
    assert.equal(result[0]!.defectId, 'd2');
  });

  it('checks root cause evidence', () => {
    const result = checkRootCauseEvidence('d1', ['evidence1']);
    assert.equal(result.complete, true);
  });

  it('builds quality improvement plan', () => {
    const plan = buildQualityImprovementPlan(['action1'], 'owner', '2026-01-01');
    assert.equal(plan.actions.length, 1);
  });

  it('evaluates quality gate', () => {
    const result = evaluateQualityGate([{ name: 'tests', required: true, passed: true }]);
    assert.equal(result.passed, true);
  });

  it('builds traceability matrix', () => {
    const result = buildTraceabilityMatrix(['req1'], { req1: ['t1'] });
    assert.deepEqual(result.gaps, []);
  });

  it('builds residual risk report', () => {
    const result = buildResidualRiskReport([{ id: 'r1', score: 5 }], 10);
    assert.equal(result.acceptable, true);
  });

  it('builds quality dashboard', () => {
    const result = buildQualityDashboard([{ name: 'coverage', value: 50 }], 90);
    assert.equal(result.status, 'green');
  });

  it('checks quality record closure', () => {
    const result = checkQualityRecordClosure(['r1'], ['r1']);
    assert.equal(result.allClosed, true);
  });

  it('defines audit scope', () => {
    const result = defineAuditScope('scope', 100, 0.1);
    assert.equal(result.sampleSize, 10);
  });

  it('selects audit sample', () => {
    const result = selectAuditSample(['a', 'b', 'c'], 2);
    assert.deepEqual(result, ['a', 'b']);
  });

  it('evaluates audit findings', () => {
    const result = evaluateAuditFindings([{ id: 'f1', severity: 'minor', passed: true }]);
    assert.equal(result.passed, true);
  });

  it('tracks corrective action', () => {
    const action = trackCorrectiveAction('ca1', 'owner', '2026-01-01', true);
    assert.equal(action.closed, true);
  });

  it('checks corrective actions', () => {
    const result = checkCorrectiveActions([{ id: 'ca1', owner: 'o', dueDate: '2099-01-01', closed: true }]);
    assert.equal(result.allClosed, true);
  });

  it('clusters lessons', () => {
    const result = clusterLessons(['bug fix', 'bug report']);
    assert.equal(result[0]!.count, 2);
  });

  it('reviews assurance program', () => {
    const result = reviewAssuranceProgram(80, 90, true);
    assert.ok(result.score > 0);
  });
});
