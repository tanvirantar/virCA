import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkPermission } from '../src/permissions.js';

describe('permission rules', () => {
  it('deny beats ask and allow', () => {
    const rules = [
      { effect: 'allow', tool: 'bash', reason: 'allow all bash' },
      { effect: 'ask', tool: 'bash', command: 'npm', reason: 'ask npm' },
      { effect: 'deny', tool: 'bash', command: 'rm -rf', reason: 'deny rm' },
    ] as any;
    const d = checkPermission(rules, { tool: 'bash', command: 'rm -rf /' });
    assert.equal(d.effect, 'deny');
  });

  it('default is ask when nothing matches', () => {
    const rules: any[] = [];
    const d = checkPermission(rules, { tool: 'frobulate', command: 'x' });
    assert.equal(d.effect, 'ask');
  });

  it('allow when matched', () => {
    const rules = [{ effect: 'allow', tool: 'read', reason: 'read ok' }] as any;
    const d = checkPermission(rules, { tool: 'read', path: 'a.txt' });
    assert.equal(d.effect, 'allow');
  });

  it('built-in deny for path traversal', () => {
    const d = checkPermission([], { tool: 'write', path: '../secret.txt' });
    assert.equal(d.effect, 'deny');
  });

  it('built-in deny for git push', () => {
    const d = checkPermission([], { tool: 'bash', command: 'git push origin main' });
    assert.equal(d.effect, 'deny');
  });
});

describe('permission input bounds', () => {
  it('fails closed to approval for oversized or malformed rule sets', () => {
    const tooMany = Array.from({ length: 257 }, () => ({ effect: 'allow', tool: '*' })) as any;
    assert.equal(checkPermission(tooMany, { tool: 'read' }).effect, 'ask');
    assert.equal(checkPermission([{ effect: 'allow', tool: 'read', command: 'x'.repeat(257) } as any], { tool: 'read' }).effect, 'ask');
    assert.equal(checkPermission([{ effect: 'allow', tool: 'read' } as any], { tool: 'read', command: 'x'.repeat(16_385) }).effect, 'ask');
  });
});

describe('permission configuration loading', () => {
  it('uses approval-required fallback for oversized or malformed policy files', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { loadPermissionRules } = await import('../src/permissions.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-permission-config-'));
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(path.join(root, '.virca', 'permissions.json'), JSON.stringify({ rules: Array.from({ length: 257 }, () => ({ effect: 'allow', tool: '*' })) }));
    assert.equal(checkPermission(loadPermissionRules(root), { tool: 'write' }).effect, 'ask');
  });
});
