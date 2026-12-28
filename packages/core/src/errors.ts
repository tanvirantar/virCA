/**
 * virCA Normalized Error Taxonomy & Sanitization
 * Conforms to Plan 9 Section 14 and Plan 10 Section 16.
 */

import type { CorrelationId } from './types.js';

export type ErrorCategory =
  | 'validation'
  | 'authorization'
  | 'configuration'
  | 'provider'
  | 'tool'
  | 'execution'
  | 'timeout'
  | 'cancellation'
  | 'storage'
  | 'internal';

export interface VirErrorOptions {
  code: string;
  category: ErrorCategory;
  retryable?: boolean | undefined;
  correlationId?: CorrelationId | string | undefined;
  details?: Record<string, unknown> | undefined;
  remediationAdvice?: string | undefined;
  cause?: unknown;
}

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z-_]{30,40}/g,
  /sk-ant-api[0-9a-zA-Z-_]{80,100}/g,
  /sk-[a-zA-Z0-9]{40,60}/g,
  /bearer\s+[a-zA-Z0-9_\-.]+/gi,
];

const SENSITIVE_KEY_PATTERN =
  /^(?:api[_-]?key|secret|password|token|authorization|auth|credential)/i;

/**
 * Scrubs known secret patterns from arbitrary input safely.
 */
export function sanitizeMessage(text: unknown): string {
  if (typeof text !== 'string') {
    if (text === null || text === undefined) return '';
    try {
      text = String(text);
    } catch {
      return '';
    }
  }
  let sanitized = text as string;
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED_SECRET]');
  }
  return sanitized;
}

/**
 * Recursively scrubs secret strings and sensitive keys from complex details objects.
 * Handles circular references safely using a WeakSet.
 */
export function sanitizeDetails<T>(input: T, seen = new WeakSet<object>()): T {
  if (input === null || input === undefined) {
    return input;
  }

  if (typeof input === 'string') {
    return sanitizeMessage(input) as unknown as T;
  }

  if (typeof input !== 'object') {
    return input;
  }

  if (seen.has(input)) {
    return '[CIRCULAR]' as unknown as T;
  }
  seen.add(input);

  if (Array.isArray(input)) {
    return input.map((item) => sanitizeDetails(item, seen)) as unknown as T;
  }

  const sanitizedObj: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key) && (typeof val === 'string' || typeof val === 'number')) {
      sanitizedObj[key] = '[REDACTED_SECRET]';
    } else {
      sanitizedObj[key] = sanitizeDetails(val, seen);
    }
  }
  return sanitizedObj as T;
}

/**
 * Base custom error class for all virCA subsystems.
 */
export class VirError extends Error {
  public readonly code: string;
  public readonly category: ErrorCategory;
  public readonly retryable: boolean;
  public readonly correlationId?: CorrelationId | string | undefined;
  public readonly details?: Record<string, unknown> | undefined;
  public readonly remediationAdvice?: string | undefined;

  constructor(message: unknown, options: VirErrorOptions) {
    super(sanitizeMessage(message));
    this.name = 'VirError';
    this.code = options.code;
    this.category = options.category;
    this.retryable = options.retryable ?? false;
    this.correlationId = options.correlationId;
    this.details = options.details
      ? (sanitizeDetails(options.details) as Record<string, unknown>)
      : undefined;
    this.remediationAdvice = options.remediationAdvice
      ? sanitizeMessage(options.remediationAdvice)
      : undefined;

    if (options.cause) {
      this.cause = options.cause;
    }

    Object.setPrototypeOf(this, new.target.prototype);
  }

  public toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      category: this.category,
      message: this.message,
      retryable: this.retryable,
      correlationId: this.correlationId,
      details: this.details,
      remediationAdvice: this.remediationAdvice,
    };
  }
}

/**
 * Classifies an unknown error into a normalized VirError.
 */
export function classifyError(
  err: unknown,
  defaultCorrelationId?: CorrelationId | string,
): VirError {
  if (err instanceof VirError) {
    return err;
  }

  if (err instanceof Error) {
    return new VirError(err.message, {
      code: 'INTERNAL_UNHANDLED_ERROR',
      category: 'internal',
      retryable: false,
      correlationId: defaultCorrelationId,
      cause: err,
    });
  }

  return new VirError(String(err), {
    code: 'UNKNOWN_ERROR',
    category: 'internal',
    retryable: false,
    correlationId: defaultCorrelationId,
  });
}
