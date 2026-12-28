/**
 * virCA Canonical Entity Identifiers & Nominal Types
 * Conforms to Plan 9 Section 5 and Plan 8 Section 6.
 */
import {
  type Brand,
  asBrand,
  generateId,
  generateBrandedId,
  isValidId,
  CANONICAL_PREFIXES,
  PREFIX_TO_BRAND_NAME,
  VirError,
  type IdPrefix,
  type PrefixToBrand,
  type RequestId,
  type TaskId,
  type AssignmentId,
  type WorkerId,
  type DepartmentId,
  type UnitId,
  type TeamId,
  type ModelId,
  type ProviderId,
  type ToolId,
  type ResultId,
  type ArtifactId,
  type AuditId,
  type EventId,
  type CorrelationId,
  type IdempotencyKey,
  type DirectiveId,
  type WorkerTaskId,
} from '@virca/core';

export type {
  Brand,
  IdPrefix,
  PrefixToBrand,
  RequestId,
  TaskId,
  AssignmentId,
  WorkerId,
  DepartmentId,
  UnitId,
  TeamId,
  ModelId,
  ProviderId,
  ToolId,
  ResultId,
  ArtifactId,
  AuditId,
  EventId,
  CorrelationId,
  IdempotencyKey,
  DirectiveId,
  WorkerTaskId,
};

export {
  asBrand,
  generateId,
  generateBrandedId,
  isValidId,
  CANONICAL_PREFIXES,
  PREFIX_TO_BRAND_NAME,
};

/**
 * Generates a canonical entity identifier with compile-time branded type inference.
 * Reuses @virca/core single authoritative identity generation mechanism.
 */
export function createCanonicalId<P extends IdPrefix>(prefix: P): PrefixToBrand<P> {
  return generateBrandedId(prefix);
}

/**
 * Asserts that an unknown value is a valid canonical ID with an optional expected prefix.
 * Throws a normalized VirError with category 'validation' if assertion fails.
 */
export function assertValidId(id: unknown, expectedPrefix?: IdPrefix): asserts id is string {
  if (!isValidId(id, expectedPrefix)) {
    throw new VirError(
      `Invalid canonical entity identifier: ${typeof id === 'string' ? id : String(id)}${expectedPrefix ? ` (expected prefix '${expectedPrefix}')` : ''}`,
      {
        code: 'INVALID_ENTITY_IDENTIFIER',
        category: 'validation',
        retryable: false,
        details: {
          id: typeof id === 'object' && id !== null ? '[Object]' : id,
          expectedPrefix,
        },
        remediationAdvice:
          'Entity identifiers must follow <prefix>_<lowercase-alphanumeric-10+> format.',
      },
    );
  }
}

/**
 * Parses a canonical identifier string into its constituent prefix and suffix.
 * Throws a normalized VirError with category 'validation' if string is invalid.
 */
export function parseId(id: string): { prefix: IdPrefix; suffix: string } {
  assertValidId(id);
  const [prefix, suffix] = id.split('_');
  return { prefix: prefix as IdPrefix, suffix: suffix as string };
}
