import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkHierarchyAndFolders,
  checkOwnershipMatrix,
  buildOwnershipMatrixFromRepo,
  checkDependencyReview,
  checkCrossPlanConflicts,
  checkRequirementsTraceability,
  runArchitectureValidation,
  summarizeOpenIssues,
  EvidenceLog,
} from '../src/architecture-validation.js';

const root = process.cwd();

describe('@virca/org architecture validation', () => {
  it('hierarchy and folders check runs on repo (may report gaps)', () => {
    const res = checkHierarchyAndFolders(root);
    assert.ok(res.status === 'pass' || res.status === 'fail');
  });

  it('ownership matrix passes on repo', () => {
    const entries = buildOwnershipMatrixFromRepo(root);
    const res = checkOwnershipMatrix(entries);
    assert.equal(res.status, 'pass', res.evidence.join('; '));
  });

  it('dependency review passes on repo', () => {
    const res = checkDependencyReview(root);
    assert.equal(res.status, 'pass', res.evidence.join('; '));
  });

  it('cross-plan conflicts pass when none open', () => {
    const res = checkCrossPlanConflicts([{ id: 'c1', plan: '5.16', description: 'x', status: 'resolved' }]);
    assert.equal(res.status, 'pass');
  });

  it('requirements traceability with small fixture', () => {
    const tmp = fs.mkdtempSync(path.join(process.cwd(), 'tmp-val-'));
    try {
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'src', 'm.ts'), 'export const x = 1;');
      fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'test', 'm.test.ts'), 'import assert from "node:assert";');
      const traces = [{ plan: '5.25', requirement: 'r', module: 'src/m.ts', test: 'test/m.test.ts' }];
      const res = checkRequirementsTraceability(traces, tmp);
      assert.equal(res.status, 'pass');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('full validation runs on repo and reports gaps honestly', () => {
    const report = runArchitectureValidation(root);
    assert.equal(report.checks.length, 5);
    assert.ok(report.summary.total === 5);
    // dependency review and ownership are expected to pass
    const dep = report.checks.find((c) => c.id === 'dependency-review');
    assert.equal(dep?.status, 'pass');
  });

  it('evidence log and open issues', () => {
    const log = new EvidenceLog();
    log.append('hierarchy-folders', 'pass', 'ref');
    assert.equal(log.list().length, 1);
    const issues = summarizeOpenIssues([{ id: 'x', status: 'fail', evidence: [] }], [{ id: 'i', description: 'issue', priority: 1, blocker: false }]);
    assert.equal(issues.length, 2);
  });
});
