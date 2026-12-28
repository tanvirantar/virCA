import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ProgressReviewer, type COOProgressReport } from '../../CEO/progress-reviewer.js';
import { type RequestId, type DepartmentToCOOReport } from '@virca/contracts';

function createReport(overrides: Partial<COOProgressReport> = {}): COOProgressReport {
  return {
    fromTier: 2,
    toTier: 1,
    requestId: 'req_1234567890' as RequestId,
    departmentReports: [] as DepartmentToCOOReport[],
    milestones: [
      { name: 'M1', status: 'completed', evidence: ['test output'] },
      { name: 'M2', status: 'in-progress' },
    ],
    blockers: [],
    summary: 'On track.',
    ...overrides,
  };
}

describe('ProgressReviewer', () => {
  const reviewer = new ProgressReviewer();

  test('accepts a consolidated COO report (Tier 2 → Tier 1) and assesses on-track', () => {
    const assessment = reviewer.review(createReport());
    assert.equal(assessment.status, 'On-track');
    assert.equal(assessment.milestonesCompleted, 1);
    assert.equal(assessment.milestonesTotal, 2);
    assert.equal(assessment.requestId, 'req_1234567890');
  });

  test('marks Blocked when blockers are reported', () => {
    const assessment = reviewer.review(createReport({ blockers: ['Waiting on resource.'] }));
    assert.equal(assessment.status, 'Blocked');
    assert.deepEqual([...assessment.blockers], ['Waiting on resource.']);
    assert.ok(assessment.recommendation);
  });

  test('flags completed milestone without evidence as inconsistent (At-risk)', () => {
    const assessment = reviewer.review(
      createReport({
        milestones: [{ name: 'M1', status: 'completed' }],
      }),
    );
    assert.equal(assessment.status, 'At-risk');
    assert.equal(assessment.consistencyIssues.length, 1);
  });

  test('rejects direct Department (Tier 3) reports — COO boundary enforced', () => {
    assert.throws(() => {
      reviewer.review(createReport({ fromTier: 3 as unknown as 2 }));
    }, /Hierarchy bypass rejected/);
  });

  test('rejects non-report input fail-closed', () => {
    assert.throws(() => {
      reviewer.review(null as unknown as COOProgressReport);
    }, /TypeError/);
  });

  test('validates the request reference is canonical', () => {
    assert.throws(() => {
      reviewer.review(createReport({ requestId: 'bad_id' as unknown as RequestId }));
    });
  });
});
