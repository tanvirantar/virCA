import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConflict } from '../../CEO/COO/conflict-resolver.js';
import { classifyEscalation } from '../../CEO/COO/escalation-manager.js';
import { trackDepartmentStatus } from '../../CEO/COO/progress-monitor.js';

describe('package helper real behavior', () => {
  it('resolveConflict rejects empty input', () => {
    assert.throws(() => resolveConflict(''), /non-blank/);
  });

  it('resolveConflict keeps unresolved conflicts open', () => {
    const result = resolveConflict('two departments disagree');
    assert.equal(result.resolved, false);
  });

  it('classifyEscalation returns a concrete category', () => {
    assert.equal(classifyEscalation('needs user approval'), 'user-approval-required');
    assert.equal(classifyEscalation('security vulnerability'), 'security-escalation');
  });

  it('trackDepartmentStatus copies and validates statuses', () => {
    const input = { a: 'ready' };
    const result = trackDepartmentStatus(input);
    assert.deepEqual(result, input);
    assert.notEqual(result, input);
    assert.throws(() => trackDepartmentStatus({ a: 1 as any }), /string/);
  });
});