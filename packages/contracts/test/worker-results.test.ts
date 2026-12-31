/**
 * Unit tests for the Worker Result Contract & Validator (Plan 9 Section 10).
 * Covers required fields, canonical IDs, metadata, valid status values, and unknown-field rejection.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKER_RESULT_STATUSES,
  validateWorkerResult,
  generateId,
  MAX_OUTPUT_DEPTH,
  MAX_RESULT_ARTIFACTS,
  MAX_RESULT_ERRORS,
} from '../src/index.js';
import { VirError } from '@virca/core';
const CREATED_AT = '2026-07-14T12:00:00.000Z';
function validError(code = 'TOOL_TIMEOUT') {
  return {
    code,
    category: 'timeout',
    message: 'Tool exceeded its deadline.',
    retryable: true,
    correlationId: generateId('cor'),
  };
}
function validArtifact() {
  return {
    id: generateId('art'),
    type: 'text/markdown',
    location: 'workspace/reports/analysis.md',
    checksum: 'a'.repeat(64),
  };
}
function validResultInput(): Record<string, any> {
  return {
    id: generateId('res'),
    metadata: {
      contractVersion: '1.0.0',
      createdAt: CREATED_AT,
      correlationId: generateId('cor'),
    },
    status: 'succeeded',
    output: { summary: 'Static analysis complete', lintWarnings: 0 },
    warnings: ['One optional check was skipped.'],
    artifacts: [validArtifact()],
  };
}
function expectResultError(fn: () => unknown, message: string) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof VirError, 'expected a VirError');
    const e = error;
    assert.equal(e.code, 'INVALID_WORKER_RESULT');
    assert.equal(e.category, 'validation');
    assert.equal(e.retryable, false);
    assert.equal(e.message, message);
    return true;
  });
}
describe('@virca/contracts - Worker Result Contract & Validation', () => {
  it('accepts a valid succeeded result and returns a deeply frozen record', () => {
    const raw = validResultInput();
    const result = validateWorkerResult(raw);
    assert.ok(result.id.startsWith('res_'));
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(result.output, { summary: 'Static analysis complete', lintWarnings: 0 });
    assert.equal(result.artifacts?.[0]?.id.startsWith('art_'), true);
    assert.equal(result.metadata.contractVersion, '1.0.0');
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.metadata));
    assert.ok(Object.isFrozen(result.output));
    assert.ok(Object.isFrozen(result.artifacts));
    assert.ok(Object.isFrozen(result.artifacts?.[0]));
    // Nested output cannot be mutated.
    assert.equal(Reflect.set(result.output, 'summary', 'tampered'), false);
  });
  it('accepts all three canonical status values with their required companions', () => {
    assert.deepEqual([...WORKER_RESULT_STATUSES], ['succeeded', 'failed', 'partial']);
    const partial = validateWorkerResult({ ...validResultInput(), status: 'partial' });
    assert.equal(partial.status, 'partial');
    const failed = validateWorkerResult({
      ...validResultInput(),
      status: 'failed',
      output: undefined,
      errors: [validError()],
    });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.errors?.length, 1);
    assert.equal(failed.output, undefined);
  });
  it('rejects unknown status values without echoing them', () => {
    for (const bad of ['success', 'SUCCEEDED', 'cancelled', '', null, 1]) {
      expectResultError(
        () => validateWorkerResult({ ...validResultInput(), status: bad }),
        'WorkerResult.status must be one of "succeeded", "failed", or "partial".',
      );
    }
  });
  it('enforces Plan 9 Section 10 success/failure semantics', () => {
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), output: undefined }),
      'WorkerResult with status "succeeded" must include an output.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), status: 'failed', errors: [] }),
      'WorkerResult with status "failed" must include at least one error.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), status: 'failed', errors: undefined }),
      'WorkerResult with status "failed" must include at least one error.',
    );
  });
  it('requires id, metadata, and status and rejects non-plain objects', () => {
    for (const bad of [null, undefined, [], 'result', 42]) {
      expectResultError(() => validateWorkerResult(bad), 'WorkerResult must be a plain object.');
    }
    for (const field of ['id', 'metadata', 'status']) {
      const raw = validResultInput();
      delete raw[field];
      expectResultError(() => validateWorkerResult(raw), `WorkerResult requires a ${field} field.`);
    }
  });
  it('requires a canonical ResultId and validates the metadata envelope', () => {
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), id: generateId('task') }),
      'WorkerResult.id must be a canonical res_ identifier.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), id: 'res_short' }),
      'WorkerResult.id must be a canonical res_ identifier.',
    );
    assert.throws(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          metadata: {
            contractVersion: '2.0.0',
            createdAt: CREATED_AT,
            correlationId: generateId('cor'),
          },
        }),
      (error) => error instanceof VirError && error.code === 'INVALID_CONTRACT_METADATA',
    );
  });
  it('rejects unknown and sensitive fields fail-closed', () => {
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), durationMs: 1200 }),
      'WorkerResult contains unknown field.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          accessToken: 'sk-test-placeholder',
        }),
      'WorkerResult contains prohibited sensitive field.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          artifacts: [{ id: generateId('art'), type: 'text/plain', location: 'a.txt', size: 3 }],
        }),
      'ArtifactReference contains unknown field.',
    );
    assert.throws(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          accessToken: 'sk-test-placeholder',
        }),
      (error) => !(error instanceof Error) || !error.message.includes('sk-'),
    );
  });
  it('validates errors with the shared NormalizedError validator and rejects malformed entries', () => {
    assert.throws(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          errors: [{ code: 'lowercase', category: 'timeout' }],
        }),
      (error) =>
        error instanceof VirError &&
        error.code === 'INVALID_WORKER_RESULT' &&
        error.message === 'WorkerResult.errors[0] must be a valid NormalizedError.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), errors: 'none' }),
      'WorkerResult.errors must be an array.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          errors: Array(MAX_RESULT_ERRORS + 1).fill(validError()),
        }),
      'WorkerResult.errors exceeds the maximum count.',
    );
  });
  it('validates warnings and artifact references', () => {
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), warnings: [42] }),
      'WorkerResult.warnings[0] must be a string within the length limit.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), artifacts: 'none' }),
      'WorkerResult.artifacts must be an array.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          artifacts: Array(MAX_RESULT_ARTIFACTS + 1).fill(validArtifact()),
        }),
      'WorkerResult.artifacts exceeds the maximum count.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          artifacts: [{ id: generateId('art'), type: 'text/plain', location: '../etc/passwd' }],
        }),
      'ArtifactReference.location must not contain traversal sequences.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          artifacts: [
            { id: generateId('art'), type: 'text/plain', location: 'a.txt', checksum: 'not-hex!' },
          ],
        }),
      'ArtifactReference.checksum must be a hex digest.',
    );
    expectResultError(
      () =>
        validateWorkerResult({
          ...validResultInput(),
          artifacts: [{ type: 'text/plain', location: 'a.txt' }],
        }),
      'ArtifactReference requires an id field.',
    );
  });
  it('rejects non-serializable, sensitive-keyed, or oversized output', () => {
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), output: 1n }),
      'WorkerResult.output must be JSON-compatible.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), output: NaN }),
      'WorkerResult.output must not contain non-finite numbers.',
    );
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), output: { apiKey: 'x' } }),
      'WorkerResult.output contains prohibited sensitive key.',
    );
    let deep: unknown = 'leaf';
    for (let i = 0; i <= MAX_OUTPUT_DEPTH; i++) deep = { nested: deep };
    expectResultError(
      () => validateWorkerResult({ ...validResultInput(), output: deep }),
      'WorkerResult.output exceeds the maximum nesting depth.',
    );
    // Null is a valid explicit output for a succeeded result.
    const withNull = validateWorkerResult({ ...validResultInput(), output: null });
    assert.equal(withNull.output, null);
  });
});
