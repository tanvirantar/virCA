import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeFileDiff } from '../src/diff.js';

describe('diff generation', () => {
  it('new file', () => {
    const d = computeFileDiff('a.txt', null, 'line1\nline2');
    assert.equal(d.added, 2);
    assert.equal(d.removed, 0);
  });
  it('edited file', () => {
    const d = computeFileDiff('a.txt', 'line1\nold', 'line1\nnew');
    assert.equal(d.removed, 1);
    assert.equal(d.added, 1);
  });
  it('unchanged file', () => {
    const d = computeFileDiff('a.txt', 'same', 'same');
    assert.equal(d.added, 0);
    assert.equal(d.removed, 0);
  });
});