/**
 * virCA Canonical Identity & ID Generation
 */

import { randomUUID } from 'node:crypto';
import type {
  Brand,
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
} from './types.js';

/**
 * 18 Canonical Entity Identifier Prefixes across virCA.
 */
export const CANONICAL_PREFIXES = [
  'req', // User Request submitted via CLI/API (RequestId)
  'task', // General Task lifecycle unit (TaskId)
  'dir', // CEO Strategic Directive to COO (TaskId)
  'asn', // COO Operational Assignment to Department (AssignmentId)
  'wrk', // Logical Worker identity (WorkerId)
  'dept', // Organizational Department identity (DepartmentId)
  'unit', // Organizational Unit identity within Department (UnitId)
  'team', // Organizational Team identity within Unit (TeamId)
  'wtsk', // Terminal Worker Task Execution (TaskId)
  'mod', // Provider-neutral Model capability descriptor (ModelId)
  'prv', // Concrete Provider adapter identity (ProviderId)
  'tool', // Registered Tool definition identity (ToolId)
  'res', // Execution Result record in storage (ResultId)
  'art', // Generated Deliverable / Evidence Artifact (ArtifactId)
  'aud', // Immutable Audit Trail Record (AuditId)
  'evt', // Immutable Domain Event Envelope (EventId)
  'cor', // Traceability Correlation Span Context (CorrelationId)
  'idm', // Replay Guard / Idempotency Key (IdempotencyKey)
] as const;

export type IdPrefix = (typeof CANONICAL_PREFIXES)[number];

const VALID_PREFIXES = new Set<IdPrefix>(CANONICAL_PREFIXES);

/**
 * Compile-time mapping from canonical prefix to nominal branded type.
 */
export type PrefixToBrand<P extends IdPrefix> = P extends 'req'
  ? RequestId
  : P extends 'task' | 'dir' | 'wtsk'
    ? TaskId
    : P extends 'asn'
      ? AssignmentId
      : P extends 'wrk'
        ? WorkerId
        : P extends 'dept'
          ? DepartmentId
          : P extends 'unit'
            ? UnitId
            : P extends 'team'
              ? TeamId
              : P extends 'mod'
                ? ModelId
                : P extends 'prv'
                  ? ProviderId
                  : P extends 'tool'
                    ? ToolId
                    : P extends 'res'
                      ? ResultId
                      : P extends 'art'
                        ? ArtifactId
                        : P extends 'aud'
                          ? AuditId
                          : P extends 'evt'
                            ? EventId
                            : P extends 'cor'
                              ? CorrelationId
                              : P extends 'idm'
                                ? IdempotencyKey
                                : Brand<string, string>;

/**
 * Runtime mapping from canonical prefix to its primary brand name.
 */
export const PREFIX_TO_BRAND_NAME: Record<IdPrefix, string> = {
  req: 'RequestId',
  task: 'TaskId',
  dir: 'TaskId',
  wtsk: 'TaskId',
  asn: 'AssignmentId',
  wrk: 'WorkerId',
  dept: 'DepartmentId',
  unit: 'UnitId',
  team: 'TeamId',
  mod: 'ModelId',
  prv: 'ProviderId',
  tool: 'ToolId',
  res: 'ResultId',
  art: 'ArtifactId',
  aud: 'AuditId',
  evt: 'EventId',
  cor: 'CorrelationId',
  idm: 'IdempotencyKey',
} as const;

const SUFFIX_REGEX = /^[0-9a-z]{10,}$/;

/**
 * Generates a canonical, time-traceable entity identifier.
 */
export function generateId<P extends IdPrefix>(prefix: P): `${P}_${string}` {
  if (!VALID_PREFIXES.has(prefix)) {
    throw new Error(`Invalid entity ID prefix: ${prefix}`);
  }
  const timestamp = Date.now().toString(36);
  const randomPart = randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${timestamp}${randomPart}` as `${P}_${string}`;
}

/**
 * Generates a canonical entity identifier branded with nominal type.
 * Inferred automatically from prefix, or explicitly typed via type parameter.
 */
export function generateBrandedId<P extends IdPrefix>(prefix: P): PrefixToBrand<P>;
export function generateBrandedId<B extends string>(prefix: IdPrefix): Brand<string, B>;
export function generateBrandedId(prefix: IdPrefix): unknown {
  return generateId(prefix) as unknown;
}

/**
 * Validates whether an ID matches the canonical virCA identifier format.
 * Suffix must be lowercase alphanumeric and at least 10 characters.
 */
export function isValidId(id: unknown, expectedPrefix?: IdPrefix): boolean {
  if (typeof id !== 'string') return false;
  const parts = id.split('_');
  if (parts.length !== 2) return false;

  const [prefix, suffix] = parts;
  if (!prefix || !suffix) return false;

  if (expectedPrefix && prefix !== expectedPrefix) {
    return false;
  }

  return VALID_PREFIXES.has(prefix as IdPrefix) && SUFFIX_REGEX.test(suffix);
}
