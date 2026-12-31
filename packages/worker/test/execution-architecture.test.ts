import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTransition,
  isTerminalState,
  validateAssignment,
  buildWorkerContext,
  runPreflight,
  checkToolPermission,
  classifyEffect,
  buildProgressReport,
  buildResultEnvelope,
  validateResultEnvelope,
  decideRetry,
  validateCheckpoint,
  ResourceBudget,
  Semaphore,
  buildAuditEvent,
} from '../src/execution-architecture.js';

describe('worker execution architecture', () => {
  it('validates transitions', () => {
    assert.equal(validateTransition('CREATED', 'OFFERED').allowed, true);
    assert.equal(validateTransition('SUCCEEDED', 'RUNNING').allowed, false);
    assert.equal(isTerminalState('FAILED'), true);
  });

  it('validates assignment', () => {
    const valid = validateAssignment({
      task_id: 't', execution_id: 'e', attempt_id: 'a', correlation_id: 'c',
      assigned_by: 'u', worker_id: 'w', objective: 'o', scope_in: [], scope_out: [],
      acceptance_criteria: ['c1'], allowed_capabilities: ['x'], resource_budget: { time: 1 },
      deadline: new Date().toISOString(), idempotency_key: 'k', schema_version: '1',
    });
    assert.equal(valid.valid, true);
    const invalid = validateAssignment({});
    assert.equal(invalid.valid, false);
  });

  it('builds context and preflight', () => {
    const assignment: any = {
      task_id: 't', execution_id: 'e', attempt_id: 'a', correlation_id: 'c',
      assigned_by: 'u', worker_id: 'w', objective: 'o', scope_in: [], scope_out: [],
      acceptance_criteria: ['c1'], allowed_capabilities: ['x'], resource_budget: { time: 1 },
      deadline: new Date().toISOString(), idempotency_key: 'k', schema_version: '1',
    };
    const ctx = buildWorkerContext(assignment, 'prov');
    assert.equal(ctx.provenance, 'prov');
    const pf = runPreflight(assignment, true, ['x']);
    assert.equal(pf.passed, true);
  });

  it('checks tool permission and effect', () => {
    assert.equal(checkToolPermission(['x'], 'x'), true);
    assert.equal(classifyEffect(false, true), 'external-irreversible');
  });

  it('builds progress and result', () => {
    const report = buildProgressReport({
      task_id: 't', execution_id: 'e', attempt_id: 'a', sequence: 1,
      state: 'RUNNING', completedCriteria: [], remainingWork: [], blockers: [],
      resourceConsumption: {}, artifactRefs: [],
    });
    assert.equal(report.sequence, 1);
    const env = buildResultEnvelope({
      execution_id: 'e', attempt_id: 'a', status: 'SUCCEEDED', outcome: 'ok',
      criteriaEvidence: { c1: true }, artifacts: [], sideEffectSummary: [],
      resourceTotals: {}, partial: false, schema_version: '1',
    });
    assert.equal(validateResultEnvelope(env).valid, true);
  });

  it('decides retry', () => {
    const d = decideRetry({ errorClass: 'transient', attempt: 0, maxAttempts: 3, idempotent: true });
    assert.equal(d.shouldRetry, true);
  });

  it('validates checkpoint', () => {
    assert.equal(validateCheckpoint({ execution_id: 'e', attempt_id: 'a', state: 'RUNNING', inputDigest: 'd', schema_version: '1' }, 'd', '1'), true);
  });

  it('budget and semaphore', async () => {
    const b = new ResourceBudget({ time: 10 });
    assert.equal(b.acquire('time', 5), true);
    assert.equal(b.acquire('time', 10), false);
    b.release('time', 5);
    const s = new Semaphore(1);
    await s.acquire();
    assert.equal(s.availableCount(), 0);
    s.release();
    assert.equal(s.availableCount(), 1);
  });

  it('builds audit event', () => {
    const ev = buildAuditEvent({ event_id: 'ev', execution_id: 'e', type: 'transition', details: { password: 'secret' } });
    assert.equal((ev.details as any).password, '[redacted]');
  });
});
