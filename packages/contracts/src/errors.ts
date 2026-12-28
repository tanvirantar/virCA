/**
 * virCA Normalized Error Contracts & Runtime Validation
 * Conforms strictly to Plan 9 Section 14 and Plan 10 Sections 16, 21, and 23.
 */
import { VirError, generateId, type CorrelationId, type ErrorCategory } from '@virca/core';
import { assertValidId } from './identifiers.js';

export type { ErrorCategory } from '@virca/core';

export const ERROR_CATEGORIES: readonly ErrorCategory[] = [
  'validation',
  'authorization',
  'configuration',
  'provider',
  'tool',
  'execution',
  'timeout',
  'cancellation',
  'storage',
  'internal',
] as const;

/**
 * Normalized error boundary representation per Plan 9 Section 14.
 * Crossing subsystem boundaries must always serialize to this contract.
 */
export interface NormalizedError {
  readonly code: string;
  readonly category: ErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly correlationId: CorrelationId;
  readonly details?: Record<string, unknown> | undefined;
  readonly remediationAdvice?: string | undefined;
}

const ERROR_CATEGORY_SET = new Set<ErrorCategory>(ERROR_CATEGORIES);

/**
 * Allowed fields on the NormalizedError contract. Any field not in this set is rejected.
 */
const ALLOWED_ERROR_KEYS = new Set([
  'code',
  'category',
  'message',
  'retryable',
  'correlationId',
  'details',
  'remediationAdvice',
]);

const UPPER_SNAKE_CASE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/** Maximum allowable recursion depth for error details dictionaries to prevent stack overflow */
export const MAX_DETAILS_DEPTH = 8;

/**
 * Authoritative credential patterns aligned with Plan 10 Section 21 and Section 44.
 * Non-global patterns used for existence checks to avoid RegExp.lastIndex stateful issues.
 */
const CREDENTIAL_DETECTION_PATTERNS = [
  /AIza[0-9A-Za-z-_]{30,40}/,
  /sk-ant-api[0-9a-zA-Z-_]{80,100}/,
  /sk-[a-zA-Z0-9-_]{10,}/,
  /api[_-]?key\\s*[:=]\\s*[\"']?([^\"' \\n]+)/i,
  /ghp_[a-zA-Z0-9]{36}/,
  /gho_[a-zA-Z0-9]{36}/,
  /bearer\s+[a-zA-Z0-9_\-.]+/i,
  /password\s*[:=]\s*["']?([^"' \n]+)/i,
  /secret\s*[:=]\s*["']?([^"' \n]+)/i,
  /private_key\s*[:=]\s*["']?([^"' \n]+)/i,
  /-----BEGIN[ A-Z0-9_-]+PRIVATE KEY-----/,
];

/**
 * Global replacement patterns used for scrubbing credential material.
 */
const CREDENTIAL_REPLACEMENT_PATTERNS = [
  /AIza[0-9A-Za-z-_]{30,40}/g,
  /sk-ant-api[0-9a-zA-Z-_]{80,100}/g,
  /sk-[a-zA-Z0-9-_]{10,}/g,
  /api[_-]?key\\s*[:=]\\s*[\"']?([^\"' \\n]+)[\"']?/gi,
  /ghp_[a-zA-Z0-9]{36}/g,
  /gho_[a-zA-Z0-9]{36}/g,
  /bearer\s+[a-zA-Z0-9_\-.]+/gi,
  /password\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
  /secret\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
  /private_key\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
  /-----BEGIN[ A-Z0-9_-]+PRIVATE KEY-----[\s\S]*?-----END[ A-Z0-9_-]+PRIVATE KEY-----/g,
];

/**
 * Tests whether a given string contains known credential or secret patterns.
 */
export function containsCredentials(text: string): boolean {
  for (const pattern of CREDENTIAL_DETECTION_PATTERNS) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Secret-bearing words that denote a sensitive field wherever they appear in a key name
 * (e.g. `accessToken`, `user_password`, `privateKey`, `AUTHORIZATION`).
 *
 * Unambiguous secret words (`password`, `secret`, `credential`, `apiKey`, `privateKey`,
 * `authorization`) always denote a sensitive field, regardless of suffix.
 * The ambiguous words `auth` and `token` form innocent compounds (`author`, `tokenizer`),
 * so they only match when not continued by a lowercase letter; camelCase continuation
 * (`authHeader`, `accessToken`) still matches. The leading character classes keep the word
 * case-insensitive while the trailing lookahead stays case-sensitive.
 * Plan 10 Section 21: sensitive fields are rejected, never echoed or preserved.
 */
const UNAMBIGUOUS_SECRET_KEY_PATTERN =
  /(?:api[_-]?key|secret|password|passwd|credential|private[_-]?key|authorization)/i;
// Case-insensitive word match, case-sensitive trailing lookahead: "authHeader"/"accessToken" match, "author"/"tokenizer" do not.
const AMBIGUOUS_SECRET_KEY_PATTERN = /(?:[aA][uU][tT][hH]|[tT][oO][kK][eE][nN])(?![a-z])/;

/**
 * Single source of truth for sensitive key detection shared by entity validators.
 */
export function isSensitiveKey(key: string): boolean {
  return UNAMBIGUOUS_SECRET_KEY_PATTERN.test(key) || AMBIGUOUS_SECRET_KEY_PATTERN.test(key);
}

/**
 * Scrubs known credential patterns from arbitrary input without throwing.
 */
export function scrubText(text: unknown): string {
  if (typeof text !== 'string') {
    if (text === null || text === undefined) return '';
    try {
      text = String(text);
    } catch {
      return '';
    }
  }
  let sanitized = text as string;
  for (const pattern of CREDENTIAL_REPLACEMENT_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED_SECRET]');
  }
  return sanitized;
}

/**
 * Fail-closed validation helper for NormalizedError envelopes.
 * Never echoes unscrubbed or untrusted input directly into error messages.
 */
function failValidationError(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_NORMALIZED_ERROR',
    category: 'validation',
    retryable: false,
    details,
  });
}

function isValidCanonicalCorrelationId(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  return /^cor_[a-z0-9]{10,}$/.test(val);
}

/**
 * Recursively validates details in validateNormalizedError fail-closed.
 * Rejects sensitive keys, unscrubbed credentials, circular references, excessive depth,
 * prototype poisoning, and non-serializable value types.
 */
function validateDetailsRecursively(
  input: unknown,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): void {
  if (input === null || input === undefined) {
    return;
  }
  if (typeof input === 'string') {
    if (containsCredentials(input)) {
      failValidationError('NormalizedError.details contains unscrubbed credentials or secrets');
    }
    return;
  }
  if (typeof input === 'number' || typeof input === 'boolean') {
    return;
  }
  if (typeof input === 'bigint' || typeof input === 'symbol' || typeof input === 'function') {
    failValidationError('NormalizedError.details contains unsupported non-serializable value type');
  }
  if (depth > MAX_DETAILS_DEPTH) {
    failValidationError('NormalizedError.details exceeds maximum allowed depth');
  }
  if (typeof input !== 'object') {
    failValidationError('NormalizedError.details contains invalid value type');
  }
  if (seen.has(input)) {
    failValidationError('NormalizedError.details must not contain circular references');
  }
  seen.add(input);
  if (Array.isArray(input)) {
    for (const item of input) {
      validateDetailsRecursively(item, seen, depth + 1);
    }
    return;
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== null && proto !== Object.prototype) {
    failValidationError('NormalizedError.details must be a plain object');
  }
  for (const key of Object.keys(input)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      failValidationError('NormalizedError.details contains prohibited prototype property');
    }
    if (isSensitiveKey(key) || containsCredentials(key)) {
      failValidationError('NormalizedError.details contains prohibited sensitive credential keys');
    }
    let val: unknown;
    try {
      val = (input as Record<string, unknown>)[key];
    } catch {
      failValidationError('NormalizedError.details contains unreadable property');
    }
    validateDetailsRecursively(val, seen, depth + 1);
  }
}

/**
 * Recursively sanitizes details for safe output.
 * Handles circular references, depth limits, sensitive keys, throwing getters, and unsupported types.
 */
function sanitizeValueSafely(val: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (val === null || val === undefined) {
    return val;
  }
  if (typeof val === 'string') {
    return scrubText(val);
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'bigint') {
    return val.toString();
  }
  if (typeof val === 'symbol') {
    return '[Symbol]';
  }
  if (typeof val === 'function') {
    return '[Function]';
  }
  if (depth > MAX_DETAILS_DEPTH) {
    return '[TRUNCATED_DEPTH]';
  }
  if (typeof val === 'object') {
    if (seen.has(val)) {
      return '[CIRCULAR]';
    }
    if (Array.isArray(val)) {
      seen.add(val);
      return val.map((item) => sanitizeValueSafely(item, seen, depth + 1));
    }
    return sanitizeDetailsSafely(val as Record<string, unknown>, seen, depth);
  }
  return String(val);
}

function sanitizeDetailsSafely(
  input: Record<string, unknown>,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): Record<string, unknown> {
  seen.add(input);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (isSensitiveKey(key)) {
      out[key] = '[REDACTED_SECRET]';
      continue;
    }
    let val: unknown;
    try {
      val = input[key];
    } catch {
      out[key] = '[UNREADABLE_PROPERTY]';
      continue;
    }
    out[key] = sanitizeValueSafely(val, seen, depth + 1);
  }
  return out;
}

/**
 * Validates untrusted input as a NormalizedError fail-closed.
 * Enforces:
 * - Non-null plain object
 * - Exact schema (rejects any unknown extra fields)
 * - Stable code in UPPER_SNAKE_CASE format without echoing
 * - Canonical ErrorCategory from Plan 9 Section 14
 * - Non-empty string message scrubbed of secrets
 * - Explicit boolean retryable flag
 * - Valid canonical CorrelationId (cor_...)
 * - Optional details object verified against sensitive keys, secrets, circularity, and depth
 * - Optional remediationAdvice string scrubbed of secrets
 */
export function validateNormalizedError(raw: unknown): NormalizedError {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    failValidationError('NormalizedError must be a non-null plain object');
  }
  const proto = Object.getPrototypeOf(raw);
  if (proto !== null && proto !== Object.prototype) {
    failValidationError('NormalizedError must be a plain object');
  }
  const record = raw as Record<string, unknown>;

  // Fail-closed against unknown fields without leaking sensitive field names
  for (const key of Object.keys(record)) {
    if (!ALLOWED_ERROR_KEYS.has(key)) {
      if (isSensitiveKey(key) || containsCredentials(key)) {
        failValidationError('NormalizedError contains prohibited sensitive field');
      }
      failValidationError(`Unknown field '${scrubText(key)}' is not permitted on NormalizedError`, {
        field: scrubText(key),
      });
    }
  }

  // 1. code validation (UPPER_SNAKE_CASE)
  if (typeof record.code !== 'string' || record.code.trim().length === 0) {
    failValidationError('NormalizedError.code must be a non-empty string');
  }
  if (!UPPER_SNAKE_CASE_PATTERN.test(record.code)) {
    failValidationError('NormalizedError.code must be in UPPER_SNAKE_CASE format');
  }

  // 2. category validation (one of 10 canonical categories)
  if (
    typeof record.category !== 'string' ||
    !ERROR_CATEGORY_SET.has(record.category as ErrorCategory)
  ) {
    failValidationError('NormalizedError.category is not a canonical ErrorCategory');
  }

  // 3. message validation
  if (typeof record.message !== 'string' || record.message.trim().length === 0) {
    failValidationError('NormalizedError.message must be a non-empty string');
  }
  if (containsCredentials(record.message)) {
    failValidationError('NormalizedError.message contains unscrubbed credentials or secrets');
  }

  // 4. retryable validation (must be explicit boolean)
  if (typeof record.retryable !== 'boolean') {
    failValidationError('NormalizedError.retryable must be an explicit boolean');
  }

  // 5. correlationId validation
  try {
    assertValidId(record.correlationId, 'cor');
  } catch {
    failValidationError('NormalizedError.correlationId must be a valid canonical correlation ID');
  }

  // 6. details validation (optional object)
  let details: Record<string, unknown> | undefined;
  if ('details' in record && record.details !== undefined) {
    if (
      record.details === null ||
      typeof record.details !== 'object' ||
      Array.isArray(record.details)
    ) {
      failValidationError('NormalizedError.details must be a non-null plain object if defined');
    }
    validateDetailsRecursively(record.details);
    details = sanitizeDetailsSafely(record.details as Record<string, unknown>);
  }

  // 7. remediationAdvice validation (optional string)
  let remediationAdvice: string | undefined;
  if ('remediationAdvice' in record && record.remediationAdvice !== undefined) {
    if (
      typeof record.remediationAdvice !== 'string' ||
      record.remediationAdvice.trim().length === 0
    ) {
      failValidationError(
        'NormalizedError.remediationAdvice must be a non-empty string if defined',
      );
    }
    if (containsCredentials(record.remediationAdvice)) {
      failValidationError(
        'NormalizedError.remediationAdvice contains unscrubbed credentials or secrets',
      );
    }
    remediationAdvice = record.remediationAdvice;
  }

  const result: NormalizedError = {
    code: record.code as string,
    category: record.category as ErrorCategory,
    message: record.message as string,
    retryable: record.retryable as boolean,
    correlationId: record.correlationId as CorrelationId,
    ...(details !== undefined ? { details: Object.freeze(details) } : {}),
    ...(remediationAdvice !== undefined ? { remediationAdvice } : {}),
  };
  return Object.freeze(result);
}

/**
 * Normalizes any error, VirError, primitive, or pathological input into the canonical NormalizedError shape.
 * Guaranteed invariants:
 * - NEVER throws for any input whatsoever.
 * - Always returns a valid, frozen NormalizedError conforming to Plan 9 Section 14.
 * - Cannot leak secrets or credentials from messages, remediation advice, or nested details.
 * - Safely handles circular references, throwing getters, unsupported types, and excessive nesting.
 */
export function toNormalizedError(
  err: unknown,
  fallbackCorrelationId?: CorrelationId | string,
): NormalizedError {
  try {
    // 1. Resolve safe correlation ID
    let safeCorrelationId: string | undefined;
    try {
      if (err !== null && typeof err === 'object' && 'correlationId' in err) {
        const rawId = (err as Record<string, unknown>).correlationId;
        if (isValidCanonicalCorrelationId(rawId)) {
          safeCorrelationId = rawId;
        }
      }
    } catch {
      // Ignore getter errors
    }
    if (!safeCorrelationId) {
      try {
        if (isValidCanonicalCorrelationId(fallbackCorrelationId)) {
          safeCorrelationId = fallbackCorrelationId;
        } else {
          safeCorrelationId = generateId('cor');
        }
      } catch {
        safeCorrelationId = 'cor_000000000000';
      }
    }

    // 2. Resolve code
    let code = 'INTERNAL_UNHANDLED_ERROR';
    try {
      if (err !== null && typeof err === 'object' && 'code' in err) {
        const rawCode = (err as Record<string, unknown>).code;
        if (typeof rawCode === 'string' && UPPER_SNAKE_CASE_PATTERN.test(rawCode)) {
          code = rawCode;
        }
      }
    } catch {
      code = 'INTERNAL_UNHANDLED_ERROR';
    }

    // 3. Resolve category
    let category: ErrorCategory = 'internal';
    try {
      if (err !== null && typeof err === 'object' && 'category' in err) {
        const rawCat = (err as Record<string, unknown>).category;
        if (typeof rawCat === 'string' && ERROR_CATEGORY_SET.has(rawCat as ErrorCategory)) {
          category = rawCat as ErrorCategory;
        }
      }
    } catch {
      category = 'internal';
    }

    // 4. Resolve retryable
    let retryable = false;
    try {
      if (err !== null && typeof err === 'object' && 'retryable' in err) {
        const rawRetry = (err as Record<string, unknown>).retryable;
        if (typeof rawRetry === 'boolean') {
          retryable = rawRetry;
        }
      }
    } catch {
      retryable = false;
    }

    // 5. Resolve message
    let message = 'Internal unhandled failure';
    try {
      let rawMsg: string;
      if (err instanceof Error) {
        rawMsg = err.message;
      } else if (typeof err === 'string') {
        rawMsg = err;
      } else if (err !== null && typeof err === 'object') {
        const candidate = (err as Record<string, unknown>).message;
        rawMsg = typeof candidate === 'string' ? candidate : String(err);
      } else {
        rawMsg = String(err);
      }
      const scrubbed = scrubText(rawMsg).trim();
      if (scrubbed.length > 0) {
        message = scrubbed;
      }
    } catch {
      message = 'Internal unhandled failure';
    }

    // 6. Resolve remediationAdvice
    let remediationAdvice: string | undefined;
    try {
      if (err !== null && typeof err === 'object' && 'remediationAdvice' in err) {
        const rawAdvice = (err as Record<string, unknown>).remediationAdvice;
        if (typeof rawAdvice === 'string') {
          const scrubbed = scrubText(rawAdvice).trim();
          if (scrubbed.length > 0) {
            remediationAdvice = scrubbed;
          }
        }
      }
    } catch {
      remediationAdvice = undefined;
    }

    // 7. Resolve details
    let details: Record<string, unknown> | undefined;
    try {
      if (err !== null && typeof err === 'object' && 'details' in err) {
        const rawDetails = (err as Record<string, unknown>).details;
        if (rawDetails !== null && typeof rawDetails === 'object' && !Array.isArray(rawDetails)) {
          details = sanitizeDetailsSafely(rawDetails as Record<string, unknown>);
        }
      }
    } catch {
      details = undefined;
    }

    const normalized: NormalizedError = {
      code,
      category,
      message,
      retryable,
      correlationId: safeCorrelationId as CorrelationId,
      ...(details !== undefined ? { details: Object.freeze(details) } : {}),
      ...(remediationAdvice !== undefined ? { remediationAdvice } : {}),
    };
    return Object.freeze(normalized);
  } catch {
    // Fail-safe emergency fallback guaranteed to satisfy NormalizedError
    return Object.freeze({
      code: 'INTERNAL_UNHANDLED_ERROR',
      category: 'internal',
      message: 'Internal unhandled failure',
      retryable: false,
      correlationId: 'cor_000000000000' as CorrelationId,
    });
  }
}
