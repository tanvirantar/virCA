import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCohesion,
  checkDependencyRules,
  createUpdateApproval,
  detectOutdated,
  checkResourceBudget,
  computeErrorBudget,
  gradeMaintainability,
  createMigrationPlan,
  semverInRange,
  prioritizeDebt,
  debtScore,
  assessTestability,
  assessExtraction,
} from '../src/scalability-maintainability.js';

describe('scalability maintainability', () => {
  it('evaluates cohesion', () => {
    const res = evaluateCohesion({ moduleName: 'm', responsibilities: 2, fanIn: 3, fanOut: 2, publicExports: 5 });
    assert.equal(res.tooManyResponsibilities, false);
  });

  it('checks dependency rules', () => {
    const res = checkDependencyRules([{ from: 'a', to: 'b', allowed: false }], [{ from: 'a', to: 'b' }]);
    assert.equal(res.ok, false);
  });

  it('creates update approval and detects outdated', () => {
    const appr = createUpdateApproval('dep', '1.0.0', '1.1.0', 'tanvir');
    assert.equal(appr.dependency, 'dep');
    assert.deepEqual(detectOutdated([{ name: 'dep', current: '1.0.0', latest: '1.1.0' }]), ['dep']);
  });

  it('checks resource budget and error budget', () => {
    const res = checkResourceBudget({ limits: { calls: 10 }, usage: { calls: 5 } });
    assert.equal(res.ok, true);
    const eb = computeErrorBudget({ name: 'slo', target: 0.99, windowDays: 30 }, [1, 1, 0]);
    assert.ok(eb.remaining >= 0);
  });

  it('grades maintainability', () => {
    const grade = gradeMaintainability({ fileCount: 10, functionCount: 20, maxBranchCount: 5, publicApiCount: 10, hasTests: true });
    assert.equal(grade.grade, 'A');
  });

  it('creates migration plan and semver range', () => {
    const plan = createMigrationPlan('m', ['step1'], '30d', 'rollback', '1.0.0', '2.0.0');
    assert.equal(plan.name, 'm');
    assert.equal(semverInRange('1.5.0', '1.0.0', '2.0.0'), true);
  });

  it('prioritizes debt', () => {
    const records = [{ id: 'd1', description: 'x', impact: 5, effort: 2, priority: 10 }];
    assert.equal(prioritizeDebt(records)[0]?.id, 'd1');
    assert.equal(debtScore(records[0]!), 8);
  });

  it('assesses testability', () => {
    const res = assessTestability({ hasTests: true, injectable: true, deterministic: true, hiddenGlobals: false });
    assert.equal(res.testable, true);
  });

  it('assesses extraction', () => {
    const res = assessExtraction('m', ['./a'], ['dep']);
    assert.equal(res.canExtract, true);
  });
});
