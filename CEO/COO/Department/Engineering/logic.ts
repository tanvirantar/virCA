export interface ScopeCheck {
  readonly allowed: readonly string[];
  readonly requested: readonly string[];
}

export function assertWithinScope(check: ScopeCheck): void {
  const allowed = new Set(check.allowed);
  for (const item of check.requested) {
    if (!allowed.has(item)) {
      throw new Error(`scope expansion denied: ${item}`);
    }
  }
}

export function assertNotSelfCertified(actor: string, approver: string): void {
  if (actor === approver) {
    throw new Error('self-certification denied');
  }
}

export function requireEvidence(evidence: readonly string[]): void {
  if (evidence.length === 0) {
    throw new Error('evidence required');
  }
}

export function decomposeSystem(components: readonly string[]): { components: string[]; boundaries: string[] } {
  const unique = [...new Set(components.map((c) => c.trim()).filter((c) => c.length > 0))];
  if (unique.length === 0) {
    throw new Error('no components');
  }
  return {
    components: unique,
    boundaries: unique.map((c) => `${c}:internal`),
  };
}

export interface InterfaceContract {
  readonly name: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly preconditions: readonly string[];
  readonly postconditions: readonly string[];
}

export function checkInterfaceContract(contract: InterfaceContract): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (contract.name.trim().length === 0) issues.push('missing name');
  if (contract.inputs.length === 0) issues.push('missing inputs');
  if (contract.outputs.length === 0) issues.push('missing outputs');
  return { valid: issues.length === 0, issues };
}

export interface DesignDecision {
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly status: 'proposed' | 'accepted' | 'rejected';
}

export function recordDesignDecision(decision: DesignDecision): DesignDecision {
  if (decision.id.trim().length === 0 || decision.title.trim().length === 0) {
    throw new Error('invalid design decision');
  }
  if (decision.rationale.trim().length === 0) {
    throw new Error('rationale required');
  }
  return decision;
}

export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
}

export function checkDependencyBoundary(edges: readonly DependencyEdge[]): { valid: boolean; cycles: string[] } {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const cycles: string[] = [];
  const visited = new Set<string>();
  const stack = new Set<string>();
  function dfs(node: string, path: string[]): void {
    if (stack.has(node)) {
      cycles.push([...path, node].join(' -> '));
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    for (const next of adjacency.get(node) ?? []) {
      dfs(next, [...path, node]);
    }
    stack.delete(node);
  }
  for (const node of adjacency.keys()) {
    dfs(node, []);
  }
  return { valid: cycles.length === 0, cycles };
}

export function implementationGuidance(design: string): { steps: string[] } {
  if (design.trim().length === 0) {
    throw new Error('design required');
  }
  return {
    steps: ['inspect contracts', 'implement bounded change', 'add unit checks', 'record evidence'],
  };
}

export function breakdownFeature(feature: string): { tasks: string[] } {
  if (feature.trim().length === 0) {
    throw new Error('feature required');
  }
  return {
    tasks: ['intake', 'analysis', 'implementation', 'verification'],
  };
}

export function scaffoldDomainLogic(domain: string): { entities: string[] } {
  if (domain.trim().length === 0) {
    throw new Error('domain required');
  }
  return {
    entities: [`${domain}Entity`, `${domain}Repository`],
  };
}

export function runApplicationWorkflow(steps: readonly string[]): { completed: string[]; failed: string[] } {
  const completed: string[] = [];
  const failed: string[] = [];
  for (const step of steps) {
    if (step.trim().length === 0) {
      failed.push(step);
    } else {
      completed.push(step);
    }
  }
  return { completed, failed };
}

export function checkIntegration(integrations: readonly string[]): { passed: string[]; failures: string[] } {
  const passed: string[] = [];
  const failures: string[] = [];
  for (const item of integrations) {
    if (item.trim().length === 0) {
      failures.push(item);
    } else {
      passed.push(item);
    }
  }
  return { passed, failures };
}

export interface MaintenanceTriageInput {
  readonly item: string;
  readonly severity: 'low' | 'medium' | 'high';
}

export function triageMaintenance(input: MaintenanceTriageInput): { priority: number; action: string } {
  if (input.item.trim().length === 0) {
    throw new Error('item required');
  }
  const priority = input.severity === 'high' ? 1 : input.severity === 'medium' ? 2 : 3;
  return { priority, action: `triage:${input.item}` };
}

export function planRefactor(steps: readonly string[]): { plan: string[] } {
  const clean = steps.map((s) => s.trim()).filter((s) => s.length > 0);
  if (clean.length === 0) {
    throw new Error('steps required');
  }
  return { plan: clean };
}

export function checkCompatibility(before: readonly string[], after: readonly string[]): { compatible: boolean; missing: string[] } {
  const afterSet = new Set(after);
  const missing = before.filter((item) => !afterSet.has(item));
  return { compatible: missing.length === 0, missing };
}

export function assessTechnicalDebt(items: readonly string[]): { count: number; items: string[] } {
  const clean = items.map((i) => i.trim()).filter((i) => i.length > 0);
  return { count: clean.length, items: clean };
}

export function guardChangeSafety(changes: readonly string[], allowedPaths: readonly string[]): { safe: boolean; blocked: string[] } {
  const allowed = new Set(allowedPaths);
  const blocked = changes.filter((change) => !allowed.has(change));
  return { safe: blocked.length === 0, blocked };
}

export interface DefectReproductionInput {
  readonly steps: readonly string[];
  readonly expected: string;
  readonly actual: string;
}

export function reproduceDefect(input: DefectReproductionInput): { reproduced: boolean; notes: string } {
  if (input.steps.length === 0) {
    throw new Error('steps required');
  }
  const reproduced = input.expected !== input.actual;
  return { reproduced, notes: reproduced ? 'mismatch observed' : 'no mismatch' };
}

export function localizeFault(evidence: readonly string[]): { candidates: string[] } {
  const clean = evidence.map((e) => e.trim()).filter((e) => e.length > 0);
  if (clean.length === 0) {
    throw new Error('evidence required');
  }
  return { candidates: clean.map((e) => `suspect:${e}`) };
}

export function analyzeRootCause(symptoms: readonly string[]): { cause: string } {
  if (symptoms.length === 0) {
    throw new Error('symptoms required');
  }
  return { cause: symptoms.join('; ') };
}

export function applyMinimalFix(diff: readonly string[]): { applied: boolean; lines: number } {
  const clean = diff.map((d) => d.trim()).filter((d) => d.length > 0);
  if (clean.length === 0) {
    throw new Error('diff required');
  }
  return { applied: true, lines: clean.length };
}

export function runRegressionChecks(checks: readonly string[]): { passed: string[]; failed: string[] } {
  const passed: string[] = [];
  const failed: string[] = [];
  for (const check of checks) {
    if (check.trim().length === 0) {
      failed.push(check);
    } else {
      passed.push(check);
    }
  }
  return { passed, failed };
}

export interface ProblemSpec {
  readonly name: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
}

export function formalizeProblem(spec: ProblemSpec): { formal: string } {
  if (spec.name.trim().length === 0) {
    throw new Error('name required');
  }
  if (spec.inputs.length === 0 || spec.outputs.length === 0) {
    throw new Error('inputs and outputs required');
  }
  return { formal: `${spec.name}(${spec.inputs.join(',')}) -> ${spec.outputs.join(',')}` };
}

export function designAlgorithm(steps: readonly string[]): { algorithm: string[] } {
  const clean = steps.map((s) => s.trim()).filter((s) => s.length > 0);
  if (clean.length === 0) {
    throw new Error('steps required');
  }
  return { algorithm: clean };
}

export function analyzeComplexity(time: string, space: string): { time: string; space: string } {
  if (time.trim().length === 0 || space.trim().length === 0) {
    throw new Error('complexity required');
  }
  return { time, space };
}

export function checkNumericalEdge(values: readonly number[]): { safe: boolean; issues: string[] } {
  const issues: string[] = [];
  for (const value of values) {
    if (!Number.isFinite(value)) {
      issues.push('non-finite value');
    }
  }
  return { safe: issues.length === 0, issues };
}

export function optimizeAlgorithm(baseline: number, optimized: number): { improvement: number } {
  if (baseline <= 0) {
    throw new Error('baseline required');
  }
  return { improvement: baseline - optimized };
}

export function designConvention(rule: string): { convention: string } {
  if (rule.trim().length === 0) {
    throw new Error('rule required');
  }
  return { convention: rule.trim() };
}

export interface PeerReviewFinding {
  readonly file: string;
  readonly note: string;
}

export function peerReview(findings: readonly PeerReviewFinding[]): { findings: PeerReviewFinding[]; independentQa: false } {
  return { findings: [...findings], independentQa: false };
}

export function assessMaintainability(metrics: { readonly complexity: number; readonly coverage: number }): { score: number } {
  if (metrics.complexity < 0 || metrics.coverage < 0 || metrics.coverage > 100) {
    throw new Error('invalid metrics');
  }
  return { score: Math.max(0, 100 - metrics.complexity + metrics.coverage) };
}

export function documentEngineering(topic: string, content: string): { doc: string } {
  if (topic.trim().length === 0 || content.trim().length === 0) {
    throw new Error('topic and content required');
  }
  return { doc: `# ${topic}\n${content}` };
}

export function stewardStandards(standards: readonly string[]): { count: number; standards: string[] } {
  const clean = standards.map((s) => s.trim()).filter((s) => s.length > 0);
  return { count: clean.length, standards: clean };
}
