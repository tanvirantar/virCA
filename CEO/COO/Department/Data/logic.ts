export type DataFormat = 'csv' | 'json' | 'tsv' | 'unknown';

export interface FormatDetection {
  readonly format: DataFormat;
  readonly confidence: number;
  readonly evidence: string[];
}

export function detectFormat(input: string): FormatDetection {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { format: 'unknown', confidence: 0, evidence: ['empty input'] };
  }
  // JSON
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed) || (typeof parsed === 'object' && parsed !== null)) {
      return { format: 'json', confidence: 0.95, evidence: ['valid JSON'] };
    }
  } catch {
    // not JSON
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const first = lines[0] ?? '';
  const tabCount = (first.match(/\t/g) ?? []).length;
  const commaCount = (first.match(/,/g) ?? []).length;
  if (tabCount > 0 && tabCount >= commaCount) {
    const consistent = lines.every((l) => (l.match(/\t/g) ?? []).length === tabCount);
    return { format: 'tsv', confidence: consistent ? 0.9 : 0.6, evidence: [`tabs=${tabCount}`, `consistent=${consistent}`] };
  }
  if (commaCount > 0) {
    const consistent = lines.every((l) => (l.match(/,/g) ?? []).length === commaCount);
    return { format: 'csv', confidence: consistent ? 0.9 : 0.6, evidence: [`commas=${commaCount}`, `consistent=${consistent}`] };
  }
  return { format: 'unknown', confidence: 0.2, evidence: ['no delimiters found'] };
}

export interface FieldSchema {
  readonly name: string;
  readonly type: 'string' | 'number' | 'boolean' | 'null' | 'mixed';
  readonly required: boolean;
  readonly sampleValues: unknown[];
}

export function inferSchema(records: readonly Record<string, unknown>[]): FieldSchema[] {
  if (records.length === 0) return [];
  const fieldNames = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return fieldNames.map((name) => {
    const values = records.map((r) => r[name]);
    const types = new Set(values.filter((v) => v !== null && v !== undefined).map((v) => typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string'));
    const type: FieldSchema['type'] = types.size === 0 ? 'null' : types.size === 1 ? ([...types][0] as FieldSchema['type']) : 'mixed';
    const required = values.every((v) => v !== null && v !== undefined && v !== '');
    return { name, type, required, sampleValues: values.slice(0, 5) };
  });
}

export type Sensitivity = 'public' | 'internal' | 'confidential' | 'restricted';

export interface ClassificationResult {
  readonly category: string;
  readonly confidence: number;
  readonly sensitivity: Sensitivity;
  readonly reasons: string[];
}

const SENSITIVE_FIELDS = new Set(['email', 'ssn', 'phone', 'address', 'password', 'token', 'secret', 'creditcard', 'dob']);

export function classifyData(input: { readonly fields: readonly string[]; readonly sample?: string }): ClassificationResult {
  const fields = input.fields.map((f) => f.toLowerCase());
  const reasons: string[] = [];
  let sensitivity: Sensitivity = 'public';
  for (const field of fields) {
    if (SENSITIVE_FIELDS.has(field) || [...SENSITIVE_FIELDS].some((s) => field.includes(s))) {
      sensitivity = 'restricted';
      reasons.push(`sensitive field: ${field}`);
    }
  }
  const text = `${fields.join(' ')} ${input.sample ?? ''}`.toLowerCase();
  let category = 'general';
  let confidence = 0.5;
  if (text.includes('revenue') || text.includes('price') || text.includes('cost')) {
    category = 'financial';
    confidence = 0.8;
    reasons.push('financial keywords');
  } else if (text.includes('user') || text.includes('customer') || text.includes('email')) {
    category = 'personal';
    confidence = 0.75;
    reasons.push('personal keywords');
  } else if (text.includes('log') || text.includes('event') || text.includes('metric')) {
    category = 'operational';
    confidence = 0.7;
    reasons.push('operational keywords');
  }
  if (sensitivity === 'restricted' && confidence < 0.7) confidence += 0.1;
  return { category, confidence: Math.min(1, confidence), sensitivity, reasons };
}

export interface NormalizationRule {
  readonly field: string;
  readonly operation: 'trim' | 'lowercase' | 'uppercase' | 'number' | 'date';
}

export interface NormalizationResult {
  readonly record: Record<string, unknown>;
  readonly changes: string[];
}

export function normalizeRecord(record: Record<string, unknown>, rules: readonly NormalizationRule[]): NormalizationResult {
  const result: Record<string, unknown> = { ...record };
  const changes: string[] = [];
  for (const rule of rules) {
    const value = result[rule.field];
    if (value === undefined) continue;
    if (rule.operation === 'trim' && typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== value) {
        result[rule.field] = trimmed;
        changes.push(`trimmed:${rule.field}`);
      }
    } else if (rule.operation === 'lowercase' && typeof value === 'string') {
      const lower = value.toLowerCase();
      if (lower !== value) {
        result[rule.field] = lower;
        changes.push(`lowercased:${rule.field}`);
      }
    } else if (rule.operation === 'uppercase' && typeof value === 'string') {
      const upper = value.toUpperCase();
      if (upper !== value) {
        result[rule.field] = upper;
        changes.push(`uppercased:${rule.field}`);
      }
    } else if (rule.operation === 'number') {
      const num = Number(value);
      if (!Number.isNaN(num)) {
        result[rule.field] = num;
        changes.push(`numbered:${rule.field}`);
      }
    }
  }
  return { record: result, changes };
}

export interface IntakeGateInput {
  readonly format: DataFormat;
  readonly schema: readonly FieldSchema[];
  readonly classification: ClassificationResult;
  readonly requiredFields?: readonly string[];
  readonly recordCount: number;
}

export interface IntakeGateResult {
  readonly accepted: boolean;
  readonly quarantined: boolean;
  readonly reasons: string[];
}

export function intakeGate(input: IntakeGateInput): IntakeGateResult {
  const reasons: string[] = [];
  if (input.format === 'unknown') reasons.push('unknown format');
  if (input.recordCount <= 0) reasons.push('no records');
  const required = input.requiredFields ?? [];
  for (const field of required) {
    if (!input.schema.some((s) => s.name === field)) {
      reasons.push(`missing required field: ${field}`);
    }
  }
  if (input.classification.sensitivity === 'restricted' && input.classification.confidence < 0.6) {
    reasons.push('unclassified sensitive data');
  }
  const quarantined = reasons.length > 0;
  return { accepted: !quarantined, quarantined, reasons };
}

// Unit 02

export interface ConceptualEntity {
  readonly name: string;
  readonly attributes: readonly string[];
}

export interface ConceptualRelationship {
  readonly from: string;
  readonly to: string;
  readonly cardinality: '1:1' | '1:N' | 'N:1' | 'N:M';
  readonly name?: string;
}

export interface ConceptualModel {
  readonly entities: ConceptualEntity[];
  readonly relationships: ConceptualRelationship[];
}

export function buildConceptualModel(entities: readonly ConceptualEntity[], relationships: readonly ConceptualRelationship[]): ConceptualModel {
  const entityNames = new Set(entities.map((e) => e.name));
  const validRels = relationships.filter((r) => entityNames.has(r.from) && entityNames.has(r.to));
  return { entities: [...entities], relationships: validRels };
}

export interface EntityModel {
  readonly name: string;
  readonly fields: { readonly name: string; readonly type: string }[];
  readonly keys: string[];
}

export function buildEntityModel(entity: ConceptualEntity, keyFields: readonly string[]): EntityModel {
  return {
    name: entity.name,
    fields: entity.attributes.map((a) => ({ name: a, type: 'string' })),
    keys: [...keyFields],
  };
}

export function mapRelationships(relationships: readonly ConceptualRelationship[]): { valid: ConceptualRelationship[]; invalid: ConceptualRelationship[] } {
  const validCardinalities = new Set(['1:1', '1:N', 'N:1', 'N:M']);
  const valid: ConceptualRelationship[] = [];
  const invalid: ConceptualRelationship[] = [];
  for (const rel of relationships) {
    if (validCardinalities.has(rel.cardinality)) {
      valid.push(rel);
    } else {
      invalid.push(rel);
    }
  }
  return { valid, invalid };
}

export interface SchemaField {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly unique?: boolean;
  readonly default?: unknown;
}

export interface SchemaDefinition {
  readonly name: string;
  readonly version: string;
  readonly fields: SchemaField[];
}

export function buildSchema(name: string, version: string, fields: readonly SchemaField[]): SchemaDefinition {
  if (name.trim().length === 0) throw new Error('name required');
  if (version.trim().length === 0) throw new Error('version required');
  return { name, version, fields: [...fields] };
}

export interface CompatibilityResult {
  readonly compatible: boolean;
  readonly breaking: string[];
  readonly additions: string[];
  readonly removals: string[];
}

export function checkSchemaCompatibility(oldSchema: SchemaDefinition, newSchema: SchemaDefinition): CompatibilityResult {
  const breaking: string[] = [];
  const additions: string[] = [];
  const removals: string[] = [];
  const oldMap = new Map(oldSchema.fields.map((f) => [f.name, f]));
  const newMap = new Map(newSchema.fields.map((f) => [f.name, f]));
  for (const [name, field] of oldMap) {
    const next = newMap.get(name);
    if (!next) {
      removals.push(name);
      breaking.push(`removed:${name}`);
    } else if (next.type !== field.type) {
      breaking.push(`type-changed:${name}`);
    } else if (!field.nullable && next.nullable === false) {
      // ok
    } else if (field.nullable && !next.nullable && next.default === undefined) {
      breaking.push(`required-added:${name}`);
    }
  }
  for (const name of newMap.keys()) {
    if (!oldMap.has(name)) additions.push(name);
  }
  return { compatible: breaking.length === 0, breaking, additions, removals };
}

export interface ContractDefinition {
  readonly name: string;
  readonly producer: string;
  readonly consumer: string;
  readonly schema: SchemaDefinition;
}

export function buildContract(name: string, producer: string, consumer: string, schema: SchemaDefinition): ContractDefinition {
  return { name, producer, consumer, schema };
}

export function checkSemanticDuplicates(entities: readonly string[]): { duplicates: string[][] } {
  const groups = new Map<string, string[]>();
  for (const entity of entities) {
    const key = entity.toLowerCase().replace(/[^a-z0-9]/g, '');
    const list = groups.get(key) ?? [];
    list.push(entity);
    groups.set(key, list);
  }
  const duplicates = [...groups.values()].filter((g) => g.length > 1);
  return { duplicates };
}

// Unit 03: Persistence & Lifecycle

export type LifecycleState = 'draft' | 'active' | 'archived' | 'deleted';

const ALLOWED_TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  draft: ['active', 'deleted'],
  active: ['archived', 'deleted'],
  archived: ['active', 'deleted'],
  deleted: [],
};

export interface StateTransitionResult {
  readonly allowed: boolean;
  readonly from: LifecycleState;
  readonly to: LifecycleState;
  readonly reason: string;
}

export function transitionState(from: LifecycleState, to: LifecycleState, guardOk = true): StateTransitionResult {
  if (!guardOk) {
    return { allowed: false, from, to, reason: 'guard failed' };
  }
  if (from === to) {
    return { allowed: false, from, to, reason: 'no-op transition' };
  }
  const allowed = ALLOWED_TRANSITIONS[from].includes(to);
  return { allowed, from, to, reason: allowed ? 'allowed' : 'transition not permitted' };
}

export interface RetentionDecision {
  readonly expired: boolean;
  readonly deleteAfter: string;
  readonly retain: boolean;
}

export function retentionDecision(input: { readonly createdAt: string; readonly retentionDays: number; readonly now: string }): RetentionDecision {
  const created = new Date(input.createdAt).getTime();
  const now = new Date(input.now).getTime();
  const expiry = created + input.retentionDays * 24 * 60 * 60 * 1000;
  const expired = now >= expiry;
  return { expired, deleteAfter: new Date(expiry).toISOString(), retain: !expired };
}

export interface ArchivePlan {
  readonly shouldArchive: boolean;
  readonly reason: string;
  readonly steps: string[];
}

export function archivePlan(input: { readonly state: LifecycleState; readonly sizeBytes: number; readonly thresholdBytes: number; readonly lastAccessedDaysAgo: number }): ArchivePlan {
  const steps: string[] = [];
  if (input.state !== 'active') {
    return { shouldArchive: false, reason: 'only active data can be archived', steps };
  }
  if (input.lastAccessedDaysAgo < 30) {
    return { shouldArchive: false, reason: 'recently accessed', steps };
  }
  if (input.sizeBytes > input.thresholdBytes) {
    steps.push('compress');
  }
  steps.push('move-to-cold-storage');
  steps.push('update-index');
  return { shouldArchive: true, reason: 'eligible for archive', steps };
}

export interface RecoveryPlan {
  readonly recoverable: boolean;
  readonly steps: string[];
  readonly estimatedMinutes: number;
}

export function recoveryPlan(input: { readonly archived: boolean; readonly backupAvailable: boolean; readonly corruptionDetected: boolean }): RecoveryPlan {
  if (input.corruptionDetected && !input.backupAvailable) {
    return { recoverable: false, steps: ['escalate'], estimatedMinutes: 0 };
  }
  const steps: string[] = [];
  if (input.corruptionDetected) steps.push('restore-from-backup');
  if (input.archived) steps.push('retrieve-from-archive');
  steps.push('validate-checksum');
  steps.push('reindex');
  return { recoverable: true, steps, estimatedMinutes: steps.length * 5 };
}

export interface PersistenceProfile {
  readonly score: number;
  readonly tier: 'hot' | 'warm' | 'cold';
  readonly reasons: string[];
}

export function persistenceProfile(input: { readonly readsPerDay: number; readonly writesPerDay: number; readonly durabilityRequired: boolean }): PersistenceProfile {
  const reasons: string[] = [];
  let score = 0;
  if (input.readsPerDay > 1000) { score += 0.5; reasons.push('high read volume'); }
  if (input.writesPerDay > 100) { score += 0.3; reasons.push('high write volume'); }
  if (input.durabilityRequired) { score += 0.2; reasons.push('durability required'); }
  const tier = score >= 0.7 ? 'hot' : score >= 0.4 ? 'warm' : 'cold';
  return { score: Math.min(1, score), tier, reasons };
}

// Unit 04: Knowledge Organization & Retrieval

export interface KnowledgeItem {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly tags: readonly string[];
  readonly source?: string;
}

export interface LinkEdge {
  readonly from: string;
  readonly to: string;
  readonly type: string;
}

export function buildLinkGraph(items: readonly KnowledgeItem[], edges: readonly LinkEdge[]): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const item of items) graph.set(item.id, []);
  for (const edge of edges) {
    const list = graph.get(edge.from);
    if (list) list.push(edge.to);
  }
  return graph;
}

export function deriveIndexSpec(fields: readonly string[]): { readonly indexed: string[]; readonly excluded: string[] } {
  const excluded = new Set(['password', 'secret', 'token', 'ssn']);
  const indexed: string[] = [];
  const excludedOut: string[] = [];
  for (const field of fields) {
    if (excluded.has(field.toLowerCase())) excludedOut.push(field);
    else indexed.push(field);
  }
  return { indexed, excluded: excludedOut };
}

export function buildTopicMap(items: readonly KnowledgeItem[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const item of items) {
    for (const tag of item.tags) {
      const list = map.get(tag) ?? [];
      list.push(item.id);
      map.set(tag, list);
    }
  }
  return map;
}

export function scoreRelevance(query: string, item: KnowledgeItem): number {
  const q = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
  const text = `${item.title} ${item.content} ${item.tags.join(' ')}`.toLowerCase();
  let score = 0;
  for (const term of q) {
    if (text.includes(term)) score += 1;
  }
  return q.length > 0 ? score / q.length : 0;
}

export function rankKnowledge(items: readonly KnowledgeItem[], query: string): KnowledgeItem[] {
  return [...items].sort((a, b) => scoreRelevance(query, b) - scoreRelevance(query, a));
}

export function checkRetrievalReadiness(item: KnowledgeItem): { readonly ready: boolean; readonly missing: string[] } {
  const missing: string[] = [];
  if (item.title.trim().length === 0) missing.push('title');
  if (item.content.trim().length === 0) missing.push('content');
  if (item.tags.length === 0) missing.push('tags');
  return { ready: missing.length === 0, missing };
}

// Unit 05: Data Quality & Provenance

export interface QualityRule {
  readonly id: string;
  readonly field: string;
  readonly type: 'required' | 'range' | 'pattern' | 'enum';
  readonly params?: Record<string, unknown>;
}

export interface QualityFinding {
  readonly ruleId: string;
  readonly field: string;
  readonly passed: boolean;
  readonly message: string;
}

export function evaluateQualityRules(record: Record<string, unknown>, rules: readonly QualityRule[]): { score: number; findings: QualityFinding[] } {
  const findings: QualityFinding[] = [];
  let passed = 0;
  for (const rule of rules) {
    const value = record[rule.field];
    let ok = true;
    let message = 'ok';
    if (rule.type === 'required') {
      ok = value !== null && value !== undefined && value !== '';
      if (!ok) message = 'required field missing';
    } else if (rule.type === 'range') {
      const min = Number(rule.params?.min ?? -Infinity);
      const max = Number(rule.params?.max ?? Infinity);
      const num = Number(value);
      ok = !Number.isNaN(num) && num >= min && num <= max;
      if (!ok) message = 'out of range';
    } else if (rule.type === 'enum') {
      const allowed = (rule.params?.values as unknown[]) ?? [];
      ok = allowed.includes(value);
      if (!ok) message = 'not in allowed set';
    } else if (rule.type === 'pattern') {
      const pattern = new RegExp(String(rule.params?.regex ?? '.*'));
      ok = typeof value === 'string' && pattern.test(value);
      if (!ok) message = 'pattern mismatch';
    }
    if (ok) passed += 1;
    findings.push({ ruleId: rule.id, field: rule.field, passed: ok, message });
  }
  const score = rules.length > 0 ? passed / rules.length : 1;
  return { score, findings };
}

export interface LineageNode {
  readonly id: string;
  readonly source?: string;
  readonly transform?: string;
}

export function buildLineageChain(nodes: readonly LineageNode[]): { chain: string[]; complete: boolean } {
  const chain = nodes.map((n) => n.id);
  const complete = nodes.every((n) => n.source !== undefined || n.transform !== undefined);
  return { chain, complete };
}

export function traceLineage(nodes: readonly LineageNode[], targetId: string): LineageNode[] {
  const result: LineageNode[] = [];
  const visited = new Set<string>();
  const find = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    result.push(node);
  };
  find(targetId);
  return result;
}

export interface DuplicateCandidate {
  readonly id: string;
  readonly key: string;
}

export function findDuplicates(candidates: readonly DuplicateCandidate[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const c of candidates) {
    const list = groups.get(c.key) ?? [];
    list.push(c.id);
    groups.set(c.key, list);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

export interface ReconciliationDecision {
  readonly winnerId: string;
  readonly losers: string[];
  readonly reason: string;
}

export function reconcileDuplicates(candidates: readonly DuplicateCandidate[]): ReconciliationDecision[] {
  const groups = new Map<string, string[]>();
  for (const c of candidates) {
    const list = groups.get(c.key) ?? [];
    list.push(c.id);
    groups.set(c.key, list);
  }
  const decisions: ReconciliationDecision[] = [];
  for (const [key, ids] of groups) {
    if (ids.length <= 1) continue;
    decisions.push({ winnerId: ids[0]!, losers: ids.slice(1), reason: `key ${key}` });
  }
  return decisions;
}

export interface UncertaintySummary {
  readonly score: number;
  readonly level: 'low' | 'medium' | 'high';
  readonly drivers: string[];
}

export function summarizeUncertainty(input: { readonly missingFields: number; readonly conflictingRecords: number; readonly totalRecords: number }): UncertaintySummary {
  const drivers: string[] = [];
  let score = 0;
  if (input.totalRecords > 0) {
    score += input.missingFields / input.totalRecords;
    if (input.missingFields > 0) drivers.push('missing fields');
    score += input.conflictingRecords / input.totalRecords;
    if (input.conflictingRecords > 0) drivers.push('conflicting records');
  }
  score = Math.min(1, score);
  const level = score < 0.34 ? 'low' : score < 0.67 ? 'medium' : 'high';
  return { score, level, drivers };
}

// Unit 06: Data Governance & Access Coordination

export interface OwnershipRecord {
  readonly datasetId: string;
  readonly owner: string;
  readonly steward: string;
}

export function buildOwnershipRegistry(records: readonly OwnershipRecord[]): Map<string, OwnershipRecord> {
  const map = new Map<string, OwnershipRecord>();
  for (const r of records) map.set(r.datasetId, r);
  return map;
}

export interface PolicyMapping {
  readonly datasetId: string;
  readonly policy: string;
  readonly handling: string;
}

export function mapPolicies(mappings: readonly PolicyMapping[]): Map<string, PolicyMapping[]> {
  const map = new Map<string, PolicyMapping[]>();
  for (const m of mappings) {
    const list = map.get(m.datasetId) ?? [];
    list.push(m);
    map.set(m.datasetId, list);
  }
  return map;
}

export interface AccessMetadata {
  readonly datasetId: string;
  readonly purpose: string;
  readonly role: string;
  readonly leastPrivilege: boolean;
}

export function auditAccessMetadata(entries: readonly AccessMetadata[]): { compliant: boolean; issues: string[] } {
  const issues: string[] = [];
  for (const e of entries) {
    if (!e.leastPrivilege) issues.push(`least-privilege-violation:${e.datasetId}:${e.role}`);
    if (e.purpose.trim().length === 0) issues.push(`missing-purpose:${e.datasetId}`);
  }
  return { compliant: issues.length === 0, issues };
}

export interface ComplianceEvidence {
  readonly datasetId: string;
  readonly items: string[];
}

export function assembleComplianceEvidence(evidence: readonly ComplianceEvidence[]): { complete: string[]; incomplete: string[] } {
  const complete: string[] = [];
  const incomplete: string[] = [];
  for (const e of evidence) {
    if (e.items.length > 0) complete.push(e.datasetId);
    else incomplete.push(e.datasetId);
  }
  return { complete, incomplete };
}

export interface GovernanceChange {
  readonly id: string;
  readonly datasetId: string;
  readonly change: string;
  readonly approvedBy?: string;
}

export function trackGovernanceChanges(changes: readonly GovernanceChange[]): { approved: GovernanceChange[]; pending: GovernanceChange[] } {
  const approved: GovernanceChange[] = [];
  const pending: GovernanceChange[] = [];
  for (const c of changes) {
    if (c.approvedBy && c.approvedBy.trim().length > 0) approved.push(c);
    else pending.push(c);
  }
  return { approved, pending };
}
