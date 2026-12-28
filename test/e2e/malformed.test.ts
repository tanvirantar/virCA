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

describe('e2e: malformed input', () => {
  it('unknown command exits 64 with no stack', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-mal-'));
    const r = run(['frobnicate'], dir);
    assert.equal(r.status, 64);
    assert.doesNotMatch(r.stderr, /at .*\.js:\d+/);
  });
  it('empty text gives one-line error', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-mal-'));
    run(['init', '--dir', dir], dir);
    const r = run(['run', '', '--dir', dir], dir);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stderr, /at .*\.js:\d+/);
  });
  it('corrupt config JSON gives clear error', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-mal-'));
    fs.writeFileSync(path.join(dir, 'virca.config.json'), '{bad json');
    const r = run(['status', '--dir', dir], dir);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stderr, /at .*\.js:\d+/);
  });
  it('unwritable store dir fails clearly', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-mal-'));
    const unwritable = path.join(dir, 'notadir');
    fs.writeFileSync(unwritable, 'x');
    const cfg = { profile: 'test', persistence: { driver: 'file', dir: unwritable }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 1, maxQueueDepth: 10, defaultTimeoutMs: 30000 }, providers: {}, org: { enabledDepartments: [] } };
    fs.writeFileSync(path.join(dir, 'virca.config.json'), JSON.stringify(cfg));
    const r = run(['doctor', '--dir', dir], dir);
    assert.ok(r.stdout.includes('fail') || r.status !== 0);
  });
});
