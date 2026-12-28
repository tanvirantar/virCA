import fs from 'node:fs';
import path from 'node:path';
import { REQUIRED_DEPARTMENTS, validateFolderMapping, detectCycles } from './architecture-manifest.js';

// Types
export type CheckStatus = 'pass' | 'fail';

export interface ValidationCheck {
  readonly id: string;
  readonly status: CheckStatus;
  readonly evidence: string[];
}

export interface ValidationReport {
  readonly timestamp: string;
  readonly checks: ValidationCheck[];
  readonly summary: { total: number; passed: number; failed: number };
}

export interface CrossPlanConflict {
  readonly id: string;
  readonly plan: string;
  readonly description: string;
  readonly status: 'resolved' | 'open';
  readonly resolution?: string;
}

export interface RequirementTrace {
  readonly plan: string;
  readonly requirement: string;
  readonly module: string;
  readonly test: string;
}

export interface EvidenceRecord {
  readonly timestamp: string;
  readonly checkId: string;
  readonly result: CheckStatus;
  readonly reference: string;
}

export interface OpenIssue {
  readonly id: string;
  readonly description: string;
  readonly priority: number;
  readonly blocker: boolean;
}

// 1. Hierarchy and folder check
export function checkHierarchyAndFolders(root: string, departments: readonly string[] = REQUIRED_DEPARTMENTS): ValidationCheck {
  const evidence: string[] = [];
  let ok = true;
  const deptDir = path.join(root, 'CEO', 'COO', 'Department');
  if (!fs.existsSync(deptDir)) {
    return { id: 'hierarchy-folders', status: 'fail', evidence: ['missing CEO/COO/Department'] };
  }
  const folders = fs.readdirSync(deptDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const fm = validateFolderMapping(folders);
  if (!fm.valid) {
    ok = false;
    evidence.push(...fm.errors);
  } else {
    evidence.push('department folders present');
  }
  // CEO/COO office structure
  if (!fs.existsSync(path.join(root, 'CEO', 'COO'))) {
    ok = false;
    evidence.push('missing CEO/COO office');
  } else {
    evidence.push('CEO/COO office present');
  }
  for (const dept of departments) {
    const base = path.join(deptDir, dept);
    if (!fs.existsSync(base)) {
      ok = false;
      evidence.push(`missing department: ${dept}`);
      continue;
    }
    // units
    const unitsDir = path.join(base, 'DH', 'Units');
    if (!fs.existsSync(unitsDir)) {
      ok = false;
      evidence.push(`missing units dir: ${dept}`);
      continue;
    }
    for (let i = 1; i <= 6; i += 1) {
      const unitName = `Unit-${String(i).padStart(2, '0')}`;
      const unitDir = path.join(unitsDir, unitName);
      if (!fs.existsSync(unitDir)) {
        ok = false;
        evidence.push(`missing ${dept}/${unitName}`);
        continue;
      }
      const unitTs = path.join(unitDir, 'unit.ts');
      const ulTs = path.join(unitDir, 'UL', 'ul.ts');
      if (!fs.existsSync(unitTs)) evidence.push(`missing unit.ts: ${dept}/${unitName}`);
      if (!fs.existsSync(ulTs)) evidence.push(`missing ul.ts: ${dept}/${unitName}`);
      // worker files
      const workerDirs = findWorkerDirs(unitDir);
      const hasWorkerFile = workerDirs.some((wd) => fs.readdirSync(wd).length > 0);
      if (!hasWorkerFile) {
        ok = false;
        evidence.push(`no worker files: ${dept}/${unitName}`);
      }
    }
    // department entry
    if (!fs.existsSync(path.join(base, 'department.ts'))) {
      ok = false;
      evidence.push(`missing department.ts: ${dept}`);
    }
  }
  return { id: 'hierarchy-folders', status: ok ? 'pass' : 'fail', evidence };
}

function findWorkerDirs(dir: string): string[] {
  const result: string[] = [];
  function walk(current: string): void {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(current, e.name);
      if (e.isDirectory()) {
        if (e.name === 'Worker') result.push(full);
        walk(full);
      }
    }
  }
  walk(dir);
  return result;
}

// 2. Ownership matrix check
export interface OwnershipEntry {
  readonly department: string;
  readonly owner: string;
  readonly charterPath?: string;
}

export function checkOwnershipMatrix(entries: readonly OwnershipEntry[]): ValidationCheck {
  const evidence: string[] = [];
  let ok = true;
  const owners = new Map<string, string[]>();
  for (const e of entries) {
    if (!owners.has(e.owner)) owners.set(e.owner, []);
    owners.get(e.owner)!.push(e.department);
    if (e.charterPath && !fs.existsSync(e.charterPath)) {
      ok = false;
      evidence.push(`missing charter: ${e.department}`);
    }
  }
  for (const [owner, depts] of owners.entries()) {
    if (depts.length > 1) {
      ok = false;
      evidence.push(`overlapping ownership: ${owner} -> ${depts.join(',')}`);
    }
  }
  if (entries.length === 0) {
    ok = false;
    evidence.push('empty ownership matrix');
  }
  if (ok) evidence.push('ownership matrix valid');
  return { id: 'ownership-matrix', status: ok ? 'pass' : 'fail', evidence };
}

// Helper to build ownership entries from repo
export function buildOwnershipMatrixFromRepo(root: string, departments: readonly string[] = REQUIRED_DEPARTMENTS): OwnershipEntry[] {
  return departments.map((d) => ({
    department: d,
    owner: `${d} DH`,
    charterPath: path.join(root, 'CEO', 'COO', 'Department', d, 'department.ts'),
  }));
}

// 3. Dependency review
export function checkDependencyReview(root: string): ValidationCheck {
  const evidence: string[] = [];
  let ok = true;
  const packagesDir = path.join(root, 'packages');
  if (!fs.existsSync(packagesDir)) {
    return { id: 'dependency-review', status: 'fail', evidence: ['missing packages dir'] };
  }
  const localPackages = fs.readdirSync(packagesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  function readPkg(name: string): { dependencies?: Record<string, string> } {
    try {
      return JSON.parse(fs.readFileSync(path.join(packagesDir, name, 'package.json'), 'utf8'));
    } catch {
      return {};
    }
  }
  const edges: { from: string; to: string }[] = [];
  for (const pkgName of localPackages) {
    const pkg = readPkg(pkgName);
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      const depName = dep.replace('@virca/', '');
      if (localPackages.includes(depName)) edges.push({ from: pkgName, to: depName });
    }
  }
  const cycles = detectCycles(edges);
  if (cycles.length > 0) {
    ok = false;
    evidence.push(`cycles: ${JSON.stringify(cycles)}`);
  } else {
    evidence.push('no dependency cycles');
  }
  // org should not depend on departments
  const orgPkg = readPkg('org');
  const orgDeps = Object.keys(orgPkg.dependencies ?? {});
  for (const d of orgDeps) {
    if (d.endsWith('-department')) {
      ok = false;
      evidence.push(`org depends on ${d}`);
    }
  }
  if (ok) evidence.push('dependency review passed');
  return { id: 'dependency-review', status: ok ? 'pass' : 'fail', evidence };
}

// 4. Cross-plan conflict register
export function checkCrossPlanConflicts(conflicts: readonly CrossPlanConflict[]): ValidationCheck {
  const evidence: string[] = [];
  const unresolved = conflicts.filter((c) => c.status === 'open');
  if (unresolved.length > 0) {
    for (const c of unresolved) evidence.push(`unresolved: ${c.id} - ${c.description}`);
    return { id: 'cross-plan-conflicts', status: 'fail', evidence };
  }
  evidence.push('all conflicts resolved');
  return { id: 'cross-plan-conflicts', status: 'pass', evidence };
}

// 5. Requirements traceability
export function checkRequirementsTraceability(traces: readonly RequirementTrace[], root: string): ValidationCheck {
  const evidence: string[] = [];
  let ok = true;
  for (const t of traces) {
    const moduleExists = fs.existsSync(path.join(root, t.module));
    const testExists = fs.existsSync(path.join(root, t.test));
    if (!moduleExists) {
      ok = false;
      evidence.push(`missing module: ${t.module} (${t.plan})`);
    }
    if (!testExists) {
      ok = false;
      evidence.push(`missing test: ${t.test} (${t.plan})`);
    }
  }
  if (ok) evidence.push(`all ${traces.length} traces covered`);
  return { id: 'requirements-traceability', status: ok ? 'pass' : 'fail', evidence };
}

// Runner
export function runArchitectureValidation(
  root: string,
  options?: {
    departments?: readonly string[];
    ownershipEntries?: readonly OwnershipEntry[];
    conflicts?: readonly CrossPlanConflict[];
    traces?: readonly RequirementTrace[];
  },
): ValidationReport {
  const departments = options?.departments ?? REQUIRED_DEPARTMENTS;
  const ownershipEntries = options?.ownershipEntries ?? buildOwnershipMatrixFromRepo(root, departments);
  const conflicts = options?.conflicts ?? [];
  const traces = options?.traces ?? [];
  const checks: ValidationCheck[] = [
    checkHierarchyAndFolders(root, departments),
    checkOwnershipMatrix(ownershipEntries),
    checkDependencyReview(root),
    checkCrossPlanConflicts(conflicts),
    checkRequirementsTraceability(traces, root),
  ];
  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.length - passed;
  return {
    timestamp: new Date().toISOString(),
    checks,
    summary: { total: checks.length, passed, failed },
  };
}

// Evidence log builder
export class EvidenceLog {
  private readonly records: EvidenceRecord[] = [];
  append(checkId: string, result: CheckStatus, reference: string, clock?: () => string): void {
    this.records.push({ timestamp: clock ? clock() : new Date().toISOString(), checkId, result, reference });
  }
  list(): EvidenceRecord[] {
    return [...this.records];
  }
}

export function buildEvidenceLog(records: readonly EvidenceRecord[]): EvidenceRecord[] {
  return [...records];
}

// Final open issues summary
export function summarizeOpenIssues(checks: readonly ValidationCheck[], issues: readonly OpenIssue[]): OpenIssue[] {
  const failingIssues: OpenIssue[] = checks
    .filter((c) => c.status === 'fail')
    .map((c, idx) => ({ id: c.id, description: `check failed: ${c.id}`, priority: 100 - idx, blocker: true }));
  const combined = [...failingIssues, ...issues];
  return combined.sort((a, b) => b.priority - a.priority || Number(b.blocker) - Number(a.blocker));
}
