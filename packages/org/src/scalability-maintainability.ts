// Scalability and Maintainability Architecture (Plan 5.24)

// 1. Module cohesion
export interface ModuleCohesionInput {
  readonly moduleName: string;
  readonly responsibilities: number;
  readonly fanIn: number;
  readonly fanOut: number;
  readonly publicExports: number;
}

export interface CohesionResult {
  readonly moduleName: string;
  readonly score: number;
  readonly tooManyResponsibilities: boolean;
  readonly highCoupling: boolean;
}

export function evaluateCohesion(input: ModuleCohesionInput): CohesionResult {
  const responsibilityPenalty = Math.max(0, input.responsibilities - 3) * 0.2;
  const coupling = input.fanIn + input.fanOut;
  const couplingPenalty = coupling > 10 ? 0.3 : 0;
  const surfacePenalty = input.publicExports > 20 ? 0.2 : 0;
  const score = Math.max(0, 1 - responsibilityPenalty - couplingPenalty - surfacePenalty);
  return {
    moduleName: input.moduleName,
    score: Math.round(score * 1000) / 1000,
    tooManyResponsibilities: input.responsibilities > 5,
    highCoupling: coupling > 15,
  };
}

// 2. Dependency governance
export interface DependencyRule {
  readonly from: string;
  readonly to: string;
  readonly allowed: boolean;
}

export function checkDependencyRules(rules: readonly DependencyRule[], edges: readonly { from: string; to: string }[]): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  for (const edge of edges) {
    const rule = rules.find((r) => r.from === edge.from && r.to === edge.to);
    if (rule && !rule.allowed) violations.push(`${edge.from}->${edge.to} forbidden`);
    if (!rule) violations.push(`${edge.from}->${edge.to} undeclared`);
  }
  return { ok: violations.length === 0, violations };
}

export interface DependencyUpdateApproval {
  readonly dependency: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
}

export function createUpdateApproval(dep: string, from: string, to: string, approvedBy: string): DependencyUpdateApproval {
  return { dependency: dep, fromVersion: from, toVersion: to, approvedBy, approvedAt: new Date().toISOString() };
}

export function detectOutdated(deps: readonly { name: string; current: string; latest: string }[]): string[] {
  return deps.filter((d) => compareSemverLocal(d.latest, d.current) > 0).map((d) => d.name);
}

function compareSemverLocal(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

// 3. Resource budgets and SLO
export interface ResourceBudgetCheck {
  readonly limits: Record<string, number>;
  readonly usage: Record<string, number>;
}

export function checkResourceBudget(input: ResourceBudgetCheck): { ok: boolean; exceeded: string[] } {
  const exceeded: string[] = [];
  for (const key of Object.keys(input.limits)) {
    const limit = input.limits[key] ?? 0;
    const used = input.usage[key] ?? 0;
    if (used > limit) exceeded.push(key);
  }
  return { ok: exceeded.length === 0, exceeded };
}

export interface SLOTarget {
  readonly name: string;
  readonly target: number;
  readonly windowDays: number;
}

export function computeErrorBudget(target: SLOTarget, observations: readonly number[]): { budget: number; consumed: number; remaining: number } {
  const total = observations.length || 1;
  const failures = observations.filter((o) => o === 0).length;
  const observed = (total - failures) / total;
  const budget = 1 - target.target;
  const consumed = Math.max(0, target.target - observed);
  const remaining = Math.max(0, budget - consumed);
  return { budget, consumed, remaining };
}

// 4. Maintainability metrics
export interface MaintainabilityMetrics {
  readonly fileCount: number;
  readonly functionCount: number;
  readonly maxBranchCount: number;
  readonly publicApiCount: number;
  readonly hasTests: boolean;
}

export function gradeMaintainability(m: MaintainabilityMetrics): { grade: 'A' | 'B' | 'C' | 'D'; score: number } {
  let score = 100;
  if (m.maxBranchCount > 20) score -= 20;
  if (m.publicApiCount > 50) score -= 15;
  if (!m.hasTests) score -= 30;
  if (m.fileCount > 100) score -= 10;
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D';
  return { grade, score };
}

// 5. Change and migration
export interface MigrationPlan {
  readonly name: string;
  readonly steps: readonly string[];
  readonly compatibilityWindow: string;
  readonly rollbackStep: string;
  readonly versionRange: { readonly from: string; readonly to: string };
}

export function createMigrationPlan(name: string, steps: readonly string[], compatibilityWindow: string, rollbackStep: string, from: string, to: string): MigrationPlan {
  return { name, steps, compatibilityWindow, rollbackStep, versionRange: { from, to } };
}

export function semverInRange(version: string, from: string, to: string): boolean {
  return compareSemverLocal(version, from) >= 0 && compareSemverLocal(version, to) <= 0;
}

// 6. Technical debt
export interface DebtRecord {
  readonly id: string;
  readonly description: string;
  readonly impact: number;
  readonly effort: number;
  readonly priority: number;
}

export function prioritizeDebt(records: readonly DebtRecord[]): DebtRecord[] {
  return [...records].sort((a, b) => b.priority - a.priority || a.effort - b.effort);
}

export function debtScore(record: DebtRecord): number {
  return record.impact * 2 - record.effort;
}

// 7. Testability
export interface TestabilityCheck {
  readonly hasTests: boolean;
  readonly injectable: boolean;
  readonly deterministic: boolean;
  readonly hiddenGlobals: boolean;
}

export function assessTestability(check: TestabilityCheck): { testable: boolean; gaps: string[] } {
  const gaps: string[] = [];
  if (!check.hasTests) gaps.push('no tests');
  if (!check.injectable) gaps.push('not injectable');
  if (!check.deterministic) gaps.push('non-deterministic');
  if (check.hiddenGlobals) gaps.push('hidden globals');
  return { testable: gaps.length === 0, gaps };
}

// 8. Extension and extraction
export interface ExtractionAssessment {
  readonly moduleName: string;
  readonly couplingScore: number;
  readonly canExtract: boolean;
  readonly checklist: string[];
}

export function assessExtraction(moduleName: string, imports: readonly string[], dependencies: readonly string[]): ExtractionAssessment {
  const external = imports.filter((i) => !i.startsWith('.')).length;
  const couplingScore = external + dependencies.length;
  const canExtract = couplingScore <= 5;
  const checklist = [
    'identify public API',
    'remove internal dependencies',
    'add tests',
    'define package boundary',
  ];
  if (!canExtract) checklist.push('reduce coupling first');
  return { moduleName, couplingScore, canExtract, checklist };
}
