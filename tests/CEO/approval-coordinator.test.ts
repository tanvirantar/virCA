import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalCoordinator } from '../../CEO/approval-coordinator.js';
import { DirectiveBuilder, type CEODirective } from '../../CEO/directive-builder.js';
import { type StrategicPlan } from '../../CEO/planning.js';
import { type RequestId } from '@virca/contracts';

function createDirective(
  overrides: Partial<Parameters<DirectiveBuilder['buildDirective']>[0]> = {},
): CEODirective {
  const plan: StrategicPlan = {
    requestId: 'req_1234567890' as RequestId,
    objective: 'Restricted migration action.',
    scope: 'Migrate data.',
    priority: 'High',
    constraints: [],
    successCriteria: [],
    dependencies: [],
    risks: ['Possible data loss.'],
  };
  return new DirectiveBuilder().buildDirective({
    plan,
    expectedOutcome: 'Data migrated.',
    approvalState: 'pending',
    ...overrides,
  });
}

describe('ApprovalCoordinator', () => {
  const coordinator = new ApprovalCoordinator();

  test('high-risk directive requires approval and stays pending — never assumed', () => {
    const outcome = coordinator.requestApproval(createDirective(), 'High');
    assert.equal(outcome.required, true);
    assert.equal(outcome.state, 'pending');
    assert.ok(outcome.pendingRequest);
    assert.equal(outcome.pendingRequest.requestId, 'req_1234567890');
  });

  test('already-approved directive does not require a new approval', () => {
    const directive = createDirective({ approvalState: 'approved' });
    assert.equal(coordinator.assessApprovalRequired(directive, 'Low'), false);
    const outcome = coordinator.requestApproval(directive, 'Low');
    assert.equal(outcome.required, false);
    assert.equal(outcome.state, 'approved');
  });

  test('restricted resource constraint triggers approval even at Medium risk', () => {
    const directive = createDirective({
      resourcePermissionConstraints: ['Restricted data disclosure.'],
    });
    assert.equal(coordinator.assessApprovalRequired(directive, 'Medium'), true);
  });

  test('only an explicit approve decision yields approved', () => {
    const outcome = coordinator.requestApproval(createDirective(), 'High');
    assert.equal(coordinator.recordUserDecision(outcome, 'approve'), 'approved');
    assert.equal(coordinator.recordUserDecision(outcome, 'reject'), 'pending');
    assert.equal(coordinator.recordUserDecision(outcome, 'modify'), 'pending');
    assert.equal(coordinator.recordUserDecision(outcome, 'cancel'), 'pending');
  });

  test('user consultation required by DecisionManager keeps directive pending', () => {
    const directive = createDirective({ approvalState: 'not-required' });
    const state = coordinator.resolveApprovalState(directive, {
      requestId: 'req_1234567890' as RequestId,
      decision: 'escalate-to-user',
      rationale: 'COO escalation.',
      userConsultationRequired: true,
    });
    assert.equal(state, 'pending');
  });

  test('approved directive state is preserved without consultation', () => {
    const directive = createDirective({ approvalState: 'approved' });
    assert.equal(coordinator.resolveApprovalState(directive), 'approved');
  });
});
