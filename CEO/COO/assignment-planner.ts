import { VirError, generateId } from '@virca/core';
import { currentCorrelation } from '@virca/audit';
import type { OrgRegistry } from '@virca/org';
import type { CapabilityCatalog } from '@virca/org';
import type { Plan, PlanPackage } from './coo.js';
import { selectDepartmentForCapability } from './department-selector.js';
import { validateWorkPackages, classifyTask } from './operational-analyzer.js';
import { validateDependencyGraph } from './dependency-manager.js';

export function createPlanner(options: { org: OrgRegistry; catalog: CapabilityCatalog; clock?: () => number }): {
  plan(input: {
    objective: string;
    constraints?: readonly string[];
    acceptanceCriteria?: readonly string[];
    workPackages: Array<{ key: string; capability: string; objective: string; dependsOn?: string[] }>;
  }): Plan;
} {
  const org = options.org;
  const catalog = options.catalog;
  const clock = options.clock ?? (() => Date.now());

  return {
    plan(input) {
      validateWorkPackages(input);
      classifyTask(input.workPackages);

      const workPackages = input.workPackages;
      const keys = new Set<string>();
      for (const wp of workPackages) {
        if (typeof wp.key !== 'string' || wp.key.trim().length === 0) {
          throw new VirError('Work package key must be non-blank', { code: 'INVALID_KEY', category: 'validation', retryable: false });
        }
        if (keys.has(wp.key)) {
          throw new VirError(`Duplicate work package key: ${wp.key}`, { code: 'DUPLICATE_KEY', category: 'validation', retryable: false });
        }
        keys.add(wp.key);
      }

      const mapped: PlanPackage[] = [];
      for (const wp of workPackages) {
        const selected = selectDepartmentForCapability(org, catalog, wp.capability);
        mapped.push({
          key: wp.key,
          departmentId: selected.deptNode.id,
          departmentName: selected.deptNode.name,
          capability: selected.capRec.capability,
          objective: wp.objective,
          dependsOn: Object.freeze([...(wp.dependsOn ?? [])]),
        });
      }

      validateDependencyGraph(mapped, workPackages);

      const plan: Plan = {
        id: generateId('res'),
        objective: input.objective,
        createdAt: new Date(clock()).toISOString(),
        packages: Object.freeze(mapped.map((p) => Object.freeze({ ...p, dependsOn: [...p.dependsOn] }))),
      };
      return Object.freeze(plan) as Plan;
    },
  };
}

export function buildCOOAssignment(pkg: PlanPackage, clock: () => number): {
  id: string;
  requestId: string;
  taskId: string;
  departmentId: string;
  objective: string;
  deliverables: string[];
  constraints: string[];
  metadata: Record<string, unknown>;
} {
  return {
    id: generateId('asn'),
    requestId: generateId('req'),
    taskId: generateId('task'),
    departmentId: pkg.departmentId,
    objective: pkg.objective,
    deliverables: [pkg.key],
    constraints: [],
    metadata: {
      contractVersion: '1.0.0',
      createdAt: new Date(clock()).toISOString(),
      correlationId: currentCorrelation() ?? generateId('cor'),
    },
  };
}
