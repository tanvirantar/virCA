import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adviseFailureRecovery, classifyFailure, selectRecoveryStrategies } from '../src/index.js';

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

describe('alternative recovery strategy selection', () => {
  it('prefers read-only alternatives and never authorizes automatic execution', () => {
    const result = selectRecoveryStrategies('file not found', 'read_file', [
      { name: 'list_directory', description: 'List directory contents', readOnly: true },
      { name: 'write_file', description: 'Write file', readOnly: false, needsPermission: true },
      { name: 'delete_file', description: 'Delete file', destructive: true },
    ]);
    assert.equal(result.inspectFirst, true);
    assert.equal(result.automaticExecutionAllowed, false);
    assert.deepEqual(result.alternatives.map((item) => item.name), ['list_directory']);
    assert.equal(result.blocked.length, 2);
  });

  it('does not suggest the same failed tool or permission-gated alternatives', () => {
    const result = selectRecoveryStrategies('permission denied', 'write_file', [
      { name: 'write_file', description: 'write', readOnly: false },
      { name: 'edit_file', description: 'edit file', needsPermission: true },
      { name: 'read_file', description: 'Read file contents', readOnly: true },
    ]);
    assert.deepEqual(result.alternatives.map((item) => item.name), ['read_file']);
    assert.ok(result.blocked.some((item) => item.name === 'edit_file'));
  });
});
