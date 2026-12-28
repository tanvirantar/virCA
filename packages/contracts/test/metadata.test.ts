/**
 * Unit tests for the common contract metadata envelope.
 * Plan 9 Sections 6, 19, and 20.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINIMUM_CONTRACT_VERSION,
  SUPPORTED_CONTRACT_VERSION,
  checkContractCompatibility,
  createContractMetadata,
  parseContractVersion,
  validateContractMetadata,
  generateBrandedId,
  generateId,
} from '../src/index.js';
import { VirError } from '@virca/core';
function validInput(overrides = {}) {
  return {
    contractVersion: '1.0.0',
    createdAt: '2026-07-14T12:00:00.000Z',
    correlationId: generateId('cor'),
    ...overrides,
  };
}
function expectValidationError(run: () => unknown) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof VirError);
    assert.equal(error.code, 'INVALID_CONTRACT_METADATA');
    assert.equal(error.category, 'validation');
    assert.equal(error.retryable, false);
    return error;
  }
  assert.fail('expected INVALID_CONTRACT_METADATA');
}
describe('@virca/contracts - Common Metadata Envelope', () => {
  it('accepts the required Plan 9 Section 6 fields', () => {
    const metadata = validateContractMetadata(validInput());
    assert.equal(metadata.contractVersion, '1.0.0');
    assert.equal(metadata.createdAt, '2026-07-14T12:00:00.000Z');
    assert.ok(metadata.correlationId.startsWith('cor_'));
    assert.equal(metadata.causationId, undefined);
    assert.equal(metadata.source, undefined);
  });
  it('accepts optional causationId and source', () => {
    const causationId = generateId('evt');
    const metadata = validateContractMetadata(validInput({ causationId, source: 'cli' }));
    assert.equal(metadata.causationId, causationId);
    assert.equal(metadata.source, 'cli');
  });
  it('creates trusted metadata with the supported contract version', () => {
    const correlationId = generateBrandedId('cor');
    const metadata = createContractMetadata({
      correlationId,
      createdAt: '2026-07-14T00:00:00Z',
      source: 'contracts',
    });
    assert.equal(metadata.contractVersion, SUPPORTED_CONTRACT_VERSION);
    assert.equal(metadata.correlationId, correlationId);
    assert.equal(metadata.source, 'contracts');
  });
  it('accepts current, older patch, and newer 1.x versions on both entry points', () => {
    for (const contractVersion of ['1.0.0', '1.0.1', '1.2.0', '1.9.15']) {
      const validated = validateContractMetadata(validInput({ contractVersion }));
      const created = createContractMetadata({
        contractVersion,
        correlationId: validated.correlationId,
        createdAt: validated.createdAt,
      });
      assert.equal(validated.contractVersion, contractVersion);
      assert.equal(created.contractVersion, contractVersion);
      assert.equal(checkContractCompatibility(contractVersion).compatible, true);
    }
    assert.equal(MINIMUM_CONTRACT_VERSION, '1.0.0');
    assert.equal(SUPPORTED_CONTRACT_VERSION, '1.0.0');
  });
  it('rejects every unknown field instead of preserving or ignoring it', () => {
    for (const extra of [
      { traceHint: 'phase-1' },
      { attempt: 1 },
      { enabled: true },
      { payload: { objective: 'hidden business data' } },
      { attachments: ['file.txt'] },
      { note: null },
    ]) {
      expectValidationError(() => validateContractMetadata(validInput(extra)));
    }
    const accepted = validateContractMetadata(validInput());
    assert.deepEqual(Object.keys(accepted).sort(), [
      'contractVersion',
      'correlationId',
      'createdAt',
    ]);
  });
  it('parses semantic versions and classifies compatibility exactly', () => {
    assert.deepEqual(parseContractVersion('1.2.3'), {
      major: 1,
      minor: 2,
      patch: 3,
      raw: '1.2.3',
    });
    assert.equal(parseContractVersion('1.0'), undefined);
    assert.equal(parseContractVersion('1.0.0-beta.1'), undefined);
    assert.equal(parseContractVersion('1.0.0+build.7'), undefined);
    assert.equal(parseContractVersion('v1.0.0'), undefined);
    assert.equal(checkContractCompatibility('1.0.0').compatible, true);
    assert.equal(checkContractCompatibility('1.4.2').compatible, true);
    assert.equal(checkContractCompatibility('0.9.9').reason, 'unsupported-major');
    assert.equal(checkContractCompatibility('2.0.0').reason, 'unsupported-major');
    assert.equal(checkContractCompatibility('1').reason, 'malformed-version');
    const belowMinimum = checkContractCompatibility('1.0.0', '1.2.0', '1.1.0');
    assert.equal(belowMinimum.compatible, false);
    assert.equal(belowMinimum.reason, 'older-than-minimum');
  });
  it('rejects malformed and non-object untrusted input without coercion', () => {
    for (const value of [null, undefined, 'metadata', 1, true, [], () => undefined]) {
      expectValidationError(() => validateContractMetadata(value));
    }
  });
  it('rejects missing required fields and invalid field types', () => {
    expectValidationError(() =>
      validateContractMetadata({
        createdAt: '2026-07-14T12:00:00.000Z',
        correlationId: generateId('cor'),
      }),
    );
    expectValidationError(() => validateContractMetadata(validInput({ contractVersion: 1 })));
    expectValidationError(() => validateContractMetadata(validInput({ createdAt: 1752494400000 })));
    expectValidationError(() => validateContractMetadata(validInput({ correlationId: 12345 })));
  });
  it('rejects non-UTC, date-only, and impossible timestamps', () => {
    for (const createdAt of [
      '2026-07-14',
      '2026-07-14T12:00:00+06:00',
      '2026-07-14T12:00:00',
      '2026-13-40T99:99:99Z',
      'not-a-date',
    ]) {
      expectValidationError(() => validateContractMetadata(validInput({ createdAt })));
    }
  });
  it('requires a cor_ correlation ID and a canonical causation ID', () => {
    expectValidationError(() =>
      validateContractMetadata(validInput({ correlationId: generateId('evt') })),
    );
    expectValidationError(() =>
      validateContractMetadata(validInput({ correlationId: 'cor_SHORT' })),
    );
    expectValidationError(() => validateContractMetadata(validInput({ causationId: 'not-an-id' })));
    expectValidationError(() => validateContractMetadata(validInput({ causationId: '' })));
    const accepted = validateContractMetadata(validInput({ causationId: generateId('task') }));
    assert.ok(accepted.causationId?.startsWith('task_'));
  });
  it('rejects incompatible and malformed contract versions on both entry points', () => {
    for (const contractVersion of ['0.9.9', '2.0.0', '3.1.4', '1.0.0-rc.1', '1.0', 'v1.0.0']) {
      const validated = expectValidationError(() =>
        validateContractMetadata(validInput({ contractVersion })),
      );
      const created = expectValidationError(() =>
        createContractMetadata({
          contractVersion,
          correlationId: generateBrandedId('cor'),
          createdAt: '2026-07-14T12:00:00.000Z',
        }),
      );
      assert.equal(validated.code, created.code);
      assert.equal(validated.details?.['reason'], created.details?.['reason']);
    }
    assert.equal(
      expectValidationError(() =>
        validateContractMetadata(validInput({ contractVersion: '0.9.9' })),
      ).details?.['reason'],
      'unsupported-major',
    );
    assert.equal(
      expectValidationError(() =>
        validateContractMetadata(validInput({ contractVersion: '2.0.0' })),
      ).details?.['reason'],
      'unsupported-major',
    );
  });
  it('rejects secrets in known fields and unknown fields', () => {
    const secretField = expectValidationError(() =>
      validateContractMetadata(
        validInput({ apiKey: 'sk-test-placeholder' }),
      ),
    );
    assert.equal(secretField.details?.['field'], 'apiKey');
    assert.equal(JSON.stringify(secretField.details).includes('sk-'), false);
    expectValidationError(() =>
      createContractMetadata({
        correlationId: generateBrandedId('cor'),
        createdAt: '2026-07-14T12:00:00.000Z',
        source: 'token=super-secret-value',
      }),
    );
    expectValidationError(() =>
      validateContractMetadata(validInput({ source: 'password: hunter2' })),
    );
  });
  it('does not treat explicit undefined optional fields as present', () => {
    const metadata = validateContractMetadata(
      validInput({ causationId: undefined, source: undefined }),
    );
    assert.equal(Object.hasOwn(metadata, 'causationId'), false);
    assert.equal(Object.hasOwn(metadata, 'source'), false);
  });
});
