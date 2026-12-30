import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runVerification } from '../src/index.js';

describe('real verification', () => {
function allowProjectBash(root: string): void {
  const dir = path.join(root, '.virca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
}

  it('passes with a passing script', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-verify-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
    const r: any = runVerification(root);
    assert.equal(r.status, 'passed');
    assert.equal(r.commands[0].exitCode, 0);
  });

  it('fails with a failing script and names the check', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-verify-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }));
    const r: any = runVerification(root);
    assert.equal(r.status, 'failed');
    assert.ok(r.failedChecks.includes('test'));
    assert.equal(r.commands[0].exitCode, 1);
  });

  it('marks missing script as unknown', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-verify-'));
    allowProjectBash(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: {} }));
    const r: any = runVerification(root);
    assert.equal(r.commands[0].status, 'unknown');
    assert.ok(r.commands[0].reason);
  });
});

describe('verification input bounds', () => {
  it('rejects invalid timeout and malformed command specs before execution', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-verify-input-'));
    assert.throws(() => runVerification(root, { timeoutMs: 0, commands: [{ name: 'noop', command: null }] }), /timeout/i);
    assert.throws(() => runVerification(root, { commands: [{ name: 'bad', command: 42 as any }] }), /specification/i);
    assert.throws(() => runVerification(root, { commands: [{ name: 'duplicate', command: null }, { name: 'duplicate', command: null }] }), /unique/i);
    assert.throws(() => runVerification(root, { commands: Array.from({ length: 65 }, (_, index) => ({ name: 'c' + index, command: null })) }), /at most 64/i);
  });

  it('rejects oversized command text and unsafe command timeouts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-verify-command-limit-'));
    assert.throws(() => runVerification(root, { commands: [{ name: 'long', command: 'x'.repeat(16_385) }] }), /specification/i);
    assert.throws(() => runVerification(root, { timeoutMs: 600_001, commands: [{ name: 'noop', command: null }] }), /timeout/i);
  });
});
