import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runShellCommand } from '../src/index.js';

class MockApprovals {
  items: any[] = [];
  request(input: any) {
    const a = { id: `appr-${this.items.length + 1}`, ...input, status: 'pending' };
    this.items.push(a);
    return a;
  }
  get(id: string) {
    return this.items.find((x) => x.id === id);
  }
  list() {
    return [...this.items];
  }
  consume(id: string) {
    const a = this.get(id);
    if (a) a.status = 'consumed';
    return a;
  }
}

describe('safe shell command execution', () => {
  it('safe command runs in project root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-'));
    const permissionsDir = path.join(root, '.virca');
    fs.mkdirSync(permissionsDir, { recursive: true });
    fs.writeFileSync(path.join(permissionsDir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
    const result = runShellCommand({
      command: 'node -e "process.stdout.write(process.cwd())"',
      cwd: root,
      root,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.cwd, path.resolve(root));
    assert.ok(result.output.includes(path.resolve(root)));
  });

  it('rejects working directories outside the project root, including symlinks', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-root-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-outside-'));
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(path.join(root, '.virca', 'permissions.json'), JSON.stringify({
      rules: [{ effect: 'allow', tool: 'bash' }],
    }));
    assert.throws(
      () => runShellCommand({ command: 'pwd', cwd: outside, root }),
      /working directory must remain inside the project root/i,
    );
    const link = path.join(root, 'outside-link');
    fs.symlinkSync(outside, link, 'dir');
    assert.throws(
      () => runShellCommand({ command: 'pwd', cwd: link, root }),
      /working directory must remain inside the project root/i,
    );
  });

  it('denied approval blocks risky command', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-'));
    const file = path.join(root, 'a.txt');
    fs.writeFileSync(file, 'x', 'utf8');
    const command = `chmod 600 ${file}`;
    const approvals = new MockApprovals();
    approvals.items.push({
      id: 'denied-1',
      action: 'shell.exec',
      resource: command,
      requestedBy: { id: 'shell' },
      status: 'denied',
    });
    assert.throws(
      () => runShellCommand({ command, cwd: root, approvals, requestedBy: { kind: 'system', id: 'shell', capabilities: [] } }),
      /approval denied/i,
    );
  });

  it('approved risky command runs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-shell-'));
    const file = path.join(root, 'a.txt');
    fs.writeFileSync(file, 'x', 'utf8');
    const command = `chmod 600 ${file}`;
    const approvals = new MockApprovals();
    approvals.items.push({
      id: 'approved-1',
      action: 'shell.exec',
      resource: command,
      requestedBy: { id: 'shell' },
      status: 'approved',
    });
    const result = runShellCommand({ command, cwd: root, approvals, requestedBy: { kind: 'system', id: 'shell', capabilities: [] } });
    assert.equal(result.exitCode, 0);
    assert.equal(result.risky, true);
  });
});
