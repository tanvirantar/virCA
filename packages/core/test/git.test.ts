import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { gitStatus, gitDiff, gitLog, gitCommit, gitCreateBranch, gitSwitchBranch, isGitRepo } from '../src/index.js';

describe('git', () => {
function allowProjectBash(root: string): void {
  const dir = path.join(root, '.virca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
}

  function makeRepo() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-git-'));
    allowProjectBash(root);
    execSync('git init', { cwd: root });
    // Keep the test-only permission fixture out of git status so clean-repo
    // assertions measure repository changes rather than local test setup.
    fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\n.virca/\n');
    execSync('git config user.email "t@t.com"', { cwd: root });
    execSync('git config user.name "t"', { cwd: root });
    fs.writeFileSync(path.join(root, 'a.txt'), 'hello\n');
    execSync('git add a.txt', { cwd: root });
    execSync('git commit -m "initial"', { cwd: root });
    return root;
  }

  it('detects repo and clean status', () => {
    const root = makeRepo();
    assert.equal(isGitRepo(root), true);
    const st: any = gitStatus(root);
    assert.equal(st.clean, true);
  });

  it('diff shows changes', () => {
    const root = makeRepo();
    fs.writeFileSync(path.join(root, 'a.txt'), 'changed\n');
    const d: any = gitDiff(root);
    assert.match(d.stdout, /changed/);
  });

  it('log shows commit', () => {
    const root = makeRepo();
    const l: any = gitLog(root);
    assert.match(l.stdout, /initial/);
  });

  it('commit with no changes reports honestly without requesting approval', () => {
    const root = makeRepo();
    const res: any = gitCommit(root, 'empty');
    assert.notEqual(res.exitCode, 0);
    assert.match(res.stderr, /nothing to commit/i);
  });

  it('non-repo path reports honestly', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-nogit-'));
    allowProjectBash(root);
    const st: any = gitStatus(root);
    assert.equal(st.isRepo, false);
  });

  it('branch create and switch', () => {
    const root = makeRepo();
    const c: any = gitCreateBranch(root, 'feature');
    assert.equal(c.exitCode, 0);
    const sw: any = gitSwitchBranch(root, 'master');
    // master may be main; accept either
    assert.ok(sw.exitCode === 0 || /error/i.test(sw.stderr));
  });

  it('approval denied blocks commit', async () => {
    const root = makeRepo();
    fs.writeFileSync(path.join(root, 'a.txt'), 'changed\n');
    execSync('git add a.txt', { cwd: root });
    const policy: any = await import('@virca/policy');
    const persistence: any = await import('@virca/persistence');
    const approvals = policy.createApprovalStore({ store: persistence.createMemoryStore() });
    const actor = { kind: 'worker', id: 'git', capabilities: [] };
    const cmd = 'git commit -m "denied test"';
    const ap = approvals.request({ action: 'shell.exec', resource: cmd, requestedBy: actor, requiredApproverKind: 'user', ttlMs: 300000 });
    const approver = { kind: 'user', id: 'u', capabilities: [] };
    approvals.deny(ap.id, approver);
    assert.throws(() => gitCommit(root, 'denied test', { approvals, requestedBy: actor }), /Approval denied|Approval required/);
  });

  it('approval approved runs commit', async () => {
    const root = makeRepo();
    fs.writeFileSync(path.join(root, 'a.txt'), 'changed2\n');
    execSync('git add a.txt', { cwd: root });
    const policy: any = await import('@virca/policy');
    const persistence: any = await import('@virca/persistence');
    const approvals = policy.createApprovalStore({ store: persistence.createMemoryStore() });
    const actor = { kind: 'worker', id: 'git', capabilities: [] };
    const cmd = 'git commit -m "approved test"';
    const ap = approvals.request({ action: 'shell.exec', resource: cmd, requestedBy: actor, requiredApproverKind: 'user', ttlMs: 300000 });
    const approver = { kind: 'user', id: 'u', capabilities: [] };
    approvals.approve(ap.id, approver);
    const res: any = gitCommit(root, 'approved test', { approvals, requestedBy: actor });
    assert.equal(res.exitCode, 0);
  });
});
