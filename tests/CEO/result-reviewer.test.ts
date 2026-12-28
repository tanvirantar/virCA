import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ResultReviewer, type COOFinalReport } from '../../CEO/result-reviewer.js';
import { DirectiveBuilder, type CEODirective } from '../../CEO/directive-builder.js';
import { type StrategicPlan } from '../../CEO/planning.js';
import { type RequestId, type ArtifactReference } from '@virca/contracts';

function createDirective(): CEODirective {
  const plan: StrategicPlan = {
    requestId: 'req_1234567890' as RequestId,
    objective: 'Implement feature X.',
    scope: 'Implement feature X.',
    priority: 'Medium',
    constraints: [],
    successCriteria: ['Feature X works in tests.'],
    dependencies: [],
    risks: [],
  };
  return new DirectiveBuilder().buildDirective({
    plan,
    expectedOutcome: 'Feature X implemented.',
    approvalState: 'approved',
  });
}

function artifact(): ArtifactReference {
  return {
    id: 'art_1234567890' as ArtifactReference['id'],
    type: 'file',
    location: 'out/result.txt',
  };
}

function createReport(overrides: Partial<COOFinalReport> = {}): COOFinalReport {
  return {
    fromTier: 2,
    toTier: 1,
    requestId: 'req_1234567890' as RequestId,
    overallStatus: 'succeeded',
    departmentReports: [],
    deliverables: [artifact()],
    evidence: ['Feature X works in tests: 12 passed.'],
    knownLimitations: [],
    summary: 'Done.',
    ...overrides,
  };
}

describe('ResultReviewer', () => {
  const reviewer = new ResultReviewer();
  const directive = createDirective();
  const plan: StrategicPlan = {
    requestId: 'req_1234567890' as RequestId,
    objective: directive.objective,
    scope: directive.scope,
    priority: 'Medium',
    constraints: [],
    successCriteria: [...directive.successCriteria],
    dependencies: [],
    risks: [],
  };

  test('accepts a fully evidenced succeeded report via the COO boundary', () => {
    const review = reviewer.review(createReport(), directive, plan);
    assert.equal(review.recommendation, 'accept');
    assert.equal(review.criteriaMet, 1);
    assert.equal(review.criteriaTotal, 1);
  });

  test('rejects a succeeded claim without evidence', () => {
    const review = reviewer.review(createReport({ evidence: [] }), directive, plan);
    assert.notEqual(review.recommendation, 'accept');
    assert.ok(review.inconsistencies.some((i) => /without completion evidence/.test(i)));
    assert.ok(review.missingEvidence.length > 0);
  });

  test('rejects a succeeded claim without deliverables', () => {
    const review = reviewer.review(createReport({ deliverables: [] }), directive, plan);
    assert.ok(review.inconsistencies.some((i) => /without any deliverables/.test(i)));
  });

  test('rejects direct Department (Tier 3) reports — COO boundary enforced', () => {
    assert.throws(() => {
      reviewer.review(createReport({ fromTier: 3 as unknown as 2 }), directive, plan);
    }, /Hierarchy bypass rejected/);
  });

  test('rejects a report whose request reference does not match the directive', () => {
    assert.throws(() => {
      reviewer.review(createReport({ requestId: 'req_9999999999' as RequestId }), directive, plan);
    }, /does not match/);
  });

  test('failed overall status yields reject; partial with limitations yields accept-with-limitations', () => {
    const failed = reviewer.review(createReport({ overallStatus: 'failed' }), directive, plan);
    assert.equal(failed.recommendation, 'reject');
    const partial = reviewer.review(
      createReport({ overallStatus: 'partial', knownLimitations: ['Edge case unhandled.'] }),
      directive,
      plan,
    );
    assert.equal(partial.recommendation, 'accept-with-limitations');
  });
});
