import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateThreatModelEntry,
  checkPermission,
  leastPrivilegeCheck,
  classifyRisk,
  requiredApprovalTier,
  validateSecretRef,
  redactByClassification,
  containsSecretInLog,
  checkSandboxScope,
  isolationBoundaryCheck,
  TransactionManager,
  createCheckpoint,
  rollbackToCheckpoint,
  buildResumePlan,
  idempotentResume,
  boundedRetry,
  createSecurityIncident,
  redactAuditDetails,
  classifyFailureType,
  recoveryStrategy,
  failClosedDecision,
} from '../src/index.js';

describe('security recoverability', () => {
  it('validates threat model entry', () => {
    assert.equal(validateThreatModelEntry({ asset: 'a', threat: 't', boundary: 'b', mitigation: 'm', severity: 'high' }), true);
  });

  it('checks permission and least privilege', () => {
    assert.equal(checkPermission({ id: 'u', type: 'user', authenticated: true }, { granted: ['read'], denied: [] }, 'read'), true);
    assert.equal(leastPrivilegeCheck(['read', 'write'], ['read']), true);
  });

  it('classifies risk', () => {
    const risk = classifyRisk({ reversible: false, blastRadius: 'system', externalEffect: true });
    assert.equal(risk, 'critical');
    assert.equal(requiredApprovalTier(risk), 'security');
  });

  it('secrets and data protection', () => {
    assert.equal(validateSecretRef({ refId: 'r', scope: 's' }), true);
    assert.equal(redactByClassification('data', 'confidential'), '[redacted]');
    assert.equal(containsSecretInLog('password = x'), true);
  });

  it('isolation and sandbox', () => {
    assert.equal(checkSandboxScope({ allowedPaths: ['/tmp'], allowedNetwork: false, maxMemoryMb: 10 }, '/tmp/file', false), true);
    assert.equal(isolationBoundaryCheck('untrusted', 'restricted'), false);
  });

  it('transactions and checkpoints', () => {
    const tm = new TransactionManager();
    tm.begin('tx1', 'action');
    tm.commit('tx1');
    assert.equal(tm.list()[0]?.status, 'committed');
    const cp = createCheckpoint('c1', 'digest');
    assert.equal(rollbackToCheckpoint(cp, 'digest'), true);
  });

  it('recovery and resume', () => {
    const plan = buildResumePlan('c1', ['step1'], 'key');
    assert.equal(plan.steps.length, 1);
    const seen = new Set<string>();
    assert.equal(idempotentResume(seen, 'key'), true);
    assert.equal(idempotentResume(seen, 'key'), false);
    assert.equal(boundedRetry(0, 3), true);
  });

  it('incident and audit', () => {
    const inc = createSecurityIncident('i1', 'high', 'desc', ['contain']);
    assert.equal(inc.incidentId, 'i1');
    const redacted = redactAuditDetails({ password: 'secret', a: 1 });
    assert.equal(redacted?.password, '[redacted]');
  });

  it('failure modes', () => {
    assert.equal(classifyFailureType('POLICY_UNAVAILABLE'), 'policy_unavailable');
    assert.equal(recoveryStrategy('policy_unavailable'), 'fail-closed');
    assert.equal(failClosedDecision(false), false);
  });
});
