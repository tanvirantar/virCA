import { VirError } from '@virca/core';
import { createGraph } from '@virca/scheduler';
import type { PlanPackage } from './coo.js';

export function validateDependencyGraph(mapped: PlanPackage[], workPackages: Array<{ key: string; dependsOn?: string[] }>): void {
  const graph = createGraph();
  for (const pkg of mapped) {
    const deps = workPackages.find((w) => w.key === pkg.key)?.dependsOn ?? [];
    graph.addNode({ id: pkg.key, dependsOn: [...deps] });
  }
  try {
    graph.validate();
  } catch (err) {
    if (err instanceof VirError) throw err;
    throw new VirError('Graph validation failed', { code: 'GRAPH_ERROR', category: 'validation', retryable: false, cause: err });
  }
}

export function createExecutionGraph(plan: { packages: readonly { key: string; dependsOn: readonly string[] }[] }): ReturnType<typeof createGraph> {
  const graph = createGraph();
  for (const pkg of plan.packages) {
    graph.addNode({ id: pkg.key, dependsOn: [...pkg.dependsOn] });
  }
  return graph;
}