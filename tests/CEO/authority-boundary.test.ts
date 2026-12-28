import { test } from 'node:test';
import assert from 'node:assert';
import * as ceo from '../../CEO/index.js';

test('Authority Boundary skeleton imports successfully', () => {
  assert.ok(ceo, 'Module should be loaded');
});

// --- folded from test/CEO/dependency.test.ts ---
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

describe('CEO Module Dependency Graph', () => {
  it('should not have circular dependencies among CEO modules', () => {
    const ceoDir = path.resolve('CEO');
    const files = fs.readdirSync(ceoDir).filter((f) => f.endsWith('.ts'));
    const adjacencyList: Record<string, string[]> = {};

    // Build the adjacency list by parsing import statements
    for (const file of files) {
      const content = fs.readFileSync(path.join(ceoDir, file), 'utf8');
      const imports: string[] = [];
      // Simple regex for local imports within the CEO directory
      const importRegex = /import\s+.*?\s+from\s+['"]\.\/(.*?)\.js['"]/g;
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        if (match[1]) {
          imports.push(`${match[1]}.ts`);
        }
      }
      adjacencyList[file] = imports;
    }

    // Cycle detection using DFS
    const visited = new Set<string>();
    const stack = new Set<string>();

    function hasCycle(node: string, path: string[] = []): string[] | null {
      if (stack.has(node)) {
        return [...path, node];
      }
      if (visited.has(node)) {
        return null;
      }

      visited.add(node);
      stack.add(node);

      const neighbors = adjacencyList[node] || [];
      for (const neighbor of neighbors) {
        const cycle = hasCycle(neighbor, [...path, node]);
        if (cycle) return cycle;
      }

      stack.delete(node);
      return null;
    }

    for (const file of files) {
      const cycle = hasCycle(file);
      if (cycle) {
        assert.fail(`Circular dependency detected: ${cycle.join(' -> ')}`);
      }
    }

    assert.ok(true, 'No circular dependencies detected');
  });
});
