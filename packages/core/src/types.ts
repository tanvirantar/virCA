/**
 * virCA Core Types & Canonical Plan 9 / Plan 10 Baselines
 */

/**
 * Branded type constructor for nominal typing per Plan 9 Section 5.
 */
export type Brand<T, B extends string> = T & {
  readonly __brand: B;
};

// Canonical Branded Identifiers (Plan 9 Section 5)
export type RequestId = Brand<string, 'RequestId'>;
export type TaskId = Brand<string, 'TaskId'>;
export type AssignmentId = Brand<string, 'AssignmentId'>;
export type WorkerId = Brand<string, 'WorkerId'>;
export type DepartmentId = Brand<string, 'DepartmentId'>;
export type UnitId = Brand<string, 'UnitId'>;
export type TeamId = Brand<string, 'TeamId'>;
export type ModelId = Brand<string, 'ModelId'>;
export type ProviderId = Brand<string, 'ProviderId'>;
export type ToolId = Brand<string, 'ToolId'>;
export type EventId = Brand<string, 'EventId'>;
export type CorrelationId = Brand<string, 'CorrelationId'>;
export type IdempotencyKey = Brand<string, 'IdempotencyKey'>;

// Extended Branded Identifiers for Complete System Traceability
export type ResultId = Brand<string, 'ResultId'>;
export type ArtifactId = Brand<string, 'ArtifactId'>;
export type AuditId = Brand<string, 'AuditId'>;

// Task lifecycle semantic aliases for hierarchical tiers
export type DirectiveId = TaskId;
export type WorkerTaskId = TaskId;

/**
 * Helper to brand a validated string ID.
 */
export function asBrand<T extends string, B extends string>(val: T): Brand<T, B> {
  return val as Brand<T, B>;
}

/**
 * Common Contract Metadata envelope per Plan 9 Section 6.
 */
export interface ContractMetadata {
  contractVersion: string;
  createdAt: string;
  correlationId: CorrelationId;
  causationId?: string | undefined;
  source?: string | undefined;
}

/**
 * Canonical Task Lifecycle states per Plan 9 Section 8 & 15.
 */
export type TaskStatus =
  | 'created'
  | 'queued'
  | 'assigned'
  | 'running'
  | 'waiting'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

/**
 * Canonical Assignment Lifecycle states per Plan 9 Section 15.
 */
export type AssignmentStatus =
  'created' | 'accepted' | 'executing' | 'completed' | 'failed' | 'cancelled' | 'expired';

/**
 * Tool Risk Classification per Plan 10 Section 19.
 */
export type ToolRiskLevel = 'low' | 'medium' | 'high' | 'critical';

/**
 * Security Principal Contract per Plan 10 Section 7.
 */
export type PrincipalType =
  'user' | 'system' | 'organization-role' | 'worker' | 'provider' | 'tool';

export interface Principal {
  id: string;
  type: PrincipalType;
  displayName?: string | undefined;
  authenticated: boolean;
  attributes?: Record<string, string> | undefined;
}
