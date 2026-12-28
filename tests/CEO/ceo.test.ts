import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CEO, createCEORequestDirective } from '../../CEO/ceo.js';
import { type UserRequest } from '@virca/contracts';
import { type RequestId, type ContractMetadata, type CorrelationId } from '@virca/core';
import { type COOResponseStatus } from '../../CEO/coo-channel.js';
import { type COOProgressReport } from '../../CEO/progress-reviewer.js';
import { type COOFinalReport } from '../../CEO/result-reviewer.js';

const mockMetadata: ContractMetadata = {
  contractVersion: '1.0.0',
  createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  correlationId: 'cor_1234567890' as CorrelationId,
};

function createMockRequest(text: string): UserRequest {
  return {
    id: 'req_1234567890' as RequestId,
    metadata: mockMetadata,
    input: { text },
  };
}

test('CEO Controller skeleton re-exports successfully', () => {
  assert.ok(createCEORequestDirective, 'Function should be loaded');
});

describe('CEO Orchestrator (Step 2)', () => {
  test('successfully orchestrates flow from Request to COO Delegation (High Complexity, No Approval Required)', () => {
    const ceo = new CEO();
    const req = createMockRequest('Implement a new feature with detailed documentation.');

    // COO Endpoint mock
    const cooEndpoint = (directive: any): COOResponseStatus => {
      assert.equal(directive.requestReference, 'req_1234567890');
      assert.equal(directive.approvalState, 'not-required');
      return 'delivered';
    };

    const result = ceo.processRequest(req, cooEndpoint);

    assert.equal(result.outcome, 'delegated');
    assert.equal(result.response?.status, 'delivered');
  });

  test('successfully transitions to Awaiting Approval for high-risk requests', () => {
    const ceo = new CEO();
    // 'delete' + 'password' triggers high risk in RequestAnalyzer heuristic
    const req = createMockRequest('Delete all production database passwords immediately.');

    const cooEndpoint = (): COOResponseStatus => 'delivered';

    const result = ceo.processRequest(req, cooEndpoint);

    assert.equal(result.outcome, 'awaiting-approval');
  });

  test('handles clarification detours correctly', () => {
    const ceo = new CEO();
    const req = createMockRequest('Help'); // Too brief, triggers clarification

    const cooEndpoint = (): COOResponseStatus => 'delivered';

    const result = ceo.processRequest(req, cooEndpoint);

    assert.equal(result.outcome, 'clarification');
  });

  test('enforces strict hierarchy: CEO delegates only to COO', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');

    let callCount = 0;
    const cooEndpoint = (_directive: any): COOResponseStatus => {
      callCount++;
      return 'delivered';
    };

    ceo.processRequest(req, cooEndpoint);

    assert.equal(callCount, 1, 'CEO should have called COO exactly once');
    // Boundary verification: search prototype for direct department references
    const departments = (ceo as any).departments;
    assert.equal(departments, undefined, 'CEO should not have direct department references');
  });
});

describe('CEO Update and Result Handling (Step 3)', () => {
  const requestId = 'req_1234567890' as RequestId;

  test('successfully processes a valid progress update (On-track)', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOProgressReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      departmentReports: [],
      milestones: [{ name: 'M1', status: 'completed', evidence: ['Done'] }],
      blockers: [],
      summary: 'All good',
    };

    const response = ceo.handleCOOUpdate(report);
    assert.equal(response.kind, 'progress-update');
    assert.equal(response.status, 'On-track');
    assert.equal(response.requestId, requestId);
  });

  test('transitions to Blocked state when progress report contains blockers', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOProgressReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      departmentReports: [],
      milestones: [{ name: 'M1', status: 'blocked' }],
      blockers: ['Lack of access'],
      summary: 'Blocked on access',
    };

    const response = ceo.handleCOOUpdate(report);
    assert.equal(response.status, 'Blocked');
    // Verify lifecycle state
    const lifecycle = (ceo as any).requestHandler.getLifecycle();
    assert.equal(lifecycle.state, 'Blocked');
  });

  test('rejects progress report with RequestId mismatch', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOProgressReport = {
      fromTier: 2,
      toTier: 1,
      requestId: 'req_mismatch' as RequestId,
      departmentReports: [],
      milestones: [],
      blockers: [],
      summary: 'Mismatch',
    };

    assert.throws(() => ceo.handleCOOUpdate(report), /Report request mismatch/);
  });

  test('rejects progress report from incorrect tier (Hierarchy Bypass)', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: any = {
      fromTier: 3, // Department Tier
      toTier: 1,
      requestId,
      milestones: [],
      blockers: [],
      summary: 'Bypass',
    };

    assert.throws(() => ceo.handleCOOUpdate(report), /Hierarchy bypass rejected/);
  });

  test('successfully processes a valid final result (Completed)', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOFinalReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      overallStatus: 'succeeded',
      departmentReports: [],
      deliverables: [{ id: 'art_1' as any, type: 'doc', location: 'loc1' }],
      evidence: [
        'Objective fully achieved with documented evidence.',
        'All constraints honored without exception.',
        'Success criteria verified and accepted by CEO.',
      ],
      knownLimitations: [],
      summary: 'Finished successfully',
    };

    const response = ceo.handleCOOResult(report);
    assert.equal(response.kind, 'final-response');
    assert.match(response.status, /Recommendation: accept/);

    const lifecycle = (ceo as any).requestHandler.getLifecycle();
    assert.equal(lifecycle.state, 'Completed');
  });

  test('handles failed final result (Failed)', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOFinalReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      overallStatus: 'failed',
      departmentReports: [],
      deliverables: [],
      evidence: [],
      knownLimitations: ['Failed everything'],
      summary: 'Major failure',
    };

    const response = ceo.handleCOOResult(report);
    assert.match(response.status, /Recommendation: reject/);

    const lifecycle = (ceo as any).requestHandler.getLifecycle();
    assert.equal(lifecycle.state, 'Failed');
  });

  test('handles revision required and triggers re-delegation', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    let delegationCount = 0;
    const cooEndpoint = (_d: any) => {
      delegationCount++;
      return 'delivered' as COOResponseStatus;
    };
    ceo.processRequest(req, cooEndpoint);
    assert.equal(delegationCount, 1);

    // Report missing evidence triggers 'revision-required' recommendation
    const report: COOFinalReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      overallStatus: 'succeeded',
      departmentReports: [],
      deliverables: [{ id: 'art_1' as any, type: 'doc', location: 'loc1' }],
      evidence: [], // Missing evidence for criteria
      knownLimitations: [],
      summary: 'Claim success but no evidence',
    };

    const response = ceo.handleCOOResult(report, cooEndpoint);
    assert.match(response.status, /Recommendation: revision-required/);

    // Should have re-delegated
    assert.equal(delegationCount, 2);
    const lifecycle = (ceo as any).requestHandler.getLifecycle();
    assert.equal(lifecycle.state, 'In Progress'); // Transitioned back via Revision Required -> Delegated -> In Progress
  });

  test('rejects duplicate/unexpected reports when in terminal state', () => {
    const ceo = new CEO();
    const req = createMockRequest('Standard request');
    ceo.processRequest(req, (_d: any) => 'delivered');

    const report: COOFinalReport = {
      fromTier: 2,
      toTier: 1,
      requestId,
      overallStatus: 'succeeded',
      departmentReports: [],
      deliverables: [{ id: 'art_1' as any, type: 'doc', location: 'loc1' }],
      evidence: [
        'Objective fully achieved with documented evidence.',
        'All constraints honored without exception.',
        'Success criteria verified and accepted by CEO.',
      ],
      knownLimitations: [],
      summary: 'Finished successfully',
    };

    ceo.handleCOOResult(report); // Completes request

    // Try to send another report
    assert.throws(() => ceo.handleCOOResult(report), /Illegal lifecycle transition/);
  });
});
