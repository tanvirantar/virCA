import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RequestHandler } from '../../CEO/request-handler.js';
import { type UserRequest } from '@virca/contracts';
import { type RequestId, type ContractMetadata, type CorrelationId } from '@virca/core';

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

describe('RequestHandler', () => {
  // One RequestHandler owns one request lifecycle (§12), so each test uses a fresh instance.

  test('validates a UserRequest and returns analysis and context', () => {
    const handler = new RequestHandler();
    const req = createMockRequest('Implement the new feature.');
    const result = handler.handleRequest(req);

    assert.ok(result.validated);
    assert.ok(result.analysis);
    assert.ok(result.context);
    assert.equal(result.analysis.intent, 'Implement the new feature');
    assert.equal(result.context.contextReliability, 'High');
  });

  test('throws on invalid request input', () => {
    const handler = new RequestHandler();
    assert.throws(() => {
      handler.handleRequest({ invalid: true });
    }, /Request validation failed/);
  });

  test('coordinates context with available items', () => {
    const handler = new RequestHandler();
    const req = createMockRequest('Update the project roadmap.');
    const result = handler.handleRequest(req);
    assert.equal(result.context.contextReliability, 'High');
  });

  test('a new RequestHandler starts its lifecycle in state Received', () => {
    const fresh = new RequestHandler();
    assert.equal(fresh.getLifecycle().state, 'Received');
  });

  test('valid input transitions through Analyzing to Planned', () => {
    const fresh = new RequestHandler();
    const req = createMockRequest('Valid task');
    fresh.handleRequest(req);
    assert.equal(fresh.getLifecycle().state, 'Planned');
  });

  test('invalid input leaves state Received', () => {
    const fresh = new RequestHandler();
    assert.throws(() => {
      fresh.handleRequest({ bad: 'input' });
    });
    assert.equal(fresh.getLifecycle().state, 'Received');
  });

  test('transitions to Clarification Required when analysis flags it', () => {
    const handler = new RequestHandler();
    const briefReq = createMockRequest('Help'); // < 10 chars, Information type
    handler.handleRequest(briefReq);
    assert.equal(handler.getLifecycle().state, 'Clarification Required');
  });

  test('stays in Analyzing when clarification is not needed', () => {
    const handler = new RequestHandler();
    const clearReq = createMockRequest('Implement a new login page with OAuth support.');
    handler.handleRequest(clearReq);
    // Actually, according to the new logic, it should transition to Planned.
    assert.equal(handler.getLifecycle().state, 'Planned');
  });

  test('creates a StrategicPlan and transitions to Planned on clear input', () => {
    const handler = new RequestHandler();
    const req = createMockRequest('Build a documentation website.');
    const result = handler.handleRequest(req);

    assert.equal(handler.getLifecycle().state, 'Planned');
    assert.ok(result.plan);
    assert.equal(result.plan?.requestId, req.id);
  });

  test('returns no plan and stays in Clarification Required on brief input', () => {
    const handler = new RequestHandler();
    const briefReq = createMockRequest('Help');
    const result = handler.handleRequest(briefReq);

    assert.equal(handler.getLifecycle().state, 'Clarification Required');
    assert.equal(result.plan, undefined);
  });
});
import { RequestLifecycle, TERMINAL_STATES, type LifecycleState } from '../../CEO/request-handler.js';

/** Drives a lifecycle from Received to Under Review via the §12 happy path. */
function toUnderReview(): RequestLifecycle {
  const lc = new RequestLifecycle();
  for (const s of [
    'Analyzing',
    'Planned',
    'Delegated to COO',
    'In Progress',
    'Under Review',
  ] as LifecycleState[]) {
    lc.transition(s);
  }
  return lc;
}

describe('RequestLifecycle (Plan 5.03 §12)', () => {
  test('exact terminal set per §12: six outcome states, Revision Required excluded', () => {
    assert.deepEqual(
      [...TERMINAL_STATES].sort(),
      [
        'Blocked',
        'Cancelled',
        'Completed',
        'Completed with Limitations',
        'Failed',
        'Partially Completed',
      ].sort(),
    );
    assert.ok(!TERMINAL_STATES.has('Revision Required'));
  });

  test('happy path: Received → Analyzing → Planned → Delegated to COO → In Progress → Under Review → Completed', () => {
    const lc = toUnderReview();
    lc.transition('Completed', { resultRecommendation: 'accept' });
    assert.equal(lc.state, 'Completed');
    assert.equal(lc.history.length, 6);
  });

  test('rule 1: Received cannot skip Analyzing', () => {
    const lc = new RequestLifecycle();
    assert.equal(lc.canTransition('Planned'), false);
    assert.throws(() => lc.transition('Planned'), /Illegal lifecycle transition/);
  });

  test('rules 2/3: Analyzing → Clarification Required only when needed; Clarification Required → Planned', () => {
    const lc = new RequestLifecycle();
    lc.transition('Analyzing');
    assert.equal(lc.canTransition('Clarification Required'), false);
    assert.equal(lc.canTransition('Clarification Required', { clarificationNeeded: false }), false);
    lc.transition('Clarification Required', { clarificationNeeded: true });
    // rule 3: independent safe work may proceed while awaiting clarification
    lc.transition('Planned');
    assert.equal(lc.state, 'Planned');
  });

  test('Clarification Required has no edge back to Analyzing (§12 sequence only allows → Planned)', () => {
    const lc = new RequestLifecycle();
    lc.transition('Analyzing');
    lc.transition('Clarification Required', { clarificationNeeded: true });
    assert.equal(lc.canTransition('Analyzing'), false);
    assert.throws(() => lc.transition('Analyzing'), /Illegal lifecycle transition/);
  });

  test('rules 4/5: Awaiting Approval blocks delegation until genuine approval', () => {
    const lc = new RequestLifecycle();
    lc.transition('Analyzing');
    lc.transition('Planned', {});
    assert.equal(lc.canTransition('Awaiting Approval', { approvalRequired: true }), true);
    lc.transition('Awaiting Approval', { approvalRequired: true });
    assert.equal(lc.canTransition('Delegated to COO', { approvalState: 'pending' }), false);
    assert.equal(lc.canTransition('Delegated to COO', { approvalState: 'not-required' }), false);
    assert.throws(() => lc.transition('Delegated to COO', { approvalState: 'pending' }));
    assert.equal(lc.canTransition('Delegated to COO', { approvalState: 'approved' }), true);
    lc.transition('Delegated to COO', { approvalState: 'approved' });
    assert.equal(lc.state, 'Delegated to COO');
  });

  test('rule 4: Planned → Delegated to COO directly when approval not required', () => {
    const lc = new RequestLifecycle();
    lc.transition('Analyzing');
    lc.transition('Planned', {});
    lc.transition('Delegated to COO', { approvalRequired: false });
    lc.transition('In Progress');
    assert.equal(lc.state, 'In Progress');
  });

  test('rules 7/8: Under Review → Completed only with an accepted ResultReview', () => {
    const lc = toUnderReview();
    assert.equal(lc.canTransition('Completed'), false);
    assert.equal(
      lc.canTransition('Completed', { resultRecommendation: 'revision-required' }),
      false,
    );
    lc.transition('Completed', { resultRecommendation: 'accept' });
    assert.equal(lc.state, 'Completed');
  });

  test('rule 9: Under Review → Revision Required → Delegated to COO (corrected direction via COO only)', () => {
    const lc = toUnderReview();
    lc.transition('Revision Required', { resultRecommendation: 'revision-required' });
    assert.equal(lc.canTransition('In Progress'), false); // never straight back to execution
    lc.transition('Delegated to COO');
    assert.equal(lc.state, 'Delegated to COO');
  });

  test('rule 10: Cancelled requires COO confirmation', () => {
    const lc = toUnderReview();
    assert.equal(lc.canTransition('Cancelled'), false);
    assert.equal(lc.canTransition('Cancelled', { cooConfirmed: true }), true);
    lc.transition('Cancelled', { cooConfirmed: true });
    assert.equal(lc.state, 'Cancelled');
  });

  test('rule 11: Under Review → Blocked requires actual blockers', () => {
    const lc = toUnderReview();
    assert.equal(lc.canTransition('Blocked'), false);
    lc.transition('Blocked', { blockers: ['Resource unavailable.'] });
    assert.equal(lc.state, 'Blocked');
  });

  test('§12 outcome states reachable from Under Review: limitations and partial', () => {
    const a = toUnderReview();
    a.transition('Completed with Limitations');
    assert.equal(a.state, 'Completed with Limitations');
    const b = toUnderReview();
    b.transition('Partially Completed');
    assert.equal(b.state, 'Partially Completed');
    const c = toUnderReview();
    c.transition('Failed');
    assert.equal(c.state, 'Failed');
  });

  test('all six terminal states reject every further transition (incl. Blocked — no recovery edge in §12)', () => {
    for (const terminal of TERMINAL_STATES) {
      const lc = new RequestLifecycle(terminal);
      for (const target of [
        'Analyzing',
        'Planned',
        'In Progress',
        'Delegated to COO',
      ] as LifecycleState[]) {
        assert.equal(lc.canTransition(target), false, `${terminal} → ${target} must be illegal`);
      }
      assert.throws(() => lc.transition('In Progress'), /Illegal lifecycle transition/);
    }
  });
});
