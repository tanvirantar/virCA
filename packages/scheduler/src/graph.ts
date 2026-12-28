import { VirError } from '@virca/core';

export interface GraphNode {
  id: string;
  dependsOn: string[];
}

export interface GraphValidation {
  order: readonly string[];
  ready: readonly string[];
}

export interface Graph {
  addNode(input: { id: string; dependsOn?: string[] }): void;
  validate(): GraphValidation;
  nodes(): readonly GraphNode[];
}

export function createGraph(): Graph {
  const nodes = new Map<string, string[]>();

  return {
    addNode(input) {
      const id = input.id;
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new VirError('Node id must be non-blank', { code: 'INVALID_NODE', category: 'validation', retryable: false });
      }
      if (nodes.has(id)) {
        throw new VirError(`Duplicate node id: ${id}`, { code: 'DUPLICATE_NODE', category: 'validation', retryable: false });
      }
      const deps = input.dependsOn ?? [];
      if (!Array.isArray(deps)) {
        throw new VirError('dependsOn must be an array', { code: 'INVALID_NODE', category: 'validation', retryable: false });
      }
      nodes.set(id, [...deps]);
    },
    nodes() {
      return Object.freeze([...nodes.entries()].map(([id, dependsOn]) => Object.freeze({ id, dependsOn: [...dependsOn] })));
    },
    validate() {
      // self dependency
      for (const [id, deps] of nodes) {
        if (deps.includes(id)) {
          throw new VirError(`Self dependency: ${id}`, { code: 'SELF_DEPENDENCY', category: 'validation', retryable: false });
        }
      }
      // unknown dependency
      for (const [, deps] of nodes) {
        for (const d of deps) {
          if (!nodes.has(d)) {
            throw new VirError(`Unknown dependency: ${d}`, { code: 'UNKNOWN_DEPENDENCY', category: 'validation', retryable: false });
          }
        }
      }
      // cycle detection with path
      const WHITE = 0, GRAY = 1, BLACK = 2;
      const color = new Map<string, number>();
      for (const id of nodes.keys()) color.set(id, WHITE);
      const path: string[] = [];
      let cyclePath: string[] | null = null;

      function dfs(u: string): boolean {
        color.set(u, GRAY);
        path.push(u);
        for (const v of nodes.get(u) ?? []) {
          if (color.get(v) === WHITE) {
            if (dfs(v)) return true;
          } else if (color.get(v) === GRAY) {
            // cycle found: from v to u
            const idx = path.indexOf(v);
            cyclePath = path.slice(idx).concat(v);
            return true;
          }
        }
        color.set(u, BLACK);
        path.pop();
        return false;
      }

      for (const id of nodes.keys()) {
        if (color.get(id) === WHITE) {
          if (dfs(id)) break;
        }
      }
      if (cyclePath) {
        throw new VirError(`Cycle detected: ${cyclePath!.join(' -> ')}`, { code: 'CYCLE', category: 'validation', retryable: false });
      }

      // topological order (Kahn)
      const inDegree = new Map<string, number>();
      const adj = new Map<string, string[]>();
      for (const id of nodes.keys()) {
        inDegree.set(id, 0);
        adj.set(id, []);
      }
      for (const [id, deps] of nodes) {
        inDegree.set(id, deps.length);
        for (const d of deps) {
          adj.get(d)!.push(id);
        }
      }
      const queue: string[] = [];
      for (const [id, deg] of inDegree) {
        if (deg === 0) queue.push(id);
      }
      const order: string[] = [];
      while (queue.length > 0) {
        const u = queue.shift()!;
        order.push(u);
        for (const v of adj.get(u) ?? []) {
          const nd = inDegree.get(v)! - 1;
          inDegree.set(v, nd);
          if (nd === 0) queue.push(v);
        }
      }
      const ready = [...nodes.keys()].filter((id) => (nodes.get(id) ?? []).length === 0).sort();
      return Object.freeze({ order: Object.freeze(order), ready: Object.freeze(ready) });
    },
  };
}