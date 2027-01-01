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

  it('keeps user-authored anchored command patterns case-insensitive', () => {
    const rules = [{ effect: 'allow', tool: 'bash', command: '^node .*\\\\.js
    const d = checkPermission([], { tool: 'write', path: '../secret.txt' });
    assert.equal(d.effect, 'deny');
  });

  it('built-in deny for git push', () => {
    const d = checkPermission([], { tool: 'bash', command: 'git push origin main' });
    assert.equal(d.effect, 'deny');
  });
});, reason: 'custom pattern' }] as any;
    const decision = checkPermission(rules, { tool: 'bash', command: 'node ./scripts/SAFE.JS' });
    assert.equal(decision.effect, 'allow');
  });

  it('uses exact case-sensitive matching only for generated Always allow rules', () => {
    const rules = [{ effect: 'allow', tool: 'bash', command: '^node ./scripts/safe\\\\.js
    const d = checkPermission([], { tool: 'write', path: '../secret.txt' });
    assert.equal(d.effect, 'deny');
  });

  it('built-in deny for git push', () => {
    const d = checkPermission([], { tool: 'bash', command: 'git push origin main' });
    assert.equal(d.effect, 'deny');
  });
});, commandMatchMode: 'exact' }] as any;
    assert.equal(checkPermission(rules, { tool: 'bash', command: 'node ./scripts/safe.js' }).effect, 'allow');
    assert.equal(checkPermission(rules, { tool: 'bash', command: 'node ./scripts/SAFE.js' }).effect, 'ask');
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