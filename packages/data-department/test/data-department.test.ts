import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectFormat,
  inferSchema,
  classifyData,
  normalizeRecord,
  intakeGate,
  buildConceptualModel,
  buildEntityModel,
  mapRelationships,
  buildSchema,
  checkSchemaCompatibility,
  buildContract,
  checkSemanticDuplicates,
  transitionState,
  retentionDecision,
  archivePlan,
  recoveryPlan,
  persistenceProfile,
  buildLinkGraph,
  deriveIndexSpec,
  buildTopicMap,
  scoreRelevance,
  rankKnowledge,
  checkRetrievalReadiness,
  evaluateQualityRules,
  buildLineageChain,
  traceLineage,
  findDuplicates,
  reconcileDuplicates,
  summarizeUncertainty,
  buildOwnershipRegistry,
  mapPolicies,
  auditAccessMetadata,
  assembleComplianceEvidence,
  trackGovernanceChanges,
} from '../src/index.js';

describe('@virca/data-department', () => {
  it('detects json', () => {
    const result = detectFormat('[{"a":1}]');
    assert.equal(result.format, 'json');
  });

  it('detects csv', () => {
    const result = detectFormat('a,b\n1,2');
    assert.equal(result.format, 'csv');
  });

  it('detects tsv', () => {
    const result = detectFormat('a\tb\n1\t2');
    assert.equal(result.format, 'tsv');
  });

  it('infers schema', () => {
    const schema = inferSchema([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
    assert.equal(schema.length, 2);
    assert.equal(schema[0]!.type, 'number');
  });

  it('classifies sensitive data', () => {
    const result = classifyData({ fields: ['email', 'revenue'] });
    assert.equal(result.sensitivity, 'restricted');
  });

  it('normalizes record', () => {
    const result = normalizeRecord({ name: '  Bob  ' }, [{ field: 'name', operation: 'trim' }]);
    assert.equal((result.record as any).name, 'Bob');
    assert.equal(result.changes.length, 1);
  });

  it('intake gate rejects unknown', () => {
    const result = intakeGate({
      format: 'unknown',
      schema: [],
      classification: { category: 'general', confidence: 0.5, sensitivity: 'public', reasons: [] },
      recordCount: 0,
    });
    assert.equal(result.accepted, false);
    assert.equal(result.quarantined, true);
  });

  it('builds conceptual model', () => {
    const model = buildConceptualModel(
      [{ name: 'User', attributes: ['id', 'name'] }],
      [{ from: 'User', to: 'User', cardinality: '1:N' }],
    );
    assert.equal(model.relationships.length, 1);
  });

  it('builds entity model', () => {
    const model = buildEntityModel({ name: 'User', attributes: ['id', 'name'] }, ['id']);
    assert.equal(model.keys.length, 1);
  });

  it('maps relationships', () => {
    const result = mapRelationships([{ from: 'A', to: 'B', cardinality: '1:N' }]);
    assert.equal(result.valid.length, 1);
  });

  it('builds schema', () => {
    const schema = buildSchema('User', '1.0', [{ name: 'id', type: 'string', nullable: false }]);
    assert.equal(schema.fields.length, 1);
  });

  it('checks compatibility', () => {
    const oldSchema = buildSchema('User', '1.0', [{ name: 'id', type: 'string', nullable: false }]);
    const newSchema = buildSchema('User', '2.0', [{ name: 'id', type: 'number', nullable: false }]);
    const result = checkSchemaCompatibility(oldSchema, newSchema);
    assert.equal(result.compatible, false);
  });

  it('builds contract', () => {
    const schema = buildSchema('User', '1.0', [{ name: 'id', type: 'string', nullable: false }]);
    const contract = buildContract('c1', 'p', 'c', schema);
    assert.equal(contract.producer, 'p');
  });

  it('checks semantic duplicates', () => {
    const result = checkSemanticDuplicates(['User', 'user', 'Order']);
    assert.equal(result.duplicates.length, 1);
  });
  it('transitions state', () => {
    const result = transitionState('draft', 'active');
    assert.equal(result.allowed, true);
  });

  it('retention decision', () => {
    const result = retentionDecision({ createdAt: '2024-01-01T00:00:00.000Z', retentionDays: 1, now: '2024-01-03T00:00:00.000Z' });
    assert.equal(result.expired, true);
  });

  it('archive plan', () => {
    const result = archivePlan({ state: 'active', sizeBytes: 100, thresholdBytes: 50, lastAccessedDaysAgo: 60 });
    assert.equal(result.shouldArchive, true);
  });

  it('recovery plan', () => {
    const result = recoveryPlan({ archived: true, backupAvailable: true, corruptionDetected: false });
    assert.equal(result.recoverable, true);
  });

  it('persistence profile', () => {
    const result = persistenceProfile({ readsPerDay: 2000, writesPerDay: 200, durabilityRequired: true });
    assert.equal(result.tier, 'hot');
  });

  it('builds link graph', () => {
    const items = [{ id: 'a', title: 't', content: 'c', tags: [] }];
    const graph = buildLinkGraph(items, [{ from: 'a', to: 'a', type: 'self' }]);
    assert.equal(graph.get('a')!.length, 1);
  });

  it('derives index spec', () => {
    const result = deriveIndexSpec(['title', 'password']);
    assert.deepEqual(result.excluded, ['password']);
  });

  it('builds topic map', () => {
    const items = [{ id: 'a', title: 't', content: 'c', tags: ['x'] }];
    const map = buildTopicMap(items);
    assert.deepEqual(map.get('x'), ['a']);
  });

  it('scores relevance', () => {
    const item = { id: 'a', title: 'performance', content: 'fast', tags: ['perf'] };
    const score = scoreRelevance('performance', item);
    assert.ok(score > 0);
  });

  it('ranks knowledge', () => {
    const items = [
      { id: 'a', title: 'performance', content: 'fast', tags: [] },
      { id: 'b', title: 'security', content: 'safe', tags: [] },
    ];
    const ranked = rankKnowledge(items, 'performance');
    assert.equal(ranked[0]!.id, 'a');
  });

  it('checks retrieval readiness', () => {
    const item = { id: 'a', title: '', content: 'c', tags: ['t'] };
    const result = checkRetrievalReadiness(item);
    assert.equal(result.ready, false);
  });
  it('evaluates quality rules', () => {
    const result = evaluateQualityRules({ age: 5 }, [{ id: 'r1', field: 'age', type: 'range', params: { min: 0, max: 10 } }]);
    assert.equal(result.score, 1);
  });

  it('builds lineage chain', () => {
    const result = buildLineageChain([{ id: 'a', source: 'src' }, { id: 'b', transform: 't' }]);
    assert.equal(result.complete, true);
  });

  it('traces lineage', () => {
    const result = traceLineage([{ id: 'a', source: 'src' }], 'a');
    assert.equal(result.length, 1);
  });

  it('finds duplicates', () => {
    const result = findDuplicates([{ id: '1', key: 'k' }, { id: '2', key: 'k' }]);
    assert.equal(result.length, 1);
  });

  it('reconciles duplicates', () => {
    const result = reconcileDuplicates([{ id: '1', key: 'k' }, { id: '2', key: 'k' }]);
    assert.equal(result[0]!.winnerId, '1');
  });

  it('summarizes uncertainty', () => {
    const result = summarizeUncertainty({ missingFields: 1, conflictingRecords: 1, totalRecords: 4 });
    assert.ok(result.score > 0);
  });

  it('builds ownership registry', () => {
    const reg = buildOwnershipRegistry([{ datasetId: 'd1', owner: 'o', steward: 's' }]);
    assert.equal(reg.get('d1')!.owner, 'o');
  });

  it('maps policies', () => {
    const map = mapPolicies([{ datasetId: 'd1', policy: 'p', handling: 'h' }]);
    assert.equal(map.get('d1')!.length, 1);
  });

  it('audits access metadata', () => {
    const result = auditAccessMetadata([{ datasetId: 'd1', purpose: 'analytics', role: 'reader', leastPrivilege: true }]);
    assert.equal(result.compliant, true);
  });

  it('assembles compliance evidence', () => {
    const result = assembleComplianceEvidence([{ datasetId: 'd1', items: ['ev'] }]);
    assert.deepEqual(result.complete, ['d1']);
  });

  it('tracks governance changes', () => {
    const result = trackGovernanceChanges([{ id: 'c1', datasetId: 'd1', change: 'x', approvedBy: 'admin' }]);
    assert.equal(result.approved.length, 1);
  });
});
