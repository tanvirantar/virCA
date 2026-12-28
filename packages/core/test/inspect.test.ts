import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFileRange, listDirectory, globFiles, grepFiles } from '../src/index.js';

describe('inspect helpers', () => {
  it('reads a line range with total count', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    fs.writeFileSync(path.join(root, 'a.txt'), 'one\ntwo\nthree\n');
    const r: any = readFileRange(root, 'a.txt', 2, 1);
    assert.equal(r.content, 'two');
    assert.equal(r.totalLines, 3);
    assert.equal(r.total, 3);
  });

  it('lists directory tree', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, 'a.txt'), 'x');
    fs.writeFileSync(path.join(root, 'sub', 'b.ts'), 'y');
    const r: any = listDirectory(root, '.', { maxDepth: 2 });
    assert.ok(r.paths.includes('a.txt'));
    assert.ok(r.paths.includes('sub/b.ts'));
  });

  it('globs files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, 'sub', 'b.ts'), 'y');
    const r: any = globFiles(root, '**/*.ts');
    assert.deepEqual(r.matches, ['sub/b.ts']);
  });

  it('greps contents', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, 'sub', 'b.ts'), 'hello world\n');
    const r: any = grepFiles(root, 'world', { glob: '**/*' });
    assert.equal(r.matches.length, 1);
    assert.equal(r.matches[0].line, 1);
  });

  it('refuses path escape', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    assert.throws(() => readFileRange(root, '../nope.txt'), /escapes project root/i);
  });

  it('refuses symlink escape', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-outside-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    fs.symlinkSync(outside, path.join(root, 'link'));
    assert.throws(() => listDirectory(root, 'link'), /escapes project root/i);
  });

  it('skips binary files in grep', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
    const r: any = grepFiles(root, '.', { glob: '**/*' });
    assert.equal(r.filesSearched, 0);
  });

  it('caps glob results', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-inspect-'));
    for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), 'x');
    const r: any = globFiles(root, '*.txt', { maxResults: 2 });
    assert.equal(r.matches.length, 2);
    assert.equal(r.truncated, true);
  });
});
