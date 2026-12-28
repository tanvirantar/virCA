import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateId, type CorrelationId } from '@virca/core';
import { validateNormalizedError } from '../src/index.js';

describe('Reproduction of sensitive key validation issue', () => {
  const validCorrelationId = generateId('cor') as CorrelationId;

  function validInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      code: 'VALID_CODE',
      category: 'validation',
      message: 'Valid message',
      retryable: false,
      correlationId: validCorrelationId,
      ...overrides,
    };
  }

  it('rejects accessToken as sensitive', () => {
    assert.throws(
      () => validateNormalizedError(validInput({ details: { accessToken: 'secret' } })),
      /prohibited sensitive credential keys/,
    );
  });

  it('rejects refreshToken as sensitive', () => {
    assert.throws(
      () => validateNormalizedError(validInput({ details: { refreshToken: 'secret' } })),
      /prohibited sensitive credential keys/,
    );
  });

  it('rejects clientSecret as sensitive', () => {
    assert.throws(
      () => validateNormalizedError(validInput({ details: { clientSecret: 'secret' } })),
      /prohibited sensitive credential keys/,
    );
  });

  it('accepts author as a non-sensitive key', () => {
    // author is not a credential and must not be treated as one.
    const result = validateNormalizedError(validInput({ details: { author: 'John Doe' } }));
    assert.equal(result.details?.author, 'John Doe');
  });

  it('accepts tokenizer as a non-sensitive key', () => {
    // tokenizer is not a credential and must not be treated as one.
    const result = validateNormalizedError(validInput({ details: { tokenizer: 'GPT-4' } }));
    assert.equal(result.details?.tokenizer, 'GPT-4');
  });
});
