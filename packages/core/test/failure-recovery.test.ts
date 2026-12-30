import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adviseFailureRecovery, adaptRecoveryStrategies, classifyFailure, selectRecoveryStrategies, createRecoveryLedger, recordRecoveryFailure, recordRecoverySuccess, summarizeRecoveryLedger, recoveryArgumentFingerprint } from '../src/index.js';

describe('failure recovery advice', () => {
  it('classifies common operational failures', () => {
    assert.equal(classifyFailure('permission denied'), 'permission');
    assert.equal(classifyFailure('ENOENT: file not found'), 'not_found');
    assert.equal(classifyFailure('revision conflict'), 'conflict');
    assert.equal(classifyFailure('request timed out'), 'timeout');
    assert.equal(classifyFailure('HTTP 429 rate limit'), 'rate_limit');
  });

  it('classifies hostile failure objects safely and records a bounded fallback summary', () => {
    const hostile = new Proxy({}, { get() { throw new Error('hostile getter'); }, ownKeys() { throw new Error('hostile keys'); } });
    assert.equal(classifyFailure(hostile), 'unknown');
    const ledger = createRecoveryLedger();
    const entry = recordRecoveryFailure(ledger, 'tool', {}, hostile);
    assert.equal(entry.category, 'unknown');
    assert.equal(entry.lastFailure, 'unknown');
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

describe('run-local recovery learning ledger', () => {
  it('tracks repeated failures and recommends a different approach', () => {
    const ledger = createRecoveryLedger();
    recordRecoveryFailure(ledger, 'read_file', { path: 'missing.txt' }, 'not found');
    recordRecoveryFailure(ledger, 'read_file', { path: 'missing.txt' }, 'not found');
    const summary = summarizeRecoveryLedger(ledger);
    assert.equal(summary.length, 1);
    assert.ok(summary[0].includes('Do not repeat the same arguments'));
  });

  it('clears the matching failure after a successful operation', () => {
    const ledger = createRecoveryLedger();
    recordRecoveryFailure(ledger, 'read_file', { path: 'a.txt' }, 'not found');
    recordRecoveryFailure(ledger, 'read_file', { path: 'a.txt' }, 'not found');
    recordRecoverySuccess(ledger, 'read_file', { path: 'a.txt' });
    assert.deepEqual(summarizeRecoveryLedger(ledger), []);
  });

  it('uses stable argument fingerprints regardless of object key order', () => {
    const ledger = createRecoveryLedger();
    recordRecoveryFailure(ledger, 'tool', { a: 1, b: 2 }, 'timeout');
    const entry = recordRecoveryFailure(ledger, 'tool', { b: 2, a: 1 }, 'timeout');
    assert.equal(entry.failures, 2);
  });


  it('fails closed on cyclic, deep, oversized, accessor, and proxy arguments', () => {
    const cyclic: any = {}; cyclic.self = cyclic;
    const deep: any = {}; let cursor = deep;
    for (let index = 0; index < 35; index++) { cursor.next = {}; cursor = cursor.next; }
    const accessor = Object.defineProperty({}, 'secret', { enumerable: true, get() { throw new Error('getter executed'); } });
    const hostile = new Proxy({}, { ownKeys() { throw new Error('proxy trap'); } });
    const oversized = Array.from({ length: 1001 }, (_, index) => index);
    for (const value of [cyclic, deep, accessor, hostile, oversized]) {
      assert.equal(recoveryArgumentFingerprint(value), undefined);
    }
  });

  it('does not merge uncomparable failures or clear them after unrelated success', () => {
    const ledger = createRecoveryLedger();
    const cyclic: any = {}; cyclic.self = cyclic;
    const first = recordRecoveryFailure(ledger, 'tool', cyclic, 'timeout');
    const second = recordRecoveryFailure(ledger, 'tool', cyclic, 'timeout');
    assert.notEqual(first.fingerprint, second.fingerprint);
    recordRecoverySuccess(ledger, 'tool', cyclic);
    assert.equal(ledger.entries.length, 2);
    recordRecoverySuccess(ledger, 'tool', { valid: true });
    assert.equal(ledger.entries.length, 2);
  });

  it('bounds retained failure history', () => {
    const ledger = createRecoveryLedger();
    for (let i = 0; i < 60; i++) recordRecoveryFailure(ledger, 'tool', { i }, 'unknown');
    assert.equal(ledger.entries.length, 50);
  });
});

describe('adaptive recovery strategy ranking', () => {
  it('deprioritizes alternatives with repeated same-category failures', () => {
    const selection = selectRecoveryStrategies('file not found', 'read_file', [
      { name: 'list_directory', description: 'List files in a directory', readOnly: true },
      { name: 'glob_files', description: 'Find files by pattern', readOnly: true },
    ]);
    const adapted = adaptRecoveryStrategies(selection, [
      { toolName: 'list_directory', category: 'not_found', failures: 4 },
      { toolName: 'glob_files', category: 'timeout', failures: 9 },
    ]);
    assert.equal(adapted.alternatives[0].name, 'glob_files');
    assert.ok(adapted.alternatives[1].reason.includes('historically failed 4 times'));
    assert.equal(adapted.automaticExecutionAllowed, false);
  });

  it('does not penalize unrelated failure categories or block historical alternatives', () => {
    const selection = selectRecoveryStrategies('file not found', 'read_file', [
      { name: 'list_directory', description: 'List files in a directory', readOnly: true },
    ]);
    const adapted = adaptRecoveryStrategies(selection, [
      { toolName: 'list_directory', category: 'timeout', failures: 10 },
    ]);
    assert.equal(adapted.alternatives.length, 1);
    assert.ok(!adapted.alternatives[0].reason.includes('historically failed'));
  });
});
