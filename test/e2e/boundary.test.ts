import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      walk(full, out);
    } else if (e.isFile() && (e.name.endsWith('.ts') || e.name.endsWith('.js'))) {
      out.push(full);
    }
  }
  return out;
}

describe('boundary', () => {
  it('departments and runtime never import the web UI', () => {
    const root = path.resolve(process.cwd());
    const files = walk(path.join(root, 'packages'));
    const bad: string[] = [];
    for (const f of files) {
      const rel = path.relative(root, f);
      const isDeptOrRuntime = rel.includes('/experience-department/') || rel.includes('/runtime/') || rel.includes('-department/');
      if (!isDeptOrRuntime) continue;
      const txt = fs.readFileSync(f, 'utf8');
      if (/from\s+['"][^'"]*web(\.js|\.ts)?['"]/.test(txt) || /import\s*\(\s*['"][^'"]*web/.test(txt)) {
        bad.push(rel);
      }
    }
    assert.deepEqual(bad, []);
  });
});
