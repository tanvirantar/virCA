export type IntegrationRequestType = 'api' | 'file' | 'event' | 'batch' | 'unknown';

export interface IntegrationRequest {
  readonly id: string;
  readonly description: string;
  readonly sourceSystem: string;
  readonly targetSystem: string;
  readonly dataTypes: readonly string[];
}

export function parseIntegrationRequest(input: { readonly raw: string }): IntegrationRequest | null {
  const trimmed = input.raw.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = JSON.parse(trimmed) as IntegrationRequest;
    if (!parsed.id || !parsed.sourceSystem || !parsed.targetSystem) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function classifyRequestType(request: IntegrationRequest): IntegrationRequestType {
  const text = `${request.description} ${request.dataTypes.join(' ')}`.toLowerCase();
  if (text.includes('api') || text.includes('rest') || text.includes('http')) return 'api';
  if (text.includes('file') || text.includes('csv') || text.includes('json')) return 'file';
  if (text.includes('event') || text.includes('webhook') || text.includes('stream')) return 'event';
  if (text.includes('batch') || text.includes('bulk')) return 'batch';
  return 'unknown';
}

export interface ScopeBoundary {
  readonly inScope: string[];
  readonly outOfScope: string[];
  readonly reason: string;
}

export function checkScopeBoundary(request: IntegrationRequest, allowedSystems: readonly string[]): ScopeBoundary {
  const inScope: string[] = [];
  const outOfScope: string[] = [];
  if (allowedSystems.includes(request.sourceSystem)) inScope.push(request.sourceSystem);
  else outOfScope.push(request.sourceSystem);
  if (allowedSystems.includes(request.targetSystem)) inScope.push(request.targetSystem);
  else outOfScope.push(request.targetSystem);
  const reason = outOfScope.length > 0 ? 'systems outside allowed list' : 'all systems in scope';
  return { inScope, outOfScope, reason };
}

export interface InterfaceContract {
  readonly name: string;
  readonly version: string;
  readonly producer: string;
  readonly consumer: string;
  readonly dataTypes: readonly string[];
  readonly owner: string;
}

export function buildInterfaceContract(input: {
  readonly name: string;
  readonly version: string;
  readonly producer: string;
  readonly consumer: string;
  readonly dataTypes: readonly string[];
  readonly owner: string;
}): InterfaceContract {
  if (input.name.trim().length === 0) throw new Error('name required');
  if (input.version.trim().length === 0) throw new Error('version required');
  return { ...input };
}

export interface ContractConflict {
  readonly field: string;
  readonly left: unknown;
  readonly right: unknown;
}

export function detectContractConflicts(a: InterfaceContract, b: InterfaceContract): ContractConflict[] {
  const conflicts: ContractConflict[] = [];
  if (a.producer !== b.producer) conflicts.push({ field: 'producer', left: a.producer, right: b.producer });
  if (a.consumer !== b.consumer) conflicts.push({ field: 'consumer', left: a.consumer, right: b.consumer });
  const typesA = new Set(a.dataTypes);
  const typesB = new Set(b.dataTypes);
  if (typesA.size !== typesB.size || [...typesA].some((t) => !typesB.has(t))) {
    conflicts.push({ field: 'dataTypes', left: a.dataTypes, right: b.dataTypes });
  }
  return conflicts;
}

export function checkCompatibility(oldVersion: string, newVersion: string): { compatible: boolean; breaking: boolean } {
  const parse = (v: string) => v.split('.').map((n) => Number(n));
  const o = parse(oldVersion);
  const n = parse(newVersion);
  const oMaj = o[0] ?? 0;
  const oMin = o[1] ?? 0;
  const nMaj = n[0] ?? 0;
  const nMin = n[1] ?? 0;
  if (nMaj > oMaj) return { compatible: false, breaking: true };
  if (nMaj === oMaj && nMin >= oMin) return { compatible: true, breaking: false };
  return { compatible: false, breaking: true };
}

export interface AcceptanceContract {
  readonly contract: InterfaceContract;
  readonly accepted: boolean;
  readonly conditions: string[];
}

export function buildAcceptanceContract(contract: InterfaceContract, conditions: readonly string[], accepted: boolean): AcceptanceContract {
  return { contract, accepted, conditions: [...conditions] };
}

// Unit 02: Connector & Adapter Design

export interface ConnectorCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly capabilities: readonly string[];
  readonly version: string;
}

export function buildConnectorCatalogEntry(input: {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly capabilities: readonly string[];
  readonly version: string;
}): ConnectorCatalogEntry {
  if (input.id.trim().length === 0) throw new Error('id required');
  return { ...input };
}

export interface AdapterBlueprint {
  readonly connectorId: string;
  readonly pattern: 'proxy' | 'wrapper' | 'translator';
  readonly config: Record<string, unknown>;
}

export function selectAdapterBlueprint(connector: ConnectorCatalogEntry, requiredCapabilities: readonly string[]): AdapterBlueprint {
  const missing = requiredCapabilities.filter((c) => !connector.capabilities.includes(c));
  const pattern = missing.length > 0 ? 'translator' : connector.capabilities.length > 3 ? 'proxy' : 'wrapper';
  return { connectorId: connector.id, pattern, config: { missing } };
}

export function capabilityDiff(required: readonly string[], available: readonly string[]): { missing: string[]; extra: string[]; coverage: number } {
  const missing = required.filter((c) => !available.includes(c));
  const extra = available.filter((c) => !required.includes(c));
  const coverage = required.length > 0 ? (required.length - missing.length) / required.length : 1;
  return { missing, extra, coverage };
}

export interface ProviderTranslation {
  readonly sourceField: string;
  readonly targetField: string;
  readonly transform?: string;
}

export function buildProviderTranslation(mappings: readonly ProviderTranslation[]): Map<string, ProviderTranslation> {
  const map = new Map<string, ProviderTranslation>();
  for (const m of mappings) map.set(m.sourceField, m);
  return map;
}

export type ConnectorLifecycleState = 'draft' | 'active' | 'deprecated' | 'retired';

const CONNECTOR_TRANSITIONS: Record<ConnectorLifecycleState, ConnectorLifecycleState[]> = {
  draft: ['active', 'retired'],
  active: ['deprecated', 'retired'],
  deprecated: ['retired', 'active'],
  retired: [],
};

export function connectorLifecycleTransition(from: ConnectorLifecycleState, to: ConnectorLifecycleState): { allowed: boolean; reason: string } {
  if (from === to) return { allowed: false, reason: 'no-op' };
  const allowed = CONNECTOR_TRANSITIONS[from].includes(to);
  return { allowed, reason: allowed ? 'allowed' : 'transition not permitted' };
}

// Unit 03: Protocol & Transport Coordination

export interface ProtocolCapability {
  readonly name: string;
  readonly version: string;
  readonly features: readonly string[];
}

export function validateProtocolCapability(cap: ProtocolCapability, requiredFeatures: readonly string[]): { valid: boolean; missing: string[] } {
  const missing = requiredFeatures.filter((f) => !cap.features.includes(f));
  return { valid: missing.length === 0, missing };
}

export interface TransportRequirement {
  readonly protocol: string;
  readonly encrypted: boolean;
  readonly streaming: boolean;
  readonly maxMessageSize: number;
}

export function deriveTransportRequirement(input: { readonly protocol: string; readonly needsEncryption: boolean; readonly needsStreaming: boolean; readonly payloadSize: number }): TransportRequirement {
  return {
    protocol: input.protocol,
    encrypted: input.needsEncryption,
    streaming: input.needsStreaming,
    maxMessageSize: Math.max(input.payloadSize, 1024),
  };
}

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly backoffMultiplier: number;
}

export function calculateRetryPolicy(input: { readonly maxAttempts: number; readonly baseDelayMs: number; readonly backoffMultiplier: number; readonly maxDelayMs: number }): RetryPolicy {
  return {
    maxAttempts: Math.max(1, input.maxAttempts),
    baseDelayMs: Math.max(0, input.baseDelayMs),
    maxDelayMs: Math.max(input.baseDelayMs, input.maxDelayMs),
    backoffMultiplier: Math.max(1, input.backoffMultiplier),
  };
}

export function computeBackoff(policy: RetryPolicy, attempt: number): number {
  const delay = policy.baseDelayMs * Math.pow(policy.backoffMultiplier, Math.max(0, attempt - 1));
  return Math.min(delay, policy.maxDelayMs);
}

export interface TimeoutBudget {
  readonly totalMs: number;
  readonly connectMs: number;
  readonly readMs: number;
}

export function computeTimeoutBudget(totalMs: number, connectRatio = 0.2): TimeoutBudget {
  const connectMs = Math.round(totalMs * connectRatio);
  const readMs = totalMs - connectMs;
  return { totalMs, connectMs, readMs };
}

export interface IdempotencyContract {
  readonly keyField: string;
  readonly ttlSeconds: number;
  readonly orderingRequired: boolean;
}

export function buildIdempotencyContract(keyField: string, ttlSeconds: number, orderingRequired: boolean): IdempotencyContract {
  if (keyField.trim().length === 0) throw new Error('keyField required');
  return { keyField, ttlSeconds: Math.max(0, ttlSeconds), orderingRequired };
}

export function checkOrderingContract(messages: readonly { readonly seq: number }[]): { ordered: boolean; gaps: number[] } {
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr.seq !== prev.seq + 1) {
      for (let s = prev.seq + 1; s < curr.seq; s += 1) gaps.push(s);
    }
  }
  return { ordered: gaps.length === 0, gaps };
}

export interface SessionContract {
  readonly sessionId: string;
  readonly streaming: boolean;
  readonly heartbeatMs: number;
  readonly maxIdleMs: number;
}

export function buildSessionContract(input: { readonly sessionId: string; readonly streaming: boolean; readonly heartbeatMs: number; readonly maxIdleMs: number }): SessionContract {
  if (input.sessionId.trim().length === 0) throw new Error('sessionId required');
  return { ...input };
}

// Unit 04: Mapping & Transformation

export interface FieldMapping {
  readonly sourceField: string;
  readonly targetField: string;
  readonly transform?: 'uppercase' | 'lowercase' | 'trim' | 'number' | 'none';
}

export function applyFieldMapping(record: Record<string, unknown>, mappings: readonly FieldMapping[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const m of mappings) {
    let value = record[m.sourceField];
    if (value === undefined) continue;
    if (m.transform === 'uppercase' && typeof value === 'string') value = value.toUpperCase();
    else if (m.transform === 'lowercase' && typeof value === 'string') value = value.toLowerCase();
    else if (m.transform === 'trim' && typeof value === 'string') value = value.trim();
    else if (m.transform === 'number') value = Number(value);
    result[m.targetField] = value;
  }
  return result;
}

export interface NormalizationRuleSet {
  readonly rules: readonly { readonly field: string; readonly op: 'trim' | 'lower' | 'upper' | 'default' ; readonly value?: unknown }[];
}

export function normalizeByRuleset(record: Record<string, unknown>, ruleset: NormalizationRuleSet): Record<string, unknown> {
  const result = { ...record };
  for (const rule of ruleset.rules) {
    const v = result[rule.field];
    if (rule.op === 'trim' && typeof v === 'string') result[rule.field] = v.trim();
    else if (rule.op === 'lower' && typeof v === 'string') result[rule.field] = v.toLowerCase();
    else if (rule.op === 'upper' && typeof v === 'string') result[rule.field] = v.toUpperCase();
    else if (rule.op === 'default' && (v === undefined || v === null)) result[rule.field] = rule.value;
  }
  return result;
}

export interface SerializationContract {
  readonly format: 'json' | 'xml' | 'csv' | 'binary';
  readonly encoding: string;
  readonly schemaVersion: string;
}

export function deriveSerializationContract(input: { readonly format: SerializationContract['format']; readonly encoding?: string; readonly schemaVersion: string }): SerializationContract {
  return { format: input.format, encoding: input.encoding ?? 'utf-8', schemaVersion: input.schemaVersion };
}

export interface SchemaEvolutionPlan {
  readonly compatible: boolean;
  readonly added: string[];
  readonly removed: string[];
  readonly changed: string[];
  readonly migrationSteps: string[];
}

export function planSchemaEvolution(oldFields: readonly string[], newFields: readonly string[]): SchemaEvolutionPlan {
  const oldSet = new Set(oldFields);
  const newSet = new Set(newFields);
  const added = newFields.filter((f) => !oldSet.has(f));
  const removed = oldFields.filter((f) => !newSet.has(f));
  const changed: string[] = [];
  const migrationSteps: string[] = [];
  if (added.length > 0) migrationSteps.push('add-fields');
  if (removed.length > 0) migrationSteps.push('remove-fields');
  if (added.length === 0 && removed.length === 0) migrationSteps.push('no-op');
  return { compatible: removed.length === 0, added, removed, changed, migrationSteps };
}

export interface TransformationValidation {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateTransformation(input: Record<string, unknown>, contract: { readonly requiredFields: readonly string[]; readonly fieldTypes: Record<string, string> }): TransformationValidation {
  const errors: string[] = [];
  for (const field of contract.requiredFields) {
    if (input[field] === undefined || input[field] === null) errors.push(`missing:${field}`);
  }
  for (const [field, type] of Object.entries(contract.fieldTypes)) {
    const value = input[field];
    if (value === undefined) continue;
    const actual = typeof value;
    if (actual !== type) errors.push(`type-mismatch:${field}:${actual}->${type}`);
  }
  return { valid: errors.length === 0, errors };
}

// Unit 05: Integration Reliability & Failure Handling

export type FailureCategory = 'transport' | 'auth' | 'data' | 'timeout' | 'unknown';

export function classifyFailure(input: { readonly code?: number; readonly message: string; readonly timeout?: boolean }): FailureCategory {
  if (input.timeout) return 'timeout';
  if (input.code === 401 || input.code === 403) return 'auth';
  const msg = input.message.toLowerCase();
  if (msg.includes('timeout')) return 'timeout';
  if (msg.includes('network') || msg.includes('connection')) return 'transport';
  if (msg.includes('schema') || msg.includes('validation')) return 'data';
  return 'unknown';
}

export interface ResilienceRequirement {
  readonly criticality: 'low' | 'medium' | 'high';
  readonly retry: boolean;
  readonly circuitBreaker: boolean;
  readonly fallback: boolean;
}

export function deriveResilienceRequirements(criticality: ResilienceRequirement['criticality']): ResilienceRequirement {
  return {
    criticality,
    retry: true,
    circuitBreaker: criticality === 'high',
    fallback: criticality !== 'low',
  };
}

export interface ReconciliationPlan {
  readonly matched: string[];
  readonly mismatched: string[];
  readonly missing: string[];
  readonly actions: string[];
}

export function buildReconciliationPlan(expected: readonly string[], actual: readonly string[]): ReconciliationPlan {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const matched = expected.filter((e) => actualSet.has(e));
  const mismatched = actual.filter((a) => !expectedSet.has(a));
  const missing = expected.filter((e) => !actualSet.has(e));
  const actions: string[] = [];
  if (missing.length > 0) actions.push('backfill-missing');
  if (mismatched.length > 0) actions.push('review-unexpected');
  if (actions.length === 0) actions.push('no-action');
  return { matched, mismatched, missing, actions };
}

export interface ObservabilityContract {
  readonly metrics: string[];
  readonly logs: boolean;
  readonly traces: boolean;
  readonly alerts: string[];
}

export function buildObservabilityContract(input: { readonly metrics: readonly string[]; readonly logs: boolean; readonly traces: boolean; readonly alerts: readonly string[] }): ObservabilityContract {
  return { metrics: [...input.metrics], logs: input.logs, traces: input.traces, alerts: [...input.alerts] };
}

export interface IncidentHandoffPacket {
  readonly incidentId: string;
  readonly summary: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly owner: string;
  readonly nextSteps: string[];
}

export function buildIncidentHandoffPacket(input: { readonly incidentId: string; readonly summary: string; readonly severity: IncidentHandoffPacket['severity']; readonly owner: string; readonly nextSteps: readonly string[] }): IncidentHandoffPacket {
  if (input.incidentId.trim().length === 0) throw new Error('incidentId required');
  return { ...input, nextSteps: [...input.nextSteps] };
}

// Unit 06: Integration Governance & Compatibility

export interface IntegrationRegistryEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly owner: string;
  readonly status: 'active' | 'deprecated' | 'retired';
}

export function buildIntegrationRegistryEntry(input: { readonly id: string; readonly name: string; readonly version: string; readonly owner: string; readonly status: IntegrationRegistryEntry['status'] }): IntegrationRegistryEntry {
  if (input.id.trim().length === 0) throw new Error('id required');
  return { ...input };
}

export function lookupRegistry(entries: readonly IntegrationRegistryEntry[], id: string): IntegrationRegistryEntry | undefined {
  return entries.find((e) => e.id === id);
}

export interface VersionCompatibilityResult {
  readonly compatible: boolean;
  readonly breaking: boolean;
  readonly reason: string;
}

export function checkVersionCompatibility(oldVersion: string, newVersion: string): VersionCompatibilityResult {
  const parse = (v: string) => v.split('.').map((n) => Number(n));
  const o = parse(oldVersion);
  const n = parse(newVersion);
  const oMaj = o[0] ?? 0;
  const nMaj = n[0] ?? 0;
  if (nMaj > oMaj) return { compatible: false, breaking: true, reason: 'major version increase' };
  if (nMaj === oMaj) return { compatible: true, breaking: false, reason: 'minor/patch change' };
  return { compatible: false, breaking: true, reason: 'major version decrease' };
}

export interface DeprecationPlan {
  readonly integrationId: string;
  readonly deprecationDate: string;
  readonly removalDate: string;
  readonly migrationPath: string;
  readonly notified: boolean;
}

export function buildDeprecationPlan(input: { readonly integrationId: string; readonly deprecationDate: string; readonly removalDate: string; readonly migrationPath: string; readonly notified: boolean }): DeprecationPlan {
  if (input.integrationId.trim().length === 0) throw new Error('integrationId required');
  return { ...input };
}

export type GovernanceDecision = 'approve' | 'reject' | 'needs-review';

export function governanceReview(input: { readonly riskLevel: 'low' | 'medium' | 'high'; readonly hasEvidence: boolean; readonly hasOwner: boolean }): GovernanceDecision {
  if (!input.hasOwner) return 'reject';
  if (input.riskLevel === 'high' && !input.hasEvidence) return 'needs-review';
  if (input.riskLevel === 'low') return 'approve';
  return input.hasEvidence ? 'approve' : 'needs-review';
}

export function changeCoordinationImpact(changedIntegrationId: string, dependents: readonly string[]): string[] {
  return dependents.map((d) => `${d} impacted by ${changedIntegrationId}`);
}
