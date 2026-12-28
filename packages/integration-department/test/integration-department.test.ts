import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIntegrationRequest,
  classifyRequestType,
  checkScopeBoundary,
  buildInterfaceContract,
  detectContractConflicts,
  checkCompatibility,
  buildAcceptanceContract,
  buildConnectorCatalogEntry,
  selectAdapterBlueprint,
  capabilityDiff,
  buildProviderTranslation,
  connectorLifecycleTransition,
  validateProtocolCapability,
  deriveTransportRequirement,
  calculateRetryPolicy,
  computeBackoff,
  computeTimeoutBudget,
  buildIdempotencyContract,
  checkOrderingContract,
  buildSessionContract,
  applyFieldMapping,
  normalizeByRuleset,
  deriveSerializationContract,
  planSchemaEvolution,
  validateTransformation,
  classifyFailure,
  deriveResilienceRequirements,
  buildReconciliationPlan,
  buildObservabilityContract,
  buildIncidentHandoffPacket,
  buildIntegrationRegistryEntry,
  lookupRegistry,
  checkVersionCompatibility,
  buildDeprecationPlan,
  governanceReview,
  changeCoordinationImpact,
} from '../src/index.js';

describe('@virca/integration-department', () => {
  it('parses request', () => {
    const req = parseIntegrationRequest({ raw: '{"id":"r1","description":"api sync","sourceSystem":"a","targetSystem":"b","dataTypes":["json"]}' });
    assert.equal(req!.id, 'r1');
  });

  it('classifies request type', () => {
    const req = { id: 'r1', description: 'rest api', sourceSystem: 'a', targetSystem: 'b', dataTypes: ['json'] };
    assert.equal(classifyRequestType(req), 'api');
  });

  it('checks scope boundary', () => {
    const req = { id: 'r1', description: 'x', sourceSystem: 'a', targetSystem: 'b', dataTypes: [] };
    const result = checkScopeBoundary(req, ['a']);
    assert.equal(result.outOfScope.length, 1);
  });

  it('builds interface contract', () => {
    const contract = buildInterfaceContract({ name: 'c', version: '1.0', producer: 'p', consumer: 'c', dataTypes: ['json'], owner: 'o' });
    assert.equal(contract.name, 'c');
  });

  it('detects contract conflicts', () => {
    const a = buildInterfaceContract({ name: 'c', version: '1.0', producer: 'p1', consumer: 'c', dataTypes: ['json'], owner: 'o' });
    const b = buildInterfaceContract({ name: 'c', version: '1.0', producer: 'p2', consumer: 'c', dataTypes: ['json'], owner: 'o' });
    const conflicts = detectContractConflicts(a, b);
    assert.equal(conflicts.length, 1);
  });

  it('checks compatibility', () => {
    const result = checkCompatibility('1.0', '1.1');
    assert.equal(result.compatible, true);
  });

  it('builds acceptance contract', () => {
    const contract = buildInterfaceContract({ name: 'c', version: '1.0', producer: 'p', consumer: 'c', dataTypes: ['json'], owner: 'o' });
    const acc = buildAcceptanceContract(contract, ['cond'], true);
    assert.equal(acc.accepted, true);
  });

  it('builds connector catalog entry', () => {
    const entry = buildConnectorCatalogEntry({ id: 'conn1', name: 'n', provider: 'prov', capabilities: ['read'], version: '1.0' });
    assert.equal(entry.id, 'conn1');
  });

  it('selects adapter blueprint', () => {
    const entry = buildConnectorCatalogEntry({ id: 'conn1', name: 'n', provider: 'prov', capabilities: ['read'], version: '1.0' });
    const bp = selectAdapterBlueprint(entry, ['read', 'write']);
    assert.equal(bp.pattern, 'translator');
  });

  it('capability diff', () => {
    const result = capabilityDiff(['read', 'write'], ['read']);
    assert.deepEqual(result.missing, ['write']);
  });

  it('builds provider translation', () => {
    const map = buildProviderTranslation([{ sourceField: 'a', targetField: 'b' }]);
    assert.equal(map.get('a')!.targetField, 'b');
  });

  it('connector lifecycle transition', () => {
    const result = connectorLifecycleTransition('draft', 'active');
    assert.equal(result.allowed, true);
  });

  it('validates protocol capability', () => {
    const result = validateProtocolCapability({ name: 'p', version: '1', features: ['a'] }, ['a', 'b']);
    assert.equal(result.valid, false);
  });

  it('derives transport requirement', () => {
    const req = deriveTransportRequirement({ protocol: 'http', needsEncryption: true, needsStreaming: false, payloadSize: 100 });
    assert.equal(req.encrypted, true);
  });

  it('calculates retry policy', () => {
    const policy = calculateRetryPolicy({ maxAttempts: 3, baseDelayMs: 100, backoffMultiplier: 2, maxDelayMs: 1000 });
    assert.equal(policy.maxAttempts, 3);
  });

  it('computes backoff', () => {
    const policy = calculateRetryPolicy({ maxAttempts: 3, baseDelayMs: 100, backoffMultiplier: 2, maxDelayMs: 1000 });
    assert.equal(computeBackoff(policy, 2), 200);
  });

  it('computes timeout budget', () => {
    const budget = computeTimeoutBudget(1000);
    assert.equal(budget.totalMs, 1000);
  });

  it('builds idempotency contract', () => {
    const contract = buildIdempotencyContract('id', 60, true);
    assert.equal(contract.orderingRequired, true);
  });

  it('checks ordering contract', () => {
    const result = checkOrderingContract([{ seq: 1 }, { seq: 3 }]);
    assert.equal(result.ordered, false);
  });

  it('builds session contract', () => {
    const contract = buildSessionContract({ sessionId: 's1', streaming: true, heartbeatMs: 100, maxIdleMs: 1000 });
    assert.equal(contract.streaming, true);
  });

  it('applies field mapping', () => {
    const result = applyFieldMapping({ name: '  john  ' }, [{ sourceField: 'name', targetField: 'fullName', transform: 'trim' }]);
    assert.equal(result.fullName, 'john');
  });

  it('normalizes by ruleset', () => {
    const result = normalizeByRuleset({ name: '  JOHN  ' }, { rules: [{ field: 'name', op: 'trim' }, { field: 'name', op: 'lower' }] });
    assert.equal(result.name, 'john');
  });

  it('derives serialization contract', () => {
    const contract = deriveSerializationContract({ format: 'json', schemaVersion: '1.0' });
    assert.equal(contract.encoding, 'utf-8');
  });

  it('plans schema evolution', () => {
    const plan = planSchemaEvolution(['a', 'b'], ['a', 'c']);
    assert.equal(plan.compatible, false);
  });

  it('validates transformation', () => {
    const result = validateTransformation({ name: 'x' }, { requiredFields: ['name'], fieldTypes: { name: 'string' } });
    assert.equal(result.valid, true);
  });

  it('classifies failure', () => {
    assert.equal(classifyFailure({ message: 'network error', timeout: false }), 'transport');
  });

  it('derives resilience requirements', () => {
    const req = deriveResilienceRequirements('high');
    assert.equal(req.circuitBreaker, true);
  });

  it('builds reconciliation plan', () => {
    const plan = buildReconciliationPlan(['a', 'b'], ['a', 'c']);
    assert.deepEqual(plan.missing, ['b']);
  });

  it('builds observability contract', () => {
    const contract = buildObservabilityContract({ metrics: ['m'], logs: true, traces: false, alerts: ['a'] });
    assert.equal(contract.logs, true);
  });

  it('builds incident handoff packet', () => {
    const packet = buildIncidentHandoffPacket({ incidentId: 'i1', summary: 's', severity: 'high', owner: 'o', nextSteps: ['n'] });
    assert.equal(packet.incidentId, 'i1');
  });

  it('builds integration registry entry', () => {
    const entry = buildIntegrationRegistryEntry({ id: 'e1', name: 'n', version: '1.0', owner: 'o', status: 'active' });
    assert.equal(entry.id, 'e1');
  });

  it('looks up registry', () => {
    const entry = buildIntegrationRegistryEntry({ id: 'e1', name: 'n', version: '1.0', owner: 'o', status: 'active' });
    assert.equal(lookupRegistry([entry], 'e1')!.id, 'e1');
  });

  it('checks version compatibility', () => {
    const result = checkVersionCompatibility('1.0', '2.0');
    assert.equal(result.breaking, true);
  });

  it('builds deprecation plan', () => {
    const plan = buildDeprecationPlan({ integrationId: 'e1', deprecationDate: '2026-01-01', removalDate: '2026-06-01', migrationPath: 'v2', notified: true });
    assert.equal(plan.notified, true);
  });

  it('governance review', () => {
    assert.equal(governanceReview({ riskLevel: 'low', hasEvidence: false, hasOwner: true }), 'approve');
  });

  it('change coordination impact', () => {
    const impacts = changeCoordinationImpact('e1', ['d1']);
    assert.deepEqual(impacts, ['d1 impacted by e1']);
  });
});
