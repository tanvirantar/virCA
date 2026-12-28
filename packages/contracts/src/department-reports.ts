/**
 * virCA Department Report Contracts & Validators
 * Conforms strictly to Plan 9 Section 13 & delegation-and-reporting.md.
 */

import { VirError } from '@virca/core';
import type {
  DepartmentId,
  UnitId,
  TeamId,
  AssignmentId,
  TaskId,
  RequestId,
  WorkerId,
  ArtifactId,
} from './identifiers.js';
import { assertValidId } from './identifiers.js';
import type { ContractMetadata } from './metadata.js';
import { validateContractMetadata, ISO_8601_UTC_PATTERN } from './metadata.js';
import type { ArtifactReference } from './worker-results.js';
import type { NormalizedError } from './errors.js';
import { isSensitiveKey, validateNormalizedError, containsCredentials } from './errors.js';

export interface WorkerToTLReport<TOutput = unknown> {
  readonly fromTier: 9;
  readonly toTier: 8;
  readonly workerId: WorkerId;
  readonly taskId: TaskId;
  readonly assignmentId: AssignmentId;
  readonly status: 'succeeded' | 'failed' | 'partial';
  readonly output?: TOutput | undefined;
  readonly errors?: readonly NormalizedError[] | undefined;
  readonly warnings?: readonly string[] | undefined;
  readonly artifacts?: readonly ArtifactReference[] | undefined;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface TLToTeamReport {
  readonly fromTier: 8;
  readonly toTier: 7;
  readonly teamId: TeamId;
  readonly tlTitle: string;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly workerResults: readonly WorkerToTLReport[];
  readonly artifacts: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface TeamToULReport {
  readonly fromTier: 7;
  readonly toTier: 6;
  readonly teamId: TeamId;
  readonly unitId: UnitId;
  readonly status: 'completed' | 'failed' | 'cancelled' | 'expired';
  readonly tlReport: TLToTeamReport;
  readonly deliverables: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface ULToUnitReport {
  readonly fromTier: 6;
  readonly toTier: 5;
  readonly unitId: UnitId;
  readonly ulTitle: string;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly teamReports: readonly TeamToULReport[];
  readonly deliverables: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface UnitToDHReport {
  readonly fromTier: 5;
  readonly toTier: 4;
  readonly unitId: UnitId;
  readonly departmentId: DepartmentId;
  readonly status: 'completed' | 'failed' | 'cancelled' | 'expired';
  readonly ulReport: ULToUnitReport;
  readonly deliverables: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface DHToDepartmentReport {
  readonly fromTier: 4;
  readonly toTier: 3;
  readonly departmentId: DepartmentId;
  readonly dhTitle: string;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly unitReports: readonly UnitToDHReport[];
  readonly deliverables: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

export interface DepartmentToCOOReport {
  readonly fromTier: 3;
  readonly toTier: 2;
  readonly departmentId: DepartmentId;
  readonly cooAssignmentId: AssignmentId;
  readonly taskId: TaskId;
  readonly requestId: RequestId;
  readonly status: 'completed' | 'failed' | 'cancelled' | 'expired';
  readonly dhReport: DHToDepartmentReport;
  readonly deliverables: readonly ArtifactReference[];
  readonly errors: readonly NormalizedError[];
  readonly summary: string;
  readonly completedAt: string;
  readonly metadata: ContractMetadata;
}

const ALLOWED_WORKER_TO_TL_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'workerId',
  'taskId',
  'assignmentId',
  'status',
  'output',
  'errors',
  'warnings',
  'artifacts',
  'completedAt',
  'metadata',
]);
const ALLOWED_TL_TO_TEAM_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'teamId',
  'tlTitle',
  'status',
  'workerResults',
  'artifacts',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_TEAM_TO_UL_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'teamId',
  'unitId',
  'status',
  'tlReport',
  'deliverables',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_UL_TO_UNIT_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'unitId',
  'ulTitle',
  'status',
  'teamReports',
  'deliverables',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_UNIT_TO_DH_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'unitId',
  'departmentId',
  'status',
  'ulReport',
  'deliverables',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_DH_TO_DEPARTMENT_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'departmentId',
  'dhTitle',
  'status',
  'unitReports',
  'deliverables',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_DEPARTMENT_TO_COO_REPORT_KEYS = new Set([
  'fromTier',
  'toTier',
  'departmentId',
  'cooAssignmentId',
  'taskId',
  'requestId',
  'status',
  'dhReport',
  'deliverables',
  'errors',
  'summary',
  'completedAt',
  'metadata',
]);
const ALLOWED_TI_ARTIFACT_KEYS = new Set(['id', 'type', 'location', 'checksum']);
const WORKER_TO_TL_STATUS_SET = new Set(['succeeded', 'failed', 'partial']);
const TL_TO_TEAM_STATUS_SET = new Set(['completed', 'failed', 'cancelled']);
const TEAM_TO_UL_STATUS_SET = new Set(['completed', 'failed', 'cancelled', 'expired']);
const UL_TO_UNIT_STATUS_SET = new Set(['completed', 'failed', 'cancelled']);
const UNIT_TO_DH_STATUS_SET = new Set(['completed', 'failed', 'cancelled', 'expired']);
const DH_TO_DEPARTMENT_STATUS_SET = new Set(['completed', 'failed', 'cancelled']);
const DEPARTMENT_TO_COO_STATUS_SET = new Set(['completed', 'failed', 'cancelled', 'expired']);
const MAX_OUTPUT_DEPTH = 8;
const MAX_OUTPUT_NODES = 10_000;
const MAX_REPORT_ERRORS = 32;
const MAX_REPORT_WARNINGS = 32;
const MAX_REPORT_ARTIFACTS = 32;
const MAX_REPORT_WORKER_RESULTS = 64;
const MAX_REPORT_TEAM_REPORTS = 64;
const MAX_REPORT_UNIT_REPORTS = 64;
const MAX_TITLE_LENGTH = 256;
const MAX_SUMMARY_LENGTH = 10_000;
const MAX_WARNING_LENGTH = 1_000;
const MAX_TI_ARTIFACT_FIELD_LENGTH = 4_096;
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function invalidReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_WORKER_TO_TL_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidTLReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_TL_TO_TEAM_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidTeamReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_TEAM_TO_UL_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidULReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_UL_TO_UNIT_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidUnitReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_UNIT_TO_DH_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidDHReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_DH_TO_DEPARTMENT_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function invalidCOOReport(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_DEPARTMENT_TO_COO_REPORT',
    category: 'validation',
    retryable: false,
    details,
  });
}
function validateOutput(value: unknown): unknown {
  if (value === undefined) return undefined;
  const counter = { nodes: 0 };
  const visit = (node: unknown, depth: number): unknown => {
    if (++counter.nodes > MAX_OUTPUT_NODES) {
      invalidReport('WorkerToTLReport.output exceeds the maximum node count.', {
        limit: MAX_OUTPUT_NODES,
      });
    }
    if (depth > MAX_OUTPUT_DEPTH) {
      invalidReport('WorkerToTLReport.output exceeds the maximum nesting depth.', {
        limit: MAX_OUTPUT_DEPTH,
      });
    }
    if (node === null || typeof node === 'string' || typeof node === 'boolean') return node;
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        invalidReport('WorkerToTLReport.output must not contain non-finite numbers.');
      }
      return node;
    }
    if (Array.isArray(node)) {
      return Object.freeze(node.map((item) => visit(item, depth + 1)));
    }
    if (isPlainObject(node)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(node)) {
        if (isSensitiveKey(key)) {
          invalidReport('WorkerToTLReport.output contains prohibited sensitive key.', {
            field: '[redacted]',
          });
        }
        out[key] = visit(node[key], depth + 1);
      }
      return Object.freeze(out);
    }
    invalidReport('WorkerToTLReport.output must be JSON-compatible.', {
      receivedType: typeof node,
    });
  };
  return visit(value, 0);
}
function validateArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
function validateTLArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidTeamReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidTeamReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidTeamReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidTeamReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidTeamReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidTeamReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidTeamReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidTeamReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
function validateULArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidULReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidULReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidULReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidULReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidULReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidULReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidULReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidULReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
function validateUnitArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidUnitReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidUnitReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidUnitReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidUnitReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidUnitReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidUnitReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidUnitReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidUnitReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
function validateDHArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidDHReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidDHReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidDHReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidDHReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidDHReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidDHReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidDHReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidDHReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
function validateCOOArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidCOOReport('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidCOOReport('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TI_ARTIFACT_KEYS.has(key)) {
      invalidCOOReport('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidCOOReport('ArtifactReference requires an id field.', { field: 'id' });
  try {
    assertValidId(art.id, 'art');
  } catch {
    invalidCOOReport('ArtifactReference.id must be a canonical art_ identifier.', { field: 'id' });
  }
  for (const field of ['type', 'location']) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_TI_ARTIFACT_FIELD_LENGTH) {
      invalidCOOReport(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidCOOReport('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidCOOReport('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
    }
    checksum = art.checksum;
  }
  return Object.freeze({
    id: art.id as ArtifactId,
    type: art.type as string,
    location,
    ...(checksum !== undefined ? { checksum } : {}),
  });
}
export function validateWorkerToTLReport(input: unknown): WorkerToTLReport {
  if (!isPlainObject(input)) {
    invalidReport('WorkerToTLReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidReport('WorkerToTLReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_WORKER_TO_TL_REPORT_KEYS.has(key)) {
      invalidReport('WorkerToTLReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'workerId',
    'taskId',
    'assignmentId',
    'status',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidReport(`WorkerToTLReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 9) {
    invalidReport('WorkerToTLReport.fromTier must be 9.', { field: 'fromTier' });
  }
  if (input.toTier !== 8) {
    invalidReport('WorkerToTLReport.toTier must be 8.', { field: 'toTier' });
  }
  try {
    assertValidId(input.workerId, 'wrk');
  } catch {
    invalidReport('WorkerToTLReport.workerId must be a canonical WorkerId (wrk_...).', {
      field: 'workerId',
    });
  }
  try {
    assertValidId(input.taskId, 'task');
  } catch {
    invalidReport('WorkerToTLReport.taskId must be a canonical TaskId (task_... or dir_...).', {
      field: 'taskId',
    });
  }
  try {
    assertValidId(input.assignmentId, 'asn');
  } catch {
    invalidReport('WorkerToTLReport.assignmentId must be a canonical AssignmentId (asn_...).', {
      field: 'assignmentId',
    });
  }
  if (typeof input.status !== 'string' || !WORKER_TO_TL_STATUS_SET.has(input.status)) {
    invalidReport('WorkerToTLReport.status must be one of "succeeded", "failed", or "partial".', {
      field: 'status',
    });
  }
  const status = input.status;
  const output = validateOutput(input.output);
  let errors;
  if (input.errors !== undefined) {
    if (!Array.isArray(input.errors)) {
      invalidReport('WorkerToTLReport.errors must be an array.', { field: 'errors' });
    }
    if (input.errors.length > MAX_REPORT_ERRORS) {
      invalidReport('WorkerToTLReport.errors exceeds the maximum count.', {
        field: 'errors',
        limit: MAX_REPORT_ERRORS,
      });
    }
    errors = Object.freeze(
      input.errors.map((e: unknown, index: number): NormalizedError => {
        try {
          return validateNormalizedError(e);
        } catch {
          invalidReport(`WorkerToTLReport.errors[${index}] must be a valid NormalizedError.`, {
            field: 'errors',
            index,
          });
        }
      }),
    );
  }
  let warnings;
  if (input.warnings !== undefined) {
    if (!Array.isArray(input.warnings)) {
      invalidReport('WorkerToTLReport.warnings must be an array.', { field: 'warnings' });
    }
    if (input.warnings.length > MAX_REPORT_WARNINGS) {
      invalidReport('WorkerToTLReport.warnings exceeds the maximum count.', {
        field: 'warnings',
        limit: MAX_REPORT_WARNINGS,
      });
    }
    warnings = Object.freeze(
      input.warnings.map((w: unknown, index: number): string => {
        if (typeof w !== 'string' || w.length > MAX_WARNING_LENGTH || containsCredentials(w)) {
          invalidReport(
            `WorkerToTLReport.warnings[${index}] must be a string within length limits and free of credentials.`,
            { field: 'warnings', index },
          );
        }
        return w;
      }),
    );
  }
  let artifacts;
  if (input.artifacts !== undefined) {
    if (!Array.isArray(input.artifacts)) {
      invalidReport('WorkerToTLReport.artifacts must be an array.', { field: 'artifacts' });
    }
    if (input.artifacts.length > MAX_REPORT_ARTIFACTS) {
      invalidReport('WorkerToTLReport.artifacts exceeds the maximum count.', {
        field: 'artifacts',
        limit: MAX_REPORT_ARTIFACTS,
      });
    }
    artifacts = Object.freeze(input.artifacts.map(validateArtifact));
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidReport('WorkerToTLReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.', {
      field: 'completedAt',
    });
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'succeeded' && output === undefined) {
    invalidReport('WorkerToTLReport with status "succeeded" must include an output.', {
      field: 'output',
    });
  }
  if (status === 'failed' && (!errors || errors.length === 0)) {
    invalidReport('WorkerToTLReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 9,
    toTier: 8,
    workerId: input.workerId as WorkerId,
    taskId: input.taskId as TaskId,
    assignmentId: input.assignmentId as AssignmentId,
    status: status as WorkerToTLReport['status'],
    ...(output !== undefined ? { output } : {}),
    ...(errors !== undefined ? { errors } : {}),
    ...(warnings !== undefined ? { warnings } : {}),
    ...(artifacts !== undefined ? { artifacts } : {}),
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the TLToTeamReport contract fail-closed.
 * Enforces tier constraints (fromTier: 8, toTier: 7), canonical TeamId, status values,
 * summary text limits, ISO 8601 UTC timestamp format, metadata envelope, nested workerResults,
 * artifacts, and errors.
 */
export function validateTLToTeamReport(input: unknown): TLToTeamReport {
  if (!isPlainObject(input)) {
    invalidTLReport('TLToTeamReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidTLReport('TLToTeamReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TL_TO_TEAM_REPORT_KEYS.has(key)) {
      invalidTLReport('TLToTeamReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'teamId',
    'tlTitle',
    'status',
    'workerResults',
    'artifacts',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidTLReport(`TLToTeamReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 8) {
    invalidTLReport('TLToTeamReport.fromTier must be 8.', { field: 'fromTier' });
  }
  if (input.toTier !== 7) {
    invalidTLReport('TLToTeamReport.toTier must be 7.', { field: 'toTier' });
  }
  try {
    assertValidId(input.teamId, 'team');
  } catch {
    invalidTLReport('TLToTeamReport.teamId must be a canonical TeamId (team_...).', {
      field: 'teamId',
    });
  }
  if (
    typeof input.tlTitle !== 'string' ||
    input.tlTitle.trim().length === 0 ||
    input.tlTitle.length > MAX_TITLE_LENGTH ||
    containsCredentials(input.tlTitle)
  ) {
    invalidTLReport('TLToTeamReport.tlTitle must be a non-empty string within length limits.', {
      field: 'tlTitle',
    });
  }
  if (typeof input.status !== 'string' || !TL_TO_TEAM_STATUS_SET.has(input.status)) {
    invalidTLReport('TLToTeamReport.status must be one of "completed", "failed", or "cancelled".', {
      field: 'status',
    });
  }
  const status = input.status;
  if (!Array.isArray(input.workerResults)) {
    invalidTLReport('TLToTeamReport.workerResults must be an array.', { field: 'workerResults' });
  }
  if (input.workerResults.length > MAX_REPORT_WORKER_RESULTS) {
    invalidTLReport('TLToTeamReport.workerResults exceeds the maximum count.', {
      field: 'workerResults',
      limit: MAX_REPORT_WORKER_RESULTS,
    });
  }
  const workerResults = Object.freeze(
    input.workerResults.map((wr: unknown, index: number): WorkerToTLReport => {
      try {
        return validateWorkerToTLReport(wr);
      } catch {
        invalidTLReport(
          `TLToTeamReport.workerResults[${index}] must be a valid WorkerToTLReport.`,
          {
            field: 'workerResults',
            index,
          },
        );
      }
    }),
  );
  if (!Array.isArray(input.artifacts)) {
    invalidTLReport('TLToTeamReport.artifacts must be an array.', { field: 'artifacts' });
  }
  if (input.artifacts.length > MAX_REPORT_ARTIFACTS) {
    invalidTLReport('TLToTeamReport.artifacts exceeds the maximum count.', {
      field: 'artifacts',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const artifacts = Object.freeze(input.artifacts.map(validateTLArtifact));
  if (!Array.isArray(input.errors)) {
    invalidTLReport('TLToTeamReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidTLReport('TLToTeamReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidTLReport(`TLToTeamReport.errors[${index}] must be a valid NormalizedError.`, {
          field: 'errors',
          index,
        });
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidTLReport('TLToTeamReport.summary must be a non-empty string within length limits.', {
      field: 'summary',
    });
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidTLReport('TLToTeamReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.', {
      field: 'completedAt',
    });
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidTLReport('TLToTeamReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 8,
    toTier: 7,
    teamId: input.teamId as TeamId,
    tlTitle: input.tlTitle,
    status: status as TLToTeamReport['status'],
    workerResults,
    artifacts,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the TeamToULReport contract fail-closed.
 */
export function validateTeamToULReport(input: unknown): TeamToULReport {
  if (!isPlainObject(input)) {
    invalidTeamReport('TeamToULReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidTeamReport('TeamToULReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_TEAM_TO_UL_REPORT_KEYS.has(key)) {
      invalidTeamReport('TeamToULReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'teamId',
    'unitId',
    'status',
    'tlReport',
    'deliverables',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidTeamReport(`TeamToULReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 7) {
    invalidTeamReport('TeamToULReport.fromTier must be 7.', { field: 'fromTier' });
  }
  if (input.toTier !== 6) {
    invalidTeamReport('TeamToULReport.toTier must be 6.', { field: 'toTier' });
  }
  try {
    assertValidId(input.teamId, 'team');
  } catch {
    invalidTeamReport('TeamToULReport.teamId must be a canonical TeamId (team_...).', {
      field: 'teamId',
    });
  }
  try {
    assertValidId(input.unitId, 'unit');
  } catch {
    invalidTeamReport('TeamToULReport.unitId must be a canonical UnitId (unit_...).', {
      field: 'unitId',
    });
  }
  if (typeof input.status !== 'string' || !TEAM_TO_UL_STATUS_SET.has(input.status)) {
    invalidTeamReport(
      'TeamToULReport.status must be one of "completed", "failed", "cancelled", or "expired".',
      { field: 'status' },
    );
  }
  const status = input.status;
  let tlReport;
  try {
    tlReport = validateTLToTeamReport(input.tlReport);
  } catch {
    invalidTeamReport('TeamToULReport.tlReport must be a valid TLToTeamReport.', {
      field: 'tlReport',
    });
  }
  if (!Array.isArray(input.deliverables)) {
    invalidTeamReport('TeamToULReport.deliverables must be an array.', { field: 'deliverables' });
  }
  if (input.deliverables.length > MAX_REPORT_ARTIFACTS) {
    invalidTeamReport('TeamToULReport.deliverables exceeds the maximum count.', {
      field: 'deliverables',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const deliverables = Object.freeze(input.deliverables.map(validateTLArtifact));
  if (!Array.isArray(input.errors)) {
    invalidTeamReport('TeamToULReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidTeamReport('TeamToULReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidTeamReport(`TeamToULReport.errors[${index}] must be a valid NormalizedError.`, {
          field: 'errors',
          index,
        });
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidTeamReport('TeamToULReport.summary must be a non-empty string within length limits.', {
      field: 'summary',
    });
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidTeamReport('TeamToULReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.', {
      field: 'completedAt',
    });
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidTeamReport('TeamToULReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 7,
    toTier: 6,
    teamId: input.teamId as TeamId,
    unitId: input.unitId as UnitId,
    status: status as TeamToULReport['status'],
    tlReport,
    deliverables,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the ULToUnitReport contract fail-closed.
 */
export function validateULToUnitReport(input: unknown): ULToUnitReport {
  if (!isPlainObject(input)) {
    invalidULReport('ULToUnitReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidULReport('ULToUnitReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_UL_TO_UNIT_REPORT_KEYS.has(key)) {
      invalidULReport('ULToUnitReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'unitId',
    'ulTitle',
    'status',
    'teamReports',
    'deliverables',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidULReport(`ULToUnitReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 6) {
    invalidULReport('ULToUnitReport.fromTier must be 6.', { field: 'fromTier' });
  }
  if (input.toTier !== 5) {
    invalidULReport('ULToUnitReport.toTier must be 5.', { field: 'toTier' });
  }
  try {
    assertValidId(input.unitId, 'unit');
  } catch {
    invalidULReport('ULToUnitReport.unitId must be a canonical UnitId (unit_...).', {
      field: 'unitId',
    });
  }
  if (
    typeof input.ulTitle !== 'string' ||
    input.ulTitle.trim().length === 0 ||
    input.ulTitle.length > MAX_TITLE_LENGTH ||
    containsCredentials(input.ulTitle)
  ) {
    invalidULReport('ULToUnitReport.ulTitle must be a non-empty string within length limits.', {
      field: 'ulTitle',
    });
  }
  if (typeof input.status !== 'string' || !UL_TO_UNIT_STATUS_SET.has(input.status)) {
    invalidULReport('ULToUnitReport.status must be one of "completed", "failed", or "cancelled".', {
      field: 'status',
    });
  }
  const status = input.status;
  if (!Array.isArray(input.teamReports)) {
    invalidULReport('ULToUnitReport.teamReports must be an array.', { field: 'teamReports' });
  }
  if (input.teamReports.length > MAX_REPORT_TEAM_REPORTS) {
    invalidULReport('ULToUnitReport.teamReports exceeds the maximum count.', {
      field: 'teamReports',
      limit: MAX_REPORT_TEAM_REPORTS,
    });
  }
  const teamReports = Object.freeze(
    input.teamReports.map((tr: unknown, index: number): TeamToULReport => {
      try {
        return validateTeamToULReport(tr);
      } catch {
        invalidULReport(`ULToUnitReport.teamReports[${index}] must be a valid TeamToULReport.`, {
          field: 'teamReports',
          index,
        });
      }
    }),
  );
  if (!Array.isArray(input.deliverables)) {
    invalidULReport('ULToUnitReport.deliverables must be an array.', { field: 'deliverables' });
  }
  if (input.deliverables.length > MAX_REPORT_ARTIFACTS) {
    invalidULReport('ULToUnitReport.deliverables exceeds the maximum count.', {
      field: 'deliverables',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const deliverables = Object.freeze(input.deliverables.map(validateULArtifact));
  if (!Array.isArray(input.errors)) {
    invalidULReport('ULToUnitReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidULReport('ULToUnitReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidULReport(`ULToUnitReport.errors[${index}] must be a valid NormalizedError.`, {
          field: 'errors',
          index,
        });
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidULReport('ULToUnitReport.summary must be a non-empty string within length limits.', {
      field: 'summary',
    });
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidULReport('ULToUnitReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.', {
      field: 'completedAt',
    });
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidULReport('ULToUnitReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 6,
    toTier: 5,
    unitId: input.unitId as UnitId,
    ulTitle: input.ulTitle,
    status: status as ULToUnitReport['status'],
    teamReports,
    deliverables,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the UnitToDHReport contract fail-closed.
 */
export function validateUnitToDHReport(input: unknown): UnitToDHReport {
  if (!isPlainObject(input)) {
    invalidUnitReport('UnitToDHReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidUnitReport('UnitToDHReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_UNIT_TO_DH_REPORT_KEYS.has(key)) {
      invalidUnitReport('UnitToDHReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'unitId',
    'departmentId',
    'status',
    'ulReport',
    'deliverables',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidUnitReport(`UnitToDHReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 5) {
    invalidUnitReport('UnitToDHReport.fromTier must be 5.', { field: 'fromTier' });
  }
  if (input.toTier !== 4) {
    invalidUnitReport('UnitToDHReport.toTier must be 4.', { field: 'toTier' });
  }
  try {
    assertValidId(input.unitId, 'unit');
  } catch {
    invalidUnitReport('UnitToDHReport.unitId must be a canonical UnitId (unit_...).', {
      field: 'unitId',
    });
  }
  try {
    assertValidId(input.departmentId, 'dept');
  } catch {
    invalidUnitReport('UnitToDHReport.departmentId must be a canonical DepartmentId (dept_...).', {
      field: 'departmentId',
    });
  }
  if (typeof input.status !== 'string' || !UNIT_TO_DH_STATUS_SET.has(input.status)) {
    invalidUnitReport(
      'UnitToDHReport.status must be one of "completed", "failed", "cancelled", or "expired".',
      { field: 'status' },
    );
  }
  const status = input.status;
  let ulReport;
  try {
    ulReport = validateULToUnitReport(input.ulReport);
  } catch {
    invalidUnitReport('UnitToDHReport.ulReport must be a valid ULToUnitReport.', {
      field: 'ulReport',
    });
  }
  if (!Array.isArray(input.deliverables)) {
    invalidUnitReport('UnitToDHReport.deliverables must be an array.', { field: 'deliverables' });
  }
  if (input.deliverables.length > MAX_REPORT_ARTIFACTS) {
    invalidUnitReport('UnitToDHReport.deliverables exceeds the maximum count.', {
      field: 'deliverables',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const deliverables = Object.freeze(input.deliverables.map(validateUnitArtifact));
  if (!Array.isArray(input.errors)) {
    invalidUnitReport('UnitToDHReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidUnitReport('UnitToDHReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidUnitReport(`UnitToDHReport.errors[${index}] must be a valid NormalizedError.`, {
          field: 'errors',
          index,
        });
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidUnitReport('UnitToDHReport.summary must be a non-empty string within length limits.', {
      field: 'summary',
    });
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidUnitReport('UnitToDHReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.', {
      field: 'completedAt',
    });
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidUnitReport('UnitToDHReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 5,
    toTier: 4,
    unitId: input.unitId as UnitId,
    departmentId: input.departmentId as DepartmentId,
    status: status as UnitToDHReport['status'],
    ulReport,
    deliverables,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the DHToDepartmentReport contract fail-closed.
 */
export function validateDHToDepartmentReport(input: unknown): DHToDepartmentReport {
  if (!isPlainObject(input)) {
    invalidDHReport('DHToDepartmentReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidDHReport('DHToDepartmentReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_DH_TO_DEPARTMENT_REPORT_KEYS.has(key)) {
      invalidDHReport('DHToDepartmentReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'departmentId',
    'dhTitle',
    'status',
    'unitReports',
    'deliverables',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidDHReport(`DHToDepartmentReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 4) {
    invalidDHReport('DHToDepartmentReport.fromTier must be 4.', { field: 'fromTier' });
  }
  if (input.toTier !== 3) {
    invalidDHReport('DHToDepartmentReport.toTier must be 3.', { field: 'toTier' });
  }
  try {
    assertValidId(input.departmentId, 'dept');
  } catch {
    invalidDHReport(
      'DHToDepartmentReport.departmentId must be a canonical DepartmentId (dept_...).',
      {
        field: 'departmentId',
      },
    );
  }
  if (
    typeof input.dhTitle !== 'string' ||
    input.dhTitle.trim().length === 0 ||
    input.dhTitle.length > MAX_TITLE_LENGTH ||
    containsCredentials(input.dhTitle)
  ) {
    invalidDHReport(
      'DHToDepartmentReport.dhTitle must be a non-empty string within length limits.',
      {
        field: 'dhTitle',
      },
    );
  }
  if (typeof input.status !== 'string' || !DH_TO_DEPARTMENT_STATUS_SET.has(input.status)) {
    invalidDHReport(
      'DHToDepartmentReport.status must be one of "completed", "failed", or "cancelled".',
      {
        field: 'status',
      },
    );
  }
  const status = input.status;
  if (!Array.isArray(input.unitReports)) {
    invalidDHReport('DHToDepartmentReport.unitReports must be an array.', { field: 'unitReports' });
  }
  if (input.unitReports.length > MAX_REPORT_UNIT_REPORTS) {
    invalidDHReport('DHToDepartmentReport.unitReports exceeds the maximum count.', {
      field: 'unitReports',
      limit: MAX_REPORT_UNIT_REPORTS,
    });
  }
  const unitReports = Object.freeze(
    input.unitReports.map((ur: unknown, index: number): UnitToDHReport => {
      try {
        return validateUnitToDHReport(ur);
      } catch {
        invalidDHReport(
          `DHToDepartmentReport.unitReports[${index}] must be a valid UnitToDHReport.`,
          {
            field: 'unitReports',
            index,
          },
        );
      }
    }),
  );
  if (!Array.isArray(input.deliverables)) {
    invalidDHReport('DHToDepartmentReport.deliverables must be an array.', {
      field: 'deliverables',
    });
  }
  if (input.deliverables.length > MAX_REPORT_ARTIFACTS) {
    invalidDHReport('DHToDepartmentReport.deliverables exceeds the maximum count.', {
      field: 'deliverables',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const deliverables = Object.freeze(input.deliverables.map(validateDHArtifact));
  if (!Array.isArray(input.errors)) {
    invalidDHReport('DHToDepartmentReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidDHReport('DHToDepartmentReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidDHReport(`DHToDepartmentReport.errors[${index}] must be a valid NormalizedError.`, {
          field: 'errors',
          index,
        });
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidDHReport(
      'DHToDepartmentReport.summary must be a non-empty string within length limits.',
      {
        field: 'summary',
      },
    );
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidDHReport(
      'DHToDepartmentReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.',
      {
        field: 'completedAt',
      },
    );
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidDHReport('DHToDepartmentReport with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    fromTier: 4,
    toTier: 3,
    departmentId: input.departmentId as DepartmentId,
    dhTitle: input.dhTitle,
    status: status as DHToDepartmentReport['status'],
    unitReports,
    deliverables,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
/**
 * Validates untrusted input against the DepartmentToCOOReport contract fail-closed.
 */
export function validateDepartmentToCOOReport(input: unknown): DepartmentToCOOReport {
  if (!isPlainObject(input)) {
    invalidCOOReport('DepartmentToCOOReport must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidCOOReport('DepartmentToCOOReport contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_DEPARTMENT_TO_COO_REPORT_KEYS.has(key)) {
      invalidCOOReport('DepartmentToCOOReport contains unknown field.', { field: key });
    }
  }
  const requiredFields = [
    'fromTier',
    'toTier',
    'departmentId',
    'cooAssignmentId',
    'taskId',
    'requestId',
    'status',
    'dhReport',
    'deliverables',
    'errors',
    'summary',
    'completedAt',
    'metadata',
  ];
  for (const field of requiredFields) {
    if (!(field in input)) {
      invalidCOOReport(`DepartmentToCOOReport requires a ${field} field.`, { field });
    }
  }
  if (input.fromTier !== 3) {
    invalidCOOReport('DepartmentToCOOReport.fromTier must be 3.', { field: 'fromTier' });
  }
  if (input.toTier !== 2) {
    invalidCOOReport('DepartmentToCOOReport.toTier must be 2.', { field: 'toTier' });
  }
  try {
    assertValidId(input.departmentId, 'dept');
  } catch {
    invalidCOOReport(
      'DepartmentToCOOReport.departmentId must be a canonical DepartmentId (dept_...).',
      { field: 'departmentId' },
    );
  }
  try {
    assertValidId(input.cooAssignmentId, 'asn');
  } catch {
    invalidCOOReport(
      'DepartmentToCOOReport.cooAssignmentId must be a canonical AssignmentId (asn_...).',
      { field: 'cooAssignmentId' },
    );
  }
  try {
    assertValidId(input.taskId, 'task');
  } catch {
    invalidCOOReport(
      'DepartmentToCOOReport.taskId must be a canonical TaskId (task_... or dir_...).',
      {
        field: 'taskId',
      },
    );
  }
  try {
    assertValidId(input.requestId, 'req');
  } catch {
    invalidCOOReport('DepartmentToCOOReport.requestId must be a canonical RequestId (req_...).', {
      field: 'requestId',
    });
  }
  if (typeof input.status !== 'string' || !DEPARTMENT_TO_COO_STATUS_SET.has(input.status)) {
    invalidCOOReport(
      'DepartmentToCOOReport.status must be one of "completed", "failed", "cancelled", or "expired".',
      { field: 'status' },
    );
  }
  const status = input.status;
  let dhReport;
  try {
    dhReport = validateDHToDepartmentReport(input.dhReport);
  } catch {
    invalidCOOReport('DepartmentToCOOReport.dhReport must be a valid DHToDepartmentReport.', {
      field: 'dhReport',
    });
  }
  if (!Array.isArray(input.deliverables)) {
    invalidCOOReport('DepartmentToCOOReport.deliverables must be an array.', {
      field: 'deliverables',
    });
  }
  if (input.deliverables.length > MAX_REPORT_ARTIFACTS) {
    invalidCOOReport('DepartmentToCOOReport.deliverables exceeds the maximum count.', {
      field: 'deliverables',
      limit: MAX_REPORT_ARTIFACTS,
    });
  }
  const deliverables = Object.freeze(input.deliverables.map(validateCOOArtifact));
  if (!Array.isArray(input.errors)) {
    invalidCOOReport('DepartmentToCOOReport.errors must be an array.', { field: 'errors' });
  }
  if (input.errors.length > MAX_REPORT_ERRORS) {
    invalidCOOReport('DepartmentToCOOReport.errors exceeds the maximum count.', {
      field: 'errors',
      limit: MAX_REPORT_ERRORS,
    });
  }
  const errors = Object.freeze(
    input.errors.map((e: unknown, index: number): NormalizedError => {
      try {
        return validateNormalizedError(e);
      } catch {
        invalidCOOReport(
          `DepartmentToCOOReport.errors[${index}] must be a valid NormalizedError.`,
          { field: 'errors', index },
        );
      }
    }),
  );
  if (
    typeof input.summary !== 'string' ||
    input.summary.trim().length === 0 ||
    input.summary.length > MAX_SUMMARY_LENGTH ||
    containsCredentials(input.summary)
  ) {
    invalidCOOReport(
      'DepartmentToCOOReport.summary must be a non-empty string within length limits.',
      { field: 'summary' },
    );
  }
  if (typeof input.completedAt !== 'string' || !ISO_8601_UTC_PATTERN.test(input.completedAt)) {
    invalidCOOReport(
      'DepartmentToCOOReport.completedAt must be an ISO 8601 UTC timestamp ending in Z.',
      { field: 'completedAt' },
    );
  }
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (status === 'failed' && errors.length === 0) {
    invalidCOOReport(
      'DepartmentToCOOReport with status "failed" must include at least one error.',
      {
        field: 'errors',
      },
    );
  }
  return Object.freeze({
    fromTier: 3,
    toTier: 2,
    departmentId: input.departmentId as DepartmentId,
    cooAssignmentId: input.cooAssignmentId as AssignmentId,
    taskId: input.taskId as TaskId,
    requestId: input.requestId as RequestId,
    status: status as DepartmentToCOOReport['status'],
    dhReport,
    deliverables,
    errors,
    summary: input.summary,
    completedAt: input.completedAt,
    metadata,
  });
}
