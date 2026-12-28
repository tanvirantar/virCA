import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeWriteFile, writePdf } from '../src/index.js';

describe('safe file write confinement', () => {
  it('rejects ../ escape', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-'));
    assert.throws(() => safeWriteFile(root, '../escape.txt', 'x'), /escapes project root/i);
  });

  it('rejects absolute path outside root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-'));
    const outside = path.join(os.tmpdir(), 'virca-outside.txt');
    assert.throws(() => safeWriteFile(root, outside, 'x'), /escapes project root/i);
  });

  it('rejects symlinked folder pointing outside', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-outside-'));
    const link = path.join(root, 'link');
    fs.symlinkSync(outside, link);
    assert.throws(() => safeWriteFile(root, 'link/escape.txt', 'x'), /escapes project root/i);
  });

  it('applies Plan Mode restrictions to PDF writes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-pdf-'));
    const previous = process.env.VIRCA_PLAN_MODE;
    process.env.VIRCA_PLAN_MODE = '1';
    try {
      assert.throws(() => writePdf(root, 'report.pdf', 'content'), /Plan mode/i);
      assert.equal(fs.existsSync(path.join(root, 'report.pdf')), false);
    } finally {
      if (previous === undefined) delete process.env.VIRCA_PLAN_MODE;
      else process.env.VIRCA_PLAN_MODE = previous;
    }
  });

  it('requires a PDF extension for PDF writes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-pdf-ext-'));
    assert.throws(() => writePdf(root, 'report.txt', 'content'), /must end with \.pdf/i);
  });

  it('allows valid write inside root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-safe-'));
    const target = safeWriteFile(root, 'nested/file.txt', 'hello');
    assert.equal(fs.readFileSync(path.join(root, 'nested/file.txt'), 'utf8'), 'hello');
    assert.ok(target.startsWith(root));
  });
});
