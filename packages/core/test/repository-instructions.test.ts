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
});
