import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  selectModelByConstraints,
  chooseFallback,
  computeBackoff,
  shouldRetryProviderError,
  validateCredentialRef,
  containsRawSecret,
  checkTrustBoundary,
  minimizeContext,
  hasSensitiveField,
  updateHealthState,
  verifyCapabilityEvidence,
  buildModelAuditEvent,
  checkBudget,
  applyBudget,
  ProviderConcurrencyLimiter,
} from '../src/provider-architecture.js';

describe('model provider architecture', () => {
  it('selects model', () => {
    const decision = selectModelByConstraints(
      [{ modelId: 'm1', providerId: 'p1', capabilities: ['chat'], costPerMTok: 1, latencyMs: 10, healthy: true }],
      ['chat'],
    );
    assert.equal(decision?.selectedModelId, 'm1');
  });

  it('chooses fallback', () => {
    assert.equal(chooseFallback({ primary: 'm1', fallbacks: ['m2', 'm3'] }, 'm1'), 'm2');
  });

  it('computes backoff and retry', () => {
    const policy = { maxAttempts: 3, baseBackoffMs: 100, maxBackoffMs: 1000, retryableCategories: ['timeout'] as any };
    assert.equal(computeBackoff(policy, 1), 200);
    const err = { code: 'T', category: 'timeout', message: 't', retryable: true, providerId: 'p' } as any;
    assert.equal(shouldRetryProviderError(err, policy, 0), true);
  });

  it('validates credential ref', () => {
    assert.equal(validateCredentialRef({ refId: 'r', providerId: 'p', scope: 's' }), true);
    assert.equal(containsRawSecret('sk-test-placeholder'), true);
    assert.equal(checkTrustBoundary('p', ['p']), true);
  });

  it('minimizes context', () => {
    const out = minimizeContext({ a: 1, password: 'x' }, { allowedFields: ['a'] });
    assert.deepEqual(out, { a: 1 });
    assert.equal(hasSensitiveField({ password: 'x' }), true);
  });

  it('updates health', () => {
    const h = updateHealthState({ status: 'healthy', lastCheckedAt: 'now', failureCount: 2 }, false, 'later');
    assert.equal(h.status, 'unhealthy');
  });

  it('verifies capability evidence', () => {
    assert.equal(verifyCapabilityEvidence([{ providerId: 'p', capability: 'chat', verified: true, evidenceRef: 'e' }], 'p', 'chat'), true);
  });

  it('builds audit event', () => {
    const ev = buildModelAuditEvent({ event_id: 'e', request_id: 'r', model_id: 'm', provider_id: 'p', type: 'call', details: { token: 'secret' } });
    assert.equal((ev.details as any).token, '[redacted]');
  });

  it('checks budget and concurrency', () => {
    const b = { maxTokens: 10, maxCost: 10, usedTokens: 0, usedCost: 0 };
    assert.equal(checkBudget(b, 5, 5), true);
    const applied = applyBudget(b, 5, 5);
    assert.equal(applied.usedTokens, 5);
    const limiter = new ProviderConcurrencyLimiter(1);
    assert.equal(limiter.acquire(), true);
    assert.equal(limiter.acquire(), false);
    limiter.release();
    assert.equal(limiter.activeCount(), 0);
  });
});
