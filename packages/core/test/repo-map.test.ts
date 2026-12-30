import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRepoMap } from '../src/repo-map.js';

describe('repo map', () => {
  it('respects token budget', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-'));
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(path.join(dir, `f${i}.ts`), `export function foo${i}() { return ${i}; }\\n`);
    }
    const m = buildRepoMap({ root: dir, tokens: 64 });
    assert.ok(m.text.length <= 64 * 4 + 200, 'text should be within budget');
    assert.ok(m.files.length >= 1);
  });

  it('rejects invalid budgets and bounds repository file selection', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-limits-'));
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;');
    assert.throws(() => buildRepoMap({ root: dir, tokens: Number.POSITIVE_INFINITY }), /tokens must be an integer/i);
    assert.throws(() => buildRepoMap({ root: dir, maxFiles: 501 }), /maxFiles must be an integer/i);
  });

  it('does not follow symlinked .virca cache directories', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-cache-link-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-cache-outside-'));
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;');
    try {
      fs.symlinkSync(outside, path.join(dir, '.virca'), 'dir');
      const map = buildRepoMap({ root: dir });
      assert.ok(map.files.some((file) => file.path === 'a.ts'));
      assert.equal(fs.readdirSync(outside).length, 0);
    } catch (error: any) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
    }
  });

  it('skips node_modules and binary', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap2-'));
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'export const x = 1;');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;');
    const m = buildRepoMap({ root: dir, tokens: 1024 });
    assert.ok(!m.files.some((f) => f.path.includes('node_modules')));
    assert.ok(m.files.some((f) => f.path === 'a.ts'));
  });

  it('skips symlinked source files that point outside the repository', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-safe-source-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rmap-safe-outside-'));
    fs.writeFileSync(path.join(root, 'safe.ts'), 'export const safe = true;');
    fs.writeFileSync(path.join(outside, 'secret.ts'), 'export const secret = true;');
    try {
      fs.symlinkSync(path.join(outside, 'secret.ts'), path.join(root, 'linked.ts'));
      const map = buildRepoMap({ root, tokens: 128 });
      assert.ok(map.files.some((file) => file.path === 'safe.ts'));
      assert.ok(map.files.every((file) => file.path !== 'linked.ts'));
    } catch (error: any) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
    }
  });
});
