import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adviseFailureRecovery, classifyFailure } from '../src/index.js';

describe('failure recovery advice', () => {
  it('classifies common operational failures', () => {
    assert.equal(classifyFailure('permission denied'), 'permission');
    assert.equal(classifyFailure('ENOENT: file not found'), 'not_found');
    assert.equal(classifyFailure('revision conflict'), 'conflict');
    assert.equal(classifyFailure('request timed out'), 'timeout');
    assert.equal(classifyFailure('HTTP 429 rate limit'), 'rate_limit');
  });

  it('never marks a failed operation safe for automatic retry', () => {
    for (const error of ['permission denied', 'timeout', 'network connection failed', 'unknown error']) {
      const advice = adviseFailureRecovery(error);
      assert.equal(advice.retrySafe, false);
      assert.ok(advice.guidance.length >= 2);
    }
  });

  it('advises state inspection before retrying uncertain operations', () => {
    const advice = adviseFailureRecovery('network connection failed');
    assert.ok(advice.guidance.some((line) => line.includes('whether the remote operation may already have succeeded')));
  });
});
