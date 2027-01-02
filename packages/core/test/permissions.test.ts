import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPermission, serializeMcpCommandScope } from '../src/permissions.js';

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
    const d = checkPermission([], { tool: 'frobulate', command: 'x' });
    assert.equal(d.effect, 'ask');
  });

  it('allow when matched', () => {
    const d = checkPermission([{ effect: 'allow', tool: 'read', reason: 'read ok' }] as any, { tool: 'read', path: 'a.txt' });
    assert.equal(d.effect, 'allow');
  });

  it('keeps user-authored anchored command patterns case-insensitive', () => {
    const rules = [{ effect: 'allow', tool: 'bash', command: '^node .*\\.js$', reason: 'custom pattern' }] as any;
    const decision = checkPermission(rules, { tool: 'bash', command: 'node ./scripts/SAFE.JS' });
    assert.equal(decision.effect, 'allow');
  });

  it('uses exact case-sensitive matching only for generated Always allow rules', () => {
    const rules = [{ effect: 'allow', tool: 'bash', command: '^node ./scripts/safe\\.js$', commandMatchMode: 'exact' }] as any;
    assert.equal(checkPermission(rules, { tool: 'bash', command: 'node ./scripts/safe.js' }).effect, 'allow');
    assert.equal(checkPermission(rules, { tool: 'bash', command: 'node ./scripts/SAFE.js' }).effect, 'ask');
  });

  it('keeps MCP executable and argv boundaries distinct in saved approval scopes', () => {
    const first = serializeMcpCommandScope('node', ['--label', 'foo bar']);
    const second = serializeMcpCommandScope('node', ['--label foo', 'bar']);
    assert.notEqual(first, second);
    assert.deepEqual(JSON.parse(first), ['node', ['--label', 'foo bar']]);
    assert.deepEqual(JSON.parse(second), ['node', ['--label foo', 'bar']]);
  });

  it('uses the same collision-free MCP scope in every startup gate', () => {
    let root = path.dirname(fileURLToPath(import.meta.url));
    while (!fs.existsSync(path.join(root, 'package.json')) || path.basename(root) !== 'core') root = path.dirname(root);
    const sources = ['agent-loop.ts', 'permissions.ts'].map((name) => fs.readFileSync(path.join(root, 'src', name), 'utf8'));
    sources.push(fs.readFileSync(path.resolve(root, '..', 'cli', 'src', 'main.ts'), 'utf8'));
    sources.push(fs.readFileSync(path.resolve(root, '..', 'cli', 'src', 'web.ts'), 'utf8'));
    const scopes = sources.join('\n').match(/tool: 'mcp_server_start',[\s\S]{0,220}/g) ?? [];
    assert.equal(scopes.length, 3);
    for (const scope of scopes) {
      assert.match(scope, /serializeMcpCommandScope\(/);
      assert.doesNotMatch(scope, /\.join\(/);
    }
  });

  it('built-in deny for path traversal', () => {
    assert.equal(checkPermission([], { tool: 'write', path: '../secret.txt' }).effect, 'deny');
  });

  it('built-in deny for git push', () => {
    assert.equal(checkPermission([], { tool: 'bash', command: 'git push origin main' }).effect, 'deny');
  });
});
