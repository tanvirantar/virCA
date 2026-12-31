import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runShellCommand } from './safe-shell.js';
import { startJob } from './jobs.js';
import { savePermissionRules } from './permissions.js';

test('shell commands honor ask permissions even when command is not classified risky', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-permission-'));
  const previousRoot = process.env.VIRCA_ROOT;
  try {
    savePermissionRules(root, [{ effect: 'ask', tool: 'bash', reason: 'approval required by test' }]);
    process.env.VIRCA_ROOT = root;
    assert.throws(
      () => runShellCommand({ command: 'printf safe', cwd: root }),
      (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'APPROVAL_REQUIRED'),
    );
  } finally {
    if (previousRoot === undefined) delete process.env.VIRCA_ROOT;
    else process.env.VIRCA_ROOT = previousRoot;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('background jobs honor ask permissions before spawning', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-job-permission-'));
  try {
    savePermissionRules(root, [{ effect: 'ask', tool: 'bash', reason: 'approval required by test' }]);
    assert.throws(() => startJob(root, 'printf safe'), /approval required for risky command/);
    assert.equal(fs.existsSync(path.join(root, '.virCA')), false);
    assert.equal(fs.existsSync(path.join(root, '.virca', 'permissions.json')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
