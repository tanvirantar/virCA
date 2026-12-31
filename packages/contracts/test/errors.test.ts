import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError, generateId } from '@virca/core';
import {
  validateNormalizedError,
  toNormalizedError,
  ERROR_CATEGORIES,
  MAX_DETAILS_DEPTH,
  containsCredentials,
  isSensitiveKey,
  scrubText,
} from '../src/index.js';
describe('@virca/contracts - Normalized Error Contract & Validation', () => {
  const validCorrelationId = generateId('cor');
  function validInput(overrides = {}) {
    return {
      code: 'AUTH_PERMISSION_DENIED',
      category: 'authorization',
      message: 'The requested operation requires elevated permissions.',
      retryable: false,
      correlationId: validCorrelationId,
      ...overrides,
    };
  }
  function expectValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_NORMALIZED_ERROR');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid normalized error conforming to Plan 9 Section 14', () => {
    const raw = validInput();
    const result = validateNormalizedError(raw);
    assert.equal(result.code, 'AUTH_PERMISSION_DENIED');
    assert.equal(result.category, 'authorization');
    assert.equal(result.message, 'The requested operation requires elevated permissions.');
    assert.equal(result.retryable, false);
    assert.equal(result.correlationId, validCorrelationId);
    assert.equal(result.details, undefined);
    assert.equal(result.remediationAdvice, undefined);
  });
  it('accepts optional details and remediationAdvice fields', () => {
    const raw = validInput({
      details: { resourceId: 'res_123', attemptCount: 2 },
      remediationAdvice: 'Contact administrator for permission grant.',
    });
    const result = validateNormalizedError(raw);
    assert.deepEqual(result.details, { resourceId: 'res_123', attemptCount: 2 });
    assert.equal(result.remediationAdvice, 'Contact administrator for permission grant.');
  });
  it('covers all 10 canonical Plan 9 error categories', () => {
    assert.equal(ERROR_CATEGORIES.length, 10);
    for (const category of ERROR_CATEGORIES) {
      const err = validateNormalizedError(validInput({ category }));
      assert.equal(err.category, category);
    }
  });
  it('rejects unknown error categories fail-closed without echoing untrusted category', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ category: 'network' })),
      'not a canonical ErrorCategory',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ category: 'fatal' })),
      'not a canonical ErrorCategory',
    );
    // Does not echo untrusted category value in error message
    assert.throws(
      () => validateNormalizedError(validInput({ category: 'AIzaSySecretTokenCategory' })),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.message.includes('AIza'), false);
        return true;
      },
    );
  });
  it('rejects unknown fields fail-closed and redacts sensitive field names', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ unknownField: 'leaked' })),
      "Unknown field 'unknownField' is not permitted",
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ extra: { nested: true } })),
      "Unknown field 'extra' is not permitted",
    );
    // When unknown field name is a secret or sensitive key, it must not echo it
    assert.throws(
      () => validateNormalizedError(validInput({ apiKey: 'secret-val' })),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.message.includes('apiKey'), false);
        assert.equal(err.message, 'NormalizedError contains prohibited sensitive field');
        return true;
      },
    );
  });
  it('correctly distinguishes sensitive and non-sensitive unknown fields in validateNormalizedError', () => {
    // These should be rejected as sensitive (no field name in message)
    for (const key of ['accessToken', 'refreshToken', 'clientSecret']) {
      assert.throws(
        () => validateNormalizedError(validInput({ [key]: 'val' })),
        (err) => {
          assert(err instanceof VirError);
          assert.equal(err.message, 'NormalizedError contains prohibited sensitive field');
          return true;
        },
      );
    }
    // These should be rejected as unknown but NOT sensitive (field name echoed)
    for (const key of ['author', 'tokenizer']) {
      expectValidationError(
        () => validateNormalizedError(validInput({ [key]: 'val' })),
        `Unknown field '${key}' is not permitted`,
      );
    }
  });
  it('rejects non-object, null, or prototype-polluted input', () => {
    for (const value of [null, undefined, 'error', 123, true, []]) {
      expectValidationError(() => validateNormalizedError(value));
    }
  });
  it('rejects non-UPPER_SNAKE_CASE codes without echoing untrusted codes', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ code: 'camelCaseCode' })),
      'UPPER_SNAKE_CASE',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ code: 'kebab-case-code' })),
      'UPPER_SNAKE_CASE',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ code: 'code' })),
      'UPPER_SNAKE_CASE',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ code: '' })),
      'must be a non-empty string',
    );
    // Verify no untrusted code is echoed into error message
    assert.throws(
      () => validateNormalizedError(validInput({ code: 'bad-code-AIzaSy12345678901234567890' })),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.message.includes('AIza'), false);
        assert.equal(err.message, 'NormalizedError.code must be in UPPER_SNAKE_CASE format');
        return true;
      },
    );
  });
  it('rejects missing or invalid correlation IDs without leaking invalid strings', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ correlationId: 'invalid_id' })),
      'canonical correlation ID',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ correlationId: generateId('task') })),
      'canonical correlation ID',
    );
  });
  it('rejects non-boolean retryable flags', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ retryable: 'true' })),
      'explicit boolean',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ retryable: 1 })),
      'explicit boolean',
    );
  });
  it('rejects unscrubbed credentials in message or remediationAdvice across all Plan 10 patterns', () => {
    const sensitiveTokens = [
      'AIzaSyA1234567890123456789012345678901',
      'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij',
      'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
      'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
      'gho_abcdefghijklmnopqrstuvwxyz1234567890',
      'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz',
      'password: "SuperSecretPassword123!"',
      'secret = "top-secret-token-xyz"',
      'private_key: "-----BEGIN RSA PRIVATE KEY-----"',
    ];
    for (const token of sensitiveTokens) {
      expectValidationError(
        () => validateNormalizedError(validInput({ message: `Failed with ${token}` })),
        'unscrubbed credentials or secrets',
      );
      expectValidationError(
        () => validateNormalizedError(validInput({ remediationAdvice: `Check ${token}` })),
        'unscrubbed credentials or secrets',
      );
    }
  });
  it('rejects sensitive keys and unscrubbed credentials in details dictionary fail-closed', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { apiKey: 'secret-key' } })),
      'prohibited sensitive credential keys',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { password: 'user-pass' } })),
      'prohibited sensitive credential keys',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { nested: { secretToken: '123' } } })),
      'prohibited sensitive credential keys',
    );
    // Credential in innocent key name
    expectValidationError(
      () =>
        validateNormalizedError(
          validInput({
            details: { normalKey: 'AIzaSyA1234567890123456789012345678901' },
          }),
        ),
      'unscrubbed credentials or secrets',
    );
  });
  it('rejects circular references and excessive nesting depth in details in validateNormalizedError', () => {
    const circularObj: Record<string, unknown> = { key: 'val' };
    circularObj.self = circularObj;
    expectValidationError(
      () => validateNormalizedError(validInput({ details: circularObj })),
      'must not contain circular references',
    );
    let deepObj: Record<string, unknown> = { leaf: true };
    for (let i = 0; i <= MAX_DETAILS_DEPTH + 2; i++) {
      deepObj = { next: deepObj };
    }
    expectValidationError(
      () => validateNormalizedError(validInput({ details: deepObj })),
      'exceeds maximum allowed depth',
    );
  });
  it('rejects unsupported non-serializable value types in details', () => {
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { fn: () => undefined } })),
      'unsupported non-serializable value type',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { sym: Symbol('test') } })),
      'unsupported non-serializable value type',
    );
    expectValidationError(
      () => validateNormalizedError(validInput({ details: { big: 100n } })),
      'unsupported non-serializable value type',
    );
  });
  describe('toNormalizedError Robustness & Safety Guarantee', () => {
    it('never throws for null, undefined, primitives, arrays, or symbols', () => {
      const inputs = [
        null,
        undefined,
        42,
        'random error text',
        true,
        false,
        100n,
        Symbol('err'),
        [],
        [1, 2, 3],
        () => undefined,
      ];
      for (const input of inputs) {
        assert.doesNotThrow(() => {
          const res = toNormalizedError(input, validCorrelationId);
          assert.equal(typeof res.code, 'string');
          assert.equal(typeof res.category, 'string');
          assert.equal(typeof res.message, 'string');
          assert.equal(typeof res.retryable, 'boolean');
          assert.equal(res.correlationId.startsWith('cor_'), true);
        });
      }
    });
    it('never throws when fallbackCorrelationId is invalid or missing', () => {
      const badIds = [undefined, null, '', 'bad_id', 'task_12345678901', 12345, {}];
      for (const badId of badIds) {
        assert.doesNotThrow(() => {
          const res = toNormalizedError(new Error('fail'), badId as never);
          assert.equal(res.correlationId.startsWith('cor_'), true);
          assert.equal(res.correlationId.length >= 14, true);
        });
      }
    });
    it('never throws on pathological objects with throwing getters', () => {
      const trap = {
        get message() {
          throw new Error('getter bomb: message');
        },
        get code() {
          throw new Error('getter bomb: code');
        },
        get category() {
          throw new Error('getter bomb: category');
        },
        get retryable() {
          throw new Error('getter bomb: retryable');
        },
        get correlationId() {
          throw new Error('getter bomb: correlationId');
        },
        get details() {
          throw new Error('getter bomb: details');
        },
        get remediationAdvice() {
          throw new Error('getter bomb: advice');
        },
      };
      assert.doesNotThrow(() => {
        const res = toNormalizedError(trap, validCorrelationId);
        assert.equal(res.code, 'INTERNAL_UNHANDLED_ERROR');
        assert.equal(res.category, 'internal');
        assert.equal(res.retryable, false);
        assert.equal(res.correlationId, validCorrelationId);
      });
    });
    it('converts VirError with scrubbed fields, sensitive keys, and credentials redacted', () => {
      const virErr = new VirError(
        'Operation timed out with key AIzaSyA1234567890123456789012345678901',
        {
          code: 'WORKER_TIMEOUT',
          category: 'timeout',
          retryable: true,
          correlationId: validCorrelationId,
          remediationAdvice:
            'Please check auth token: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz',
          details: {
            apiKey: 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
            nested: {
              secretToken: 'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
              innocentVal: 'AIzaSyA1234567890123456789012345678901',
            },
          },
        },
      );
      const normalized = toNormalizedError(virErr, validCorrelationId);
      assert.equal(normalized.code, 'WORKER_TIMEOUT');
      assert.equal(normalized.category, 'timeout');
      assert.equal(normalized.retryable, true);
      assert.equal(normalized.message.includes('AIza'), false);
      assert.equal(normalized.message.includes('[REDACTED_SECRET]'), true);
      assert.equal(normalized.correlationId, validCorrelationId);
      assert.equal(normalized.remediationAdvice?.includes('Please check auth token:'), true);
      assert.equal(normalized.remediationAdvice?.includes('[REDACTED_SECRET]'), true);
      assert.equal(normalized.remediationAdvice?.includes('eyJhbGci'), false);
      const details = normalized.details as Record<string, unknown>;
      assert.equal(details.apiKey, '[REDACTED_SECRET]');
      const nested = details.nested as Record<string, unknown>;
      assert.equal(nested.secretToken, '[REDACTED_SECRET]');
      assert.equal(nested.innocentVal, '[REDACTED_SECRET]');
    });
    it('safely handles circular references and excessive depth in details without throwing', () => {
      const circular: Record<string, unknown> = { tag: 'circular' };
      circular.loop = circular;
      const resCircular = toNormalizedError(
        { message: 'err with circ', details: circular },
        validCorrelationId,
      );
      assert.equal((resCircular.details as Record<string, unknown>).tag, 'circular');
      assert.equal((resCircular.details as Record<string, unknown>).loop, '[CIRCULAR]');
      let deep: Record<string, unknown> = { leaf: 'bottom' };
      for (let i = 0; i <= MAX_DETAILS_DEPTH + 5; i++) {
        deep = { next: deep };
      }
      const resDeep = toNormalizedError(
        { message: 'err with deep', details: deep },
        validCorrelationId,
      );
      assert.ok(resDeep.details);
      // Recursively traversed into deep object should reach [TRUNCATED_DEPTH]
      let cur: unknown = resDeep.details;
      let foundTruncated = false;
      while (cur && typeof cur === 'object') {
        if ((cur as Record<string, unknown>).next === '[TRUNCATED_DEPTH]') {
          foundTruncated = true;
          break;
        }
        cur = (cur as Record<string, unknown>).next;
      }
      assert.equal(foundTruncated, true);
    });
    it('safely converts BigInt, Symbol, and Function values in details without throwing', () => {
      const complexDetails = {
        big: 1234567890123456789n,
        sym: Symbol('customSymbol'),
        fn: () => 'result',
      };
      const res = toNormalizedError(
        { message: 'complex types', details: complexDetails },
        validCorrelationId,
      );
      const details = res.details as Record<string, unknown>;
      assert.equal(details.big, '1234567890123456789');
      assert.equal(details.sym, '[Symbol]');
      assert.equal(details.fn, '[Function]');
    });
    it('correctly distinguishes sensitive and non-sensitive fields in details for toNormalizedError', () => {
      const input = {
        message: 'error',
        details: {
          accessToken: 'secret',
          refreshToken: 'secret',
          clientSecret: 'secret',
          author: 'John Doe',
          tokenizer: 'some-val',
        },
      };
      const normalized = toNormalizedError(input, validCorrelationId);
      const details = normalized.details as Record<string, unknown>;
      assert.equal(details.accessToken, '[REDACTED_SECRET]');
      assert.equal(details.refreshToken, '[REDACTED_SECRET]');
      assert.equal(details.clientSecret, '[REDACTED_SECRET]');
      assert.equal(details.author, 'John Doe');
      assert.equal(details.tokenizer, 'some-val');
    });
  });
  describe('Credential Detection & Scrubbing Helpers', () => {
    it('detects credentials accurately without RegExp lastIndex state pollution', () => {
      const text = 'Authorization: Bearer my-token-1234567890';
      assert.equal(containsCredentials(text), true);
      assert.equal(containsCredentials(text), true); // Consecutive calls must remain true
      assert.equal(containsCredentials('completely benign text with no secrets'), false);
    });
    it('detects sensitive key names wherever the secret word appears', () => {
      for (const key of [
        'apiKey',
        'accessToken',
        'user_password',
        'AUTHORIZATION',
        'db_credential',
        'privateKey',
        'clientSecret',
      ]) {
        assert.equal(isSensitiveKey(key), true, key);
      }
      for (const key of ['author', 'authored', 'tokenizer', 'monkey', 'id']) {
        assert.equal(isSensitiveKey(key), false, key);
      }
      // Unambiguous secret words are always sensitive, even with an innocent suffix.
      assert.equal(isSensitiveKey('passwordPolicy'), true);
    });
    it('scrubs credentials thoroughly', () => {
      const secret = 'ghp_1234567890abcdefghijklmnopqrstuvwxyz';
      const scrubbed = scrubText(`git token was ${secret}`);
      assert.equal(scrubbed.includes(secret), false);
      assert.equal(scrubbed.includes('[REDACTED_SECRET]'), true);
    });
  });
});
