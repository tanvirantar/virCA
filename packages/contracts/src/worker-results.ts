/**
 * virCA Worker Result Contract & Boundary Validator
 * Conforms strictly to Plan 9 Section 10 (Worker Execution Contract).
 *
 * Scope of this unit: the canonical WorkerResult / ArtifactReference types and a fail-closed
 * validator only. Task execution, lifecycle transitions, and artifact storage are not
 * implemented here; this contract is the output boundary that Plan 9 requires to be
 * validated before acceptance ("Worker output must be validated before acceptance").
 */
import { VirError, type ResultId, type ArtifactId, type ContractMetadata } from '@virca/core';
import { assertValidId } from './identifiers.js';
import { validateContractMetadata } from './metadata.js';
import { isSensitiveKey, validateNormalizedError, type NormalizedError } from './errors.js';

/**
 * Canonical worker result statuses per Plan 9 Section 10.
 * `partial` must be explicitly represented; it is never implied.
 */
export const WORKER_RESULT_STATUSES: readonly ['succeeded', 'failed', 'partial'] = [
  'succeeded',
  'failed',
  'partial',
] as const;

export type WorkerResultStatus = (typeof WORKER_RESULT_STATUSES)[number];

const WORKER_RESULT_STATUS_SET = new Set<WorkerResultStatus>(WORKER_RESULT_STATUSES);

/**
 * Reference to an artifact produced by a worker per Plan 9 Section 10.
 * A reference locates an artifact; it does not grant access to it and does not store it.
 */
export interface ArtifactReference {
  readonly id: ArtifactId;
  readonly type: string;
  readonly location: string;
  readonly checksum?: string | undefined;
}

/**
 * Result emitted by a worker per Plan 9 Section 10.
 */
export interface WorkerResult<TOutput = unknown> {
  readonly id: ResultId;
  readonly metadata: ContractMetadata;
  readonly status: WorkerResultStatus;
  readonly output?: TOutput | undefined;
  readonly errors?: readonly NormalizedError[];
  readonly warnings?: readonly string[];
  readonly artifacts?: readonly ArtifactReference[];
}

/** Narrow, serializable result payload used by the validator. */
export type WorkerResultPayload =
  | string
  | number
  | boolean
  | null
  | readonly WorkerResultPayload[]
  | { readonly [key: string]: WorkerResultPayload };

/**
 * Plan 9 Section 10 defines exactly these result fields; the id/metadata envelope is the
 * common envelope required for any persisted record. Anything else is rejected.
 */
const ALLOWED_RESULT_KEYS = new Set([
  'id',
  'metadata',
  'status',
  'output',
  'errors',
  'warnings',
  'artifacts',
]);

const ALLOWED_ARTIFACT_KEYS = new Set(['id', 'type', 'location', 'checksum']);

/** Resource ceilings for untrusted worker output (Plan 10 Section 24). */
export const MAX_OUTPUT_DEPTH = 8;
export const MAX_OUTPUT_NODES = 10_000;
export const MAX_RESULT_ERRORS = 32;
export const MAX_RESULT_WARNINGS = 32;
export const MAX_RESULT_ARTIFACTS = 32;
export const MAX_WARNING_LENGTH = 1_000;
export const MAX_ARTIFACT_FIELD_LENGTH = 4_096;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function invalidResult(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_WORKER_RESULT',
    category: 'validation',
    retryable: false,
    details,
  });
}

function assertCanonicalId(value: unknown, prefix: string, field: string): void {
  try {
    assertValidId(value, prefix as never);
  } catch {
    invalidResult(`WorkerResult.${field} must be a canonical ${prefix}_ identifier.`, { field });
  }
}

/**
 * Validates and freezes a JSON-compatible output payload with depth and node ceilings.
 * Returns undefined when absent; null is a valid explicit output.
 */
function validateOutput(value: unknown): unknown {
  if (value === undefined) return undefined;
  const counter = { nodes: 0 };
  const visit = (node: unknown, depth: number): unknown => {
    if (++counter.nodes > MAX_OUTPUT_NODES) {
      invalidResult(`WorkerResult.output exceeds the maximum node count.`, {
        limit: MAX_OUTPUT_NODES,
      });
    }
    if (depth > MAX_OUTPUT_DEPTH) {
      invalidResult(`WorkerResult.output exceeds the maximum nesting depth.`, {
        limit: MAX_OUTPUT_DEPTH,
      });
    }
    if (node === null || typeof node === 'string' || typeof node === 'boolean') return node;
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        invalidResult('WorkerResult.output must not contain non-finite numbers.');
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
          invalidResult('WorkerResult.output contains prohibited sensitive key.', {
            field: '[redacted]',
          });
        }
        out[key] = visit(node[key], depth + 1);
      }
      return Object.freeze(out);
    }
    invalidResult('WorkerResult.output must be JSON-compatible.', {
      receivedType: typeof node,
    });
  };
  return visit(value, 0);
}

function validateArtifact(art: unknown): ArtifactReference {
  if (!isPlainObject(art)) {
    invalidResult('ArtifactReference must be a plain object.');
  }
  for (const key of Object.keys(art)) {
    if (isSensitiveKey(key)) {
      invalidResult('ArtifactReference contains prohibited sensitive field.', {
        field: '[redacted]',
      });
    }
    if (!ALLOWED_ARTIFACT_KEYS.has(key)) {
      invalidResult('ArtifactReference contains unknown field.', { field: key });
    }
  }
  if (!('id' in art)) invalidResult('ArtifactReference requires an id field.', { field: 'id' });
  assertCanonicalId(art.id, 'art', 'id');
  for (const field of ['type', 'location'] as const) {
    const v = art[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > MAX_ARTIFACT_FIELD_LENGTH) {
      invalidResult(
        `ArtifactReference.${field} must be a non-empty string within the length limit.`,
        { field },
      );
    }
  }
  const location = art.location as string;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(location)) {
    invalidResult('ArtifactReference.location must not contain traversal sequences.', {
      field: 'location',
    });
  }
  let checksum: string | undefined;
  if (art.checksum !== undefined) {
    if (typeof art.checksum !== 'string' || !/^[a-f0-9]{32,128}$/i.test(art.checksum)) {
      invalidResult('ArtifactReference.checksum must be a hex digest.', { field: 'checksum' });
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

/**
 * Validates untrusted worker output against the WorkerResult contract fail-closed.
 * Rejects unknown/sensitive fields, non-canonical identifiers, invalid metadata, unknown
 * status values, malformed errors/warnings/artifacts, and non-serializable or oversized output.
 * Returns a deeply frozen WorkerResult.
 */
export function validateWorkerResult(input: unknown): WorkerResult {
  if (!isPlainObject(input)) {
    invalidResult('WorkerResult must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }
  for (const key of Object.keys(input)) {
    if (isSensitiveKey(key)) {
      invalidResult('WorkerResult contains prohibited sensitive field.', { field: '[redacted]' });
    }
    if (!ALLOWED_RESULT_KEYS.has(key)) {
      invalidResult('WorkerResult contains unknown field.', { field: key });
    }
  }
  // Required fields.
  for (const field of ['id', 'metadata', 'status']) {
    if (!(field in input)) {
      invalidResult(`WorkerResult requires a ${field} field.`, { field });
    }
  }
  assertCanonicalId(input.id, 'res', 'id');
  const metadata = Object.freeze(validateContractMetadata(input.metadata));
  if (
    typeof input.status !== 'string' ||
    !WORKER_RESULT_STATUS_SET.has(input.status as WorkerResultStatus)
  ) {
    invalidResult('WorkerResult.status must be one of "succeeded", "failed", or "partial".', {
      field: 'status',
      allowed: WORKER_RESULT_STATUSES,
    });
  }
  const status = input.status as WorkerResultStatus;
  const output = validateOutput(input.output);
  let errors: readonly NormalizedError[] | undefined;
  if (input.errors !== undefined) {
    if (!Array.isArray(input.errors)) {
      invalidResult('WorkerResult.errors must be an array.', { field: 'errors' });
    }
    if (input.errors.length > MAX_RESULT_ERRORS) {
      invalidResult('WorkerResult.errors exceeds the maximum count.', {
        field: 'errors',
        limit: MAX_RESULT_ERRORS,
      });
    }
    errors = Object.freeze(
      input.errors.map((e, index) => {
        try {
          return validateNormalizedError(e);
        } catch {
          invalidResult(`WorkerResult.errors[${index}] must be a valid NormalizedError.`, {
            field: 'errors',
            index,
          });
        }
      }),
    );
  }
  let warnings: readonly string[] | undefined;
  if (input.warnings !== undefined) {
    if (!Array.isArray(input.warnings)) {
      invalidResult('WorkerResult.warnings must be an array.', { field: 'warnings' });
    }
    if (input.warnings.length > MAX_RESULT_WARNINGS) {
      invalidResult('WorkerResult.warnings exceeds the maximum count.', {
        field: 'warnings',
        limit: MAX_RESULT_WARNINGS,
      });
    }
    warnings = Object.freeze(
      input.warnings.map((w, index) => {
        if (typeof w !== 'string' || w.length > MAX_WARNING_LENGTH) {
          invalidResult(
            `WorkerResult.warnings[${index}] must be a string within the length limit.`,
            { field: 'warnings', index },
          );
        }
        return w;
      }),
    );
  }
  let artifacts: readonly ArtifactReference[] | undefined;
  if (input.artifacts !== undefined) {
    if (!Array.isArray(input.artifacts)) {
      invalidResult('WorkerResult.artifacts must be an array.', { field: 'artifacts' });
    }
    if (input.artifacts.length > MAX_RESULT_ARTIFACTS) {
      invalidResult('WorkerResult.artifacts exceeds the maximum count.', {
        field: 'artifacts',
        limit: MAX_RESULT_ARTIFACTS,
      });
    }
    artifacts = Object.freeze(input.artifacts.map(validateArtifact));
  }
  // Plan 9 Section 10: "Workers cannot claim success without producing valid output."
  if (status === 'succeeded' && output === undefined) {
    invalidResult('WorkerResult with status "succeeded" must include an output.', {
      field: 'output',
    });
  }
  // Plan 9 Section 10: "Partial completion must be explicitly represented."
  if (status === 'failed' && (!errors || errors.length === 0)) {
    invalidResult('WorkerResult with status "failed" must include at least one error.', {
      field: 'errors',
    });
  }
  return Object.freeze({
    id: input.id as ResultId,
    metadata,
    status,
    ...(output !== undefined ? { output } : {}),
    ...(errors !== undefined ? { errors } : {}),
    ...(warnings !== undefined ? { warnings } : {}),
    ...(artifacts !== undefined ? { artifacts } : {}),
  });
}
