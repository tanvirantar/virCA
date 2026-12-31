import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError, generateId } from '@virca/core';
import {
  validateWorkerToTLReport,
  validateTLToTeamReport,
  validateTeamToULReport,
  validateULToUnitReport,
  validateUnitToDHReport,
  validateDHToDepartmentReport,
  validateDepartmentToCOOReport,
} from '../src/department-reports.js';
describe('@virca/contracts - WorkerToTLReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validWorkerId = generateId('wrk');
  const validTaskId = generateId('task');
  const validAssignmentId = generateId('asn');
  function validReportInput(overrides = {}) {
    return {
      fromTier: 9,
      toTier: 8,
      workerId: validWorkerId,
      taskId: validTaskId,
      assignmentId: validAssignmentId,
      status: 'succeeded',
      output: { result: 'success' },
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_WORKER_TO_TL_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid WorkerToTLReport', () => {
    const raw = validReportInput();
    const result = validateWorkerToTLReport(raw);
    assert.equal(result.fromTier, 9);
    assert.equal(result.toTier, 8);
    assert.equal(result.workerId, validWorkerId);
    assert.equal(result.taskId, validTaskId);
    assert.equal(result.assignmentId, validAssignmentId);
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(result.output, { result: 'success' });
    assert.equal(result.completedAt, '2025-01-01T00:00:00Z');
  });
  it('rejects invalid tier values', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ fromTier: 8 })),
      'WorkerToTLReport.fromTier must be 9',
    );
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ toTier: 9 })),
      'WorkerToTLReport.toTier must be 8',
    );
  });
  it('rejects invalid canonical IDs', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ workerId: 'invalid_id' })),
      'WorkerId',
    );
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ taskId: 'invalid_id' })),
      'TaskId',
    );
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ assignmentId: 'invalid_id' })),
      'AssignmentId',
    );
  });
  it('rejects invalid status', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ workerId: undefined })),
      'must be a canonical WorkerId',
    );
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ completedAt: undefined })),
      'completedAt must be an ISO 8601 UTC timestamp',
    );
  });
  it('rejects unknown fields', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ unknownField: true })),
      'unknown field',
    );
  });
  it('enforces succeeded status requires output', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ status: 'succeeded', output: undefined })),
      'must include an output',
    );
  });
  it('enforces failed status requires errors', () => {
    expectValidationError(
      () => validateWorkerToTLReport(validReportInput({ status: 'failed', output: undefined })),
      'must include at least one error',
    );
  });
});
describe('@virca/contracts - TLToTeamReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validTeamId = generateId('team');
  const validWorkerId = generateId('wrk');
  const validTaskId = generateId('task');
  const validAssignmentId = generateId('asn');
  function validTLReportInput(overrides = {}) {
    return {
      fromTier: 8,
      toTier: 7,
      teamId: validTeamId,
      tlTitle: 'Sprint 1 Report',
      status: 'completed',
      workerResults: [
        {
          fromTier: 9,
          toTier: 8,
          workerId: validWorkerId,
          taskId: validTaskId,
          assignmentId: validAssignmentId,
          status: 'succeeded',
          output: { success: true },
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
      artifacts: [],
      errors: [],
      summary: 'All tasks completed successfully.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectTLValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_TL_TO_TEAM_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid TLToTeamReport', () => {
    const raw = validTLReportInput();
    const result = validateTLToTeamReport(raw);
    assert.equal(result.fromTier, 8);
    assert.equal(result.toTier, 7);
    assert.equal(result.teamId, validTeamId);
    assert.equal(result.tlTitle, 'Sprint 1 Report');
    assert.equal(result.status, 'completed');
    assert.equal(result.workerResults.length, 1);
    assert.equal(result.summary, 'All tasks completed successfully.');
  });
  it('rejects invalid tier values', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ fromTier: 7 })),
      'TLToTeamReport.fromTier must be 8',
    );
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ toTier: 8 })),
      'TLToTeamReport.toTier must be 7',
    );
  });
  it('rejects invalid TeamId', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ teamId: 'invalid_id' })),
      'TeamId',
    );
  });
  it('rejects invalid status', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ teamId: undefined })),
      'TeamId',
    );
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ summary: undefined })),
      'summary',
    );
  });
  it('rejects unknown fields', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ unknownField: true })),
      'unknown field',
    );
  });
  it('validates nested WorkerToTLReport', () => {
    const invalidNested = validTLReportInput({
      workerResults: [
        {
          fromTier: 9,
          toTier: 8,
          workerId: 'invalid_worker',
          taskId: validTaskId,
          assignmentId: validAssignmentId,
          status: 'succeeded',
          output: { success: true },
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
    });
    expectTLValidationError(
      () => validateTLToTeamReport(invalidNested),
      'workerResults[0] must be a valid WorkerToTLReport',
    );
  });
  it('enforces failed status requires errors', () => {
    expectTLValidationError(
      () => validateTLToTeamReport(validTLReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
});
describe('@virca/contracts - TeamToULReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validTeamId = generateId('team');
  const validUnitId = generateId('unit');
  const validWorkerId = generateId('wrk');
  const validTaskId = generateId('task');
  const validAssignmentId = generateId('asn');
  const validArtifactId = generateId('art');
  function validTeamReportInput(overrides = {}) {
    return {
      fromTier: 7,
      toTier: 6,
      teamId: validTeamId,
      unitId: validUnitId,
      status: 'completed',
      tlReport: {
        fromTier: 8,
        toTier: 7,
        teamId: validTeamId,
        tlTitle: 'Sprint 1 Report',
        status: 'completed',
        workerResults: [
          {
            fromTier: 9,
            toTier: 8,
            workerId: validWorkerId,
            taskId: validTaskId,
            assignmentId: validAssignmentId,
            status: 'succeeded',
            output: { success: true },
            completedAt: '2025-01-01T00:00:00Z',
            metadata: {
              contractVersion: '1.0.0',
              createdAt: '2025-01-01T00:00:00Z',
              correlationId: validCorrelationId,
            },
          },
        ],
        artifacts: [],
        errors: [],
        summary: 'TL report summary.',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
      deliverables: [
        {
          id: validArtifactId,
          type: 'code',
          location: 'packages/core',
        },
      ],
      errors: [],
      summary: 'Team report summary.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectTeamValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_TEAM_TO_UL_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid TeamToULReport', () => {
    const raw = validTeamReportInput();
    const result = validateTeamToULReport(raw);
    assert.equal(result.fromTier, 7);
    assert.equal(result.toTier, 6);
    assert.equal(result.teamId, validTeamId);
    assert.equal(result.unitId, validUnitId);
    assert.equal(result.status, 'completed');
    assert.equal(result.deliverables.length, 1);
    assert.equal(result.summary, 'Team report summary.');
  });
  it('rejects invalid tier values', () => {
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ fromTier: 6 })),
      'TeamToULReport.fromTier must be 7',
    );
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ toTier: 7 })),
      'TeamToULReport.toTier must be 6',
    );
  });
  it('rejects invalid TeamId and UnitId', () => {
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ teamId: 'invalid_id' })),
      'teamId',
    );
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ unitId: 'invalid_id' })),
      'unitId',
    );
  });
  it('rejects invalid status', () => {
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ teamId: undefined })),
      'teamId',
    );
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ summary: undefined })),
      'summary',
    );
  });
  it('rejects unknown fields', () => {
    expectTeamValidationError(
      () => validateTeamToULReport(validTeamReportInput({ unknownField: true })),
      'unknown field',
    );
  });
  it('validates nested TLToTeamReport', () => {
    const invalidNested = validTeamReportInput({
      tlReport: {
        fromTier: 8,
        toTier: 7,
        teamId: 'invalid_team',
        tlTitle: 'Sprint 1 Report',
        status: 'completed',
        workerResults: [],
        artifacts: [],
        errors: [],
        summary: 'TL report summary.',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
    });
    expectTeamValidationError(
      () => validateTeamToULReport(invalidNested),
      'tlReport must be a valid TLToTeamReport',
    );
  });
  it('rejects malformed deliverables', () => {
    const invalidDeliverables = validTeamReportInput({
      deliverables: [
        {
          id: 'invalid_artifact_id',
          type: 'code',
          location: 'packages/core',
        },
      ],
    });
    expectTeamValidationError(
      () => validateTeamToULReport(invalidDeliverables),
      'ArtifactReference',
    );
  });
});
describe('@virca/contracts - ULToUnitReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validTeamId = generateId('team');
  const validUnitId = generateId('unit');
  const validArtifactId = generateId('art');
  function validULReportInput(overrides = {}) {
    const teamReport = {
      fromTier: 7,
      toTier: 6,
      teamId: validTeamId,
      unitId: validUnitId,
      status: 'completed',
      tlReport: {
        fromTier: 8,
        toTier: 7,
        teamId: validTeamId,
        tlTitle: 'TL Title',
        status: 'completed',
        workerResults: [],
        artifacts: [],
        errors: [],
        summary: 'TL summary',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
      deliverables: [],
      errors: [],
      summary: 'Team summary',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
    };
    return {
      fromTier: 6,
      toTier: 5,
      unitId: validUnitId,
      ulTitle: 'Unit Level Report',
      status: 'completed',
      teamReports: [teamReport],
      deliverables: [
        {
          id: validArtifactId,
          type: 'archive',
          location: 's3://bucket/unit-report.zip',
        },
      ],
      errors: [],
      summary: 'Unit report summary.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectULValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_UL_TO_UNIT_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid ULToUnitReport', () => {
    const raw = validULReportInput();
    const result = validateULToUnitReport(raw);
    assert.equal(result.fromTier, 6);
    assert.equal(result.toTier, 5);
    assert.equal(result.unitId, validUnitId);
    assert.equal(result.ulTitle, 'Unit Level Report');
    assert.equal(result.status, 'completed');
    assert.equal(result.teamReports.length, 1);
    assert.equal(result.deliverables.length, 1);
    assert.equal(result.summary, 'Unit report summary.');
  });
  it('rejects invalid tier values', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ fromTier: 7 })),
      'ULToUnitReport.fromTier must be 6',
    );
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ toTier: 6 })),
      'ULToUnitReport.toTier must be 5',
    );
  });
  it('rejects invalid UnitId', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ unitId: 'invalid_id' })),
      'unitId',
    );
  });
  it('rejects invalid status', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ unitId: undefined })),
      'unitId',
    );
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ ulTitle: undefined })),
      'ulTitle',
    );
  });
  it('rejects unknown fields', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ unknownField: true })),
      'unknown field',
    );
  });
  it('validates nested TeamToULReport', () => {
    const invalidNested = validULReportInput({
      teamReports: [
        {
          fromTier: 7,
          toTier: 6,
          teamId: 'invalid_team',
          unitId: validUnitId,
          status: 'completed',
          tlReport: {},
          deliverables: [],
          errors: [],
          summary: 'summary',
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
    });
    expectULValidationError(
      () => validateULToUnitReport(invalidNested),
      'teamReports[0] must be a valid TeamToULReport',
    );
  });
  it('rejects malformed deliverables', () => {
    const invalidDeliverables = validULReportInput({
      deliverables: [
        {
          id: 'invalid_artifact_id',
          type: 'archive',
          location: 's3://bucket/unit-report.zip',
        },
      ],
    });
    expectULValidationError(() => validateULToUnitReport(invalidDeliverables), 'ArtifactReference');
  });
  it('enforces failed status requires errors', () => {
    expectULValidationError(
      () => validateULToUnitReport(validULReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
});
describe('@virca/contracts - UnitToDHReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validTeamId = generateId('team');
  const validUnitId = generateId('unit');
  const validDeptId = generateId('dept');
  const validArtifactId = generateId('art');
  function validUnitReportInput(overrides = {}) {
    const ulReport = {
      fromTier: 6,
      toTier: 5,
      unitId: validUnitId,
      ulTitle: 'UL Title',
      status: 'completed',
      teamReports: [
        {
          fromTier: 7,
          toTier: 6,
          teamId: validTeamId,
          unitId: validUnitId,
          status: 'completed',
          tlReport: {
            fromTier: 8,
            toTier: 7,
            teamId: validTeamId,
            tlTitle: 'TL Title',
            status: 'completed',
            workerResults: [],
            artifacts: [],
            errors: [],
            summary: 'TL summary',
            completedAt: '2025-01-01T00:00:00Z',
            metadata: {
              contractVersion: '1.0.0',
              createdAt: '2025-01-01T00:00:00Z',
              correlationId: validCorrelationId,
            },
          },
          deliverables: [],
          errors: [],
          summary: 'Team summary',
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
      deliverables: [],
      errors: [],
      summary: 'UL summary',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
    };
    return {
      fromTier: 5,
      toTier: 4,
      unitId: validUnitId,
      departmentId: validDeptId,
      status: 'completed',
      ulReport,
      deliverables: [
        {
          id: validArtifactId,
          type: 'report',
          location: 's3://bucket/unit-to-dh-report.pdf',
        },
      ],
      errors: [],
      summary: 'Unit to DH report summary.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectUnitToDHValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_UNIT_TO_DH_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid UnitToDHReport', () => {
    const raw = validUnitReportInput();
    const result = validateUnitToDHReport(raw);
    assert.equal(result.fromTier, 5);
    assert.equal(result.toTier, 4);
    assert.equal(result.unitId, validUnitId);
    assert.equal(result.departmentId, validDeptId);
    assert.equal(result.status, 'completed');
    assert.equal(result.deliverables.length, 1);
    assert.equal(result.summary, 'Unit to DH report summary.');
  });
  it('rejects invalid tier values', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ fromTier: 6 })),
      'UnitToDHReport.fromTier must be 5',
    );
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ toTier: 5 })),
      'UnitToDHReport.toTier must be 4',
    );
  });
  it('rejects invalid UnitId and DepartmentId', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ unitId: 'invalid_id' })),
      'unitId',
    );
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ departmentId: 'invalid_id' })),
      'departmentId',
    );
  });
  it('rejects invalid status', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ unitId: undefined })),
      'unitId',
    );
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ summary: undefined })),
      'summary',
    );
  });
  it('rejects unknown and sensitive fields', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ unknownField: true })),
      'unknown field',
    );
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ password: 'secret' })),
      'prohibited sensitive field',
    );
  });
  it('validates nested ULToUnitReport', () => {
    const invalidNested = validUnitReportInput({
      ulReport: {
        fromTier: 6,
        toTier: 5,
        unitId: 'invalid_unit',
        ulTitle: 'UL Title',
        status: 'completed',
        teamReports: [],
        deliverables: [],
        errors: [],
        summary: 'summary',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
    });
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(invalidNested),
      'ulReport must be a valid ULToUnitReport',
    );
  });
  it('rejects malformed deliverables', () => {
    const invalidDeliverables = validUnitReportInput({
      deliverables: [
        {
          id: 'invalid_artifact_id',
          type: 'report',
          location: 's3://bucket/report.pdf',
        },
      ],
    });
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(invalidDeliverables),
      'ArtifactReference',
    );
  });
  it('rejects malformed normalized errors', () => {
    const invalidErrors = validUnitReportInput({
      errors: [{ message: 123 }], // message should be string
    });
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(invalidErrors),
      'errors[0] must be a valid NormalizedError',
    );
  });
  it('rejects invalid UTC completedAt', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ completedAt: '2025-01-01 00:00:00' })),
      'completedAt must be an ISO 8601 UTC timestamp',
    );
  });
  it('enforces failed status requires errors', () => {
    expectUnitToDHValidationError(
      () => validateUnitToDHReport(validUnitReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
});
describe('@virca/contracts - DHToDepartmentReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validUnitId = generateId('unit');
  const validDeptId = generateId('dept');
  const validArtifactId = generateId('art');
  function validDHReportInput(overrides = {}) {
    const unitReport = {
      fromTier: 5,
      toTier: 4,
      unitId: validUnitId,
      departmentId: validDeptId,
      status: 'completed',
      ulReport: {
        fromTier: 6,
        toTier: 5,
        unitId: validUnitId,
        ulTitle: 'UL Title',
        status: 'completed',
        teamReports: [],
        deliverables: [],
        errors: [],
        summary: 'UL summary',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
      deliverables: [],
      errors: [],
      summary: 'Unit summary',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
    };
    return {
      fromTier: 4,
      toTier: 3,
      departmentId: validDeptId,
      dhTitle: 'DH Level Report',
      status: 'completed',
      unitReports: [unitReport],
      deliverables: [
        {
          id: validArtifactId,
          type: 'summary',
          location: 's3://bucket/dh-report.pdf',
        },
      ],
      errors: [],
      summary: 'DH report summary.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectDHValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_DH_TO_DEPARTMENT_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid DHToDepartmentReport', () => {
    const raw = validDHReportInput();
    const result = validateDHToDepartmentReport(raw);
    assert.equal(result.fromTier, 4);
    assert.equal(result.toTier, 3);
    assert.equal(result.departmentId, validDeptId);
    assert.equal(result.dhTitle, 'DH Level Report');
    assert.equal(result.status, 'completed');
    assert.equal(result.unitReports.length, 1);
    assert.equal(result.deliverables.length, 1);
    assert.equal(result.summary, 'DH report summary.');
  });
  it('rejects invalid tier values', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ fromTier: 5 })),
      'DHToDepartmentReport.fromTier must be 4',
    );
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ toTier: 4 })),
      'DHToDepartmentReport.toTier must be 3',
    );
  });
  it('rejects invalid DepartmentId', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ departmentId: 'invalid_id' })),
      'departmentId',
    );
  });
  it('rejects invalid dhTitle', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ dhTitle: '' })),
      'dhTitle',
    );
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ dhTitle: 'A'.repeat(257) })),
      'dhTitle',
    );
  });
  it('rejects invalid status', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ departmentId: undefined })),
      'departmentId',
    );
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ dhTitle: undefined })),
      'dhTitle',
    );
  });
  it('rejects unknown and sensitive fields', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ unknownField: true })),
      'unknown field',
    );
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ apiKey: 'sk-...' })),
      'prohibited sensitive field',
    );
  });
  it('validates nested UnitToDHReport', () => {
    const invalidNested = validDHReportInput({
      unitReports: [
        {
          fromTier: 5,
          toTier: 4,
          unitId: 'invalid_unit',
          departmentId: validDeptId,
          status: 'completed',
          ulReport: {},
          deliverables: [],
          errors: [],
          summary: 'summary',
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
    });
    expectDHValidationError(
      () => validateDHToDepartmentReport(invalidNested),
      'unitReports[0] must be a valid UnitToDHReport',
    );
  });
  it('rejects malformed deliverables', () => {
    const invalidDeliverables = validDHReportInput({
      deliverables: [
        {
          id: 'invalid_artifact_id',
          type: 'summary',
          location: 's3://bucket/report.pdf',
        },
      ],
    });
    expectDHValidationError(
      () => validateDHToDepartmentReport(invalidDeliverables),
      'ArtifactReference',
    );
  });
  it('rejects malformed normalized errors', () => {
    const invalidErrors = validDHReportInput({
      errors: [{ code: 123 }], // code should be string if present
    });
    expectDHValidationError(
      () => validateDHToDepartmentReport(invalidErrors),
      'errors[0] must be a valid NormalizedError',
    );
  });
  it('rejects invalid UTC completedAt', () => {
    expectDHValidationError(
      () =>
        validateDHToDepartmentReport(validDHReportInput({ completedAt: '2025-01-01T00:00:00' })), // missing Z
      'completedAt must be an ISO 8601 UTC timestamp',
    );
  });
  it('enforces failed status requires errors', () => {
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
  it('enforces unitReports count limit (64)', () => {
    const raw = validDHReportInput();
    const unitReport = raw.unitReports[0];
    // Test exactly 64
    const sixtyFourReports = Array(64).fill(unitReport);
    const validResult = validateDHToDepartmentReport(
      validDHReportInput({ unitReports: sixtyFourReports }),
    );
    assert.equal(validResult.unitReports.length, 64);
    // Test 65 (rejected)
    const sixtyFiveReports = Array(65).fill(unitReport);
    expectDHValidationError(
      () => validateDHToDepartmentReport(validDHReportInput({ unitReports: sixtyFiveReports })),
      'unitReports exceeds the maximum count',
    );
  });
});
describe('@virca/contracts - DepartmentToCOOReport Validation', () => {
  const validCorrelationId = generateId('cor');
  const validDeptId = generateId('dept');
  const validAssignmentId = generateId('asn');
  const validTaskId = generateId('task');
  const validRequestId = generateId('req');
  const validUnitId = generateId('unit');
  const validArtifactId = generateId('art');
  function validCOOReportInput(overrides = {}) {
    const dhReport = {
      fromTier: 4,
      toTier: 3,
      departmentId: validDeptId,
      dhTitle: 'DH Title',
      status: 'completed',
      unitReports: [
        {
          fromTier: 5,
          toTier: 4,
          unitId: validUnitId,
          departmentId: validDeptId,
          status: 'completed',
          ulReport: {
            fromTier: 6,
            toTier: 5,
            unitId: validUnitId,
            ulTitle: 'UL Title',
            status: 'completed',
            teamReports: [],
            deliverables: [],
            errors: [],
            summary: 'UL summary',
            completedAt: '2025-01-01T00:00:00Z',
            metadata: {
              contractVersion: '1.0.0',
              createdAt: '2025-01-01T00:00:00Z',
              correlationId: validCorrelationId,
            },
          },
          deliverables: [],
          errors: [],
          summary: 'Unit summary',
          completedAt: '2025-01-01T00:00:00Z',
          metadata: {
            contractVersion: '1.0.0',
            createdAt: '2025-01-01T00:00:00Z',
            correlationId: validCorrelationId,
          },
        },
      ],
      deliverables: [],
      errors: [],
      summary: 'DH summary',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
    };
    return {
      fromTier: 3,
      toTier: 2,
      departmentId: validDeptId,
      cooAssignmentId: validAssignmentId,
      taskId: validTaskId,
      requestId: validRequestId,
      status: 'completed',
      dhReport,
      deliverables: [
        {
          id: validArtifactId,
          type: 'final-report',
          location: 's3://bucket/coo-report.pdf',
        },
      ],
      errors: [],
      summary: 'Department to COO report summary.',
      completedAt: '2025-01-01T00:00:00Z',
      metadata: {
        contractVersion: '1.0.0',
        createdAt: '2025-01-01T00:00:00Z',
        correlationId: validCorrelationId,
      },
      ...overrides,
    };
  }
  function expectCOOValidationError(fn: () => unknown, expectedSubstring?: string) {
    assert.throws(
      () => fn(),
      (err) => {
        assert(err instanceof VirError);
        assert.equal(err.code, 'INVALID_DEPARTMENT_TO_COO_REPORT');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        if (expectedSubstring) {
          assert(
            err.message.includes(expectedSubstring),
            `expected "${err.message}" to include "${expectedSubstring}"`,
          );
        }
        return true;
      },
    );
  }
  it('accepts a valid DepartmentToCOOReport', () => {
    const raw = validCOOReportInput();
    const result = validateDepartmentToCOOReport(raw);
    assert.equal(result.fromTier, 3);
    assert.equal(result.toTier, 2);
    assert.equal(result.departmentId, validDeptId);
    assert.equal(result.cooAssignmentId, validAssignmentId);
    assert.equal(result.taskId, validTaskId);
    assert.equal(result.requestId, validRequestId);
    assert.equal(result.status, 'completed');
    assert.equal(result.deliverables.length, 1);
    assert.equal(result.summary, 'Department to COO report summary.');
  });
  it('rejects invalid tier values', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ fromTier: 4 })),
      'DepartmentToCOOReport.fromTier must be 3',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ toTier: 3 })),
      'DepartmentToCOOReport.toTier must be 2',
    );
  });
  it('rejects invalid DepartmentId, cooAssignmentId, taskId, and requestId', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ departmentId: 'invalid_id' })),
      'departmentId',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ cooAssignmentId: 'invalid_id' })),
      'cooAssignmentId',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ taskId: 'invalid_id' })),
      'taskId',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ requestId: 'invalid_id' })),
      'requestId',
    );
  });
  it('rejects invalid status', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ status: 'unknown' })),
      'status must be one of',
    );
  });
  it('rejects missing required fields', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ departmentId: undefined })),
      'departmentId',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ dhReport: undefined })),
      'dhReport',
    );
  });
  it('rejects unknown and sensitive fields', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ unknownField: true })),
      'unknown field',
    );
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ session_token: 'abc' })),
      'prohibited sensitive field',
    );
  });
  it('validates nested DHToDepartmentReport', () => {
    const invalidNested = validCOOReportInput({
      dhReport: {
        fromTier: 4,
        toTier: 3,
        departmentId: 'invalid_dept',
        dhTitle: 'DH Title',
        status: 'completed',
        unitReports: [],
        deliverables: [],
        errors: [],
        summary: 'summary',
        completedAt: '2025-01-01T00:00:00Z',
        metadata: {
          contractVersion: '1.0.0',
          createdAt: '2025-01-01T00:00:00Z',
          correlationId: validCorrelationId,
        },
      },
    });
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(invalidNested),
      'dhReport must be a valid DHToDepartmentReport',
    );
  });
  it('rejects malformed deliverables', () => {
    const invalidDeliverables = validCOOReportInput({
      deliverables: [
        {
          id: 'invalid_artifact_id',
          type: 'final-report',
          location: 's3://bucket/report.pdf',
        },
      ],
    });
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(invalidDeliverables),
      'ArtifactReference',
    );
  });
  it('rejects malformed normalized errors', () => {
    const invalidErrors = validCOOReportInput({
      errors: [{ details: 'should be object' }], // details should be object if present
    });
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(invalidErrors),
      'errors[0] must be a valid NormalizedError',
    );
  });
  it('rejects invalid UTC completedAt', () => {
    expectCOOValidationError(
      () =>
        validateDepartmentToCOOReport(
          validCOOReportInput({ completedAt: '2025-01-01T00:00:00.000' }),
        ), // missing Z
      'completedAt must be an ISO 8601 UTC timestamp',
    );
  });
  it('enforces failed status requires errors', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
  it('explicitly rejects failed status with empty errors array', () => {
    expectCOOValidationError(
      () => validateDepartmentToCOOReport(validCOOReportInput({ status: 'failed', errors: [] })),
      'must include at least one error',
    );
  });
});
