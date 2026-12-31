/**
 * Unit tests for the Task Contract & Validator (Plan 9 Section 8).
 * Covers required fields, canonical IDs, metadata, valid status values, and unknown-field rejection.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_STATUSES,
  validateTask,
  generateId,
  MIN_TASK_PRIORITY,
  MAX_TASK_PRIORITY,
} from '../src/index.js';
import { VirError } from '@virca/core';
const CREATED_AT = '2026-07-14T12:00:00.000Z';
const UPDATED_AT = '2026-07-14T12:00:01.000Z';
function validTaskInput(): Record<string, any> {
  return {
    id: generateId('task'),
    requestId: generateId('req'),
    metadata: {
      contractVersion: '1.0.0',
      createdAt: CREATED_AT,
      correlationId: generateId('cor'),
    },
    title: 'Execute static analysis',
    description: 'Verify zero lint warnings and zero circular dependencies.',
    status: 'created',
    priority: 1,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
  };
}
function expectTaskValidationError(fn: () => unknown, message: string) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof VirError, 'expected a VirError');
    const virError = error;
    assert.equal(virError.code, 'INVALID_TASK');
    assert.equal(virError.category, 'validation');
    assert.equal(virError.retryable, false);
    assert.equal(virError.message, message);
    return true;
  });
}
describe('@virca/contracts - Task Contract & Validation', () => {
  it('accepts a valid Task and returns a deeply frozen record', () => {
    const raw = validTaskInput();
    const task = validateTask(raw);
    assert.ok(task.id.startsWith('task_'));
    assert.ok(task.requestId.startsWith('req_'));
    assert.equal(task.title, raw.title);
    assert.equal(task.description, raw.description);
    assert.equal(task.status, 'created');
    assert.equal(task.priority, 1);
    assert.equal(task.createdAt, CREATED_AT);
    assert.equal(task.updatedAt, UPDATED_AT);
    assert.equal(task.metadata.contractVersion, '1.0.0');
    assert.ok(Object.isFrozen(task));
    assert.ok(Object.isFrozen(task.metadata));
  });
  it('returns a deeply immutable Task: nested metadata cannot be mutated', () => {
    const raw = validTaskInput();
    const task = validateTask(raw);
    // Mutating the validated task's metadata must fail without altering it.
    assert.equal(Reflect.set(task.metadata, 'contractVersion', '9.9.9'), false);
    assert.equal(Reflect.set(task.metadata, 'correlationId', 'cor_0000000000000000'), false);
    assert.equal(Reflect.defineProperty(task.metadata, 'source', { value: 'x' }), false);
    assert.equal(Reflect.deleteProperty(task.metadata, 'createdAt'), false);
    assert.equal(task.metadata.contractVersion, '1.0.0');
    assert.equal(task.metadata.source, undefined);
    // Strict-mode assignment must throw rather than silently succeed.
    assert.throws(
      () =>
        Reflect.apply(
          function () {
            'use strict';
            this.contractVersion = '9.9.9';
          },
          task.metadata,
          [],
        ),
      TypeError,
    );
    // Mutating the original untrusted input must not affect the validated task.
    raw.metadata.contractVersion = '9.9.9';
    assert.equal(task.metadata.contractVersion, '1.0.0');
  });
  it('rejects non-plain objects, arrays, and null', () => {
    for (const bad of [null, undefined, [], 'task', 42, true]) {
      expectTaskValidationError(() => validateTask(bad), 'Task must be a plain object.');
    }
    expectTaskValidationError(() => validateTask(() => {}), 'Task must be a plain object.');
  });
  it('requires every Plan 9 Section 8 field', () => {
    for (const field of [
      'id',
      'requestId',
      'metadata',
      'title',
      'description',
      'status',
      'priority',
      'createdAt',
      'updatedAt',
    ]) {
      const raw = validTaskInput();
      delete raw[field];
      expectTaskValidationError(() => validateTask(raw), `Task requires a ${field} field.`);
    }
  });
  it('rejects unknown and sensitive fields fail-closed', () => {
    const withUnknown = { ...validTaskInput(), assignee: 'worker-1' };
    expectTaskValidationError(() => validateTask(withUnknown), 'Task contains unknown field.');
    const withSensitive = {
      ...validTaskInput(),
      apiKey: 'sk-test-placeholder',
    };
    expectTaskValidationError(
      () => validateTask(withSensitive),
      'Task contains prohibited sensitive field.',
    );
    // Ensure the sensitive value is never echoed in the error.
    assert.throws(
      () => validateTask(withSensitive),
      (error) => !(error instanceof Error) || !error.message.includes('sk-'),
    );
  });
  it('rejects secret-bearing key names wherever the secret word appears', () => {
    // Regression: an anchored pattern only caught keys that *start* with a secret word,
    // so `accessToken` and `user_password` passed the sensitive-field check.
    const secretValue = 'sk-test-placeholder';
    const message = 'Task contains prohibited sensitive field.';
    for (const key of [
      'accessToken',
      'refreshToken',
      'clientSecret',
      'user_password',
      'authorization',
    ]) {
      assert.throws(
        () => validateTask({ ...validTaskInput(), [key]: secretValue }),
        (error) => {
          assert.ok(error instanceof VirError, key);
          const taskError = error;
          assert.equal(taskError.code, 'INVALID_TASK', key);
          assert.equal(taskError.message, message, key);
          // Neither the secret value nor the field name is exposed.
          assert.deepEqual(taskError.details, { field: '[redacted]' }, key);
          return true;
        },
      );
    }
  });
  it('does not classify legitimate fields that merely contain a secret word as sensitive', () => {
    // `author`, `tokenizer`, and `authorizedBy` are not credentials. They are still not Task
    // fields, so they are rejected as unknown fields with the accurate message, and the
    // resulting error is a normal unknown-field error rather than a redacted sensitive one.
    for (const key of ['author', 'tokenizer', 'authorizedBy']) {
      assert.throws(
        () => validateTask({ ...validTaskInput(), [key]: 'harmless value' }),
        (error) => {
          assert.ok(error instanceof VirError, key);
          const taskError = error;
          assert.equal(taskError.code, 'INVALID_TASK', key);
          assert.equal(taskError.message, 'Task contains unknown field.', key);
          assert.deepEqual(taskError.details, { field: key }, key);
          return true;
        },
      );
    }
    // Every legitimate Task field name is unaffected by the shared helper.
    const task = validateTask(validTaskInput());
    assert.equal(task.title, 'Execute static analysis');
    assert.ok(Object.isFrozen(task));
    assert.ok(Object.isFrozen(task.metadata));
  });
  it('requires canonical TaskId and RequestId identifiers', () => {
    const badId = { ...validTaskInput(), id: generateId('req') };
    expectTaskValidationError(
      () => validateTask(badId),
      'Task.id must be a canonical TaskId (task_...).',
    );
    const badRequestId = { ...validTaskInput(), requestId: generateId('task') };
    expectTaskValidationError(
      () => validateTask(badRequestId),
      'Task.requestId must be a canonical RequestId (req_...).',
    );
    const malformed = { ...validTaskInput(), id: 'task-short' };
    expectTaskValidationError(
      () => validateTask(malformed),
      'Task.id must be a canonical TaskId (task_...).',
    );
  });
  it('validates the metadata envelope with the shared metadata validator', () => {
    const missingCorrelation = {
      ...validTaskInput(),
      metadata: { contractVersion: '1.0.0', createdAt: CREATED_AT },
    };
    assert.throws(
      () => validateTask(missingCorrelation),
      (error) => {
        assert.ok(error instanceof VirError);
        assert.equal(error.code, 'INVALID_CONTRACT_METADATA');
        return true;
      },
    );
    const incompatible = {
      ...validTaskInput(),
      metadata: {
        contractVersion: '2.0.0',
        createdAt: CREATED_AT,
        correlationId: generateId('cor'),
      },
    };
    assert.throws(
      () => validateTask(incompatible),
      (error) => {
        assert.ok(error instanceof VirError);
        assert.equal(error.code, 'INVALID_CONTRACT_METADATA');
        return true;
      },
    );
  });
  it('accepts every canonical TaskStatus and rejects anything else', () => {
    for (const status of TASK_STATUSES) {
      const task = validateTask({ ...validTaskInput(), status });
      assert.equal(task.status, status);
    }
    assert.equal(TASK_STATUSES.length, 9);
    for (const bad of ['complete', 'DONE', '', 'created ', null, 1, undefined]) {
      expectTaskValidationError(
        () => validateTask({ ...validTaskInput(), status: bad }),
        'Task.status must be one of the canonical TaskStatus values.',
      );
    }
  });
  it('enforces the priority scale and UTC timestamps', () => {
    for (const priority of [MIN_TASK_PRIORITY, 5, MAX_TASK_PRIORITY]) {
      assert.equal(validateTask({ ...validTaskInput(), priority }).priority, priority);
    }
    for (const priority of [0, 11, 1.5, 'high', null, NaN]) {
      expectTaskValidationError(
        () => validateTask({ ...validTaskInput(), priority }),
        'Task.priority must be an integer between 1 (highest) and 10 (lowest).',
      );
    }
    for (const bad of ['2026-07-14T12:00:00', '2026-07-14', '2026-07-14T12:00:00+02:00', 123]) {
      expectTaskValidationError(
        () => validateTask({ ...validTaskInput(), createdAt: bad }),
        'Task.createdAt must be an ISO 8601 UTC timestamp ending in Z.',
      );
      expectTaskValidationError(
        () => validateTask({ ...validTaskInput(), updatedAt: bad }),
        'Task.updatedAt must be an ISO 8601 UTC timestamp ending in Z.',
      );
    }
  });
  it('rejects blank titles and non-string descriptions', () => {
    for (const title of ['', '   ', null, 42]) {
      expectTaskValidationError(
        () => validateTask({ ...validTaskInput(), title }),
        'Task.title must be a non-empty string.',
      );
    }
    expectTaskValidationError(
      () => validateTask({ ...validTaskInput(), description: undefined }),
      'Task.description must be a string.',
    );
  });
});
