/**
 * virCA COO Assignment Contract & Boundary Validator
 * Conforms strictly to Plan 9 Section 9 (COO Assignment) and Plan 10 security rules.
 */
import {
  VirError,
  type RequestId,
  type TaskId,
  type AssignmentId,
  type DepartmentId,
} from '@virca/core';
import { assertValidId } from './identifiers.js';
import { containsCredentials, isSensitiveKey } from './errors.js';
import {
  validateContractMetadata,
  ISO_8601_UTC_PATTERN,
  type ContractMetadata,
} from './metadata.js';

/**
 * Plan 9 Section 9 defines exactly these assignment fields. Anything else is rejected.
 */
const ALLOWED_ASSIGNMENT_KEYS = new Set([
  'id',
  'requestId',
  'taskId',
  'departmentId',
  'objective',
  'deliverables',
  'constraints',
  'deadline',
  'metadata',
]);

/** Resource ceilings for untrusted assignment text (Plan 10 resource bounds). */
export const MAX_ASSIGNMENT_TEXT_LENGTH = 10_000;
export const MAX_ASSIGNMENT_LIST_ITEMS = 64;

/**
 * COO Assignment coordinates operational delegation at the Department level.
 * Target of a COO assignment must always be a Department.
 */
export interface COOAssignment {
  readonly id: AssignmentId;
  readonly requestId: RequestId;
  readonly taskId: TaskId;
  readonly departmentId: DepartmentId;
  readonly objective: string;
  readonly deliverables: readonly string[];
  readonly constraints: readonly string[];
  readonly deadline?: string;
  readonly metadata: ContractMetadata;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function invalidAssignment(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_COO_ASSIGNMENT',
    category: 'validation',
    retryable: false,
    details,
  });
}

function validateText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalidAssignment(`COOAssignment.${field} must be a non-empty string.`, { field });
  }
  if (value.length > MAX_ASSIGNMENT_TEXT_LENGTH) {
    invalidAssignment(`COOAssignment.${field} exceeds the maximum length.`, {
      field,
      limit: MAX_ASSIGNMENT_TEXT_LENGTH,
    });
  }
  if (containsCredentials(value)) {
    invalidAssignment(`COOAssignment.${field} must not contain credentials or secrets.`, {
      field,
    });
  }
  return value;
}

function validateStringList(value: unknown, field: string, allowEmpty: boolean): string[] {
  if (!Array.isArray(value)) {
    invalidAssignment(`COOAssignment.${field} must be an array of strings.`, { field });
  }
  if (value.length === 0 && !allowEmpty) {
    invalidAssignment(`COOAssignment.${field} must contain at least one item.`, { field });
  }
  if (value.length > MAX_ASSIGNMENT_LIST_ITEMS) {
    invalidAssignment(`COOAssignment.${field} exceeds the maximum item count.`, {
      field,
      limit: MAX_ASSIGNMENT_LIST_ITEMS,
    });
  }
  return value.map((item: unknown, index: number) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      invalidAssignment(`COOAssignment.${field}[${index}] must be a non-empty string.`, {
        field,
        index,
      });
    }
    if (item.length > MAX_ASSIGNMENT_TEXT_LENGTH) {
      invalidAssignment(`COOAssignment.${field}[${index}] exceeds the maximum length.`, {
        field,
        index,
        limit: MAX_ASSIGNMENT_TEXT_LENGTH,
      });
    }
    if (containsCredentials(item)) {
      invalidAssignment(
        `COOAssignment.${field}[${index}] must not contain credentials or secrets.`,
        { field, index },
      );
    }
    return item;
  });
}

/**
 * Validates untrusted input against the COOAssignment contract fail-closed.
 * Rejects unknown and sensitive fields, invalid identifiers (target MUST be a department),
 * malformed metadata, and credential-bearing text.
 * Returns a deeply frozen assignment.
 */
export function validateCOOAssignment(input: unknown): COOAssignment {
  if (!isPlainObject(input)) {
    invalidAssignment('COOAssignment must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidAssignment('COOAssignment contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_ASSIGNMENT_KEYS.has(key)) {
      invalidAssignment('COOAssignment contains unknown field.', { field: key });
    }
  }
  // Mandatory fields according to Plan 9 Section 9 (except deadline which is optional)
  const requiredFields = [
    'id',
    'requestId',
    'taskId',
    'departmentId',
    'objective',
    'deliverables',
    'constraints',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidAssignment(`COOAssignment requires a ${field} field.`, { field });
    }
  }
  try {
    assertValidId(input.id, 'asn');
  } catch {
    invalidAssignment('COOAssignment.id must be a canonical AssignmentId (asn_...).', {
      field: 'id',
    });
  }
  try {
    assertValidId(input.requestId, 'req');
  } catch {
    invalidAssignment('COOAssignment.requestId must be a canonical RequestId (req_...).', {
      field: 'requestId',
    });
  }
  try {
    assertValidId(input.taskId, 'task');
  } catch {
    // Note: Plan 9 Section 9 says taskId: TaskId. In our system TaskId brands task_ and dir_.
    // However, COO Assignment typically refers to an operational task created from a directive.
    invalidAssignment('COOAssignment.taskId must be a canonical TaskId (task_...).', {
      field: 'taskId',
    });
  }
  try {
    // MANDATORY HIERARCHY: Target MUST be a Department.
    assertValidId(input.departmentId, 'dept');
  } catch {
    invalidAssignment('COOAssignment.departmentId must be a canonical DepartmentId (dept_...).', {
      field: 'departmentId',
    });
  }
  const objective = validateText(input.objective, 'objective');
  const deliverables = validateStringList(input.deliverables, 'deliverables', false);
  const constraints = validateStringList(input.constraints, 'constraints', true);
  let deadline: string | undefined;
  if ('deadline' in input && input.deadline !== undefined && input.deadline !== null) {
    if (typeof input.deadline !== 'string' || !ISO_8601_UTC_PATTERN.test(input.deadline)) {
      invalidAssignment('COOAssignment.deadline must be an ISO-8601 UTC timestamp.', {
        field: 'deadline',
      });
    }
    deadline = input.deadline;
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  const result: {
    id: AssignmentId;
    requestId: RequestId;
    taskId: TaskId;
    departmentId: DepartmentId;
    objective: string;
    deliverables: readonly string[];
    constraints: readonly string[];
    deadline?: string;
    metadata: ContractMetadata;
  } = {
    id: input.id as AssignmentId,
    requestId: input.requestId as RequestId,
    taskId: input.taskId as TaskId,
    departmentId: input.departmentId as DepartmentId,
    objective,
    deliverables: Object.freeze([...deliverables]),
    constraints: Object.freeze([...constraints]),
    metadata,
  };
  if (deadline !== undefined) {
    // Type cast needed because exactOptionalPropertyTypes prevents assigning undefined,
    // but here we know it is NOT undefined.
    result.deadline = deadline;
  }
  return Object.freeze(result);
}
