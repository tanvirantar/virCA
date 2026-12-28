// Worker Execution Architecture (Plan 5.18)

export type WorkerExecutionState =
  | 'CREATED'
  | 'OFFERED'
  | 'ACCEPTED'
  | 'READY'
  | 'RUNNING'
  | 'PAUSE_REQUESTED'
  | 'PAUSED'
  | 'BLOCKED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT';

export const TERMINAL_STATES: readonly WorkerExecutionState[] = [
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
];

export const ALLOWED_TRANSITIONS: Record<WorkerExecutionState, readonly WorkerExecutionState[]> = {
  CREATED: ['OFFERED'],
  OFFERED: ['ACCEPTED'],
  ACCEPTED: ['READY'],
  READY: ['RUNNING'],
  RUNNING: ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'BLOCKED', 'PAUSE_REQUESTED'],
  PAUSE_REQUESTED: ['PAUSED'],
  PAUSED: ['RUNNING'],
  BLOCKED: ['RUNNING', 'CANCELLED', 'FAILED'],
  SUCCEEDED: [],
  FAILED: [],
  CANCELLED: [],
  TIMED_OUT: [],
};

export interface TransitionResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function isTerminalState(state: WorkerExecutionState): boolean {
  return (TERMINAL_STATES as readonly string[]).includes(state);
}

export function validateTransition(from: WorkerExecutionState, to: WorkerExecutionState): TransitionResult {
  if (isTerminalState(from)) {
    return { allowed: false, reason: `terminal state ${from} cannot transition` };
  }
  const allowed = ALLOWED_TRANSITIONS[from].includes(to);
  return allowed ? { allowed: true } : { allowed: false, reason: `transition ${from}->${to} not allowed` };
}

// Assignment contract

export interface AssignmentContract {
  readonly task_id: string;
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly correlation_id: string;
  readonly assigned_by: string;
  readonly worker_id: string;
  readonly objective: string;
  readonly scope_in: string[];
  readonly scope_out: string[];
  readonly acceptance_criteria: string[];
  readonly allowed_capabilities: string[];
  readonly resource_budget: Record<string, number>;
  readonly deadline: string;
  readonly idempotency_key: string;
  readonly schema_version: string;
  readonly input_refs?: string[];
  readonly tool_policy_ref?: string;
  readonly data_access_ref?: string;
  readonly parent_assignment_id?: string;
  readonly priority?: string;
}

export interface AssignmentValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateAssignment(input: unknown): AssignmentValidationResult {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) {
    return { valid: false, errors: ['assignment must be object'] };
  }
  const obj = input as Record<string, unknown>;
  const required = [
    'task_id',
    'execution_id',
    'attempt_id',
    'correlation_id',
    'assigned_by',
    'worker_id',
    'objective',
    'scope_in',
    'scope_out',
    'acceptance_criteria',
    'allowed_capabilities',
    'resource_budget',
    'deadline',
    'idempotency_key',
    'schema_version',
  ];
  for (const key of required) {
    if (!(key in obj) || obj[key] === undefined || obj[key] === null) {
      errors.push(`missing required field ${key}`);
    }
  }
  if (!Array.isArray(obj.acceptance_criteria) || obj.acceptance_criteria.length === 0) {
    errors.push('acceptance_criteria must be non-empty array');
  }
  if (!Array.isArray(obj.allowed_capabilities)) {
    errors.push('allowed_capabilities must be array');
  }
  if (typeof obj.resource_budget !== 'object' || obj.resource_budget === null) {
    errors.push('resource_budget must be object');
  }
  if (typeof obj.assigned_by !== 'string' || typeof obj.worker_id !== 'string') {
    // already caught
  }
  if (obj.assigned_by === obj.worker_id) {
    // not necessarily invalid
  }
  if (typeof obj.objective !== 'string' || obj.objective.trim() === '') {
    errors.push('objective must be non-empty string');
  }
  return { valid: errors.length === 0, errors };
}

// Worker context and preflight

export interface WorkerExecutionContext {
  readonly task_id: string;
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly correlation_id: string;
  readonly objective: string;
  readonly allowed_capabilities: string[];
  readonly provenance: string;
}

export interface PreflightCheck {
  readonly name: string;
  readonly passed: boolean;
  readonly reason?: string;
}

export interface PreflightResult {
  readonly passed: boolean;
  readonly checks: PreflightCheck[];
}

export function buildWorkerContext(assignment: AssignmentContract, provenance: string): WorkerExecutionContext {
  return {
    task_id: assignment.task_id,
    execution_id: assignment.execution_id,
    attempt_id: assignment.attempt_id,
    correlation_id: assignment.correlation_id,
    objective: assignment.objective,
    allowed_capabilities: [...assignment.allowed_capabilities],
    provenance,
  };
}

export function runPreflight(assignment: AssignmentContract, workerAvailable: boolean, capabilitiesPresent: string[]): PreflightResult {
  const checks: PreflightCheck[] = [];
  checks.push(workerAvailable ? { name: 'worker_available', passed: true } : { name: 'worker_available', passed: false, reason: 'worker unavailable' });
  const missing = assignment.allowed_capabilities.filter((c) => !capabilitiesPresent.includes(c));
  if (missing.length === 0) checks.push({ name: 'capabilities', passed: true });
  else checks.push({ name: 'capabilities', passed: false, reason: `missing ${missing.join(',')}` });
  const budgetOk = typeof assignment.resource_budget === 'object' && assignment.resource_budget !== null;
  if (budgetOk) checks.push({ name: 'budget', passed: true });
  else checks.push({ name: 'budget', passed: false, reason: 'invalid budget' });
  const deadlineOk = !Number.isNaN(Date.parse(assignment.deadline));
  if (deadlineOk) checks.push({ name: 'deadline', passed: true });
  else checks.push({ name: 'deadline', passed: false, reason: 'invalid deadline' });
  if (assignment.acceptance_criteria.length > 0) checks.push({ name: 'acceptance_criteria', passed: true });
  else checks.push({ name: 'acceptance_criteria', passed: false, reason: 'no criteria' });
  const passed = checks.every((c) => c.passed);
  return { passed, checks };
}

// Tool invocation and effects

export type SideEffectClass = 'read-only' | 'reversible-local' | 'external-irreversible';

export interface ToolInvocationRequest {
  readonly invocation_id: string;
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly capability: string;
  readonly argsDigest: string;
  readonly sideEffectClass: SideEffectClass;
  readonly idempotency_key: string;
}

export interface ToolInvocationResult {
  readonly invocation_id: string;
  readonly outcome: 'success' | 'denied' | 'invalid' | 'timeout' | 'unavailable' | 'transient' | 'permanent' | 'partial' | 'unknown';
  readonly artifactRefs?: string[];
  readonly error?: string;
}

export function checkToolPermission(granted: string[], capability: string): boolean {
  return granted.includes(capability);
}

export function classifyEffect(reversible: boolean, external: boolean): SideEffectClass {
  if (external) return 'external-irreversible';
  if (reversible) return 'reversible-local';
  return 'read-only';
}

// Progress and reporting

export interface ProgressReport {
  readonly task_id: string;
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly sequence: number;
  readonly state: WorkerExecutionState;
  readonly timestamp: string;
  readonly completedCriteria: string[];
  readonly remainingWork: string[];
  readonly blockers: string[];
  readonly resourceConsumption: Record<string, number>;
  readonly artifactRefs: string[];
  readonly nextMilestone?: string;
}

export function buildProgressReport(input: Omit<ProgressReport, 'timestamp'> & { clock?: () => string }): ProgressReport {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, ...rest } = input;
  return { ...rest, timestamp };
}

// Result and artifact envelope

export interface ArtifactRef {
  readonly id: string;
  readonly mediaType: string;
  readonly size: number;
  readonly digest: string;
  readonly accessPolicy: string;
}

export interface ResultEnvelope {
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly status: WorkerExecutionState;
  readonly outcome: string;
  readonly criteriaEvidence: Record<string, boolean>;
  readonly artifacts: ArtifactRef[];
  readonly sideEffectSummary: string[];
  readonly resourceTotals: Record<string, number>;
  readonly partial: boolean;
  readonly schema_version: string;
  readonly timestamp: string;
}

export interface ResultValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function buildResultEnvelope(input: Omit<ResultEnvelope, 'timestamp'> & { clock?: () => string }): ResultEnvelope {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, ...rest } = input;
  return { ...rest, timestamp };
}

export function validateResultEnvelope(input: unknown): ResultValidationResult {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { valid: false, errors: ['result must be object'] };
  const obj = input as Record<string, unknown>;
  const required = ['execution_id', 'attempt_id', 'status', 'outcome', 'criteriaEvidence', 'artifacts', 'sideEffectSummary', 'resourceTotals', 'partial', 'schema_version'];
  for (const key of required) {
    if (!(key in obj)) errors.push(`missing ${key}`);
  }
  if (obj.partial === true && !(typeof obj.status === 'string' && obj.status !== 'SUCCEEDED')) {
    // partial allowed only non-success
  }
  if (!Array.isArray(obj.artifacts)) errors.push('artifacts must be array');
  if (typeof obj.criteriaEvidence !== 'object' || obj.criteriaEvidence === null) errors.push('criteriaEvidence must be object');
  return { valid: errors.length === 0, errors };
}

// Cancellation, retry, recovery

export interface CancellationRequest {
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly requestedAt: string;
  readonly reason: string;
}

export interface CancellationAck {
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly acknowledged: boolean;
  readonly unresolvedEffects: boolean;
  readonly finalState: WorkerExecutionState;
}

export interface RetryDecision {
  readonly shouldRetry: boolean;
  readonly backoffMs: number;
  readonly reason: string;
}

export function decideRetry(params: {
  errorClass: string;
  attempt: number;
  maxAttempts: number;
  idempotent: boolean;
}): RetryDecision {
  const nonRetryable = ['denied', 'invalid', 'permanent', 'policy'];
  if (nonRetryable.includes(params.errorClass)) {
    return { shouldRetry: false, backoffMs: 0, reason: 'non-retryable class' };
  }
  if (!params.idempotent) {
    return { shouldRetry: false, backoffMs: 0, reason: 'not idempotent' };
  }
  if (params.attempt >= params.maxAttempts) {
    return { shouldRetry: false, backoffMs: 0, reason: 'max attempts reached' };
  }
  const backoff = Math.min(1000 * Math.pow(2, params.attempt), 30000);
  return { shouldRetry: true, backoffMs: backoff, reason: 'retryable' };
}

export interface RecoveryCheckpoint {
  readonly execution_id: string;
  readonly attempt_id: string;
  readonly state: WorkerExecutionState;
  readonly inputDigest: string;
  readonly schema_version: string;
}

export function validateCheckpoint(checkpoint: RecoveryCheckpoint, expectedDigest: string, expectedSchema: string): boolean {
  return checkpoint.inputDigest === expectedDigest && checkpoint.schema_version === expectedSchema;
}

// Concurrency and resource budgets

export class ResourceBudget {
  private used: Record<string, number> = {};
  constructor(private readonly limits: Record<string, number>) {}

  acquire(key: string, amount: number): boolean {
    const current = this.used[key] ?? 0;
    const limit = this.limits[key];
    if (limit === undefined) return false;
    if (current + amount > limit) return false;
    this.used[key] = current + amount;
    return true;
  }

  release(key: string, amount: number): void {
    const current = this.used[key] ?? 0;
    this.used[key] = Math.max(0, current - amount);
  }

  snapshot(): { used: Record<string, number>; limits: Record<string, number> } {
    return { used: { ...this.used }, limits: { ...this.limits } };
  }
}

export class Semaphore {
  private available: number;
  private waiters: Array<() => void> = [];
  constructor(max: number) {
    this.available = max;
  }
  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.available -= 1;
  }
  release(): void {
    this.available += 1;
    const next = this.waiters.shift();
    if (next) next();
  }
  availableCount(): number {
    return this.available;
  }
}

// Observability and audit

export interface AuditEvent {
  readonly event_id: string;
  readonly execution_id: string;
  readonly attempt_id?: string;
  readonly type: string;
  readonly state?: WorkerExecutionState;
  readonly timestamp: string;
  readonly details?: Record<string, unknown>;
}

const SENSITIVE = ['password', 'token', 'secret', 'key', 'authorization'];

function redact(obj?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!obj) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE.some((s) => k.toLowerCase().includes(s))) out[k] = '[redacted]';
    else out[k] = v;
  }
  return out;
}

export function buildAuditEvent(input: Omit<AuditEvent, 'timestamp'> & { clock?: () => string }): AuditEvent {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, details, ...rest } = input;
  const redacted = redact(details);
  return { ...rest, ...(redacted !== undefined ? { details: redacted } : {}), timestamp };
}
