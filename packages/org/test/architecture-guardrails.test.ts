import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  validateFolderMapping,
  evaluateAcceptanceChecklist,
  detectCycles,
  validateDependencyEdge,
} from '../src/index.js';

const root = process.cwd();
const packagesDir = path.join(root, 'packages');

function readPkg(name: string): { dependencies?: Record<string, string> } {
  return JSON.parse(fs.readFileSync(path.join(packagesDir, name, 'package.json'), 'utf8'));
}

const localPackages = fs.readdirSync(packagesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

const departmentPackages = [
  'creative-department',
  'data-department',
  'engineering-department',
  'experience-department',
  'infrastructure-department',
  'integration-department',
  'models-department',
  'quality-department',
  'research-department',
  'security-department',
];

describe('@virca/org architecture guardrails', () => {
  it('core has no dependencies', () => {
    const pkg = readPkg('core');
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  });

  it('org has no department dependencies', () => {
    const pkg = readPkg('org');
    const deps = Object.keys(pkg.dependencies ?? {});
    for (const d of deps) assert.ok(!d.endsWith('-department'), `org depends on ${d}`);
  });

  it('departments do not depend on other departments except allowed', () => {
    for (const depPkg of departmentPackages) {
      const pkg = readPkg(depPkg);
      const deps = Object.keys(pkg.dependencies ?? {});
      for (const d of deps) {
        if (!d.endsWith('-department')) continue;
        if (depPkg === 'department' && d === '@virca/models-department') continue;
        assert.fail(`${depPkg} depends on ${d}`);
      }
    }
  });

  it('package dependency graph has no cycles', () => {
    const edges: { from: string; to: string }[] = [];
    for (const pkgName of localPackages) {
      const pkg = readPkg(pkgName);
      for (const dep of Object.keys(pkg.dependencies ?? {})) {
        const depName = dep.replace('@virca/', '');
        if (localPackages.includes(depName)) edges.push({ from: pkgName, to: depName });
      }
    }
    const cycles = detectCycles(edges);
    assert.equal(cycles.length, 0, `cycles: ${JSON.stringify(cycles)}`);
  });

  it('folder mapping valid', () => {
    const deptDir = path.join(root, 'CEO', 'COO', 'Department');
    const folders = fs.readdirSync(deptDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const result = validateFolderMapping(folders);
    assert.equal(result.valid, true, result.errors.join('; '));
  });

  it('acceptance checklist evaluation', () => {
    const result = evaluateAcceptanceChecklist([{ id: 'a', passed: true }, { id: 'b', passed: false }]);
    assert.equal(result.passed, false);
    assert.deepEqual(result.failures, ['b']);
  });

  it('validates dependency edge', () => {
    assert.equal(validateDependencyEdge('Shared Core', 'CEO').allowed, false);
    assert.equal(validateDependencyEdge('CEO', 'Shared Core').allowed, true);
  });
});
