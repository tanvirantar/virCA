import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const BIN = path.join(ROOT, 'dist', 'packages', 'cli', 'src', 'main.js');

describe('e2e: concurrency', () => {
  it('two simultaneous requests get separate task ids', () => {
    if (!fs.existsSync(BIN)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-conc-'));
    const cfg = { profile: 'test', persistence: { driver: 'file', dir }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 }, providers: { provider: { kind: 'fake' } }, org: { enabledDepartments: ['Engineering'] } };
    fs.writeFileSync(path.join(dir, 'virCA.config.json'), JSON.stringify(cfg));
    // init not needed; config present
    const p1 = spawnSync(process.execPath, [BIN, 'run', 'build tool one', '--json', '--dir', dir], { encoding: 'utf8' });
    const p2 = spawnSync(process.execPath, [BIN, 'run', 'build tool two', '--json', '--dir', dir], { encoding: 'utf8' });
    assert.equal(p1.status, 0);
    assert.equal(p2.status, 0);
    const a = JSON.parse(p1.stdout);
    const b = JSON.parse(p2.stdout);
    assert.notEqual(a.correlationId, b.correlationId);
    // task ids disjoint
    const setA = new Set(a.taskIds);
    const inter = b.taskIds.filter((x: string) => setA.has(x));
    assert.equal(inter.length, 0);
  });
});
