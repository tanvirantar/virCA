import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyRedo, applyUndo, recordChangeSet } from '../src/change-sets.js';

describe('change set confinement and bounds', () => {
  it('rejects traversal before changing any file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-change-set-'));
    const outside = path.join(root, '..', 'virca-change-set-outside-' + Date.now() + '.txt');
    fs.writeFileSync(outside, 'original');
    try {
      assert.throws(() => applyUndo(root, {
        id: 'unsafe', ts: 1, undone: false,
        files: [{ path: '../' + path.basename(outside), before: 'replacement', after: null }],
      }), /escapes project root/i);
      assert.equal(fs.readFileSync(outside, 'utf8'), 'original');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { force: true });
    }
  });

  it('rejects oversized and duplicate file entries before replay', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-change-set-limit-'));
    const duplicate = [
      { path: 'a.txt', before: 'a', after: 'b' },
      { path: 'a.txt', before: 'c', after: 'd' },
    ];
    assert.throws(() => recordChangeSet(root, duplicate), /duplicate/i);
    assert.throws(() => recordChangeSet(root, [{ path: 'large.txt', before: 'x'.repeat(16 * 1_048_576 + 1), after: null }]), /size limit/i);
    assert.throws(() => applyRedo(root, { id: 'too-many', ts: 1, undone: false, files: Array.from({ length: 201 }, (_, i) => ({ path: 'f' + i, before: null, after: null })) }), /too many files/i);
  });

  it('restores and reapplies a valid confined change set', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-change-set-valid-'));
    fs.writeFileSync(path.join(root, 'file.txt'), 'after');
    const changeSet = { id: 'valid', ts: 1, undone: false, files: [{ path: 'file.txt', before: 'before', after: 'after' }] };
    assert.deepEqual(applyUndo(root, changeSet), ['file.txt']);
    assert.equal(fs.readFileSync(path.join(root, 'file.txt'), 'utf8'), 'before');
    assert.deepEqual(applyRedo(root, changeSet), ['file.txt']);
    assert.equal(fs.readFileSync(path.join(root, 'file.txt'), 'utf8'), 'after');
  });
});
