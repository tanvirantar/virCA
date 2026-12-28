import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ResponseCoordinator } from '../../CEO/response-coordinator.js';
import { type ProgressAssessment } from '../../CEO/progress-reviewer.js';
import { type ResultReview } from '../../CEO/result-reviewer.js';
import { type ApprovalOutcome } from '../../CEO/approval-coordinator.js';
import { type RequestId } from '@virca/contracts';

const RID = 'req_1234567890' as RequestId;

function assessment(): ProgressAssessment {
  return {
    requestId: RID,
    status: 'Blocked',
    milestonesCompleted: 1,
    milestonesTotal: 3,
    blockers: ['Resource unavailable.'],
    consistencyIssues: [],
  };
}

function resultReview(): ResultReview {
  return {
    requestId: RID,
    recommendation: 'accept-with-limitations',
    criteriaMet: 2,
    criteriaTotal: 3,
    missingEvidence: ['No evidence for success criterion: "X".'],
    inconsistencies: [],
    rationale: 'Accepted with known limitations.',
  };
}

function pendingApproval(): ApprovalOutcome {
  return {
    requestId: RID,
    required: true,
    state: 'pending',
    pendingRequest: { requestId: RID, action: 'a', reason: 'r', impact: 'i', risk: 'k' },
  };
}

describe('ResponseCoordinator', () => {
  const coordinator = new ResponseCoordinator();

  test('progress update reflects verified assessment and blockers, Tier 1 → 0', () => {
    const res = coordinator.prepareProgressUpdate({
      requestId: RID,
      kind: 'progress-update',
      progress: assessment(),
    });
    assert.equal(res.fromTier, 1);
    assert.equal(res.toTier, 0);
    assert.equal(res.kind, 'progress-update');
    assert.equal(res.status, 'Blocked');
    assert.deepEqual([...res.blockers], ['Resource unavailable.']);
    assert.match(res.answerText, /1\/3/);
  });

  test('progress update surfaces a pending approval without inventing one', () => {
    const res = coordinator.prepareProgressUpdate({
      requestId: RID,
      kind: 'progress-update',
      progress: assessment(),
      approval: pendingApproval(),
    });
    assert.equal(res.pendingApprovals.length, 1);
  });

  test('final response states the reviewed recommendation and missing evidence verbatim', () => {
    const res = coordinator.prepareFinalResponse({
      requestId: RID,
      kind: 'final-response',
      result: resultReview(),
    });
    assert.equal(res.kind, 'final-response');
    assert.match(res.status, /accept-with-limitations/);
    assert.match(res.status, /2\/3/);
    assert.deepEqual([...res.limitations], ['No evidence for success criterion: "X".']);
  });

  test('final response does not claim full completion when criteria are unmet', () => {
    const res = coordinator.prepareFinalResponse({
      requestId: RID,
      kind: 'final-response',
      result: resultReview(),
    });
    assert.doesNotMatch(res.answerText, /fully complete/i);
  });

  test('progress update without a verified assessment fails closed', () => {
    assert.throws(() => {
      coordinator.prepareProgressUpdate({ requestId: RID, kind: 'progress-update' });
    }, /TypeError/);
  });

  test('final response without a verified review fails closed', () => {
    assert.throws(() => {
      coordinator.prepareFinalResponse({ requestId: RID, kind: 'final-response' });
    }, /TypeError/);
  });
});
