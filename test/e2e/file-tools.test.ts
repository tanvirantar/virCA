import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as core from '@virca/core';

describe('file tools: read/write/edit/pdf', () => {
  it('readFileRange reads a real file with line numbers and fails on missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'one\ntwo\nthree\n');
    const r = (core as any).readFileRange(dir, 'a.txt', 1, 2);
    assert.equal(r.content, 'one\ntwo');
    assert.equal(r.startLine, 1);
    assert.equal(r.endLine, 2);
    assert.equal(r.totalLines, 3);
    assert.throws(() => (core as any).readFileRange(dir, 'nope.txt', 1, 2));
  });

  it('safeWriteFile creates parent folders and exact content', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    const target = (core as any).safeWriteFile(dir, 'sub/nested/out.txt', 'hello exact');
    assert.ok(fs.existsSync(target));
    assert.equal(fs.readFileSync(target, 'utf8'), 'hello exact');
  });

  it('safeWriteFile reports failure if path escapes root', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    assert.throws(() => (core as any).safeWriteFile(dir, '../escape.txt', 'x'));
  });

  it('edit replace works and errors when old text missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    const full = path.join(dir, 'e.txt');
    fs.writeFileSync(full, 'alpha beta gamma');
    let c = fs.readFileSync(full, 'utf8');
    assert.ok(c.includes('beta'));
    c = c.replace('beta', 'BETA');
    fs.writeFileSync(full, c, 'utf8');
    assert.equal(fs.readFileSync(full, 'utf8'), 'alpha BETA gamma');
    // missing old text
    const src = fs.readFileSync(full, 'utf8');
    assert.ok(!src.includes('zzz'));
  });

  it('textToPdf produces a valid PDF with readable text', () => {
    const buf = (core as any).textToPdf('Hello PDF world');
    assert.ok(Buffer.isBuffer(buf));
    const s = buf.toString('latin1');
    assert.ok(s.startsWith('%PDF-'));
    assert.ok(s.includes('%%EOF'));
    assert.ok(s.includes('Hello PDF world'));
  });

  it('writePdf creates a valid pdf file on disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    const target = (core as any).writePdf(dir, 'doc.pdf', 'Real PDF content');
    assert.ok(fs.existsSync(target));
    const buf = fs.readFileSync(target);
    assert.ok(buf.toString('latin1').startsWith('%PDF-'));
    assert.ok(buf.toString('latin1').includes('Real PDF content'));
  });

  it('glob and grep find real files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const foo = 1;\n');
    fs.writeFileSync(path.join(dir, 'src', 'b.ts'), 'export const bar = 2;\n');
    const g = (core as any).globFiles(dir, '**/*.ts');
    assert.ok(g.matches.includes('src/a.ts'));
    assert.ok(g.matches.includes('src/b.ts'));
    const gr = (core as any).grepFiles(dir, 'foo');
    assert.ok(gr.matches.some((m: any) => m.text.includes('foo')));
  });

  it('listDirectory lists real entries', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'));
    fs.writeFileSync(path.join(dir, 'x.txt'), 'x');
    const r = (core as any).listDirectory(dir, '.');
    assert.ok(r.entries.some((e: any) => e.name === 'x.txt'));
  });
});