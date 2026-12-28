/**
 * virCA CEO Directive Contract & Boundary Validator
 * Conforms strictly to Plan 9 Section 9 (CEO Directive) and Plan 10 security boundaries.
 *
 * Scope of this unit: the canonical CEORequestDirective type and a fail-closed validator only.
 * The COO Assignment, delegation execution, reporting, and lifecycle transitions are
 * deliberately not implemented here; Plan 9 Section 9 defines them as separate contracts.
 */
import { VirError, type RequestId } from '@virca/core';
import { assertValidId } from './identifiers.js';
import { containsCredentials, isSensitiveKey } from './errors.js';

/**
 * Plan 9 Section 9 defines exactly these directive fields. Anything else is rejected.
 * A directive is identified by the request it originates from; it carries no id or metadata
 * envelope of its own.
 */
const ALLOWED_DIRECTIVE_KEYS = new Set([
  'requestId',
  'objective',
  'constraints',
  'acceptanceCriteria',
  'priority',
]);

/**
 * Directive priority scale: 1 (highest) to 10 (lowest).
 * Plan 9 Section 9 declares `priority: number` without a range. The directive is the source
 * of the priority its delegated tasks carry, so it shares the Task priority scale recorded in
 * docs/contracts/entities.md (System 08) instead of introducing a competing scale.
 */
export const MIN_DIRECTIVE_PRIORITY = 1;
export const MAX_DIRECTIVE_PRIORITY = 10;

/** Resource ceilings for untrusted directive text (Plan 10 resource bounds). */
export const MAX_DIRECTIVE_TEXT_LENGTH = 10_000;
export const MAX_DIRECTIVE_LIST_ITEMS = 64;

/**
 * Strategic directive the CEO issues for one user request per Plan 9 Section 9.
 * The CEO owns the objective and the acceptance criteria; delegation must preserve them.
 */
export interface CEORequestDirective {
  readonly requestId: RequestId;
  readonly objective: string;
  readonly constraints: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  /** 1 (highest) to 10 (lowest) */
  readonly priority: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function invalidDirective(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_CEO_DIRECTIVE',
    category: 'validation',
    retryable: false,
    details,
  });
}

function validateText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalidDirective(`CEORequestDirective.${field} must be a non-empty string.`, { field });
  }
  if (value.length > MAX_DIRECTIVE_TEXT_LENGTH) {
    invalidDirective(`CEORequestDirective.${field} exceeds the maximum length.`, {
      field,
      limit: MAX_DIRECTIVE_TEXT_LENGTH,
    });
  }
  if (containsCredentials(value)) {
    invalidDirective(`CEORequestDirective.${field} must not contain credentials or secrets.`, {
      field,
    });
  }
  return value;
}

/**
 * Validates a required list of non-blank strings.
 * `allowEmpty` distinguishes the two Plan 9 Section 9 lists: constraints may be empty (a
 * directive need not add constraints), while acceptance criteria must contain at least one item
 * because Plan 9 Section 19 Boundary B requires them to be present.
 */
function validateStringList(value: unknown, field: string, allowEmpty: boolean): string[] {
  if (!Array.isArray(value)) {
    invalidDirective(`CEORequestDirective.${field} must be an array of strings.`, { field });
  }
  if (value.length === 0 && !allowEmpty) {
    invalidDirective(`CEORequestDirective.${field} must contain at least one item.`, { field });
  }
  if (value.length > MAX_DIRECTIVE_LIST_ITEMS) {
    invalidDirective(`CEORequestDirective.${field} exceeds the maximum item count.`, {
      field,
      limit: MAX_DIRECTIVE_LIST_ITEMS,
    });
  }
  return value.map((item: unknown, index: number) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      invalidDirective(`CEORequestDirective.${field}[${index}] must be a non-empty string.`, {
        field,
        index,
      });
    }
    if (item.length > MAX_DIRECTIVE_TEXT_LENGTH) {
      invalidDirective(`CEORequestDirective.${field}[${index}] exceeds the maximum length.`, {
        field,
        index,
        limit: MAX_DIRECTIVE_TEXT_LENGTH,
      });
    }
    if (containsCredentials(item)) {
      invalidDirective(
        `CEORequestDirective.${field}[${index}] must not contain credentials or secrets.`,
        { field, index },
      );
    }
    return item;
  });
}

/**
 * Validates untrusted input against the CEORequestDirective contract fail-closed.
 * Rejects unknown and sensitive fields, non-canonical request identifiers, empty or
 * credential-bearing text, empty or malformed lists, and out-of-range priorities.
 * Returns a deeply frozen directive.
 */
export function validateCEODirective(input: unknown): CEORequestDirective {
  if (!isPlainObject(input)) {
    invalidDirective('CEORequestDirective must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidDirective('CEORequestDirective contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_DIRECTIVE_KEYS.has(key)) {
      invalidDirective('CEORequestDirective contains unknown field.', { field: key });
    }
  }
  // Every Plan 9 Section 9 field is mandatory.
  for (const field of ALLOWED_DIRECTIVE_KEYS) {
    if (!(field in input)) {
      invalidDirective(`CEORequestDirective requires a ${field} field.`, { field });
    }
  }
  try {
    assertValidId(input.requestId, 'req');
  } catch {
    invalidDirective('CEORequestDirective.requestId must be a canonical RequestId (req_...).', {
      field: 'requestId',
    });
  }
  const objective = validateText(input.objective, 'objective');
  const constraints = validateStringList(input.constraints, 'constraints', true);
  const acceptanceCriteria = validateStringList(
    input.acceptanceCriteria,
    'acceptanceCriteria',
    false,
  );
  if (
    typeof input.priority !== 'number' ||
    !Number.isInteger(input.priority) ||
    input.priority < MIN_DIRECTIVE_PRIORITY ||
    input.priority > MAX_DIRECTIVE_PRIORITY
  ) {
    invalidDirective(
      `CEORequestDirective.priority must be an integer between ${MIN_DIRECTIVE_PRIORITY} (highest) and ${MAX_DIRECTIVE_PRIORITY} (lowest).`,
      { field: 'priority' },
    );
  }
  return Object.freeze({
    requestId: input.requestId as RequestId,
    objective,
    constraints: Object.freeze([...constraints]),
    acceptanceCriteria: Object.freeze([...acceptanceCriteria]),
    priority: input.priority,
  });
}
