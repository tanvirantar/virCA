import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { RequestAnalyzer } from '../../CEO/request-analyzer.js';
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

describe('RequestAnalyzer', () => {
  const analyzer = new RequestAnalyzer();

  test('extracts intent from the first sentence', () => {
    const req = createMockRequest('Implement a new feature. This is extra detail.');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.intent, 'Implement a new feature');
  });

  test('classifies request as Maintenance', () => {
    const req = createMockRequest('Fix the bug in the login system.');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.type, 'Maintenance');
  });

  test('classifies request as Research', () => {
    const req = createMockRequest('Research the best practices for ESM.');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.type, 'Research');
  });

  test('classifies request as Creation', () => {
    const req = createMockRequest('Create a new React component.');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.type, 'Creation');
  });

  test('assesses complexity as High for long requests', () => {
    const longText = 'a'.repeat(1001);
    const req = createMockRequest(longText);
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.complexity, 'High');
  });

  test('identifies destructive risks', () => {
    const req = createMockRequest('Delete all temporary files.');
    const analysis = analyzer.analyze(req);
    assert.ok(analysis.risks.includes('Potential destructive operation detected'));
    assert.equal(analysis.riskLevel, 'Medium');
  });

  test('identifies high risk for multiple sensitive items', () => {
    const req = createMockRequest('Remove the secret password file.');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.riskLevel, 'High');
    assert.equal(analysis.risks.length, 2);
  });

  test('flags clarification needed for very short requests', () => {
    const req = createMockRequest('Help');
    const analysis = analyzer.analyze(req);
    assert.equal(analysis.clarificationNeeded, true);
    assert.ok(analysis.clarificationRecommendation);
  });
});
