import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseFileChanges } from '@virca/core';

describe('placeholder guard', () => {
  it('rejects placeholder file changes', () => {
    const text = JSON.stringify({ files: [{ path: '<relative path>', content: '<file content>' }], summary: 'x' });
    const r: any = parseFileChanges(text);
    assert.equal(r.files.length, 0);
    assert.ok((r.rejected ?? 0) > 0);
  });
  it('rejects empty path/content and no-dot path', () => {
    const text = JSON.stringify({ files: [{ path: 'README', content: '' }], summary: 'x' });
    const r: any = parseFileChanges(text);
    assert.equal(r.files.length, 0);
  });
  it('accepts a normal file', () => {
    const text = JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'x' });
    const r: any = parseFileChanges(text);
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].path, 'hello.txt');
  });
});