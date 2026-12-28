export interface QualityRule {
  readonly id: string;
  readonly statement: string;
  readonly testable: boolean;
}

export interface QualityRuleValidation {
  readonly valid: boolean;
  readonly contradictions: string[];
  readonly untestable: string[];
}

export function validateQualityRules(rules: readonly QualityRule[]): QualityRuleValidation {
  const contradictions: string[] = [];
  const untestable: string[] = [];
  const statements = rules.map((r) => r.statement.toLowerCase());
  for (let i = 0; i < statements.length; i += 1) {
    for (let j = i + 1; j < statements.length; j += 1) {
      if (statements[i]!.includes('must') && statements[j]!.includes('must not') && statements[i]!.replace('must', '').trim() === statements[j]!.replace('must not', '').trim()) {
        contradictions.push(`${rules[i]!.id} vs ${rules[j]!.id}`);
      }
    }
  }
  for (const r of rules) {
    if (!r.testable) untestable.push(r.id);
  }
  return { valid: contradictions.length === 0 && untestable.length === 0, contradictions, untestable };
}

export interface AcceptanceCriterion {
  readonly id: string;
  readonly text: string;
  readonly owner?: string;
  readonly evidence?: string;
}

export interface NormalizedCriterion {
  readonly id: string;
  readonly text: string;
  readonly owner: string;
  readonly evidence: string;
}

export function normalizeAcceptanceCriteria(criteria: readonly AcceptanceCriterion[]): NormalizedCriterion[] {
  return criteria.map((c) => ({
    id: c.id,
    text: c.text.trim(),
    owner: c.owner?.trim() ?? 'unassigned',
    evidence: c.evidence?.trim() ?? 'none',
  }));
}

export interface AmbiguityGap {
  readonly criterionId: string;
  readonly issue: string;
}

export function detectAcceptanceGaps(criteria: readonly NormalizedCriterion[]): AmbiguityGap[] {
  const gaps: AmbiguityGap[] = [];
  for (const c of criteria) {
    if (c.text.length === 0) gaps.push({ criterionId: c.id, issue: 'empty text' });
    if (c.owner === 'unassigned') gaps.push({ criterionId: c.id, issue: 'missing owner' });
    if (c.evidence === 'none') gaps.push({ criterionId: c.id, issue: 'missing evidence' });
    if (/\b(maybe|possibly|might)\b/i.test(c.text)) gaps.push({ criterionId: c.id, issue: 'ambiguous wording' });
  }
  return gaps;
}

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface AssuranceDepth {
  readonly risk: RiskLevel;
  readonly testDepth: 'smoke' | 'standard' | 'deep' | 'exhaustive';
  readonly reviewRequired: boolean;
}

export function classifyRiskAndAssurance(risk: RiskLevel): AssuranceDepth {
  const depth: Record<RiskLevel, AssuranceDepth['testDepth']> = {
    low: 'smoke',
    medium: 'standard',
    high: 'deep',
    critical: 'exhaustive',
  };
  return { risk, testDepth: depth[risk], reviewRequired: risk === 'high' || risk === 'critical' };
}

export interface QualityMetric {
  readonly name: string;
  readonly value: number;
  readonly limit: number;
  readonly withinLimit: boolean;
  readonly caveat?: string;
}

export function computeQualityMetric(name: string, value: number, limit: number, caveat?: string): QualityMetric {
  return caveat !== undefined
    ? { name, value, limit, withinLimit: value <= limit, caveat }
    : { name, value, limit, withinLimit: value <= limit };
}

export interface ProcessComplianceResult {
  readonly compliant: boolean;
  readonly findings: string[];
}

export function checkProcessCompliance(input: { readonly hasEvidence: boolean; readonly hasReview: boolean; readonly hasOwner: boolean; readonly documented: boolean }): ProcessComplianceResult {
  const findings: string[] = [];
  if (!input.hasEvidence) findings.push('missing evidence');
  if (!input.hasReview) findings.push('missing review');
  if (!input.hasOwner) findings.push('missing owner');
  if (!input.documented) findings.push('not documented');
  return { compliant: findings.length === 0, findings };
}

// Unit 02: Test Architecture & Design

export type TestLayer = 'unit' | 'integration' | 'e2e' | 'contract' | 'nonfunctional';

export function selectTestLayers(input: { readonly hasUnitLogic: boolean; readonly hasIntegrations: boolean; readonly hasUI: boolean; readonly hasContracts: boolean; readonly hasNfr: boolean }): TestLayer[] {
  const layers: TestLayer[] = [];
  if (input.hasUnitLogic) layers.push('unit');
  if (input.hasIntegrations) layers.push('integration');
  if (input.hasUI) layers.push('e2e');
  if (input.hasContracts) layers.push('contract');
  if (input.hasNfr) layers.push('nonfunctional');
  return layers;
}

export interface TestCaseSpec {
  readonly id: string;
  readonly title: string;
  readonly preconditions: string[];
  readonly steps: string[];
  readonly expectedResults: string[];
}

export function buildTestCaseSpec(input: { readonly id: string; readonly title: string; readonly preconditions?: readonly string[]; readonly steps: readonly string[]; readonly expectedResults: readonly string[] }): TestCaseSpec {
  if (input.id.trim().length === 0) throw new Error('id required');
  return { id: input.id, title: input.title, preconditions: [...(input.preconditions ?? [])], steps: [...input.steps], expectedResults: [...input.expectedResults] };
}

export interface TestFixture {
  readonly name: string;
  readonly data: Record<string, unknown>;
  readonly maskedFields: string[];
}

export function generateTestFixture(name: string, data: Record<string, unknown>, sensitiveFields: readonly string[]): TestFixture {
  const masked = { ...data };
  const maskedFields: string[] = [];
  for (const field of sensitiveFields) {
    if (field in masked) {
      masked[field] = '***';
      maskedFields.push(field);
    }
  }
  return { name, data: masked, maskedFields };
}

export interface ContractTestResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function checkContractTest(input: { readonly request: Record<string, unknown>; readonly response: Record<string, unknown>; readonly requestSchema: readonly string[]; readonly responseSchema: readonly string[] }): ContractTestResult {
  const errors: string[] = [];
  for (const field of input.requestSchema) {
    if (!(field in input.request)) errors.push(`missing request field: ${field}`);
  }
  for (const field of input.responseSchema) {
    if (!(field in input.response)) errors.push(`missing response field: ${field}`);
  }
  return { valid: errors.length === 0, errors };
}

export interface NonFunctionalTestPlan {
  readonly performanceThresholdMs: number;
  readonly securityChecks: string[];
  readonly accessibilityLevel: 'A' | 'AA' | 'AAA';
}

export function buildNonFunctionalTestPlan(input: { readonly performanceThresholdMs: number; readonly securityChecks: readonly string[]; readonly accessibilityLevel: NonFunctionalTestPlan['accessibilityLevel'] }): NonFunctionalTestPlan {
  return { performanceThresholdMs: Math.max(0, input.performanceThresholdMs), securityChecks: [...input.securityChecks], accessibilityLevel: input.accessibilityLevel };
}

// Unit 03: Verification & Execution

export interface EnvironmentReadiness {
  readonly items: { readonly name: string; readonly ready: boolean }[];
  readonly score: number;
  readonly ready: boolean;
}

export function buildEnvironmentReadiness(items: readonly { readonly name: string; readonly ready: boolean }[]): EnvironmentReadiness {
  const readyCount = items.filter((i) => i.ready).length;
  const score = items.length > 0 ? readyCount / items.length : 1;
  return { items: items.map((i) => ({ ...i })), score, ready: items.every((i) => i.ready) };
}

export interface TestRunPlan {
  readonly suite: string;
  readonly tests: string[];
  readonly parallel: boolean;
  readonly retries: number;
}

export function buildTestRunPlan(suite: string, tests: readonly string[], parallel: boolean, retries: number): TestRunPlan {
  return { suite, tests: [...tests], parallel, retries: Math.max(0, retries) };
}

export interface ExploratorySession {
  readonly charter: string;
  readonly durationMinutes: number;
  readonly findings: string[];
}

export function buildExploratorySession(charter: string, durationMinutes: number, findings: readonly string[]): ExploratorySession {
  return { charter, durationMinutes: Math.max(0, durationMinutes), findings: [...findings] };
}

export function summarizeExploratoryFindings(sessions: readonly ExploratorySession[]): { totalFindings: number; sessions: number } {
  return { totalFindings: sessions.reduce((s, x) => s + x.findings.length, 0), sessions: sessions.length };
}

export interface RegressionSelection {
  readonly changedFiles: string[];
  readonly selectedTests: string[];
}

export function selectRegressionTests(changedFiles: readonly string[], testMap: Record<string, string[]>): RegressionSelection {
  const selected = new Set<string>();
  for (const file of changedFiles) {
    for (const t of testMap[file] ?? []) selected.add(t);
  }
  return { changedFiles: [...changedFiles], selectedTests: [...selected] };
}

export interface EvidenceRecord {
  readonly id: string;
  readonly hash: string;
  readonly reproducible: boolean;
  readonly verified: boolean;
}

export function buildEvidenceRecord(id: string, content: string, reproducible: boolean): EvidenceRecord {
  // simple hash
  let hash = 0;
  for (let i = 0; i < content.length; i += 1) hash = (hash * 31 + content.charCodeAt(i)) >>> 0;
  return { id, hash: hash.toString(16), reproducible, verified: reproducible };
}

export function checkReproducibility(records: readonly EvidenceRecord[]): { reproducible: boolean; count: number } {
  return { reproducible: records.every((r) => r.reproducible), count: records.length };
}

// Unit 04: Defect, Risk & Improvement

export interface DefectRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly duplicateOf?: string;
}

export function normalizeDefect(input: { readonly id: string; readonly title: string; readonly description: string }): DefectRecord {
  return { id: input.id, title: input.title.trim(), description: input.description.trim() };
}

export function dedupeDefects(defects: readonly DefectRecord[]): DefectRecord[] {
  const seen = new Map<string, string>();
  return defects.map((d) => {
    const key = `${d.title.toLowerCase()}|${d.description.toLowerCase()}`;
    if (seen.has(key)) {
      const dup = seen.get(key)!;
      return { ...d, duplicateOf: dup };
    }
    seen.set(key, d.id);
    return d;
  });
}

export interface SeverityImpact {
  readonly defectId: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly impactScore: number;
}

export function scoreSeverityImpact(defectId: string, severity: SeverityImpact['severity'], affectedUsers: number): SeverityImpact {
  const base: Record<SeverityImpact['severity'], number> = { low: 1, medium: 3, high: 7, critical: 10 };
  return { defectId, severity, impactScore: base[severity] * Math.max(1, affectedUsers) };
}

export interface TriageDecision {
  readonly defectId: string;
  readonly owner: string;
  readonly priority: number;
  readonly route: string;
}

export function triageDefect(defectId: string, severity: SeverityImpact['severity'], owner: string, route: string): TriageDecision {
  const priorityMap: Record<SeverityImpact['severity'], number> = { critical: 1, high: 2, medium: 3, low: 4 };
  return { defectId, owner, priority: priorityMap[severity], route };
}

export function sortTriage(decisions: readonly TriageDecision[]): TriageDecision[] {
  return [...decisions].sort((a, b) => a.priority - b.priority);
}

export interface RootCauseEvidence {
  readonly defectId: string;
  readonly evidence: string[];
  readonly complete: boolean;
}

export function checkRootCauseEvidence(defectId: string, evidence: readonly string[]): RootCauseEvidence {
  return { defectId, evidence: [...evidence], complete: evidence.length > 0 };
}

export interface QualityImprovementPlan {
  readonly actions: string[];
  readonly owner: string;
  readonly dueDate: string;
}

export function buildQualityImprovementPlan(actions: readonly string[], owner: string, dueDate: string): QualityImprovementPlan {
  return { actions: [...actions], owner, dueDate };
}

// Unit 05: Release Readiness & Reporting

export interface QualityGateCriterion {
  readonly name: string;
  readonly required: boolean;
  readonly passed: boolean;
}

export interface QualityGateResult {
  readonly passed: boolean;
  readonly failedRequired: string[];
  readonly score: number;
}

export function evaluateQualityGate(criteria: readonly QualityGateCriterion[]): QualityGateResult {
  const failedRequired = criteria.filter((c) => c.required && !c.passed).map((c) => c.name);
  const passedCount = criteria.filter((c) => c.passed).length;
  const score = criteria.length > 0 ? passedCount / criteria.length : 1;
  return { passed: failedRequired.length === 0, failedRequired, score };
}

export interface TraceabilityMatrix {
  readonly requirements: string[];
  readonly tests: string[];
  readonly covered: string[];
  readonly gaps: string[];
}

export function buildTraceabilityMatrix(requirements: readonly string[], mapping: Record<string, string[]>): TraceabilityMatrix {
  const covered: string[] = [];
  const gaps: string[] = [];
  for (const req of requirements) {
    if ((mapping[req] ?? []).length > 0) covered.push(req);
    else gaps.push(req);
  }
  const tests = Object.values(mapping).flat();
  return { requirements: [...requirements], tests: [...new Set(tests)], covered, gaps };
}

export interface ResidualRiskReport {
  readonly openRisks: string[];
  readonly totalRiskScore: number;
  readonly acceptable: boolean;
}

export function buildResidualRiskReport(risks: readonly { readonly id: string; readonly score: number }[], threshold: number): ResidualRiskReport {
  const openRisks = risks.map((r) => r.id);
  const totalRiskScore = risks.reduce((s, r) => s + r.score, 0);
  return { openRisks, totalRiskScore, acceptable: totalRiskScore <= threshold };
}

export interface QualityDashboard {
  readonly metrics: { readonly name: string; readonly value: number }[];
  readonly status: 'green' | 'yellow' | 'red';
}

export function buildQualityDashboard(metrics: readonly { readonly name: string; readonly value: number }[], redThreshold: number): QualityDashboard {
  const worst = metrics.reduce((m, x) => Math.max(m, x.value), 0);
  const status: QualityDashboard['status'] = worst >= redThreshold ? 'red' : worst >= redThreshold * 0.7 ? 'yellow' : 'green';
  return { metrics: metrics.map((m) => ({ ...m })), status };
}

export interface QualityRecordClosure {
  readonly records: string[];
  readonly allClosed: boolean;
  readonly missing: string[];
}

export function checkQualityRecordClosure(required: readonly string[], closed: readonly string[]): QualityRecordClosure {
  const missing = required.filter((r) => !closed.includes(r));
  return { records: [...closed], allClosed: missing.length === 0, missing };
}

// Unit 06: Audit & Continuous Assurance

export interface AuditScope {
  readonly scope: string;
  readonly sampleSize: number;
  readonly population: number;
}

export function defineAuditScope(scope: string, population: number, sampleRate: number): AuditScope {
  const sampleSize = Math.max(1, Math.ceil(population * sampleRate));
  return { scope, sampleSize, population };
}

export function selectAuditSample(population: readonly string[], sampleSize: number): string[] {
  return [...population].slice(0, Math.min(sampleSize, population.length));
}

export interface AuditFinding {
  readonly id: string;
  readonly severity: 'minor' | 'major' | 'critical';
  readonly passed: boolean;
}

export interface AuditResult {
  readonly findings: AuditFinding[];
  readonly passed: boolean;
  readonly criticalCount: number;
}

export function evaluateAuditFindings(findings: readonly AuditFinding[]): AuditResult {
  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const passed = findings.every((f) => f.passed) && criticalCount === 0;
  return { findings: findings.map((f) => ({ ...f })), passed, criticalCount };
}

export interface CorrectiveAction {
  readonly id: string;
  readonly owner: string;
  readonly dueDate: string;
  readonly closed: boolean;
}

export function trackCorrectiveAction(id: string, owner: string, dueDate: string, closed: boolean): CorrectiveAction {
  return { id, owner, dueDate, closed };
}

export function checkCorrectiveActions(actions: readonly CorrectiveAction[]): { allClosed: boolean; overdue: string[] } {
  const today = new Date().toISOString().slice(0, 10);
  const overdue = actions.filter((a) => !a.closed && a.dueDate < today).map((a) => a.id);
  return { allClosed: actions.every((a) => a.closed), overdue };
}

export interface LessonCluster {
  readonly theme: string;
  readonly count: number;
}

export function clusterLessons(lessons: readonly string[]): LessonCluster[] {
  const counts = new Map<string, number>();
  for (const l of lessons) {
    const theme = l.split(' ')[0] ?? 'general';
    counts.set(theme, (counts.get(theme) ?? 0) + 1);
  }
  return [...counts.entries()].map(([theme, count]) => ({ theme, count }));
}

export interface AssuranceProgramReview {
  readonly coverage: number;
  readonly auditCadence: number;
  readonly independence: boolean;
  readonly score: number;
}

export function reviewAssuranceProgram(coverage: number, auditCadence: number, independence: boolean): AssuranceProgramReview {
  const score = (coverage + auditCadence) / 2 + (independence ? 10 : 0);
  return { coverage, auditCadence, independence, score };
}
