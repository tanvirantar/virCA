export interface SecurityPolicyRule {
  readonly id: string;
  readonly statement: string;
  readonly mandatory: boolean;
}

export interface SecurityPolicyEvaluation {
  readonly compliant: boolean;
  readonly violations: string[];
}

export function evaluateSecurityPolicy(rules: readonly SecurityPolicyRule[], enabledRuleIds: readonly string[]): SecurityPolicyEvaluation {
  const enabled = new Set(enabledRuleIds);
  const violations: string[] = [];
  for (const r of rules) {
    if (r.mandatory && !enabled.has(r.id)) violations.push(r.id);
  }
  return { compliant: violations.length === 0, violations };
}

export interface ThreatAsset {
  readonly id: string;
  readonly name: string;
  readonly type: string;
}

export interface Threat {
  readonly id: string;
  readonly assetId: string;
  readonly description: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
}

export interface Mitigation {
  readonly id: string;
  readonly threatId: string;
  readonly description: string;
}

export interface ThreatModel {
  readonly assets: ThreatAsset[];
  readonly threats: Threat[];
  readonly mitigations: Mitigation[];
}

export function buildThreatModel(assets: readonly ThreatAsset[], threats: readonly Threat[], mitigations: readonly Mitigation[]): ThreatModel {
  return { assets: [...assets], threats: [...threats], mitigations: [...mitigations] };
}

export function enumerateAttackSurface(components: readonly { readonly name: string; readonly exposed: boolean }[]): string[] {
  return components.filter((c) => c.exposed).map((c) => c.name);
}

export interface SecurityRisk {
  readonly id: string;
  readonly likelihood: number;
  readonly impact: number;
}

export interface SecurityRiskScore {
  readonly id: string;
  readonly score: number;
  readonly level: 'low' | 'medium' | 'high' | 'critical';
}

export function scoreSecurityRisk(risk: SecurityRisk): SecurityRiskScore {
  const score = Math.max(1, Math.min(5, risk.likelihood)) * Math.max(1, Math.min(5, risk.impact));
  const level: SecurityRiskScore['level'] = score >= 20 ? 'critical' : score >= 12 ? 'high' : score >= 6 ? 'medium' : 'low';
  return { id: risk.id, score, level };
}

export interface ControlMapping {
  readonly controlId: string;
  readonly standard: string;
  readonly requirement: string;
}

export function mapControlsToStandards(mappings: readonly ControlMapping[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const m of mappings) {
    if (!result[m.standard]) result[m.standard] = [];
    result[m.standard]!.push(m.controlId);
  }
  return result;
}

export interface SecurityException {
  readonly id: string;
  readonly reason: string;
  readonly expiry: string;
  readonly compensatingControls: string[];
  readonly active: boolean;
}

export function createSecurityException(id: string, reason: string, expiry: string, compensatingControls: readonly string[]): SecurityException {
  return { id, reason, expiry, compensatingControls: [...compensatingControls], active: true };
}

export function isExceptionActive(exception: SecurityException, now: string): boolean {
  return exception.active && exception.expiry >= now;
}

// Unit 02: Identity & Access Control

export interface AuthPolicy {
  readonly minLength: number;
  readonly requireMfa: boolean;
  readonly maxFailedAttempts: number;
}

export interface AuthPolicyEvaluation {
  readonly compliant: boolean;
  readonly issues: string[];
}

export function evaluateAuthPolicy(policy: AuthPolicy, input: { readonly passwordLength: number; readonly mfaEnabled: boolean; readonly failedAttempts: number }): AuthPolicyEvaluation {
  const issues: string[] = [];
  if (input.passwordLength < policy.minLength) issues.push('password too short');
  if (policy.requireMfa && !input.mfaEnabled) issues.push('mfa required');
  if (input.failedAttempts >= policy.maxFailedAttempts) issues.push('too many failed attempts');
  return { compliant: issues.length === 0, issues };
}

export interface RolePermission {
  readonly role: string;
  readonly permissions: string[];
}

export function hasPermission(roles: readonly string[], permission: string, rolePermissions: readonly RolePermission[]): boolean {
  for (const role of roles) {
    const rp = rolePermissions.find((r) => r.role === role);
    if (rp && rp.permissions.includes(permission)) return true;
    if (rp && rp.permissions.includes('*')) return true;
  }
  return false;
}

export function minimizeGrants(grants: readonly string[]): string[] {
  const set = new Set(grants);
  return [...set];
}

export type SecretState = 'active' | 'rotating' | 'expired' | 'revoked';

export interface SecretLifecycle {
  readonly id: string;
  readonly state: SecretState;
  readonly createdAt: string;
  readonly rotatedAt?: string;
}

export function createSecret(id: string, createdAt: string): SecretLifecycle {
  return { id, state: 'active', createdAt };
}

export function rotateSecret(secret: SecretLifecycle, rotatedAt: string): SecretLifecycle {
  return { ...secret, state: 'rotating', rotatedAt };
}

export function expireSecret(secret: SecretLifecycle): SecretLifecycle {
  return { ...secret, state: 'expired' };
}

export function revokeSecret(secret: SecretLifecycle): SecretLifecycle {
  return { ...secret, state: 'revoked' };
}

export interface SessionToken {
  readonly id: string;
  readonly expiresAt: string;
  readonly scopes: string[];
}

export function isTokenValid(token: SessionToken, now: string, requiredScope: string): boolean {
  return token.expiresAt >= now && token.scopes.includes(requiredScope);
}

export interface PrivilegedAccessRequest {
  readonly id: string;
  readonly requester: string;
  readonly approvedBy?: string;
  readonly scope: string;
  readonly elevationMinutes: number;
}

export function checkPrivilegedAccess(request: PrivilegedAccessRequest, approvers: readonly string[]): boolean {
  if (!request.approvedBy) return false;
  if (!approvers.includes(request.approvedBy)) return false;
  if (request.approvedBy === request.requester) return false;
  return request.elevationMinutes <= 60;
}

// Unit 03: Secure Design & Supply Chain

export interface ArchitectureSecurityReview {
  readonly findings: string[];
  readonly passed: boolean;
}

export function evaluateArchitectureSecurityReview(checklist: readonly { readonly item: string; readonly passed: boolean }[]): ArchitectureSecurityReview {
  const findings = checklist.filter((c) => !c.passed).map((c) => c.item);
  return { findings, passed: findings.length === 0 };
}

export interface SecureCodeFinding {
  readonly file: string;
  readonly pattern: string;
  readonly severity: 'low' | 'medium' | 'high';
}

export function scanSecureCodePatterns(files: readonly { readonly file: string; readonly content: string }[], patterns: readonly string[]): SecureCodeFinding[] {
  const findings: SecureCodeFinding[] = [];
  for (const f of files) {
    for (const p of patterns) {
      if (f.content.includes(p)) findings.push({ file: f.file, pattern: p, severity: 'medium' });
    }
  }
  return findings;
}

export interface DependencyRisk {
  readonly name: string;
  readonly version: string;
  readonly hasAdvisory: boolean;
  readonly license: string;
  readonly score: number;
}

export function scoreDependencyRisk(name: string, version: string, hasAdvisory: boolean, license: string): DependencyRisk {
  let score = 0;
  if (hasAdvisory) score += 10;
  if (license === 'unknown') score += 5;
  return { name, version, hasAdvisory, license, score };
}

export type DataClassification = 'public' | 'internal' | 'confidential' | 'restricted';

export interface PrivacyControlSelection {
  readonly classification: DataClassification;
  readonly controls: string[];
}

export function selectPrivacyControls(classification: DataClassification): PrivacyControlSelection {
  const controls: Record<DataClassification, string[]> = {
    public: [],
    internal: ['access-control'],
    confidential: ['access-control', 'encryption'],
    restricted: ['access-control', 'encryption', 'audit-logging', 'masking'],
  };
  return { classification, controls: controls[classification] };
}

export interface CryptoValidation {
  readonly algorithm: string;
  readonly keySize: number;
  readonly valid: boolean;
  readonly issues: string[];
}

export function validateCryptoChoice(algorithm: string, keySize: number): CryptoValidation {
  const issues: string[] = [];
  const weakAlgorithms = ['md5', 'sha1', 'des', 'rc4'];
  if (weakAlgorithms.includes(algorithm.toLowerCase())) issues.push('weak algorithm');
  if (keySize < 128) issues.push('key size too small');
  return { algorithm, keySize, valid: issues.length === 0, issues };
}

// Unit 04: Detection & Incident Coordination

export interface LoggingRequirement {
  readonly event: string;
  readonly required: boolean;
  readonly redactsSensitive: boolean;
}

export function checkLoggingRequirements(requirements: readonly LoggingRequirement[]): { compliant: boolean; missing: string[] } {
  const missing = requirements.filter((r) => r.required && !r.redactsSensitive).map((r) => r.event);
  return { compliant: missing.length === 0, missing };
}

export interface VulnerabilityRecord {
  readonly id: string;
  readonly title: string;
  readonly severity: string;
  readonly duplicateOf?: string;
}

export function normalizeVulnerability(input: { readonly id: string; readonly title: string; readonly severity: string }): VulnerabilityRecord {
  return { id: input.id, title: input.title.trim(), severity: input.severity };
}

export function dedupeVulnerabilities(records: readonly VulnerabilityRecord[]): VulnerabilityRecord[] {
  const seen = new Map<string, string>();
  return records.map((r) => {
    const key = r.title.toLowerCase();
    if (seen.has(key)) {
      const dup = seen.get(key)!;
      return { ...r, duplicateOf: dup };
    }
    seen.set(key, r.id);
    return r;
  });
}

export interface DetectionRule {
  readonly id: string;
  readonly name: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
}

export function mapAlertSeverity(rule: DetectionRule): 'low' | 'medium' | 'high' | 'critical' {
  return rule.severity;
}

export interface IncidentRecord {
  readonly id: string;
  readonly title: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly createdAt: string;
  readonly escalated: boolean;
}

export function createIncident(id: string, title: string, severity: IncidentRecord['severity'], createdAt: string): IncidentRecord {
  return { id, title, severity, createdAt, escalated: severity === 'critical' || severity === 'high' };
}

export interface IncidentAssignment {
  readonly incidentId: string;
  readonly assignee: string;
  readonly status: 'open' | 'in-progress' | 'resolved';
}

export function assignIncident(incidentId: string, assignee: string): IncidentAssignment {
  return { incidentId, assignee, status: 'open' };
}

export interface PostIncidentSummary {
  readonly incidentId: string;
  readonly rootCause: string;
  readonly lessons: string[];
  readonly actionItems: string[];
}

export function buildPostIncidentSummary(incidentId: string, rootCause: string, lessons: readonly string[], actionItems: readonly string[]): PostIncidentSummary {
  return { incidentId, rootCause, lessons: [...lessons], actionItems: [...actionItems] };
}

// Unit 05: Security Validation & Release Gates

export interface SecurityTestPlan {
  readonly riskLevel: 'low' | 'medium' | 'high' | 'critical';
  readonly tests: string[];
}

export function buildSecurityTestPlan(riskLevel: SecurityTestPlan['riskLevel']): SecurityTestPlan {
  const testsByRisk: Record<SecurityTestPlan['riskLevel'], string[]> = {
    low: ['static-analysis'],
    medium: ['static-analysis', 'dependency-scan'],
    high: ['static-analysis', 'dependency-scan', 'dast'],
    critical: ['static-analysis', 'dependency-scan', 'dast', 'pentest'],
  };
  return { riskLevel, tests: testsByRisk[riskLevel] };
}

export interface SecurityScanFinding {
  readonly id: string;
  readonly title: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly source: string;
}

export function normalizeSecurityScanFinding(input: { readonly id: string; readonly title: string; readonly severity: SecurityScanFinding['severity']; readonly source: string }): SecurityScanFinding {
  return { id: input.id, title: input.title.trim(), severity: input.severity, source: input.source };
}

export interface PenTestScopeCheck {
  readonly authorized: boolean;
  readonly inScope: boolean;
  readonly issues: string[];
}

export function checkPenTestScope(hasWrittenAuthorization: boolean, targetInScope: boolean): PenTestScopeCheck {
  const issues: string[] = [];
  if (!hasWrittenAuthorization) issues.push('missing authorization');
  if (!targetInScope) issues.push('target out of scope');
  return { authorized: hasWrittenAuthorization, inScope: targetInScope, issues };
}

export interface RemediationVerification {
  readonly findingId: string;
  readonly fixed: boolean;
  readonly regressionTested: boolean;
  readonly verified: boolean;
}

export function verifyRemediation(findingId: string, fixed: boolean, regressionTested: boolean): RemediationVerification {
  return { findingId, fixed, regressionTested, verified: fixed && regressionTested };
}

export interface SecurityReleaseGate {
  readonly passed: boolean;
  readonly blockingFindings: string[];
}

export function evaluateSecurityReleaseGate(findings: readonly { readonly id: string; readonly severity: string; readonly resolved: boolean }[]): SecurityReleaseGate {
  const blockingFindings = findings.filter((f) => !f.resolved && (f.severity === 'high' || f.severity === 'critical')).map((f) => f.id);
  return { passed: blockingFindings.length === 0, blockingFindings };
}

// Unit 06: Security Assurance & Continuous Improvement

export interface SecurityAuditScope {
  readonly scope: string;
  readonly population: number;
  readonly sampleSize: number;
}

export function defineSecurityAuditScope(scope: string, population: number, sampleRate: number): SecurityAuditScope {
  const sampleSize = Math.max(1, Math.ceil(population * sampleRate));
  return { scope, population, sampleSize };
}

export function selectSecurityAuditSample(population: readonly string[], sampleSize: number): string[] {
  return [...population].slice(0, Math.min(sampleSize, population.length));
}

export interface ControlEvidence {
  readonly controlId: string;
  readonly evidence: string[];
  readonly complete: boolean;
}

export function checkControlEvidence(controlId: string, evidence: readonly string[]): ControlEvidence {
  return { controlId, evidence: [...evidence], complete: evidence.length > 0 };
}

export interface SecurityMetric {
  readonly name: string;
  readonly value: number;
  readonly trend: 'up' | 'down' | 'flat';
}

export function computeSecurityMetric(name: string, current: number, previous: number): SecurityMetric {
  const trend: SecurityMetric['trend'] = current > previous ? 'up' : current < previous ? 'down' : 'flat';
  return { name, value: current, trend };
}

export interface SecurityImprovementPlan {
  readonly actions: string[];
  readonly owner: string;
  readonly dueDate: string;
}

export function buildSecurityImprovementPlan(actions: readonly string[], owner: string, dueDate: string): SecurityImprovementPlan {
  return { actions: [...actions], owner, dueDate };
}
