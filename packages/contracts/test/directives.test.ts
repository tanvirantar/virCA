/**
 * Unit tests for the CEO Directive Contract & Validator (Plan 9 Section 9).
 * Covers required fields, canonical IDs, valid field types, and unknown or sensitive field rejection.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCEODirective,
  generateId,
  MIN_DIRECTIVE_PRIORITY,
  MAX_DIRECTIVE_PRIORITY,
  MAX_DIRECTIVE_TEXT_LENGTH,
  MAX_DIRECTIVE_LIST_ITEMS,
} from '../src/index.js';
import { VirError } from '@virca/core';
function validDirectiveInput(): Record<string, any> {
  return {
    requestId: generateId('req'),
    objective: 'Eliminate all circular dependencies in the core packages',
    constraints: ['Do not change the public API', 'Keep zero runtime dependencies'],
    acceptanceCriteria: ['Dependency graph is acyclic', 'All tests pass'],
    priority: 2,
  };
}
function expectDirectiveError(fn: () => unknown, message: string) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof VirError, 'expected a VirError');
    const directiveError = error;
    assert.equal(directiveError.code, 'INVALID_CEO_DIRECTIVE');
    assert.equal(directiveError.category, 'validation');
    assert.equal(directiveError.retryable, false);
    assert.equal(directiveError.message, message);
    return directiveError;
  }
  assert.fail(`expected INVALID_CEO_DIRECTIVE: ${message}`);
}
describe('@virca/contracts - CEO Directive Contract & Validation', () => {
  it('accepts a valid directive and returns a deeply frozen record', () => {
    const directive = validateCEODirective(validDirectiveInput());
    assert.equal(directive.requestId.startsWith('req_'), true);
    assert.equal(directive.objective, 'Eliminate all circular dependencies in the core packages');
    assert.deepEqual(directive.constraints, [
      'Do not change the public API',
      'Keep zero runtime dependencies',
    ]);
    assert.deepEqual(directive.acceptanceCriteria, [
      'Dependency graph is acyclic',
      'All tests pass',
    ]);
    assert.equal(directive.priority, 2);
    assert.deepEqual(Object.keys(directive).sort(), [
      'acceptanceCriteria',
      'constraints',
      'objective',
      'priority',
      'requestId',
    ]);
    assert.ok(Object.isFrozen(directive));
    assert.ok(Object.isFrozen(directive.constraints));
    assert.ok(Object.isFrozen(directive.acceptanceCriteria));
  });
  it('does not share mutable list state with the untrusted input', () => {
    const raw = validDirectiveInput();
    const directive = validateCEODirective(raw);
    const constraints = raw.constraints;
    constraints.push('Injected after validation');
    assert.equal(directive.constraints.length, 2);
  });
  it('accepts the full priority scale and rejects values outside it', () => {
    assert.equal(MIN_DIRECTIVE_PRIORITY, 1);
    assert.equal(MAX_DIRECTIVE_PRIORITY, 10);
    for (const priority of [1, 5, 10]) {
      assert.equal(validateCEODirective({ ...validDirectiveInput(), priority }).priority, priority);
    }
    const message =
      'CEORequestDirective.priority must be an integer between 1 (highest) and 10 (lowest).';
    for (const priority of [0, 11, -1, 1.5, Number.NaN, '2', null, true]) {
      expectDirectiveError(
        () => validateCEODirective({ ...validDirectiveInput(), priority }),
        message,
      );
    }
  });
  it('rejects non-plain objects, arrays, and null', () => {
    for (const bad of [null, undefined, [], 'directive', 42, true]) {
      expectDirectiveError(
        () => validateCEODirective(bad),
        'CEORequestDirective must be a plain object.',
      );
    }
  });
  it('requires every Plan 9 Section 9 field', () => {
    for (const field of [
      'requestId',
      'objective',
      'constraints',
      'acceptanceCriteria',
      'priority',
    ]) {
      const raw = validDirectiveInput();
      delete raw[field];
      expectDirectiveError(
        () => validateCEODirective(raw),
        `CEORequestDirective requires a ${field} field.`,
      );
    }
  });
  it('requires a canonical RequestId without echoing the invalid value', () => {
    const message = 'CEORequestDirective.requestId must be a canonical RequestId (req_...).';
    for (const id of [generateId('task'), generateId('dir'), 'req_short', '', 42, null, {}]) {
      const error = expectDirectiveError(
        () => validateCEODirective({ ...validDirectiveInput(), requestId: id }),
        message,
      );
      assert.deepEqual(error.details, { field: 'requestId' });
    }
  });
  it('rejects unknown and sensitive fields fail-closed without exposing them', () => {
    const error = expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), departmentId: 'dept_engineering' }),
      'CEORequestDirective contains unknown field.',
    );
    assert.deepEqual(error.details, { field: 'departmentId' });
    // Regression guard: secret-bearing names are caught wherever the secret word appears.
    for (const key of ['apiKey', 'accessToken', 'user_password', 'authorization']) {
      const sensitiveError = expectDirectiveError(
        () =>
          validateCEODirective({
            ...validDirectiveInput(),
            [key]: 'sk-test-placeholder',
          }),
        'CEORequestDirective contains prohibited sensitive field.',
      );
      assert.deepEqual(sensitiveError.details, { field: '[redacted]' }, key);
      assert.equal(JSON.stringify(sensitiveError).includes('sk-'), false, key);
      assert.equal(sensitiveError.message.includes(key), false, key);
    }
  });
  it('does not classify legitimate field names that contain a secret word as sensitive', () => {
    // `author` and `tokenizer` are not credentials; they are simply unknown directive fields.
    for (const key of ['author', 'tokenizer', 'authorizedBy']) {
      const error = expectDirectiveError(
        () => validateCEODirective({ ...validDirectiveInput(), [key]: 'harmless' }),
        'CEORequestDirective contains unknown field.',
      );
      assert.deepEqual(error.details, { field: key });
    }
  });
  it('requires a non-empty objective of type string', () => {
    const message = 'CEORequestDirective.objective must be a non-empty string.';
    for (const objective of ['', '   ', 42, null, undefined, { text: 'x' }, ['x']]) {
      expectDirectiveError(
        () => validateCEODirective({ ...validDirectiveInput(), objective }),
        message,
      );
    }
  });
  it('requires both lists to be arrays of non-blank strings', () => {
    for (const field of ['constraints', 'acceptanceCriteria']) {
      const typeMessage = `CEORequestDirective.${field} must be an array of strings.`;
      for (const bad of ['none', { length: 1 }, 42, null]) {
        expectDirectiveError(
          () => validateCEODirective({ ...validDirectiveInput(), [field]: bad }),
          typeMessage,
        );
      }
      const itemMessage = `CEORequestDirective.${field}[1] must be a non-empty string.`;
      for (const badItem of [42, null, '', '  ']) {
        expectDirectiveError(
          () =>
            validateCEODirective({
              ...validDirectiveInput(),
              [field]: ['valid item', badItem],
            }),
          itemMessage,
        );
      }
    }
  });
  it('accepts empty constraints while keeping the field required', () => {
    const directive = validateCEODirective({
      ...validDirectiveInput(),
      constraints: [],
    });
    assert.deepEqual(directive.constraints, []);
    assert.ok(Object.isFrozen(directive.constraints));
    // The field is still mandatory: absent is not the same as empty.
    const raw = validDirectiveInput();
    delete raw.constraints;
    expectDirectiveError(
      () => validateCEODirective(raw),
      'CEORequestDirective requires a constraints field.',
    );
    // A non-array is still rejected even though an empty array is accepted.
    expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), constraints: 'none' }),
      'CEORequestDirective.constraints must be an array of strings.',
    );
  });
  it('rejects empty acceptance criteria', () => {
    const error = expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), acceptanceCriteria: [] }),
      'CEORequestDirective.acceptanceCriteria must contain at least one item.',
    );
    assert.deepEqual(error.details, { field: 'acceptanceCriteria' });
    // Items supplied alongside an empty list position are still validated item by item.
    expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), constraints: ['ok', ''] }),
      'CEORequestDirective.constraints[1] must be a non-empty string.',
    );
  });
  it('rejects credentials embedded in directive text without echoing them', () => {
    const objectiveMessage =
      'CEORequestDirective.objective must not contain credentials or secrets.';
    expectDirectiveError(
      () =>
        validateCEODirective({
          ...validDirectiveInput(),
          objective: 'Use api_key=sk-test-placeholder for the audit',
        }),
      objectiveMessage,
    );
    const listMessage =
      'CEORequestDirective.constraints[0] must not contain credentials or secrets.';
    const error = expectDirectiveError(
      () =>
        validateCEODirective({
          ...validDirectiveInput(),
          constraints: ['password: hunter2'],
        }),
      listMessage,
    );
    assert.equal(error.message.includes('hunter2'), false);
    assert.deepEqual(error.details, { field: 'constraints', index: 0 });
  });
  it('enforces resource ceilings for text length and list size', () => {
    const longText = 'a'.repeat(MAX_DIRECTIVE_TEXT_LENGTH + 1);
    expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), objective: longText }),
      'CEORequestDirective.objective exceeds the maximum length.',
    );
    // Exactly at the limit is accepted.
    assert.equal(
      validateCEODirective({
        ...validDirectiveInput(),
        objective: 'a'.repeat(MAX_DIRECTIVE_TEXT_LENGTH),
      }).objective.length,
      MAX_DIRECTIVE_TEXT_LENGTH,
    );
    const items = Array(MAX_DIRECTIVE_LIST_ITEMS + 1).fill('criterion');
    expectDirectiveError(
      () => validateCEODirective({ ...validDirectiveInput(), acceptanceCriteria: items }),
      'CEORequestDirective.acceptanceCriteria exceeds the maximum item count.',
    );
    assert.equal(
      validateCEODirective({
        ...validDirectiveInput(),
        acceptanceCriteria: Array(MAX_DIRECTIVE_LIST_ITEMS).fill('criterion'),
      }).acceptanceCriteria.length,
      MAX_DIRECTIVE_LIST_ITEMS,
    );
  });
});
