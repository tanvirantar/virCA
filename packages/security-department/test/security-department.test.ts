import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateSecurityPolicy,
  buildThreatModel,
  enumerateAttackSurface,
  scoreSecurityRisk,
  mapControlsToStandards,
  createSecurityException,
  isExceptionActive,
  evaluateAuthPolicy,
  hasPermission,
  minimizeGrants,
  createSecret,
  rotateSecret,
  expireSecret,
  revokeSecret,
  isTokenValid,
  checkPrivilegedAccess,
  evaluateArchitectureSecurityReview,
  scanSecureCodePatterns,
  scoreDependencyRisk,
  selectPrivacyControls,
  validateCryptoChoice,
  checkLoggingRequirements,
  normalizeVulnerability,
  dedupeVulnerabilities,
  mapAlertSeverity,
  createIncident,
  assignIncident,
  buildPostIncidentSummary,
  buildSecurityTestPlan,
  normalizeSecurityScanFinding,
  checkPenTestScope,
  verifyRemediation,
  evaluateSecurityReleaseGate,
  defineSecurityAuditScope,
  selectSecurityAuditSample,
  checkControlEvidence,
  computeSecurityMetric,
  buildSecurityImprovementPlan,
} from '../src/index.js';

describe('@virca/security-department', () => {
  it('evaluates security policy', () => {
    const result = evaluateSecurityPolicy([{ id: 'r1', statement: 's', mandatory: true }], []);
    assert.equal(result.compliant, false);
  });

  it('builds threat model', () => {
    const model = buildThreatModel([{ id: 'a1', name: 'api', type: 'service' }], [], []);
    assert.equal(model.assets.length, 1);
  });

  it('enumerates attack surface', () => {
    const result = enumerateAttackSurface([{ name: 'api', exposed: true }, { name: 'db', exposed: false }]);
    assert.deepEqual(result, ['api']);
  });

  it('scores security risk', () => {
    const result = scoreSecurityRisk({ id: 'r1', likelihood: 5, impact: 5 });
    assert.equal(result.level, 'critical');
  });

  it('maps controls to standards', () => {
    const result = mapControlsToStandards([{ controlId: 'c1', standard: 'ISO', requirement: 'r' }]);
    assert.deepEqual(result['ISO'], ['c1']);
  });

  it('creates security exception', () => {
    const exc = createSecurityException('e1', 'reason', '2026-12-31', ['ctrl']);
    assert.equal(exc.active, true);
  });

  it('checks exception active', () => {
    const exc = createSecurityException('e1', 'reason', '2026-12-31', []);
    assert.equal(isExceptionActive(exc, '2026-01-01'), true);
  });

  it('evaluates auth policy', () => {
    const result = evaluateAuthPolicy({ minLength: 8, requireMfa: true, maxFailedAttempts: 3 }, { passwordLength: 10, mfaEnabled: true, failedAttempts: 0 });
    assert.equal(result.compliant, true);
  });

  it('checks permission', () => {
    const result = hasPermission(['admin'], 'read', [{ role: 'admin', permissions: ['*'] }]);
    assert.equal(result, true);
  });

  it('minimizes grants', () => {
    const result = minimizeGrants(['read', 'read', 'write']);
    assert.deepEqual(result, ['read', 'write']);
  });

  it('creates secret', () => {
    const secret = createSecret('s1', '2026-01-01');
    assert.equal(secret.state, 'active');
  });

  it('rotates secret', () => {
    const secret = createSecret('s1', '2026-01-01');
    const rotated = rotateSecret(secret, '2026-02-01');
    assert.equal(rotated.state, 'rotating');
  });

  it('expires secret', () => {
    const secret = createSecret('s1', '2026-01-01');
    const expired = expireSecret(secret);
    assert.equal(expired.state, 'expired');
  });

  it('revokes secret', () => {
    const secret = createSecret('s1', '2026-01-01');
    const revoked = revokeSecret(secret);
    assert.equal(revoked.state, 'revoked');
  });

  it('validates token', () => {
    const result = isTokenValid({ id: 't1', expiresAt: '2026-12-31', scopes: ['read'] }, '2026-01-01', 'read');
    assert.equal(result, true);
  });

  it('checks privileged access', () => {
    const result = checkPrivilegedAccess({ id: 'p1', requester: 'user', approvedBy: 'admin', scope: 'admin', elevationMinutes: 30 }, ['admin']);
    assert.equal(result, true);
  });

  it('evaluates architecture security review', () => {
    const result = evaluateArchitectureSecurityReview([{ item: 'auth', passed: true }]);
    assert.equal(result.passed, true);
  });

  it('scans secure code patterns', () => {
    const result = scanSecureCodePatterns([{ file: 'a.ts', content: 'eval(' }], ['eval(']);
    assert.equal(result.length, 1);
  });

  it('scores dependency risk', () => {
    const result = scoreDependencyRisk('pkg', '1.0.0', true, 'MIT');
    assert.ok(result.score > 0);
  });

  it('selects privacy controls', () => {
    const result = selectPrivacyControls('confidential');
    assert.ok(result.controls.includes('encryption'));
  });

  it('validates crypto choice', () => {
    const result = validateCryptoChoice('aes-256', 256);
    assert.equal(result.valid, true);
  });

  it('checks logging requirements', () => {
    const result = checkLoggingRequirements([{ event: 'login', required: true, redactsSensitive: true }]);
    assert.equal(result.compliant, true);
  });

  it('normalizes vulnerability', () => {
    const result = normalizeVulnerability({ id: 'v1', title: '  bug  ', severity: 'high' });
    assert.equal(result.title, 'bug');
  });

  it('dedupes vulnerabilities', () => {
    const records = [
      { id: 'v1', title: 'bug', severity: 'high' },
      { id: 'v2', title: 'bug', severity: 'high' },
    ];
    const result = dedupeVulnerabilities(records);
    assert.equal(result[1]!.duplicateOf, 'v1');
  });

  it('maps alert severity', () => {
    const result = mapAlertSeverity({ id: 'r1', name: 'rule', severity: 'critical' });
    assert.equal(result, 'critical');
  });

  it('creates incident', () => {
    const result = createIncident('i1', 'breach', 'high', '2026-01-01');
    assert.equal(result.escalated, true);
  });

  it('assigns incident', () => {
    const result = assignIncident('i1', 'owner');
    assert.equal(result.status, 'open');
  });

  it('builds post incident summary', () => {
    const result = buildPostIncidentSummary('i1', 'root', ['lesson'], ['action']);
    assert.equal(result.actionItems.length, 1);
  });

  it('builds security test plan', () => {
    const result = buildSecurityTestPlan('high');
    assert.ok(result.tests.includes('dast'));
  });

  it('normalizes security scan finding', () => {
    const result = normalizeSecurityScanFinding({ id: 'f1', title: '  bug  ', severity: 'high', source: 'sast' });
    assert.equal(result.title, 'bug');
  });

  it('checks pen test scope', () => {
    const result = checkPenTestScope(true, true);
    assert.equal(result.authorized, true);
  });

  it('verifies remediation', () => {
    const result = verifyRemediation('f1', true, true);
    assert.equal(result.verified, true);
  });

  it('evaluates security release gate', () => {
    const result = evaluateSecurityReleaseGate([{ id: 'f1', severity: 'critical', resolved: false }]);
    assert.equal(result.passed, false);
  });

  it('defines security audit scope', () => {
    const result = defineSecurityAuditScope('scope', 100, 0.1);
    assert.equal(result.sampleSize, 10);
  });

  it('selects security audit sample', () => {
    const result = selectSecurityAuditSample(['a', 'b', 'c'], 2);
    assert.deepEqual(result, ['a', 'b']);
  });

  it('checks control evidence', () => {
    const result = checkControlEvidence('c1', ['evidence']);
    assert.equal(result.complete, true);
  });

  it('computes security metric', () => {
    const result = computeSecurityMetric('vulns', 5, 10);
    assert.equal(result.trend, 'down');
  });

  it('builds security improvement plan', () => {
    const result = buildSecurityImprovementPlan(['action'], 'owner', '2026-01-01');
    assert.equal(result.actions.length, 1);
  });
});
