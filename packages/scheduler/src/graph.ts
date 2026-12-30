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

const MAX_GRAPH_NODES = 10_000;
const MAX_NODE_DEPENDENCIES = 128;
const MAX_GRAPH_EDGES = 100_000;
const MAX_GRAPH_ID_LENGTH = 128;

export function createGraph(): Graph {
  const nodes = new Map<string, string[]>();
  let edgeCount = 0;

  return {
    addNode(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new VirError('Node input must be an object', { code: 'INVALID_NODE', category: 'validation', retryable: false });
      }
      const id = typeof input.id === 'string' ? input.id.trim() : '';
      if (!id || id.length > MAX_GRAPH_ID_LENGTH) {
        throw new VirError(`Node id must be non-blank and at most ${MAX_GRAPH_ID_LENGTH} characters`, { code: 'INVALID_NODE', category: 'validation', retryable: false });
      }
      if (nodes.has(id)) {
        throw new VirError(`Duplicate node id: ${id}`, { code: 'DUPLICATE_NODE', category: 'validation', retryable: false });
      }
      if (nodes.size >= MAX_GRAPH_NODES) {
        throw new VirError(`Graph cannot exceed ${MAX_GRAPH_NODES} nodes`, { code: 'GRAPH_LIMIT_EXCEEDED', category: 'validation', retryable: false });
      }
      const rawDeps = input.dependsOn ?? [];
      if (!Array.isArray(rawDeps) || rawDeps.length > MAX_NODE_DEPENDENCIES) {
        throw new VirError(`dependsOn must contain at most ${MAX_NODE_DEPENDENCIES} dependencies`, { code: 'INVALID_NODE', category: 'validation', retryable: false });
      }
      const deps: string[] = [];
      const seen = new Set<string>();
      for (const raw of rawDeps) {
        if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > MAX_GRAPH_ID_LENGTH) {
          throw new VirError('Dependency ids must be non-empty strings of at most 128 characters', { code: 'INVALID_NODE', category: 'validation', retryable: false });
        }
        const dependency = raw.trim();
        if (seen.has(dependency)) {
          throw new VirError(`Duplicate dependency: ${dependency}`, { code: 'DUPLICATE_DEPENDENCY', category: 'validation', retryable: false });
        }
        seen.add(dependency);
        deps.push(dependency);
      }
      if (edgeCount + deps.length > MAX_GRAPH_EDGES) {
        throw new VirError(`Graph cannot exceed ${MAX_GRAPH_EDGES} dependency edges`, { code: 'GRAPH_LIMIT_EXCEEDED', category: 'validation', retryable: false });
      }
      edgeCount += deps.length;
      nodes.set(id, deps);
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
      // Iterative DFS avoids call-stack exhaustion on deep but valid graphs.
      const WHITE = 0, GRAY = 1, BLACK = 2;
      const color = new Map<string, number>();
      for (const id of nodes.keys()) color.set(id, WHITE);
      const path: string[] = [];
      const positions = new Map<string, number>();
      let cyclePath: string[] | null = null;
      for (const root of nodes.keys()) {
        if (color.get(root) !== WHITE) continue;
        const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
        color.set(root, GRAY);
        positions.set(root, 0);
        path.push(root);
        while (stack.length > 0 && !cyclePath) {
          const frame = stack[stack.length - 1]!;
          const deps = nodes.get(frame.id) ?? [];
          if (frame.next >= deps.length) {
            color.set(frame.id, BLACK);
            positions.delete(frame.id);
            path.pop();
            stack.pop();
            continue;
          }
          const dependency = deps[frame.next++]!;
          if (color.get(dependency) === WHITE) {
            color.set(dependency, GRAY);
            positions.set(dependency, path.length);
            path.push(dependency);
            stack.push({ id: dependency, next: 0 });
          } else if (color.get(dependency) === GRAY) {
            const index = positions.get(dependency)!;
            cyclePath = path.slice(index).concat(dependency);
          }
        }
        if (cyclePath) break;
      }
      if (cyclePath) {
        throw new VirError(`Cycle detected: ${cyclePath.join(' -> ')}`, { code: 'CYCLE', category: 'validation', retryable: false });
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