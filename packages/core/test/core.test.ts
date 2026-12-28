/**
 * Unit Tests for @virca/core (Remediation Baseline)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateId,
  generateBrandedId,
  isValidId,
  asBrand,
  VirError,
  classifyError,
  sanitizeMessage,
  runWithCorrelation,
  getCorrelationContext,
  getCurrentCorrelationId,
} from '../src/index.js';

describe('@virca/core Foundation Tests', () => {
  describe('Canonical Identity (id.ts) & Branded Types (types.ts)', () => {
    it('generates unique valid IDs with expected prefixes', () => {
      const reqId = generateId('req');
      assert.match(reqId, /^req_[0-9a-z]+$/);
      assert.equal(isValidId(reqId, 'req'), true);

      const dirId = generateId('dir');
      assert.match(dirId, /^dir_[0-9a-z]+$/);
      assert.equal(isValidId(dirId, 'dir'), true);

      const wtskId = generateId('wtsk');
      assert.match(wtskId, /^wtsk_[0-9a-z]+$/);
      assert.equal(isValidId(wtskId, 'wtsk'), true);
    });

    it('generates and casts branded IDs per Plan 9 Section 5', () => {
      // Inferred branded IDs from @virca/core single authoritative generator
      const reqId = generateBrandedId('req');
      assert.equal(isValidId(reqId, 'req'), true);

      const resId = generateBrandedId('res');
      assert.equal(isValidId(resId, 'res'), true);

      const artId = generateBrandedId('art');
      assert.equal(isValidId(artId, 'art'), true);

      const audId = generateBrandedId('aud');
      assert.equal(isValidId(audId, 'aud'), true);

      // Explicit backward-compatible generic override
      const brandedReqId = generateBrandedId<'RequestId'>('req');
      assert.equal(isValidId(brandedReqId, 'req'), true);

      const brandedManual = asBrand<string, 'RequestId'>('req_manual123456');
      assert.equal(isValidId(brandedManual, 'req'), true);
    });

    it('rejects invalid or mismatched prefixes and unsafe characters', () => {
      const reqId = generateId('req');
      assert.equal(isValidId(reqId, 'asn'), false);
      assert.equal(isValidId('invalid_string'), false);
      assert.equal(isValidId('unknown_1234567890'), false);

      // Rejects unsafe special characters, punctuation, whitespace, wrong format
      assert.equal(isValidId('req_!@#$%^&*()', 'req'), false);
      assert.equal(isValidId('req_invalid/path', 'req'), false);
      assert.equal(isValidId('req_with space', 'req'), false);
      assert.equal(isValidId('req_short'), false);
      assert.equal(isValidId('req_UPPERCASE12345'), false);
      assert.equal(isValidId('req_'), false);
      assert.equal(isValidId('req_123_456'), false);
      assert.equal(isValidId(null), false);
      assert.equal(isValidId(undefined), false);
      assert.equal(isValidId(12345), false);
      assert.equal(isValidId({}), false);
    });
  });

  describe('Normalized Errors (errors.ts)', () => {
    it('instantiates VirError with Plan 9 categories', () => {
      const err = new VirError('Unauthorized access', {
        code: 'HIERARCHY_BYPASS_VIOLATION',
        category: 'authorization',
        retryable: false,
        remediationAdvice: 'Route task through immediate parent.',
      });

      assert.equal(err.name, 'VirError');
      assert.equal(err.code, 'HIERARCHY_BYPASS_VIOLATION');
      assert.equal(err.category, 'authorization');
      assert.equal(err.retryable, false);
      assert.equal(err.remediationAdvice, 'Route task through immediate parent.');
    });

    it('safely handles non-string messages without throwing', () => {
      const errUndefined = new VirError(undefined, {
        code: 'UNEXPECTED_NONE',
        category: 'internal',
      });
      assert.equal(errUndefined.message, '');

      const errNull = new VirError(null, {
        code: 'UNEXPECTED_NULL',
        category: 'internal',
      });
      assert.equal(errNull.message, '');

      const errNumber = new VirError(404, {
        code: 'HTTP_NOT_FOUND',
        category: 'provider',
      });
      assert.equal(errNumber.message, '404');

      const errObj = new VirError(
        { foo: 'bar' },
        {
          code: 'OBJECT_MSG',
          category: 'internal',
        },
      );
      assert.equal(errObj.message, '[object Object]');
    });

    it('safely handles circular references in error details without infinite recursion', () => {
      const circularObj: Record<string, unknown> = {
        name: 'circular-test',
      };
      circularObj.self = circularObj;

      const err = new VirError('Circular details error', {
        code: 'CIRCULAR_ERROR',
        category: 'internal',
        details: circularObj,
      });

      assert.equal(err.details?.name, 'circular-test');
      assert.equal(err.details?.self, '[CIRCULAR]');
    });

    it('recursively scrubs sensitive credentials from messages, remediation, and details', () => {
      const rawSecret = 'AIzaSyA1234567890123456789012345678901';
      const rawMsg = `Failed request with key ${rawSecret}`;
      const sanitized = sanitizeMessage(rawMsg);
      assert.equal(sanitized.includes('AIza'), false);
      assert.equal(sanitized.includes('[REDACTED_SECRET]'), true);

      const err = new VirError(rawMsg, {
        code: 'PROVIDER_AUTH_ERROR',
        category: 'provider',
        remediationAdvice: `Check key ${rawSecret}`,
        details: {
          apiKey: rawSecret,
          nested: {
            authHeader:
              'bearer sk-ant-api03-abcdef12345678901234567890123456789012345678901234567890123456789012345678901234567890',
            plainVal: 'normal-data',
          },
        },
      });

      assert.equal(err.message.includes('[REDACTED_SECRET]'), true);
      assert.equal(err.remediationAdvice?.includes('[REDACTED_SECRET]'), true);
      assert.equal(err.remediationAdvice?.includes('AIza'), false);

      const serialized = err.toJSON();
      assert.equal(JSON.stringify(serialized).includes(rawSecret), false);
      const details = serialized.details as Record<string, unknown>;
      const nested = details.nested as Record<string, unknown>;
      assert.equal(details.apiKey, '[REDACTED_SECRET]');
      assert.equal((nested.authHeader as string).includes('[REDACTED_SECRET]'), true);
      assert.equal(nested.plainVal, 'normal-data');
    });

    it('normalizes arbitrary unknown errors using classifyError', () => {
      const nativeErr = new TypeError('Cannot read property of undefined');
      const correlationId = asBrand<string, 'CorrelationId'>('req_1234567890');
      const normalized = classifyError(nativeErr, correlationId);

      assert.equal(normalized instanceof VirError, true);
      assert.equal(normalized.category, 'internal');
      assert.equal(normalized.correlationId, correlationId);
      assert.equal(normalized.message, 'Cannot read property of undefined');
    });
  });

  describe('Correlation Context (correlation.ts)', () => {
    it('propagates correlation context across asynchronous execution spans', async () => {
      const initialId = getCurrentCorrelationId('default');
      assert.equal(initialId, 'default');

      const testCorrelationId = 'req_test123456';
      await runWithCorrelation({ correlationId: testCorrelationId }, async () => {
        const activeContext = getCorrelationContext();
        assert.ok(activeContext);
        assert.equal(activeContext.correlationId, testCorrelationId);
        assert.equal(getCurrentCorrelationId(), testCorrelationId);

        // Nested async call
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(getCurrentCorrelationId(), testCorrelationId);
      });

      // Outside context, returns fallback
      assert.equal(getCurrentCorrelationId('fallback'), 'fallback');
    });

    it('maintains strict isolation between concurrent asynchronous operations', async () => {
      const op1 = runWithCorrelation({ correlationId: 'req_concurrent_A' }, async () => {
        for (let i = 0; i < 3; i++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          assert.equal(getCurrentCorrelationId(), 'req_concurrent_A');
        }
        return getCurrentCorrelationId();
      });

      const op2 = runWithCorrelation({ correlationId: 'req_concurrent_B' }, async () => {
        for (let i = 0; i < 3; i++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          assert.equal(getCurrentCorrelationId(), 'req_concurrent_B');
        }
        return getCurrentCorrelationId();
      });

      const [res1, res2] = await Promise.all([op1, op2]);
      assert.equal(res1, 'req_concurrent_A');
      assert.equal(res2, 'req_concurrent_B');
    });
  });
});
