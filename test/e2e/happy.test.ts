import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const BIN = path.join(ROOT, 'dist', 'packages', 'cli', 'src', 'main.js');

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' });
}

describe('e2e: happy path', () => {
  it('init then run Engineering+Quality exits 0 and status shows tasks', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-happy-'));
    const r1 = run(['init', '--dir', dir], dir);
    assert.equal(r1.status, 0);
    // enable two departments by editing config
    const cfgPath = path.join(dir, 'virCA.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.org.enabledDepartments = ['Engineering', 'Quality'];
    cfg.providers = { provider: { kind: 'fake' } };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const r2 = run(['run', 'build a tool and test it', '--dir', dir], dir);
    assert.equal(r2.status, 0);
    assert.match(r2.stdout, /completed/i);
    const r3 = run(['status', '--dir', dir], dir);
    assert.equal(r3.status, 0);
    assert.match(r3.stdout, /tasks:/);
  });
});
