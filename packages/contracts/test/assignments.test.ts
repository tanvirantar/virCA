/**
 * Unit tests for the COO Assignment Contract & Validator (Plan 9 Section 9).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateCOOAssignment, generateId } from '../src/index.js';
import { VirError } from '@virca/core';
const CREATED_AT = '2026-07-14T12:00:00.000Z';
const DEADLINE = '2026-07-15T12:00:00.000Z';
function validAssignmentInput(): Record<string, any> {
  return {
    id: generateId('asn'),
    requestId: generateId('req'),
    taskId: generateId('task'),
    departmentId: generateId('dept'),
    objective: 'Plan and execute static analysis across all repositories.',
    deliverables: ['Audit report', 'Clean CI/CD green light'],
    constraints: ['Must not exceed current budget', 'Must use approved tools only'],
    deadline: DEADLINE,
    metadata: {
      contractVersion: '1.0.0',
      createdAt: CREATED_AT,
      correlationId: generateId('cor'),
    },
  };
}
function expectAssignmentError(fn: () => unknown, message: string) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof VirError, 'expected a VirError');
    const virError = error;
    assert.equal(virError.code, 'INVALID_COO_ASSIGNMENT');
    assert.equal(virError.category, 'validation');
    assert.equal(virError.retryable, false);
    assert.equal(virError.message, message);
    return true;
  });
}
describe('@virca/contracts - COO Assignment Contract & Validation', () => {
  it('accepts a valid assignment and returns a deeply frozen record', () => {
    const input = validAssignmentInput();
    const result = validateCOOAssignment(input);
    assert.equal(result.id, input.id);
    assert.equal(result.objective, input.objective);
    assert.deepEqual(result.deliverables, input.deliverables);
    assert.deepEqual(result.metadata.contractVersion, '1.0.0');
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.deliverables));
    assert.ok(Object.isFrozen(result.constraints));
    assert.ok(Object.isFrozen(result.metadata));
  });
  it('accepts optional deadline and constraints while keeping them required fields', () => {
    const input = validAssignmentInput();
    delete input.deadline;
    const result = validateCOOAssignment(input);
    assert.equal(result.deadline, undefined);
    const withEmptyConstraints = { ...validAssignmentInput(), constraints: [] };
    const result2 = validateCOOAssignment(withEmptyConstraints);
    assert.deepEqual(result2.constraints, []);
  });
  it('rejects target IDs other than DepartmentId for departmentId field', () => {
    const targets = [
      { prefix: 'unit', label: 'Unit' },
      { prefix: 'team', label: 'Team' },
      { prefix: 'wrk', label: 'Worker' },
      { prefix: 'task', label: 'Task' },
    ];
    for (const { prefix } of targets) {
      const badTarget = { ...validAssignmentInput(), departmentId: generateId(prefix as any) };
      expectAssignmentError(
        () => validateCOOAssignment(badTarget),
        'COOAssignment.departmentId must be a canonical DepartmentId (dept_...).',
      );
    }
  });
  it('requires canonical identifiers for id, requestId, and taskId', () => {
    const fields = [
      { name: 'id', prefix: 'asn', label: 'AssignmentId' },
      { name: 'requestId', prefix: 'req', label: 'RequestId' },
      { name: 'taskId', prefix: 'task', label: 'TaskId' },
    ];
    for (const { name, prefix, label } of fields) {
      const badId = { ...validAssignmentInput(), [name]: 'invalid-id' };
      expectAssignmentError(
        () => validateCOOAssignment(badId),
        `COOAssignment.${name} must be a canonical ${label} (${prefix}_...).`,
      );
    }
  });
  it('rejects non-plain objects, arrays, and null', () => {
    const message = 'COOAssignment must be a plain object.';
    expectAssignmentError(() => validateCOOAssignment(null), message);
    expectAssignmentError(() => validateCOOAssignment([]), message);
    expectAssignmentError(() => validateCOOAssignment('assignment'), message);
  });
  it('requires every mandatory Plan 9 Section 9 field', () => {
    const mandatory = [
      'id',
      'requestId',
      'taskId',
      'departmentId',
      'objective',
      'deliverables',
      'constraints',
      'metadata',
    ];
    for (const field of mandatory) {
      const input = validAssignmentInput();
      delete input[field];
      expectAssignmentError(
        () => validateCOOAssignment(input),
        `COOAssignment requires a ${field} field.`,
      );
    }
  });
  it('rejects unknown and sensitive fields fail-closed without exposing them', () => {
    const withUnknown = { ...validAssignmentInput(), priority: 1 };
    expectAssignmentError(
      () => validateCOOAssignment(withUnknown),
      'COOAssignment contains unknown field.',
    );
    const withSensitive = { ...validAssignmentInput(), apiKey: 'sk-123' };
    expectAssignmentError(
      () => validateCOOAssignment(withSensitive),
      'COOAssignment contains prohibited sensitive field.',
    );
    assert.throws(
      () => validateCOOAssignment(withSensitive),
      (error) => {
        const err = error as VirError;
        return !err.message.includes('sk-123') && err.details?.field === '[redacted]';
      },
    );
  });
  it('validates the metadata envelope with the shared metadata validator', () => {
    const valid = validAssignmentInput();
    const meta = valid.metadata;
    const badMetadata = {
      ...valid,
      metadata: { ...meta, contractVersion: '2.0.0' },
    };
    assert.throws(
      () => validateCOOAssignment(badMetadata),
      (error) => {
        const err = error as VirError;
        return err.code === 'INVALID_CONTRACT_METADATA';
      },
    );
  });
  it('requires non-empty string lists for deliverables', () => {
    const emptyDeliverables = { ...validAssignmentInput(), deliverables: [] };
    expectAssignmentError(
      () => validateCOOAssignment(emptyDeliverables),
      'COOAssignment.deliverables must contain at least one item.',
    );
    const badItem = { ...validAssignmentInput(), deliverables: ['valid', '  '] };
    expectAssignmentError(
      () => validateCOOAssignment(badItem),
      'COOAssignment.deliverables[1] must be a non-empty string.',
    );
  });
  it('rejects credentials embedded in assignment text without echoing them', () => {
    const withSecret = {
      ...validAssignmentInput(),
      objective: 'Objective with secret: password=123',
    };
    expectAssignmentError(
      () => validateCOOAssignment(withSecret),
      'COOAssignment.objective must not contain credentials or secrets.',
    );
    assert.throws(
      () => validateCOOAssignment(withSecret),
      (error) => {
        const err = error as VirError;
        return !err.message.includes('password=123');
      },
    );
  });
  it('enforces resource ceilings for text length and list size', () => {
    const longObjective = { ...validAssignmentInput(), objective: 'a'.repeat(10_001) };
    expectAssignmentError(
      () => validateCOOAssignment(longObjective),
      'COOAssignment.objective exceeds the maximum length.',
    );
    const tooManyDeliverables = {
      ...validAssignmentInput(),
      deliverables: Array(65).fill('deliverable'),
    };
    expectAssignmentError(
      () => validateCOOAssignment(tooManyDeliverables),
      'COOAssignment.deliverables exceeds the maximum item count.',
    );
  });
  it('validates deadline as a UTC ISO-8601 string', () => {
    const badDeadline = { ...validAssignmentInput(), deadline: '2026-07-14' };
    expectAssignmentError(
      () => validateCOOAssignment(badDeadline),
      'COOAssignment.deadline must be an ISO-8601 UTC timestamp.',
    );
  });
});
