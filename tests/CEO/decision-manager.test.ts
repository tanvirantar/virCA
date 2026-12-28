import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DecisionManager,
  type COOEscalation,
  type UserInstruction,
} from '../../CEO/decision-manager.js';
import { type StrategicPlan } from '../../CEO/planning.js';
import { type ProgressAssessment } from '../../CEO/progress-reviewer.js';
import { type RequestId } from '@virca/contracts';

function createPlan(priority: 'High' | 'Medium' | 'Low' = 'Medium'): StrategicPlan {
  return {
    requestId: 'req_1234567890' as RequestId,
    objective: 'Complete the requested task.',
    scope: 'Task scope.',
    priority,
    constraints: [],
    successCriteria: [],
    dependencies: [],
    risks: [],
  };
}

function createAssessment(status: ProgressAssessment['status']): ProgressAssessment {
  return {
    requestId: 'req_1234567890' as RequestId,
    status,
    milestonesCompleted: 0,
    milestonesTotal: 1,
    blockers: status === 'Blocked' ? ['blocker'] : [],
    consistencyIssues: status === 'At-risk' ? ['issue'] : [],
  };
}

describe('DecisionManager', () => {
  const manager = new DecisionManager();

  test('continues when no escalation, blocker, or new instruction exists', () => {
    const record = manager.decide({ plan: createPlan(), progress: createAssessment('On-track') });
    assert.equal(record.decision, 'continue');
    assert.equal(record.requestId, 'req_1234567890');
    assert.equal(record.userConsultationRequired, false);
  });

  test('replans when progress is Blocked', () => {
    const record = manager.decide({ plan: createPlan(), progress: createAssessment('Blocked') });
    assert.equal(record.decision, 'replan');
  });

  test('escalates to User on COO escalation (Tier 2 → 1) and requires consultation', () => {
    const escalation: COOEscalation = {
      fromTier: 2,
      toTier: 1,
      requestId: 'req_1234567890' as RequestId,
      reason: 'Resource unavailable.',
    };
    const record = manager.decide({ plan: createPlan(), escalation });
    assert.equal(record.decision, 'escalate-to-user');
    assert.equal(record.userConsultationRequired, true);
  });

  test('rejects escalation not from the COO boundary', () => {
    const bad: COOEscalation = {
      fromTier: 3 as unknown as 2,
      toTier: 1,
      requestId: 'req_1234567890' as RequestId,
      reason: 'Direct department escalation.',
    };
    assert.throws(
      () => manager.decide({ plan: createPlan(), escalation: bad }),
      /Hierarchy bypass rejected/,
    );
  });

  test('reassesses priority to High when the COO rejected the directive', () => {
    const record = manager.decide({
      plan: createPlan('Low'),
      cooResponse: { requestReference: 'req_1234567890' as RequestId, status: 'rejected' },
    });
    assert.equal(record.decision, 'reassess-priority');
    assert.equal(record.newPriority, 'High');
  });

  test('a new User instruction triggers replan', () => {
    const instruction: UserInstruction = {
      requestId: 'req_1234567890' as RequestId,
      text: 'Change scope.',
    };
    const record = manager.decide({ plan: createPlan(), userInstruction: instruction });
    assert.equal(record.decision, 'replan');
  });

  test('rejects malformed input fail-closed', () => {
    assert.throws(() => {
      manager.decide({} as never);
    }, /TypeError/);
  });
});
