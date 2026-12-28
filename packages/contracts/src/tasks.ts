/**
 * virCA Task Contract & Boundary Validator
 * Conforms strictly to Plan 9 Section 8 (Task Contract).
 *
 * Scope of this unit: the canonical Task type and its fail-closed validator only.
 * Lifecycle transitions, scheduling, and execution are deliberately not implemented here;
 * Plan 9 Section 8 requires state transitions to be validated centrally in a dedicated unit.
 */
import {
  VirError,
  type TaskStatus,
  type TaskId,
  type RequestId,
  type ContractMetadata,
} from '@virca/core';
import { assertValidId } from './identifiers.js';
import { isSensitiveKey } from './errors.js';
import { ISO_8601_UTC_PATTERN, validateContractMetadata } from './metadata.js';

/**
 * Canonical Task lifecycle states per Plan 9 Section 8 and Section 15.
 * The type is owned by @virca/core; this runtime list is the single validation source.
 */
export const TASK_STATUSES: readonly [
  'created',
  'queued',
  'assigned',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
] = [
  'created',
  'queued',
  'assigned',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
] as const;

export type { TaskStatus };

const TASK_STATUS_SET = new Set<TaskStatus>(TASK_STATUSES);

/**
 * Task priority scale: 1 (highest) to 10 (lowest).
 * Plan 9 Section 8 declares `priority: number` without a range; this scale comes from the
 * annotated Task contract in docs/contracts/entities.md, which is the documented source.
 */
export const MIN_TASK_PRIORITY = 1;
export const MAX_TASK_PRIORITY = 10;

/**
 * Plan 9 Section 8 defines exactly these Task fields. Anything else is rejected.
 */
const ALLOWED_TASK_KEYS = new Set([
  'id',
  'requestId',
  'metadata',
  'title',
  'description',
  'status',
  'priority',
  'createdAt',
  'updatedAt',
]);

/**
 * Canonical Task record per Plan 9 Section 8.
 */
export interface Task {
  readonly id: TaskId;
  readonly requestId: RequestId;
  readonly metadata: ContractMetadata;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  /** 1 (highest) to 10 (lowest) */
  readonly priority: number;
  /** ISO 8601 UTC timestamp */
  readonly createdAt: string;
  /** ISO 8601 UTC timestamp */
  readonly updatedAt: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function invalidTask(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_TASK',
    category: 'validation',
    retryable: false,
    details,
  });
}

function assertCanonicalId(value: unknown, prefix: string, field: string, expected: string): void {
  try {
    assertValidId(value, prefix as never);
  } catch {
    invalidTask(`Task.${field} must be a canonical ${expected}.`, { field });
  }
}

function assertTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ISO_8601_UTC_PATTERN.test(value)) {
    invalidTask(`Task.${field} must be an ISO 8601 UTC timestamp ending in Z.`, { field });
  }
  return value;
}

/**
 * Validates untrusted input against the Task contract fail-closed.
 * Rejects unknown and sensitive fields, non-canonical identifiers, invalid metadata envelopes,
 * empty text, unknown status values, out-of-range priority, and non-UTC timestamps.
 * Returns a deeply frozen Task.
 */
export function validateTask(input: unknown): Task {
  if (!isPlainObject(input)) {
    invalidTask('Task must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidTask('Task contains prohibited sensitive field.', { field: '[redacted]' });
    }
    if (!ALLOWED_TASK_KEYS.has(key)) {
      invalidTask('Task contains unknown field.', { field: key });
    }
  }
  // Required fields: every Plan 9 Section 8 field is mandatory.
  for (const field of ALLOWED_TASK_KEYS) {
    if (!(field in input)) {
      invalidTask(`Task requires a ${field} field.`, { field });
    }
  }
  assertCanonicalId(input.id, 'task', 'id', 'TaskId (task_...)');
  assertCanonicalId(input.requestId, 'req', 'requestId', 'RequestId (req_...)');
  // The metadata validator returns a fresh object containing only scalar fields.
  // Freezing that envelope here makes the resulting Task deeply immutable without
  // altering the Unit 2 metadata contract or duplicating its validation logic.
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (typeof input.title !== 'string' || input.title.trim().length === 0) {
    invalidTask('Task.title must be a non-empty string.', { field: 'title' });
  }
  if (typeof input.description !== 'string') {
    invalidTask('Task.description must be a string.', { field: 'description' });
  }
  if (typeof input.status !== 'string' || !TASK_STATUS_SET.has(input.status as TaskStatus)) {
    invalidTask('Task.status must be one of the canonical TaskStatus values.', {
      field: 'status',
      allowed: TASK_STATUSES,
    });
  }
  if (
    typeof input.priority !== 'number' ||
    !Number.isInteger(input.priority) ||
    input.priority < MIN_TASK_PRIORITY ||
    input.priority > MAX_TASK_PRIORITY
  ) {
    invalidTask(
      `Task.priority must be an integer between ${MIN_TASK_PRIORITY} (highest) and ${MAX_TASK_PRIORITY} (lowest).`,
      { field: 'priority' },
    );
  }
  const createdAt = assertTimestamp(input.createdAt, 'createdAt');
  const updatedAt = assertTimestamp(input.updatedAt, 'updatedAt');
  return Object.freeze({
    id: input.id as TaskId,
    requestId: input.requestId as RequestId,
    metadata,
    title: input.title,
    description: input.description,
    status: input.status as TaskStatus,
    priority: input.priority,
    createdAt,
    updatedAt,
  });
}
