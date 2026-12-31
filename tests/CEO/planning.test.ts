import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Planning } from '../../CEO/planning.js';
import { type UserRequest } from '@virca/contracts';
import { type RequestId, type ContractMetadata, type CorrelationId } from '@virca/core';
import { type RequestAnalysis } from '../../CEO/request-analyzer.js';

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

describe('Planning', () => {
  const planner = new Planning();

  test('creates a StrategicPlan from UserRequest and RequestAnalysis', () => {
    const req = createMockRequest('Implement the new feature.');
    const analysis: RequestAnalysis = {
      intent: 'Implement the new feature.',
      type: 'Creation',
      complexity: 'Medium',
      riskLevel: 'Low',
      requirements: [],
      risks: [],
      clarificationNeeded: false,
      clarificationRecommendation: undefined,
    };
    const plan = planner.createPlan(req, analysis);

    assert.equal(plan.objective, 'Complete the requested task: Implement the new feature.');
    assert.equal(plan.scope, 'Implement the new feature.');
    assert.equal(plan.priority, 'Medium');
    assert.ok(plan.constraints.length > 0);
    assert.ok(plan.successCriteria.length > 0);
  });

  test('assigns high priority for high complexity', () => {
    const req = createMockRequest('Complex multi-step project.');
    const analysis: RequestAnalysis = {
      intent: 'Complex multi-step project.',
      type: 'Project',
      complexity: 'High',
      riskLevel: 'Low',
      requirements: [],
      risks: [],
      clarificationNeeded: false,
      clarificationRecommendation: undefined,
    };
    const plan = planner.createPlan(req, analysis);
    assert.equal(plan.priority, 'High');
  });
});
