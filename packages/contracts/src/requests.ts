/**
 * virCA User Request Contract & Boundary Validator
 * Conforms strictly to Plan 9 Section 7 and Plan 10 Security Boundaries.
 */
import { VirError, type RequestId, type ContractMetadata } from '@virca/core';
import { assertValidId } from './identifiers.js';
import { containsCredentials, isSensitiveKey } from './errors.js';
import { validateContractMetadata } from './metadata.js';

/**
 * Plan 10 trust label for authenticated human input.
 * Validation classifies the request; it does not elevate trust or grant access.
 */
export const USER_REQUEST_TRUST_LEVEL = 'user-provided';
export type UserRequestTrustLevel = typeof USER_REQUEST_TRUST_LEVEL;

/**
 * Validated reference to an attachment per Plan 9 Section 7.
 * A reference is not an authorization grant.
 */
export interface AttachmentReference {
  readonly id: string;
  readonly mediaType: string;
  readonly reference: string;
  readonly sizeBytes?: number | undefined;
  readonly accessGranted: false;
}

/**
 * Execution preferences submitted with a UserRequest.
 * Preferences are advisory and cannot override security policy or approval gates.
 */
export interface RequestPreferences {
  readonly providerPreference?: readonly string[] | undefined;
  readonly executionMode?: 'automatic' | 'guided' | undefined;
  readonly policyOverride: false;
}

/**
 * User Request payload entering virCA per Plan 9 Section 7.
 */
export interface UserRequest {
  readonly id: RequestId;
  readonly metadata: ContractMetadata;
  readonly trustLevel?: UserRequestTrustLevel;
  readonly input: {
    readonly text: string;
    readonly attachments?: readonly AttachmentReference[] | undefined;
  };
  readonly preferences?: RequestPreferences | undefined;
}

const ALLOWED_ROOT_KEYS = new Set(['id', 'metadata', 'input', 'preferences']);
const ALLOWED_INPUT_KEYS = new Set(['text', 'attachments']);
const ALLOWED_ATTACHMENT_KEYS = new Set(['id', 'mediaType', 'sizeBytes', 'reference']);
const ALLOWED_PREFERENCES_KEYS = new Set(['providerPreference', 'executionMode']);
const POLICY_OVERRIDE_KEYS = new Set([
  'bypasspolicy',
  'bypassapproval',
  'skipapproval',
  'overridepolicy',
  'grantcapability',
  'elevatetrust',
]);

/** Maximum allowed request text length in characters (100,000 chars) to prevent resource denial of service. */
export const MAX_REQUEST_TEXT_LENGTH = 100_000;
/** Maximum allowed media type string length (255 chars). */
export const MAX_MEDIA_TYPE_LENGTH = 255;
/** Maximum allowed reference string length (4,096 chars). */
export const MAX_REFERENCE_LENGTH = 4_096;
/** Maximum allowed provider name string length (128 chars). */
export const MAX_PROVIDER_NAME_LENGTH = 128;
/** Maximum allowed attachments array size per user request (32 items) to restrict payload size. */
export const MAX_ATTACHMENTS = 32;
/** Maximum allowed provider preferences per user request (16 items). */
export const MAX_PROVIDER_PREFERENCES = 16;
/** Maximum allowed size in bytes per attachment (100MB, i.e., 104,857,600 bytes) to prevent resource exhaustion. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

const MEDIA_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

function hasControlCharacters(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0 && code <= 31) {
      return true;
    }
  }
  return false;
}

const TRAVERSAL_PATTERN = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function isPolicyOverrideKey(key: string): boolean {
  return POLICY_OVERRIDE_KEYS.has(normalizedKey(key));
}

function rejectCredentials(field: string, value: string): void {
  if (containsCredentials(value)) {
    failRequestValidation(`${field} must not contain credentials or secrets`);
  }
}

function assertSafeReference(reference: string): void {
  if (reference.length > MAX_REFERENCE_LENGTH) {
    failRequestValidation('AttachmentReference.reference exceeds the maximum length');
  }
  if (TRAVERSAL_PATTERN.test(reference) || hasControlCharacters(reference)) {
    failRequestValidation(
      'AttachmentReference.reference must not contain traversal or control characters',
    );
  }
  rejectCredentials('AttachmentReference.reference', reference);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function failRequestValidation(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'INVALID_USER_REQUEST',
    category: 'validation',
    retryable: false,
    details,
  });
}

/**
 * Validates untrusted input against the UserRequest contract fail-closed.
 * Rejects unknown fields, unscrubbed credentials in metadata/preferences, malformed attachments,
 * and invalid IDs.
 */
export function validateUserRequest(input: unknown): UserRequest {
  if (!isPlainObject(input)) {
    failRequestValidation('UserRequest must be a plain object');
  }
  // Reject unknown or sensitive root keys
  for (const key of Object.keys(input)) {
    if (isPolicyOverrideKey(key)) {
      failRequestValidation('UserRequest preferences cannot override security policy');
    }
    if (isSensitiveKey(key)) {
      failRequestValidation('UserRequest contains prohibited sensitive field');
    }
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      failRequestValidation('UserRequest contains unknown field');
    }
  }
  // Validate ID
  if (!('id' in input)) {
    failRequestValidation('UserRequest requires an id field');
  }
  try {
    assertValidId(input.id, 'req');
  } catch {
    failRequestValidation('UserRequest.id must be a canonical RequestId (req_...)');
  }
  const id = input.id as RequestId;
  // Validate Metadata
  if (!('metadata' in input)) {
    failRequestValidation('UserRequest requires a metadata field');
  }
  const metadata = validateContractMetadata(input.metadata);
  // Validate Input
  if (!('input' in input) || !isPlainObject(input.input)) {
    failRequestValidation('UserRequest.input must be a plain object');
  }
  const rawInput = input.input as Record<string, unknown>;
  for (const key of Object.keys(rawInput)) {
    if (isSensitiveKey(key)) {
      failRequestValidation('UserRequest.input contains prohibited sensitive field');
    }
    if (!ALLOWED_INPUT_KEYS.has(key)) {
      failRequestValidation('UserRequest.input contains unknown field');
    }
  }
  if (typeof rawInput.text !== 'string' || rawInput.text.trim().length === 0) {
    failRequestValidation('UserRequest.input.text must be a non-empty string');
  }
  if (rawInput.text.length > MAX_REQUEST_TEXT_LENGTH) {
    failRequestValidation('UserRequest.input.text exceeds the maximum length');
  }
  rejectCredentials('UserRequest.input.text', rawInput.text);
  const text = rawInput.text as string;
  let attachments: readonly AttachmentReference[] | undefined = undefined;
  if (rawInput.attachments !== undefined) {
    if (!Array.isArray(rawInput.attachments)) {
      failRequestValidation('UserRequest.input.attachments must be an array');
    }
    if (rawInput.attachments.length > MAX_ATTACHMENTS) {
      failRequestValidation('UserRequest.input.attachments exceeds the maximum count');
    }
    attachments = rawInput.attachments.map((att: unknown): AttachmentReference => {
      if (!isPlainObject(att)) {
        failRequestValidation('AttachmentReference must be a plain object');
      }
      for (const key of Object.keys(att)) {
        if (isPolicyOverrideKey(key) || normalizedKey(key) === 'accessgranted') {
          failRequestValidation('Attachment references do not grant access');
        }
        if (isSensitiveKey(key)) {
          failRequestValidation('AttachmentReference contains prohibited sensitive field');
        }
        if (!ALLOWED_ATTACHMENT_KEYS.has(key)) {
          failRequestValidation('AttachmentReference contains unknown field');
        }
      }
      if (!('id' in att)) {
        failRequestValidation('AttachmentReference requires an id field');
      }
      try {
        assertValidId(att.id, 'art');
      } catch {
        failRequestValidation('AttachmentReference.id must be a canonical ArtifactId (art_...)');
      }
      if (
        typeof att.mediaType !== 'string' ||
        att.mediaType.length > MAX_MEDIA_TYPE_LENGTH ||
        !MEDIA_TYPE_PATTERN.test(att.mediaType)
      ) {
        failRequestValidation('AttachmentReference.mediaType must be a type/subtype media type');
      }
      if (typeof att.reference !== 'string' || att.reference.trim().length === 0) {
        failRequestValidation('AttachmentReference.reference must be a non-empty string');
      }
      assertSafeReference(att.reference as string);
      let sizeBytes: number | undefined = undefined;
      if (att.sizeBytes !== undefined) {
        if (
          typeof att.sizeBytes !== 'number' ||
          !Number.isSafeInteger(att.sizeBytes) ||
          att.sizeBytes < 0 ||
          att.sizeBytes > MAX_ATTACHMENT_BYTES
        ) {
          failRequestValidation(
            'AttachmentReference.sizeBytes must be a non-negative safe integer within the attachment limit',
          );
        }
        sizeBytes = att.sizeBytes as number;
      }
      const validatedAtt: AttachmentReference = Object.freeze({
        id: att.id as string,
        mediaType: att.mediaType as string,
        reference: att.reference as string,
        accessGranted: false,
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      });
      return validatedAtt;
    });
  }
  // Validate Preferences
  let preferences: RequestPreferences | undefined = undefined;
  if (input.preferences !== undefined) {
    if (!isPlainObject(input.preferences)) {
      failRequestValidation('UserRequest.preferences must be a plain object');
    }
    const rawPrefs = input.preferences as Record<string, unknown>;
    for (const key of Object.keys(rawPrefs)) {
      if (isPolicyOverrideKey(key)) {
        failRequestValidation('UserRequest preferences cannot override security policy');
      }
      if (isSensitiveKey(key)) {
        failRequestValidation('UserRequest.preferences contains prohibited sensitive field');
      }
      if (!ALLOWED_PREFERENCES_KEYS.has(key)) {
        failRequestValidation('UserRequest.preferences contains unknown field');
      }
    }
    let providerPreference: readonly string[] | undefined = undefined;
    if (rawPrefs.providerPreference !== undefined) {
      if (!Array.isArray(rawPrefs.providerPreference)) {
        failRequestValidation('UserRequest.preferences.providerPreference must be an array');
      }
      if (rawPrefs.providerPreference.length > MAX_PROVIDER_PREFERENCES) {
        failRequestValidation(
          'UserRequest.preferences.providerPreference exceeds the maximum count',
        );
      }
      for (const item of rawPrefs.providerPreference) {
        if (
          typeof item !== 'string' ||
          item.trim().length === 0 ||
          item.length > MAX_PROVIDER_NAME_LENGTH
        ) {
          failRequestValidation(
            'UserRequest.preferences.providerPreference elements must be non-empty strings',
          );
        }
        rejectCredentials('UserRequest.preferences.providerPreference', item);
      }
      providerPreference = Object.freeze([...rawPrefs.providerPreference]);
    }
    let executionMode: 'automatic' | 'guided' | undefined = undefined;
    if (rawPrefs.executionMode !== undefined) {
      if (rawPrefs.executionMode !== 'automatic' && rawPrefs.executionMode !== 'guided') {
        failRequestValidation(
          'UserRequest.preferences.executionMode must be "automatic" or "guided"',
        );
      }
      executionMode = rawPrefs.executionMode as 'automatic' | 'guided';
    }
    preferences = Object.freeze({
      policyOverride: false as const,
      ...(providerPreference !== undefined ? { providerPreference } : {}),
      ...(executionMode !== undefined ? { executionMode } : {}),
    });
  }
  const result: UserRequest = Object.freeze({
    id,
    metadata,
    trustLevel: USER_REQUEST_TRUST_LEVEL,
    input: Object.freeze({
      text,
      ...(attachments !== undefined ? { attachments: Object.freeze(attachments) } : {}),
    }),
    ...(preferences !== undefined ? { preferences } : {}),
  });
  return result;
}
