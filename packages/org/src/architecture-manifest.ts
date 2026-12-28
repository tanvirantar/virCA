export const ARCHITECTURE_MANIFEST = {
  plan: '5.16',
  title: 'Technical Architecture',
  baseline: 'Modular Monolith first',
  logicalModules: [
    'CEO',
    'COO',
    'Hierarchy/Assignment',
    'Models',
    'Engineering',
    'Research',
    'Data',
    'Integration',
    'Creative',
    'Quality',
    'Security',
    'Infrastructure',
    'Experience',
    'Worker Execution',
    'Shared Core',
  ],
  constraints: {
    organization_is_not_package: true,
    microservices_default: false,
    folder_layout_mandatory: true,
    worker_folder_contains_direct_worker_files_only: true,
    shared_core_is_not_department: true,
  },
} as const;

export const LOGICAL_MODULES = [...ARCHITECTURE_MANIFEST.logicalModules];

// Allowed dependency edges between logical modules (from -> to)
export const ALLOWED_EDGES: Record<string, string[]> = {
  'Shared Core': [],
  'Hierarchy/Assignment': ['Shared Core'],
  CEO: ['Hierarchy/Assignment', 'Shared Core'],
  COO: ['CEO', 'Hierarchy/Assignment', 'Shared Core'],
  Models: ['Shared Core'],
  Engineering: ['Shared Core', 'Models'],
  Research: ['Shared Core', 'Models'],
  Data: ['Shared Core'],
  Integration: ['Shared Core'],
  Creative: ['Shared Core', 'Models'],
  Quality: ['Shared Core'],
  Security: ['Shared Core'],
  Infrastructure: ['Shared Core', 'Hierarchy/Assignment'],
  Experience: ['Shared Core', 'CEO', 'COO'],
  'Worker Execution': ['Shared Core', 'Hierarchy/Assignment'],
};

export const FORBIDDEN_EDGES: [string, string][] = [
  ['Shared Core', 'CEO'],
  ['Shared Core', 'COO'],
  ['Shared Core', 'Models'],
  ['Shared Core', 'Engineering'],
  ['Shared Core', 'Research'],
  ['Shared Core', 'Data'],
  ['Shared Core', 'Integration'],
  ['Shared Core', 'Creative'],
  ['Shared Core', 'Quality'],
  ['Shared Core', 'Security'],
  ['Shared Core', 'Infrastructure'],
  ['Shared Core', 'Experience'],
  ['Shared Core', 'Worker Execution'],
];

export const REQUIRED_DEPARTMENTS = [
  'Models',
  'Engineering',
  'Research',
  'Data',
  'Integration',
  'Creative',
  'Quality',
  'Security',
  'Infrastructure',
  'Experience',
] as const;

export interface EdgeValidationResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function validateDependencyEdge(from: string, to: string): EdgeValidationResult {
  if (FORBIDDEN_EDGES.some(([f, t]) => f === from && t === to)) {
    return { allowed: false, reason: `forbidden edge ${from} -> ${to}` };
  }
  const allowed = ALLOWED_EDGES[from]?.includes(to) ?? false;
  if (!allowed) return { allowed: false, reason: `edge not allowed ${from} -> ${to}` };
  return { allowed: true };
}

export interface ArchitectureGraphValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function detectCycles(edges: readonly { from: string; to: string }[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e.to);
  }
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const stack = new Set<string>();
  const path: string[] = [];

  function dfs(node: string): void {
    if (stack.has(node)) {
      const idx = path.indexOf(node);
      cycles.push(path.slice(idx));
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    path.push(node);
    for (const next of adj.get(node) ?? []) dfs(next);
    path.pop();
    stack.delete(node);
  }

  for (const node of adj.keys()) dfs(node);
  return cycles;
}

export function validateDependencyGraph(edges: readonly { from: string; to: string }[]): ArchitectureGraphValidationResult {
  const errors: string[] = [];
  for (const e of edges) {
    const res = validateDependencyEdge(e.from, e.to);
    if (!res.allowed) errors.push(res.reason ?? `invalid edge ${e.from} -> ${e.to}`);
  }
  const cycles = detectCycles(edges);
  for (const c of cycles) errors.push(`cycle: ${c.join(' -> ')}`);
  return { valid: errors.length === 0, errors };
}

export function validateLayerDirection(edges: readonly { from: string; to: string }[]): ArchitectureGraphValidationResult {
  // higher-level modules should not be depended on by lower-level; reuse graph validation
  return validateDependencyGraph(edges);
}

export interface FolderMappingResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateFolderMapping(folders: readonly string[]): FolderMappingResult {
  const errors: string[] = [];
  for (const dept of REQUIRED_DEPARTMENTS) {
    if (!folders.includes(dept)) errors.push(`missing department folder: ${dept}`);
  }
  return { valid: errors.length === 0, errors };
}

export interface ChecklistItem {
  readonly id: string;
  readonly passed: boolean;
}

export interface ChecklistResult {
  readonly passed: boolean;
  readonly failures: string[];
}

export function evaluateAcceptanceChecklist(items: readonly ChecklistItem[]): ChecklistResult {
  const failures = items.filter((i) => !i.passed).map((i) => i.id);
  return { passed: failures.length === 0, failures };
}
