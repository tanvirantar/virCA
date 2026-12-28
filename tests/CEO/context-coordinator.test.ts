import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ContextCoordinator } from '../../CEO/context-coordinator.js';
import { type UserRequest } from '@virca/contracts';
import { type RequestId, type CorrelationId } from '@virca/core';

const mockMetadata = {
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

describe('ContextCoordinator', () => {
  const coordinator = new ContextCoordinator();

  test('identifies conversation context when requested', () => {
    const req = createMockRequest('Referencing our previous conversation, please proceed.');
    const bundle = coordinator.determineContext(req);
    assert.ok(bundle.conversationContext);
    assert.equal(bundle.contextReliability, 'High');
  });

  test('identifies project context', () => {
    const req = createMockRequest('Update the project roadmap.');
    const bundle = coordinator.determineContext(req);
    assert.ok(bundle.projectContext);
  });

  test('marks low reliability for sensitive requests', () => {
    const req = createMockRequest('Use this api_key for the request.');
    const bundle = coordinator.determineContext(req);
    assert.equal(bundle.contextReliability, 'Low');
    assert.equal(bundle.clarificationNeeded, true);
    assert.match(bundle.clarificationRecommendation!, /sensitive/i);
  });

  test('marks low reliability for destructive requests', () => {
    const req = createMockRequest('Delete the main directory.');
    const bundle = coordinator.determineContext(req);
    assert.equal(bundle.contextReliability, 'Low');
    assert.equal(bundle.clarificationNeeded, true);
    assert.match(bundle.clarificationRecommendation!, /destructive/i);
  });

  test('freezes the resulting bundle', () => {
    const req = createMockRequest('Standard request');
    const bundle = coordinator.determineContext(req);
    assert.throws(() => {
      (bundle as any).requestId = 'new_id';
    }, /TypeError/);
  });
});
