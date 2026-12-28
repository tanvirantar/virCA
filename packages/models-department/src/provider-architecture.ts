// Model and Provider Architecture (Plan 5.19)

// Provider-neutral contracts

export interface ProviderCapability {
  readonly name: string;
  readonly version: string;
}

export interface ProviderAdapterPort {
  readonly providerId: string;
  readonly capabilities: readonly ProviderCapability[];
  invoke(request: ModelRequestEnvelope): Promise<ModelResponseEnvelope>;
  health(): ProviderHealthState;
}

export interface ModelRequestEnvelope {
  readonly requestId: string;
  readonly modelId: string;
  readonly providerId: string;
  readonly messages: readonly { role: string; content: string }[];
  readonly maxTokens?: number;
  readonly timeoutMs: number;
  readonly correlationId: string;
}

export interface ModelResponseEnvelope {
  readonly requestId: string;
  readonly modelId: string;
  readonly providerId: string;
  readonly content: string;
  readonly usage: { inputTokens: number; outputTokens: number };
  readonly latencyMs: number;
}

export type ProviderErrorCategory = 'unavailable' | 'timeout' | 'auth' | 'invalid' | 'rate_limit' | 'unknown';

export interface ProviderError {
  readonly code: string;
  readonly category: ProviderErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly providerId: string;
}

// Selection and routing

export interface ModelCandidate {
  readonly modelId: string;
  readonly providerId: string;
  readonly capabilities: readonly string[];
  readonly costPerMTok: number;
  readonly latencyMs: number;
  readonly healthy: boolean;
}

export interface RoutingDecision {
  readonly selectedModelId: string;
  readonly selectedProviderId: string;
  readonly reason: string;
  readonly candidatesConsidered: number;
}

export function selectModelByConstraints(
  candidates: readonly ModelCandidate[],
  requiredCapabilities: readonly string[],
  maxCostPerMTok?: number,
  maxLatencyMs?: number,
): RoutingDecision | null {
  const eligible = candidates.filter((c) => {
    if (!c.healthy) return false;
    if (!requiredCapabilities.every((cap) => c.capabilities.includes(cap))) return false;
    if (maxCostPerMTok !== undefined && c.costPerMTok > maxCostPerMTok) return false;
    if (maxLatencyMs !== undefined && c.latencyMs > maxLatencyMs) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  const sorted = [...eligible].sort((a, b) => a.costPerMTok - b.costPerMTok || a.latencyMs - b.latencyMs);
  const chosen = sorted[0]!;
  return {
    selectedModelId: chosen.modelId,
    selectedProviderId: chosen.providerId,
    reason: 'lowest cost then latency among eligible',
    candidatesConsidered: candidates.length,
  };
}

// Fallback and retry

export interface FallbackChain {
  readonly primary: string;
  readonly fallbacks: readonly string[];
}

export function chooseFallback(chain: FallbackChain, failedModelId: string): string | null {
  if (failedModelId === chain.primary) {
    return chain.fallbacks.length > 0 ? chain.fallbacks[0]! : null;
  }
  const idx = chain.fallbacks.indexOf(failedModelId);
  if (idx >= 0 && idx + 1 < chain.fallbacks.length) return chain.fallbacks[idx + 1]!;
  return null;
}

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly baseBackoffMs: number;
  readonly maxBackoffMs: number;
  readonly retryableCategories: readonly ProviderErrorCategory[];
}

export function computeBackoff(policy: RetryPolicy, attempt: number): number {
  return Math.min(policy.baseBackoffMs * Math.pow(2, attempt), policy.maxBackoffMs);
}

export function shouldRetryProviderError(err: ProviderError, policy: RetryPolicy, attempt: number): boolean {
  if (attempt >= policy.maxAttempts) return false;
  return policy.retryableCategories.includes(err.category);
}

// Credentials and trust

export interface CredentialRef {
  readonly refId: string;
  readonly providerId: string;
  readonly scope: string;
}

export function validateCredentialRef(ref: CredentialRef): boolean {
  return typeof ref.refId === 'string' && ref.refId.length > 0 && typeof ref.providerId === 'string' && ref.providerId.length > 0;
}

export function containsRawSecret(value: string): boolean {
  // heuristic: long token-like strings
  return /sk-[a-zA-Z0-9_-]{10,}/.test(value) || /AIza[0-9A-Za-z-_]{30,}/.test(value);
}

export function checkTrustBoundary(providerId: string, trustedProviders: readonly string[]): boolean {
  return trustedProviders.includes(providerId);
}

// Context minimization and privacy

export interface ContextAllowlist {
  readonly allowedFields: readonly string[];
}

export function minimizeContext(input: Record<string, unknown>, allowlist: ContextAllowlist): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of allowlist.allowedFields) {
    if (Object.prototype.hasOwnProperty.call(input, key)) out[key] = input[key];
  }
  return out;
}

const SENSITIVE_FIELDS = ['password', 'token', 'secret', 'apiKey', 'authorization'];

export function hasSensitiveField(input: Record<string, unknown>): boolean {
  return Object.keys(input).some((k) => SENSITIVE_FIELDS.some((s) => k.toLowerCase().includes(s.toLowerCase())));
}

// Health and capability evidence

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';

export interface ProviderHealthState {
  readonly status: HealthStatus;
  readonly lastCheckedAt: string;
  readonly failureCount: number;
}

export function updateHealthState(prev: ProviderHealthState, success: boolean, now: string): ProviderHealthState {
  if (success) {
    return { status: 'healthy', lastCheckedAt: now, failureCount: 0 };
  }
  const nextCount = prev.failureCount + 1;
  const status: HealthStatus = nextCount >= 3 ? 'unhealthy' : 'degraded';
  return { status, lastCheckedAt: now, failureCount: nextCount };
}

export interface CapabilityEvidence {
  readonly providerId: string;
  readonly capability: string;
  readonly verified: boolean;
  readonly evidenceRef: string;
}

export function verifyCapabilityEvidence(evidence: readonly CapabilityEvidence[], providerId: string, capability: string): boolean {
  return evidence.some((e) => e.providerId === providerId && e.capability === capability && e.verified);
}

// Observability and audit

export interface ModelAuditEvent {
  readonly event_id: string;
  readonly request_id: string;
  readonly model_id: string;
  readonly provider_id: string;
  readonly type: string;
  readonly timestamp: string;
  readonly details?: Record<string, unknown>;
}

const SENSITIVE_KEYS = ['password', 'token', 'secret', 'key', 'authorization'];

function redact(obj?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!obj) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s))) out[k] = '[redacted]';
    else out[k] = v;
  }
  return out;
}

export function buildModelAuditEvent(input: Omit<ModelAuditEvent, 'timestamp'> & { clock?: () => string }): ModelAuditEvent {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, details, ...rest } = input;
  const redacted = redact(details);
  return { ...rest, ...(redacted !== undefined ? { details: redacted } : {}), timestamp };
}

// Timeouts, budgets, concurrency

export interface CallBudget {
  readonly maxTokens: number;
  readonly maxCost: number;
  readonly usedTokens: number;
  readonly usedCost: number;
}

export function checkBudget(budget: CallBudget, tokens: number, cost: number): boolean {
  return budget.usedTokens + tokens <= budget.maxTokens && budget.usedCost + cost <= budget.maxCost;
}

export function applyBudget(budget: CallBudget, tokens: number, cost: number): CallBudget {
  return { ...budget, usedTokens: budget.usedTokens + tokens, usedCost: budget.usedCost + cost };
}

export class ProviderConcurrencyLimiter {
  private active = 0;
  constructor(private readonly max: number) {}
  acquire(): boolean {
    if (this.active >= this.max) return false;
    this.active += 1;
    return true;
  }
  release(): void {
    this.active = Math.max(0, this.active - 1);
  }
  activeCount(): number {
    return this.active;
  }
}
