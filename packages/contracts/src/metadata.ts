/**
 * Common Contract Metadata Envelope
 * Conforms to Plan 9 Sections 6, 19, and 20, and Plan 10 secret boundaries.
 *
 * The typed five-field shape is owned by @virca/core. This module owns one
 * runtime policy shared by creation and untrusted-input validation.
 */
import {
  isValidId,
  sanitizeDetails,
  VirError,
  type ContractMetadata,
  type CorrelationId,
} from '@virca/core';
import { isSensitiveKey } from './errors.js';

export type { ContractMetadata };

/**
 * Envelope schema understood by this package.
 * Every 1.x.x release is readable. Major 0 and major 2+ are not.
 */
export const SUPPORTED_CONTRACT_VERSION = '1.0.0';
export const MINIMUM_CONTRACT_VERSION = '1.0.0';

const METADATA_FIELDS = ['contractVersion', 'createdAt', 'correlationId', 'causationId', 'source'];

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * ISO 8601 UTC with an explicit Z designator.
 * Rejects local offsets and date-only values.
 * Exported so entity contracts (Task, ...) share one canonical timestamp rule.
 */
export const ISO_8601_UTC_PATTERN =
  /^(?:[0-9]{4})-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,9})?Z$/;

export interface ParsedContractVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export type MetadataCompatibilityReason =
  'malformed-version' | 'older-than-minimum' | 'unsupported-major';

export interface MetadataCompatibility {
  compatible: boolean;
  reason?: MetadataCompatibilityReason;
  received: ParsedContractVersion;
  supported: ParsedContractVersion;
  minimum: ParsedContractVersion;
}

function invalidMetadata(message: string, details?: Record<string, unknown>): VirError {
  return new VirError(message, {
    code: 'INVALID_CONTRACT_METADATA',
    category: 'validation',
    retryable: false,
    details: sanitizeDetails(details),
    remediationAdvice:
      'Contract metadata accepts only contractVersion, createdAt, correlationId, and optional causationId/source. contractVersion must be 1.x.x. Do not place secrets, business payloads, or unknown fields in metadata.',
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isMetadataField(key: string): boolean {
  return METADATA_FIELDS.includes(key);
}

function invalidVersion(raw: string): ParsedContractVersion {
  return { major: -1, minor: -1, patch: -1, raw };
}

/**
 * Parses a strict MAJOR.MINOR.PATCH contract version.
 * Pre-release tags, build metadata, and partial versions are rejected.
 */
export function parseContractVersion(version: string): ParsedContractVersion | undefined {
  const match = SEMVER_PATTERN.exec(version);
  if (!match?.[1] || !match[2] || !match[3]) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: version,
  };
}

function compareVersions(left: ParsedContractVersion, right: ParsedContractVersion): number {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}

/**
 * Accepts every version from 1.0.0 through any later 1.x.x release.
 * A newer minor is a compatible optional extension and is accepted.
 * Major 0 and every other major are rejected.
 */
export function checkContractCompatibility(
  version: string,
  supported = SUPPORTED_CONTRACT_VERSION,
  minimum = MINIMUM_CONTRACT_VERSION,
): MetadataCompatibility {
  const received = parseContractVersion(version);
  const supportedVersion = parseContractVersion(supported) ?? invalidVersion(supported);
  const minimumVersion = parseContractVersion(minimum) ?? invalidVersion(minimum);

  if (!received || supportedVersion.major < 0 || minimumVersion.major < 0) {
    return {
      compatible: false,
      reason: 'malformed-version',
      received: received ?? invalidVersion(version),
      supported: supportedVersion,
      minimum: minimumVersion,
    };
  }

  if (received.major !== supportedVersion.major || compareVersions(received, minimumVersion) < 0) {
    return {
      compatible: false,
      reason:
        received.major === supportedVersion.major ? 'older-than-minimum' : 'unsupported-major',
      received,
      supported: supportedVersion,
      minimum: minimumVersion,
    };
  }

  return {
    compatible: true,
    received,
    supported: supportedVersion,
    minimum: minimumVersion,
  };
}

function assertSafeText(field: string, value: string): void {
  if (value.trim().length === 0) {
    throw invalidMetadata(`Metadata field '${field}' must not be empty.`, { field });
  }
  if (isSensitiveKey(value)) {
    throw invalidMetadata(`Metadata field '${field}' must not contain credentials or secrets.`, {
      field,
    });
  }
}

/**
 * Validates metadata and returns exactly the canonical five-field envelope.
 * Unknown fields are rejected, including scalars, so extensions require an
 * explicit contract change rather than a hidden payload channel.
 */
export function validateContractMetadata(input: unknown): ContractMetadata {
  if (!isPlainObject(input)) {
    throw invalidMetadata('Contract metadata must be a plain object.', {
      receivedType: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input,
    });
  }

  const contractVersion = input['contractVersion'];
  const createdAt = input['createdAt'];
  const correlationId = input['correlationId'];

  if (typeof contractVersion !== 'string' || !parseContractVersion(contractVersion)) {
    throw invalidMetadata('contractVersion must be a MAJOR.MINOR.PATCH semantic version string.', {
      contractVersion,
    });
  }

  const compatibility = checkContractCompatibility(contractVersion);
  if (!compatibility.compatible) {
    throw invalidMetadata(
      `contractVersion '${contractVersion}' is outside the supported 1.x.x metadata range.`,
      {
        contractVersion,
        supportedVersion: SUPPORTED_CONTRACT_VERSION,
        minimumVersion: MINIMUM_CONTRACT_VERSION,
        reason: compatibility.reason,
      },
    );
  }

  if (typeof createdAt !== 'string' || !ISO_8601_UTC_PATTERN.test(createdAt)) {
    throw invalidMetadata('createdAt must be an ISO 8601 UTC timestamp ending in Z.', {
      createdAt,
    });
  }

  if (Number.isNaN(Date.parse(createdAt))) {
    throw invalidMetadata('createdAt is not a real UTC timestamp.', { createdAt });
  }

  if (!isValidId(correlationId, 'cor')) {
    throw invalidMetadata('correlationId must be a canonical cor_ identifier.', {
      correlationId,
    });
  }

  if ('causationId' in input && input['causationId'] !== undefined) {
    if (!isValidId(input['causationId'])) {
      throw invalidMetadata('causationId, when present, must be a canonical entity identifier.', {
        causationId: input['causationId'],
      });
    }
  }

  if ('source' in input && input['source'] !== undefined) {
    if (typeof input['source'] !== 'string') {
      throw invalidMetadata('source, when present, must be a string.', {
        source: input['source'],
      });
    }
    assertSafeText('source', input['source']);
  }

  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveKey(key)) {
      throw invalidMetadata('Metadata must not contain credentials or secrets.', { field: key });
    }
    if (!isMetadataField(key)) {
      throw invalidMetadata(
        `Unknown metadata field '${key}' is not part of the five-field envelope.`,
        {
          field: key,
          valueType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
        },
      );
    }
  }

  const metadata: {
    contractVersion: string;
    createdAt: string;
    correlationId: CorrelationId;
    causationId?: string;
    source?: string;
  } = {
    contractVersion,
    createdAt,
    correlationId: correlationId as CorrelationId,
  };
  if (typeof input['causationId'] === 'string') {
    metadata.causationId = input['causationId'];
  }
  if (typeof input['source'] === 'string') {
    metadata.source = input['source'];
  }
  return metadata;
}

/**
 * Builds metadata through the same validator used for untrusted input.
 */
export function createContractMetadata(input: {
  correlationId: CorrelationId;
  createdAt?: string;
  contractVersion?: string;
  causationId?: string;
  source?: string;
}): ContractMetadata {
  return validateContractMetadata({
    contractVersion: input.contractVersion ?? SUPPORTED_CONTRACT_VERSION,
    createdAt: input.createdAt ?? new Date().toISOString(),
    correlationId: input.correlationId,
    ...(input.causationId !== undefined ? { causationId: input.causationId } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
  });
}
