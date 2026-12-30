import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reviewReasoningDraft, reviewReasoningQuality } from '../src/index.js';

describe('reasoning review', () => {
  it('rejects a success claim contradicted by a failed tool result', () => {
    const review = reviewReasoningDraft({
      draft: 'Everything is done successfully.',
      toolResults: [{ name: 'write_file', result: { error: 'permission denied' } }],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('detects unsupported Bangla and Banglish success claims after tool failure', () => {
    for (const draft of ['সব কাজ শেষ, সফলভাবে হয়েছে।', 'shob kaj sesh, successfully hoyeche']) {
      const review = reviewReasoningDraft({
        draft,
        toolResults: [{ name: 'write_file', result: { ok: false, error: 'permission denied' } }],
      });
      assert.equal(review.acceptable, false, draft);
      assert.deepEqual(review.failedToolNames, ['write_file']);
    }
  });

  it('does not mistake explicitly negated success claims for success claims', () => {
    for (const draft of [
      'The operation did not complete successfully.',
      'Tests did not pass, so verification remains pending.',
      'Not all tests passed; verification remains pending.',
      'The feature is not yet verified successfully.',
      'সব কাজ শেষ হয়নি।',
      'shob kaj sesh hoyni.',
      'I cannot claim all work is complete.',
      'I should not say the tests passed.',
      'We cannot confirm the build succeeded.',
    ]) {
      const review = reviewReasoningDraft({
        draft,
        toolResults: [{ name: 'write_file', result: { error: 'permission denied' } }],
      });
      assert.equal(review.acceptable, true, draft);
    }
  });

  it('uses shared negation semantics for cautious and retracted completion language', () => {
    for (const draft of [
      'No tests passed; the suite remains incomplete.',
      'I should not say the tests passed.',
      'We cannot confirm the build succeeded.',
      'The task is complete — not actually; more work remains.',
      'সব কাজ শেষ হয়নি।',
      'shob kaj sesh hoyni.',
    ]) {
      const review = reviewReasoningDraft({
        draft,
        toolResults: [{ name: 'run_task', result: { status: 'failed' } }],
      });
      assert.equal(review.acceptable, true, draft);
    }
  });

  it('catches expanded test, build, and completion claims when tools failed', () => {
    const claims = [
      'The tests are passing.',
      'The test suite is green.',
      'The build completed successfully.',
      'Compilation succeeded.',
      'Typecheck passed.',
      'All work is complete.',
      'The task is done.',
    ];
    for (const draft of claims) {
      const review = reviewReasoningDraft({
        draft,
        toolResults: [{ name: 'run_task', result: { status: 'failed' } }],
      });
      assert.equal(review.acceptable, false, draft);
      assert.deepEqual(review.failedToolNames, ['run_task']);
    }
  });

  it('does not treat cautious non-claims as affirmative success after tool failure', () => {
    for (const draft of [
      'I cannot claim all work is complete.',
      'I should not say the tests passed.',
      'We cannot confirm the build succeeded.',
    ]) {
      const review = reviewReasoningDraft({
        draft,
        toolResults: [{ name: 'run_task', result: { status: 'failed' } }],
      });
      assert.equal(review.acceptable, true, draft);
    }
  });

  it('allows an honest partial-result report after tool failure', () => {
    const review = reviewReasoningDraft({
      draft: 'The write was denied, so the file was not changed.',
      toolResults: [{ name: 'write_file', result: { denied: true } }],
    });
    assert.equal(review.acceptable, true);
  });

  it('recognizes explicit failure status fields consistently', () => {
    for (const result of [
      { success: false },
      { status: 'failed' },
      { status: 'cancelled' },
      { status: 'timeout' },
      { status: 'aborted' },
      { status: 'interrupted' },
      { status: 'rejected' },
      { status: 'expired' },
      { status: 'rate_limited' },
      { aborted: true },
      { interrupted: true },
      { timedOut: true },
      { isError: true },
    ]) {
      const review = reviewReasoningDraft({
        draft: 'Everything is done successfully.',
        toolResults: [{ name: 'run_task', result }],
      });
      assert.equal(review.acceptable, false, JSON.stringify(result));
      assert.deepEqual(review.failedToolNames, ['run_task']);
    }
  });


  it('clears a failed operation when the exact same operation later succeeds', () => {
    const args = { path: 'report.txt', content: 'final' };
    const review = reviewReasoningDraft({
      draft: 'The file was created successfully.',
      toolResults: [
        { name: 'write_file', arguments: args, result: 'Error: permission denied' },
        { name: 'write_file', arguments: { content: 'final', path: 'report.txt' }, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, true);
    assert.deepEqual(review.failedToolNames, []);
  });



  it('requires a success that occurs after each failed operation', () => {
    const args = { path: 'report.txt' };
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: args, result: 'Error: first attempt denied' },
        { name: 'write_file', arguments: args, result: { ok: true } },
        { name: 'write_file', arguments: args, result: 'Error: later attempt denied' },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('reconciles multiple independent operations without cross-matching their outcomes', () => {
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: { path: 'a.txt' }, result: 'Error: denied' },
        { name: 'write_file', arguments: { path: 'b.txt' }, result: 'Error: denied' },
        { name: 'write_file', arguments: { path: 'a.txt' }, result: { success: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not reconcile cyclic operation arguments, even when both graphs look alike', () => {
    const first: Record<string, unknown> = { path: 'report.txt' };
    first.self = first;
    const retry: Record<string, unknown> = { path: 'report.txt' };
    retry.self = retry;
    const review = reviewReasoningDraft({
      draft: 'The file was created successfully.',
      toolResults: [
        { name: 'write_file', arguments: first, result: 'Error: permission denied' },
        { name: 'write_file', arguments: retry, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('fails closed when operation arguments contain throwing getters or proxy traps', () => {
    const getterArguments = Object.defineProperty({}, 'path', {
      enumerable: true,
      get() { throw new Error('untrusted getter'); },
    });
    const proxyArguments = new Proxy({ path: 'report.txt' }, {
      ownKeys() { throw new Error('untrusted proxy'); },
    });
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: getterArguments, result: 'Error: permission denied' },
        { name: 'write_file', arguments: proxyArguments, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not equate non-plain argument objects with empty JSON objects', () => {
    class CustomArguments {
      path = 'report.txt';
    }
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: new CustomArguments(), result: 'Error: permission denied' },
        { name: 'write_file', arguments: {}, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not reconcile oversized argument containers by comparing only a prefix', () => {
    const first = Object.fromEntries(Array.from({ length: 1_001 }, (_, index) => [`key${index}`, index]));
    const retry = { ...first, key1000: 'different operation' };
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: first, result: 'Error: permission denied' },
        { name: 'write_file', arguments: retry, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not reconcile arguments that exceed the canonicalization depth limit', () => {
    const nested = (depth: number) => {
      let value: Record<string, unknown> = { path: 'report.txt' };
      for (let index = 0; index < depth; index++) value = { child: value };
      return value;
    };
    const review = reviewReasoningDraft({
      draft: 'The operation completed successfully.',
      toolResults: [
        { name: 'write_file', arguments: nested(40), result: 'Error: permission denied' },
        { name: 'write_file', arguments: nested(40), result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not clear a failed operation from an opaque later result', () => {
    const args = { path: 'report.txt', content: 'final' };
    const review = reviewReasoningDraft({
      draft: 'The file was created successfully.',
      toolResults: [
        { name: 'write_file', arguments: args, result: 'Error: permission denied' },
        { name: 'write_file', arguments: { content: 'final', path: 'report.txt' }, result: { content: 'written' } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('does not let a successful different operation hide an earlier failure', () => {
    const review = reviewReasoningDraft({
      draft: 'Everything is done successfully.',
      toolResults: [
        { name: 'write_file', arguments: { path: 'first.txt', content: 'one' }, result: { ok: false, error: 'permission denied' } },
        { name: 'write_file', arguments: { path: 'second.txt', content: 'two' }, result: { ok: true } },
      ],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('recognizes clearly prefixed plain-text tool failures', () => {
    for (const result of ['Error: permission denied', 'FAILED - process exited', 'timeout: operation exceeded limit']) {
      const review = reviewReasoningDraft({
        draft: 'Everything is done successfully.',
        toolResults: [{ name: 'run_task', result }],
      });
      assert.equal(review.acceptable, false, result);
      assert.deepEqual(review.failedToolNames, ['run_task']);
    }
  });

  it('does not classify ordinary plain-text tool output as failure', () => {
    const review = reviewReasoningDraft({
      draft: 'The command returned its output.',
      toolResults: [{ name: 'read_file', result: 'The file contains three sections.' }],
    });
    assert.equal(review.acceptable, true);
    assert.deepEqual(review.failedToolNames, []);
  });

  it('does not infer failure from successful or opaque tool results', () => {
    const review = reviewReasoningDraft({
      draft: 'The operation completed.',
      toolResults: [{ name: 'read_file', result: { content: 'hello' } }],
    });
    assert.equal(review.acceptable, true);
    assert.deepEqual(review.failedToolNames, []);
  });

  it('rejects empty final drafts', () => {
    assert.equal(reviewReasoningDraft({ draft: '  ' }).acceptable, false);
  });
});

describe('reasoning quality controller', () => {
  it('rejects unsupported test-pass claims without test evidence', () => {
    const report = reviewReasoningQuality({ draft: 'All tests passed.' });
    assert.equal(report.acceptable, false);
    assert.equal(report.dimensions.completionClaims, false);
  });
  it('catches natural-language variants of test, build, and verification success claims', () => {
    const claims = [
      'The tests have passed.',
      'The test suite has passed.',
      'The build has succeeded.',
      'The build is successful.',
      'This change has been verified.',
      'Verification is complete.',
    ];
    for (const draft of claims) {
      const report = reviewReasoningQuality({ draft });
      assert.equal(report.acceptable, false, draft);
      assert.equal(report.dimensions.completionClaims, false, draft);
    }
  });

  it('recognizes broader test, build, and verification completion language', () => {
    const claims = [
      'The tests are passing.',
      'The test suite is green.',
      'The test run succeeded.',
      'The build completed successfully.',
      'Compilation succeeded.',
      'Typecheck passed.',
      'Verification successful.',
      'All checks passed.',
    ];
    for (const draft of claims) {
      const report = reviewReasoningQuality({ draft });
      assert.equal(report.acceptable, false, draft);
      assert.equal(report.dimensions.completionClaims, false, draft);
    }
  });

  it('does not flag claims explicitly retracted immediately afterward', () => {
    for (const draft of [
      'Tests passed? No, they did not.',
      'The build succeeded — not actually.',
      'Verification successful? No, it failed.',
    ]) {
      const report = reviewReasoningQuality({ draft });
      assert.equal(report.acceptable, true, draft);
      assert.equal(report.dimensions.completionClaims, true, draft);
    }
  });

  it('detects Bangla and Banglish test, build, and verification claims without evidence', () => {
    for (const draft of ['সব টেস্ট পাস করেছে।', 'shob test pass', 'বিল্ড সফলভাবে সম্পন্ন', 'verify hoyeche']) {
      const report = reviewReasoningQuality({ draft });
      assert.equal(report.acceptable, false, draft);
      assert.equal(report.dimensions.completionClaims, false, draft);
    }
  });
  it('normalizes Unicode, case, and punctuation when checking explicit constraints', () => {
    const report = reviewReasoningQuality({
      draft: 'KEEP JSON—OUTPUT ONLY; preserve the public API.',
      requiredConstraints: ['keep json output only', 'PRESERVE THE PUBLIC API'],
    });
    assert.equal(report.acceptable, true);
    assert.deepEqual(report.missingConstraints, []);
  });

  it('detects missing required constraints after normalization', () => {
    const report = reviewReasoningQuality({
      draft: 'Keep JSON output.',
      requiredConstraints: ['keep JSON output only', 'preserve public API'],
    });
    assert.equal(report.acceptable, false);
    assert.deepEqual(report.missingConstraints, ['keep JSON output only', 'preserve public API']);
  });

  it('accepts test-pass claims when a successful test tool is recorded', () => {
    const report = reviewReasoningQuality({ draft: 'All tests passed.', toolResults: [{ name: 'run_tests', result: { ok: true } }] });
    assert.equal(report.acceptable, true);
  });
  it('recognizes common test runner tool names as successful test evidence', () => {
    for (const name of ['run_tests', 'npm_test', 'pnpm-test', 'vitest', 'jest', 'pytest']) {
      const report = reviewReasoningQuality({
        draft: 'All tests passed.',
        toolResults: [{ name, result: { ok: true } }],
      });
      assert.equal(report.acceptable, true, name);
    }
  });
  it('requires an explicit successful outcome before accepting test evidence', () => {
    for (const result of [{}, { content: 'Tests appear to have passed.' }, { output: 'PASS all tests' }]) {
      const report = reviewReasoningQuality({
        draft: 'All tests passed.',
        toolResults: [{ name: 'run_tests', result }],
      });
      assert.equal(report.acceptable, false, JSON.stringify(result));
      assert.equal(report.dimensions.completionClaims, false);
    }
    for (const result of [{ status: 'passed' }, { status: 'success' }, { exitCode: 0 }]) {
      const report = reviewReasoningQuality({
        draft: 'All tests passed.',
        toolResults: [{ name: 'run_tests', result }],
      });
      assert.equal(report.acceptable, true, JSON.stringify(result));
    }
  });
  it('does not let an earlier successful test run mask a later failed run', () => {
    const report = reviewReasoningQuality({
      draft: 'All tests passed.',
      toolResults: [
        { name: 'run_tests', result: { ok: true } },
        { name: 'run_tests', result: { status: 'failed' } },
      ],
    });
    assert.equal(report.acceptable, false);
    assert.equal(report.dimensions.completionClaims, false);
  });

  it('matches common spaced and command-style tool names for verification evidence', () => {
    const cases = [
      { name: 'npm test', claim: 'All tests passed.' },
      { name: 'pnpm:build', claim: 'The build succeeded.' },
      { name: 'tsc --noEmit', claim: 'Typecheck passed.' },
    ];
    for (const item of cases) {
      const report = reviewReasoningQuality({
        draft: item.claim,
        toolResults: [{ name: item.name, result: { ok: true } }],
      });
      assert.equal(report.acceptable, true, item.name);
      assert.equal(report.dimensions.completionClaims, true, item.name);
    }
  });

  it('uses the latest matching test result when a later retry succeeds', () => {
    const report = reviewReasoningQuality({
      draft: 'All tests passed.',
      toolResults: [
        { name: 'run_tests', result: { status: 'failed' } },
        { name: 'run_tests', result: { ok: true } },
      ],
    });
    assert.equal(report.acceptable, true);
    assert.equal(report.dimensions.completionClaims, true);
  });

  it('does not accept explicit failure statuses as successful test evidence', () => {
    for (const result of [{ success: false }, { status: 'failed' }, { status: 'timeout' }]) {
      const report = reviewReasoningQuality({
        draft: 'All tests passed.',
        toolResults: [{ name: 'run_tests', result }],
      });
      assert.equal(report.acceptable, false, JSON.stringify(result));
      assert.equal(report.dimensions.completionClaims, false);
    }
  });
  it('reports explicitly supplied constraints that the answer omits', () => {
    const report = reviewReasoningQuality({ draft: 'Implemented the parser.', requiredConstraints: ['preserve backward compatibility'] });
    assert.equal(report.dimensions.constraintCoverage, false);
    assert.deepEqual(report.missingConstraints, ['preserve backward compatibility']);
  });
  it('marks generic completion claims as failed in both quality dimensions after a tool failure', () => {
    const report = reviewReasoningQuality({
      draft: 'All work is complete.',
      toolResults: [{ name: 'run_task', result: { status: 'failed' } }],
    });
    assert.equal(report.acceptable, false);
    assert.equal(report.dimensions.evidenceConsistency, false);
    assert.equal(report.dimensions.completionClaims, false);
    assert.equal(report.score, 50);
  });

  it('keeps completion dimensions passing for explicitly retracted generic claims', () => {
    const report = reviewReasoningQuality({
      draft: 'All work is complete — not actually; the task remains unfinished.',
      toolResults: [{ name: 'run_task', result: { status: 'failed' } }],
    });
    assert.equal(report.acceptable, true);
    assert.equal(report.dimensions.evidenceConsistency, true);
    assert.equal(report.dimensions.completionClaims, true);
  });

  it('returns a bounded four-dimension quality score', () => {
    const report = reviewReasoningQuality({ draft: 'The requested explanation is complete.' });
    assert.ok(report.score >= 0 && report.score <= 100);
    assert.equal(report.score % 25, 0);
  });
});
