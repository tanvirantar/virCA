// Security and Recoverability Architecture (Plan 5.22)

// 1. Threat model entries
export interface ThreatModelEntry {
  readonly asset: string;
  readonly threat: string;
  readonly boundary: string;
  readonly mitigation: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
}

export function validateThreatModelEntry(entry: ThreatModelEntry): boolean {
  return (
    entry.asset.trim().length > 0 &&
    entry.threat.trim().length > 0 &&
    entry.boundary.trim().length > 0 &&
    entry.mitigation.trim().length > 0
  );
}

// 2. Identity/permissions
export interface ActorIdentity {
  readonly id: string;
  readonly type: string;
  readonly authenticated: boolean;
}

export interface PermissionSet {
  readonly granted: readonly string[];
  readonly denied: readonly string[];
}

export function checkPermission(identity: ActorIdentity, perms: PermissionSet, action: string): boolean {
  if (!identity.authenticated) return false;
  if (perms.denied.includes(action)) return false;
  return perms.granted.includes(action);
}

export function leastPrivilegeCheck(granted: readonly string[], required: readonly string[]): boolean {
  return required.every((r) => granted.includes(r)) && granted.length <= Math.max(required.length + 2, required.length);
}

// 3. Risk classification
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface RiskAssessment {
  readonly reversible: boolean;
  readonly blastRadius: 'single' | 'team' | 'department' | 'system';
  readonly externalEffect: boolean;
}

export function classifyRisk(assessment: RiskAssessment): RiskLevel {
  if (assessment.externalEffect && !assessment.reversible) return 'critical';
  if (assessment.externalEffect) return 'high';
  if (assessment.blastRadius === 'system') return 'high';
  if (assessment.blastRadius === 'department') return 'medium';
  if (!assessment.reversible) return 'medium';
  return 'low';
}

export function requiredApprovalTier(risk: RiskLevel): 'none' | 'tl' | 'dh' | 'security' {
  switch (risk) {
    case 'low':
      return 'none';
    case 'medium':
      return 'tl';
    case 'high':
      return 'dh';
    case 'critical':
      return 'security';
  }
}

// 4. Secrets and data protection
export interface SecretRef {
  readonly refId: string;
  readonly scope: string;
}

export function validateSecretRef(ref: SecretRef): boolean {
  return typeof ref.refId === 'string' && ref.refId.length > 0 && typeof ref.scope === 'string' && ref.scope.length > 0;
}

export type SecurityDataClassification = 'public' | 'internal' | 'confidential' | 'restricted';

export function redactByClassification(value: string, classification: SecurityDataClassification): string {
  if (classification === 'public') return value;
  return '[redacted]';
}

export function containsSecretInLog(text: string): boolean {
  return /sk-[a-zA-Z0-9]{20,}/.test(text) || /password\s*[:=]/i.test(text);
}

// 5. Isolation and tools
export interface SandboxScope {
  readonly allowedPaths: readonly string[];
  readonly allowedNetwork: boolean;
  readonly maxMemoryMb: number;
}

export function checkSandboxScope(scope: SandboxScope, requestedPath: string, needsNetwork: boolean): boolean {
  const pathOk = scope.allowedPaths.some((p) => requestedPath.startsWith(p));
  if (!pathOk) return false;
  if (needsNetwork && !scope.allowedNetwork) return false;
  return true;
}

export function isolationBoundaryCheck(toolClass: string, dataClass: SecurityDataClassification): boolean {
  if (dataClass === 'restricted' && toolClass !== 'trusted') return false;
  return true;
}

// 6. Transactions and rollback
export interface TransactionLogEntry {
  readonly txId: string;
  readonly action: string;
  readonly status: 'begun' | 'committed' | 'rolled_back';
  readonly timestamp: string;
}

export class TransactionManager {
  private readonly entries: TransactionLogEntry[] = [];
  begin(txId: string, action: string): void {
    this.entries.push({ txId, action, status: 'begun', timestamp: new Date().toISOString() });
  }
  commit(txId: string): void {
    const e = this.entries.find((x) => x.txId === txId);
    if (e) (e as { status: string }).status = 'committed';
  }
  rollback(txId: string): void {
    const e = this.entries.find((x) => x.txId === txId);
    if (e) (e as { status: string }).status = 'rolled_back';
  }
  list(): TransactionLogEntry[] {
    return [...this.entries];
  }
}

export interface Checkpoint {
  readonly checkpointId: string;
  readonly stateDigest: string;
  readonly timestamp: string;
}

export function createCheckpoint(checkpointId: string, stateDigest: string): Checkpoint {
  return { checkpointId, stateDigest, timestamp: new Date().toISOString() };
}

export function rollbackToCheckpoint(checkpoint: Checkpoint, currentDigest: string): boolean {
  return checkpoint.stateDigest === currentDigest;
}

// 7. Recovery and resume
export interface ResumePlan {
  readonly fromCheckpointId: string;
  readonly steps: string[];
  readonly idempotencyKey: string;
}

export function buildResumePlan(checkpointId: string, steps: string[], idempotencyKey: string): ResumePlan {
  return { fromCheckpointId: checkpointId, steps, idempotencyKey };
}

export function idempotentResume(seenKeys: Set<string>, key: string): boolean {
  if (seenKeys.has(key)) return false;
  seenKeys.add(key);
  return true;
}

export function boundedRetry(attempt: number, max: number): boolean {
  return attempt < max;
}

// 8. Incident and audit
export interface SecurityIncidentRecord {
  readonly incidentId: string;
  readonly severity: RiskLevel;
  readonly description: string;
  readonly containmentSteps: string[];
  readonly timestamp: string;
}

export function createSecurityIncident(incidentId: string, severity: RiskLevel, description: string, containmentSteps: string[]): SecurityIncidentRecord {
  return { incidentId, severity, description, containmentSteps, timestamp: new Date().toISOString() };
}

export interface AuditTrailEntry {
  readonly eventId: string;
  readonly action: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly details?: Record<string, unknown>;
}

const SENSITIVE = ['password', 'token', 'secret', 'key', 'authorization'];

export function redactAuditDetails(details?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!details) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE.some((s) => k.toLowerCase().includes(s))) out[k] = '[redacted]';
    else out[k] = v;
  }
  return out;
}

// 9. Failure modes
export type FailureType = 'policy_unavailable' | 'timeout' | 'integrity_failure' | 'unknown';

export function classifyFailureType(code: string): FailureType {
  if (code === 'POLICY_UNAVAILABLE') return 'policy_unavailable';
  if (code === 'TIMEOUT') return 'timeout';
  if (code === 'INTEGRITY') return 'integrity_failure';
  return 'unknown';
}

export function recoveryStrategy(type: FailureType): string {
  switch (type) {
    case 'policy_unavailable':
      return 'fail-closed';
    case 'timeout':
      return 'retry';
    case 'integrity_failure':
      return 'rollback';
    default:
      return 'escalate';
  }
}

export function failClosedDecision(policyAvailable: boolean): boolean {
  if (!policyAvailable) return false;
  return true;
}
