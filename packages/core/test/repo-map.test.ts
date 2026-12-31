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
      fs.writeFileSync(path.join(dir, `f${i}.ts`), `export function foo${i}() { return ${i}; }\n`);
    }
    const m = buildRepoMap({ root: dir, tokens: 64 });
    assert.ok(m.text.length <= 64 * 4 + 200, 'text should be within budget');
    assert.ok(m.files.length >= 1);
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
});