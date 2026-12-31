/**
 * Unit tests for UserRequest Contract & Validator.
 * Conforms strictly to Plan 9 Section 7 and Plan 10 Security Boundaries.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  USER_REQUEST_TRUST_LEVEL,
  validateUserRequest,
  generateId,
  MAX_REQUEST_TEXT_LENGTH,
  MAX_ATTACHMENTS,
  MAX_PROVIDER_PREFERENCES,
  MAX_ATTACHMENT_BYTES,
} from '../src/index.js';
import { VirError } from '@virca/core';
function validMetadata() {
  return {
    contractVersion: '1.0.0',
    createdAt: '2026-07-14T12:00:00.000Z',
    correlationId: generateId('cor'),
  };
}
function validUserRequestInput(overrides = {}): Record<string, any> {
  return {
    id: generateId('req'),
    metadata: validMetadata(),
    input: {
      text: 'Analyze the system architecture conformance',
    },
    ...overrides,
  };
}
function expectValidationError(run: () => unknown, expectedMessageSub?: string) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof VirError);
    assert.equal(error.code, 'INVALID_USER_REQUEST');
    assert.equal(error.category, 'validation');
    assert.equal(error.retryable, false);
    if (expectedMessageSub) {
      assert.ok(
        error.message.includes(expectedMessageSub),
        `Expected error message to include '${expectedMessageSub}', got '${error.message}'`,
      );
    }
    return error;
  }
  assert.fail('Expected INVALID_USER_REQUEST VirError to be thrown');
}
describe('@virca/contracts - UserRequest Contract & Validation', () => {
  it('accepts a minimal valid UserRequest', () => {
    const raw = validUserRequestInput();
    const req = validateUserRequest(raw);
    assert.equal(req.id, raw.id);
    assert.equal(req.input.text, 'Analyze the system architecture conformance');
    assert.equal(req.input.attachments, undefined);
    assert.equal(req.preferences, undefined);
    assert.equal(req.metadata.contractVersion, '1.0.0');
    assert.equal(req.trustLevel, USER_REQUEST_TRUST_LEVEL);
    assert.ok(Object.isFrozen(req));
    assert.ok(Object.isFrozen(req.input));
  });
  it('accepts a full valid UserRequest with attachments and preferences', () => {
    const raw = validUserRequestInput({
      input: {
        text: 'Generate unit tests for authentication module',
        attachments: [
          {
            id: generateId('art'),
            mediaType: 'text/markdown',
            reference: '/workspace/docs/auth.md',
            sizeBytes: 2048,
          },
        ],
      },
      preferences: {
        providerPreference: ['claude-3-7-sonnet', 'gemini-2.0-flash'],
        executionMode: 'automatic',
      },
    });
    const req = validateUserRequest(raw);
    assert.equal(req.input.text, 'Generate unit tests for authentication module');
    assert.equal(req.input.attachments?.length, 1);
    assert.equal(req.input.attachments?.[0]?.mediaType, 'text/markdown');
    assert.equal(req.input.attachments?.[0]?.sizeBytes, 2048);
    assert.equal(req.input.attachments?.[0]?.accessGranted, false);
    assert.equal(req.preferences?.executionMode, 'automatic');
    assert.equal(req.preferences?.policyOverride, false);
    assert.deepEqual(req.preferences?.providerPreference, [
      'claude-3-7-sonnet',
      'gemini-2.0-flash',
    ]);
    assert.ok(Object.isFrozen(req.preferences));
    assert.ok(Object.isFrozen(req.input.attachments));
  });
  it('rejects non-plain objects, arrays, and null inputs', () => {
    expectValidationError(() => validateUserRequest(null), 'UserRequest must be a plain object');
    expectValidationError(
      () => validateUserRequest(undefined),
      'UserRequest must be a plain object',
    );
    expectValidationError(
      () => validateUserRequest('req_123'),
      'UserRequest must be a plain object',
    );
    expectValidationError(() => validateUserRequest([]), 'UserRequest must be a plain object');
    expectValidationError(
      () => validateUserRequest(new Date()),
      'UserRequest must be a plain object',
    );
  });
  it('rejects unknown root fields fail-closed', () => {
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ unknownField: 123 })),
      'UserRequest contains unknown field',
    );
  });
  it('rejects sensitive root keys fail-closed', () => {
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ api_key: 'sk-12345' })),
      'UserRequest contains prohibited sensitive field',
    );
  });
  it('rejects secret-bearing key names wherever the secret word appears', () => {
    // Regression: an anchored pattern only caught keys that *start* with a secret word,
    // so `accessToken` and `user_password` passed the sensitive-field check.
    const secretValue = 'sk-test-placeholder';
    for (const key of [
      'accessToken',
      'refreshToken',
      'clientSecret',
      'user_password',
      'authorization',
    ]) {
      const message = 'UserRequest contains prohibited sensitive field';
      const error = expectValidationError(
        () => validateUserRequest(validUserRequestInput({ [key]: secretValue })),
        message,
      );
      assert.equal(error.message, message);
      // Nothing about the rejected field is exposed: no value, and no key name either.
      assert.equal(error.details, undefined);
      assert.equal(error.message.includes(key), false, `${key} must not be echoed`);
    }
  });
  it('rejects secret-bearing key names in input, attachments, and preferences', () => {
    for (const key of ['accessToken', 'refreshToken', 'clientSecret']) {
      expectValidationError(
        () =>
          validateUserRequest(
            validUserRequestInput({ input: { text: 'Summarize the module', [key]: 'x' } }),
          ),
        'UserRequest.input contains prohibited sensitive field',
      );
      expectValidationError(
        () =>
          validateUserRequest(
            validUserRequestInput({
              input: {
                text: 'Summarize the module',
                attachments: [
                  {
                    id: generateId('art'),
                    mediaType: 'text/plain',
                    reference: 'a.txt',
                    [key]: 'x',
                  },
                ],
              },
            }),
          ),
        'AttachmentReference contains prohibited sensitive field',
      );
      expectValidationError(
        () => validateUserRequest(validUserRequestInput({ preferences: { [key]: 'x' } })),
        'UserRequest.preferences contains prohibited sensitive field',
      );
    }
  });
  it('accepts legitimate fields whose names merely contain a secret word', () => {
    // `author`, `tokenizer`, and `authorizedBy` are not credentials; inside the request
    // envelope they still fall through to the unknown-field rule instead of being
    // misreported as sensitive, and provider preferences named after them are valid values.
    for (const key of ['author', 'tokenizer', 'authorizedBy']) {
      expectValidationError(
        () => validateUserRequest(validUserRequestInput({ [key]: 'x' })),
        'UserRequest contains unknown field',
      );
    }
    const req = validateUserRequest(
      validUserRequestInput({
        input: {
          text: 'Refactor the tokenizer and keep the original author attribution',
          attachments: [
            {
              id: generateId('art'),
              mediaType: 'text/markdown',
              reference: '/workspace/docs/authorizedBy.md',
            },
          ],
        },
        preferences: { providerPreference: ['author-model', 'tokenizer-v2'] },
      }),
    );
    assert.equal(req.preferences?.providerPreference?.length, 2);
    assert.equal(req.input.attachments?.[0]?.reference, '/workspace/docs/authorizedBy.md');
  });
  it('rejects missing or malformed id field', () => {
    const withoutId = validUserRequestInput();
    delete withoutId.id;
    expectValidationError(() => validateUserRequest(withoutId), 'UserRequest requires an id field');
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ id: 'task_12345678901' })),
      'UserRequest.id must be a canonical RequestId',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ id: 'invalid_id' })),
      'UserRequest.id must be a canonical RequestId',
    );
  });
  it('rejects missing or invalid metadata envelope', () => {
    const withoutMeta = validUserRequestInput();
    delete withoutMeta.metadata;
    expectValidationError(
      () => validateUserRequest(withoutMeta),
      'UserRequest requires a metadata field',
    );
    try {
      validateUserRequest(
        validUserRequestInput({
          metadata: {
            contractVersion: '2.0.0',
            createdAt: '2026-07-14T12:00:00.000Z',
            correlationId: generateId('cor'),
          },
        }),
      );
      assert.fail('expected INVALID_CONTRACT_METADATA');
    } catch (err) {
      assert.ok(err instanceof VirError);
      assert.equal(err.code, 'INVALID_CONTRACT_METADATA');
    }
  });
  it('rejects missing or malformed input object', () => {
    const withoutInput = validUserRequestInput();
    delete withoutInput.input;
    expectValidationError(
      () => validateUserRequest(withoutInput),
      'UserRequest.input must be a plain object',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ input: 'raw string' })),
      'UserRequest.input must be a plain object',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ input: { text: '' } })),
      'UserRequest.input.text must be a non-empty string',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ input: { text: '   ' } })),
      'UserRequest.input.text must be a non-empty string',
    );
    expectValidationError(
      () =>
        validateUserRequest(validUserRequestInput({ input: { text: 'valid', extraField: 'bad' } })),
      'UserRequest.input contains unknown field',
    );
  });
  it('rejects malformed attachments array and fields', () => {
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ input: { text: 'hi', attachments: 'not-array' } }),
        ),
      'UserRequest.input.attachments must be an array',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ input: { text: 'hi', attachments: ['not-an-object'] } }),
        ),
      'AttachmentReference must be a plain object',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'hi',
              attachments: [
                {
                  id: generateId('art'),
                  mediaType: 'text/plain',
                  reference: '/path',
                  unknownKey: true,
                },
              ],
            },
          }),
        ),
      'AttachmentReference contains unknown field',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'hi',
              attachments: [
                {
                  id: generateId('task'),
                  mediaType: 'text/plain',
                  reference: '/path',
                },
              ],
            },
          }),
        ),
      'AttachmentReference.id must be a canonical ArtifactId (art_...)',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'hi',
              attachments: [
                {
                  id: generateId('art'),
                  mediaType: 'text/plain',
                  reference: '/path',
                  sizeBytes: -1,
                },
              ],
            },
          }),
        ),
      'AttachmentReference.sizeBytes must be a non-negative safe integer',
    );
  });
  it('rejects malformed preferences object and fields', () => {
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ preferences: 'bad' })),
      'UserRequest.preferences must be a plain object',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ preferences: { secretToken: '123' } })),
      'UserRequest.preferences contains prohibited sensitive field',
    );
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ preferences: { unexpected: true } })),
      'UserRequest.preferences contains unknown field',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ preferences: { providerPreference: 'not-array' } }),
        ),
      'UserRequest.preferences.providerPreference must be an array',
    );
    expectValidationError(
      () =>
        validateUserRequest(validUserRequestInput({ preferences: { providerPreference: [123] } })),
      'UserRequest.preferences.providerPreference elements must be non-empty strings',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ preferences: { executionMode: 'unsupported_mode' } }),
        ),
      'UserRequest.preferences.executionMode must be "automatic" or "guided"',
    );
  });
  it('preserves untrusted text and rejects embedded credentials', () => {
    const text = 'Keep the constraint: do not delete files under src/.';
    const req = validateUserRequest(validUserRequestInput({ input: { text } }));
    assert.equal(req.input.text, text);
    assert.equal(req.trustLevel, 'user-provided');
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: { text: 'key sk-test-placeholder' },
          }),
        ),
      'UserRequest.input.text must not contain credentials or secrets',
    );
  });
  it('does not grant attachment access and rejects unsafe references', () => {
    const reference = 'workspace/docs/spec.md';
    const req = validateUserRequest(
      validUserRequestInput({
        input: {
          text: 'Review the attached specification',
          attachments: [
            {
              id: generateId('art'),
              mediaType: 'text/markdown',
              reference,
            },
          ],
        },
      }),
    );
    assert.equal(req.input.attachments?.[0]?.reference, reference);
    assert.equal(req.input.attachments?.[0]?.accessGranted, false);
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'Review',
              attachments: [
                {
                  id: generateId('art'),
                  mediaType: 'text/plain',
                  reference: '../outside/secret.txt',
                },
              ],
            },
          }),
        ),
      'AttachmentReference.reference must not contain traversal or control characters',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'Review',
              attachments: [
                {
                  id: generateId('art'),
                  mediaType: 'not a type',
                  reference: 'docs/spec.md',
                },
              ],
            },
          }),
        ),
      'AttachmentReference.mediaType must be a type/subtype media type',
    );
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            input: {
              text: 'Review',
              attachments: [
                {
                  id: generateId('art'),
                  mediaType: 'text/plain',
                  reference: 'docs/spec.md',
                  accessGranted: true,
                },
              ],
            },
          }),
        ),
      'Attachment references do not grant access',
    );
  });
  it('rejects preference fields that attempt to override security policy', () => {
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({
            preferences: {
              executionMode: 'guided',
              bypassApproval: true,
            },
          }),
        ),
      'UserRequest preferences cannot override security policy',
    );
    const req = validateUserRequest(
      validUserRequestInput({
        preferences: {
          providerPreference: ['local-model'],
          executionMode: 'guided',
        },
      }),
    );
    assert.equal(req.preferences?.policyOverride, false);
    assert.deepEqual(req.preferences?.providerPreference, ['local-model']);
  });
  it('enforces exact resource limits and boundary checks', () => {
    // 1. Request text length boundary
    // Max accepted: MAX_REQUEST_TEXT_LENGTH (100,000 chars)
    const maxText = 'a'.repeat(MAX_REQUEST_TEXT_LENGTH);
    const reqMaxText = validateUserRequest(validUserRequestInput({ input: { text: maxText } }));
    assert.equal(reqMaxText.input.text.length, MAX_REQUEST_TEXT_LENGTH);
    // First rejected: MAX_REQUEST_TEXT_LENGTH + 1 (100,001 chars)
    const tooLongText = 'a'.repeat(MAX_REQUEST_TEXT_LENGTH + 1);
    expectValidationError(
      () => validateUserRequest(validUserRequestInput({ input: { text: tooLongText } })),
      'UserRequest.input.text exceeds the maximum length',
    );
    // 2. Attachment count boundary
    // Max accepted: MAX_ATTACHMENTS (32 attachments)
    const validAtt = {
      id: generateId('art'),
      mediaType: 'text/plain',
      reference: 'docs/spec.md',
    };
    const maxAttachments = Array(MAX_ATTACHMENTS)
      .fill(null)
      .map(() => ({
        ...validAtt,
        id: generateId('art'),
      }));
    const reqMaxAtt = validateUserRequest(
      validUserRequestInput({ input: { text: 'hi', attachments: maxAttachments } }),
    );
    assert.equal(reqMaxAtt.input.attachments?.length, MAX_ATTACHMENTS);
    // First rejected: MAX_ATTACHMENTS + 1 (33 attachments)
    const tooManyAttachments = Array(MAX_ATTACHMENTS + 1)
      .fill(null)
      .map(() => ({
        ...validAtt,
        id: generateId('art'),
      }));
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ input: { text: 'hi', attachments: tooManyAttachments } }),
        ),
      'UserRequest.input.attachments exceeds the maximum count',
    );
    // 3. Provider preference count boundary
    // Max accepted: MAX_PROVIDER_PREFERENCES (16 preferences)
    const maxPrefs = Array(MAX_PROVIDER_PREFERENCES).fill('provider-name');
    const reqMaxPrefs = validateUserRequest(
      validUserRequestInput({ preferences: { providerPreference: maxPrefs } }),
    );
    assert.equal(reqMaxPrefs.preferences?.providerPreference?.length, MAX_PROVIDER_PREFERENCES);
    // First rejected: MAX_PROVIDER_PREFERENCES + 1 (17 preferences)
    const tooManyPrefs = Array(MAX_PROVIDER_PREFERENCES + 1).fill('provider-name');
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ preferences: { providerPreference: tooManyPrefs } }),
        ),
      'UserRequest.preferences.providerPreference exceeds the maximum count',
    );
    // 4. Attachment size boundary
    // Max accepted: MAX_ATTACHMENT_BYTES (104,857,600 bytes)
    const maxBytesAtt = [
      {
        id: generateId('art'),
        mediaType: 'text/plain',
        reference: 'docs/spec.md',
        sizeBytes: MAX_ATTACHMENT_BYTES,
      },
    ];
    const reqMaxBytes = validateUserRequest(
      validUserRequestInput({ input: { text: 'hi', attachments: maxBytesAtt } }),
    );
    assert.equal(reqMaxBytes.input.attachments?.[0]?.sizeBytes, MAX_ATTACHMENT_BYTES);
    // First rejected: MAX_ATTACHMENT_BYTES + 1 (104,857,601 bytes)
    const tooLargeAtt = [
      {
        id: generateId('art'),
        mediaType: 'text/plain',
        reference: 'docs/spec.md',
        sizeBytes: MAX_ATTACHMENT_BYTES + 1,
      },
    ];
    expectValidationError(
      () =>
        validateUserRequest(
          validUserRequestInput({ input: { text: 'hi', attachments: tooLargeAtt } }),
        ),
      'AttachmentReference.sizeBytes must be a non-negative safe integer within the attachment limit',
    );
  });
});
