import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeWriteFile } from '../src/safe-file.js';

describe('plan mode', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-')); });
  afterEach(() => { delete process.env.VIRCA_PLAN_MODE; });

  it('refuses writes in plan mode', () => {
    process.env.VIRCA_PLAN_MODE = '1';
    assert.throws(() => safeWriteFile(dir, 'x.txt', 'hi'), /Plan mode/i);
  });

  it('allows writes in build mode', () => {
    delete process.env.VIRCA_PLAN_MODE;
    const p = safeWriteFile(dir, 'x.txt', 'hi');
    assert.ok(fs.existsSync(p));
  });
});