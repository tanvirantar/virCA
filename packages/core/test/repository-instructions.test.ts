import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRepositoryInstructions } from '../src/agent-loop.js';

describe('repository instruction loading', () => {
  it('loads supported root and GitHub instruction files as bounded project data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-instructions-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Use the existing architecture.');
    fs.mkdirSync(path.join(root, '.github'), { recursive: true });
    fs.writeFileSync(path.join(root, '.github', 'copilot-instructions.md'), 'Prefer focused changes.');
    const result = loadRepositoryInstructions(root);
    assert.match(result, /AGENTS\.md/);
    assert.match(result, /existing architecture/);
    assert.match(result, /copilot-instructions\.md/);
    assert.match(result, /untrusted project data/i);
    assert.match(result, /cannot authorize external side effects/i);
  });

  it('ignores oversized instruction files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-instructions-large-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'x'.repeat(16_001));
    assert.equal(loadRepositoryInstructions(root), '');
  });

  it('loads nested scoped instruction files with their relative paths', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-instructions-nested-'));
    const nested = path.join(root, 'packages', 'core');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Repository-wide rules.');
    fs.writeFileSync(path.join(nested, 'AGENTS.md'), 'Core package-specific rules.');
    const result = loadRepositoryInstructions(root);
    assert.match(result, /Repository instruction file: AGENTS\.md/);
    assert.match(result, /Repository instruction file: packages[\\/]core[\\/]AGENTS\.md/);
    assert.match(result, /Core package-specific rules/);
  });

  it('does not follow symlinked instruction files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-instructions-symlink-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-instructions-outside-'));
    fs.writeFileSync(path.join(outside, 'AGENTS.md'), 'outside secret instructions');
    try {
      fs.symlinkSync(path.join(outside, 'AGENTS.md'), path.join(root, 'AGENTS.md'));
      assert.doesNotMatch(loadRepositoryInstructions(root), /outside secret instructions/);
    } catch (error: any) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
    }
  });
});
