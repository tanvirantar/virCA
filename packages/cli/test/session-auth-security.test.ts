import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendBoundedJsonLine, loadNormalizedAuthFile, normalizeAuth, readBoundedAuthFile, readBoundedBufferFile, readBoundedJsonFile, readBoundedTextFile, writeAtomicBufferFile, writeAtomicJsonFile, writeNormalizedAuthFile } from '../src/session.js';

describe('provider auth file safety', () => {
  it('rejects symlinked auth files and symlinked parent directories', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-auth-link-'));
    const outside = path.join(root, 'outside.json');
    const realDir = path.join(root, 'real-auth');
    const linkedDir = path.join(root, 'linked-auth');
    fs.mkdirSync(realDir);
    fs.writeFileSync(outside, JSON.stringify({ providers: [] }));
    fs.symlinkSync(outside, path.join(realDir, 'auth.json'));
    try {
      assert.equal(readBoundedAuthFile(path.join(realDir, 'auth.json')), null);
      fs.symlinkSync(realDir, linkedDir, 'dir');
      assert.equal(readBoundedAuthFile(path.join(linkedDir, 'auth.json')), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects oversized, invalid UTF-8, malformed JSON, and non-object auth data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-auth-bounds-'));
    try {
      const oversized = path.join(root, 'oversized.json');
      fs.writeFileSync(oversized, Buffer.alloc(2 * 1_048_576 + 1, 0x61));
      assert.equal(readBoundedAuthFile(oversized), null);
      const invalid = path.join(root, 'invalid.json');
      fs.writeFileSync(invalid, Buffer.from([0xff, 0xfe]));
      assert.equal(readBoundedAuthFile(invalid), null);
      const malformed = path.join(root, 'malformed.json');
      fs.writeFileSync(malformed, '{');
      assert.equal(readBoundedAuthFile(malformed), null);
      const array = path.join(root, 'array.json');
      fs.writeFileSync(array, '[]');
      assert.equal(readBoundedAuthFile(array), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('writes and reads bounded binary files atomically without following symlinks', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-binary-safe-'));
    const target = path.join(root, 'image.bin');
    const outside = path.join(root, 'outside.bin');
    try {
      writeAtomicBufferFile(target, Buffer.from('safe'), 16);
      assert.equal(readBoundedBufferFile(target, 16)?.toString(), 'safe');
      assert.throws(() => writeAtomicBufferFile(target, Buffer.alloc(32), 16), /write limit/);
      assert.equal(readBoundedBufferFile(target, 16)?.toString(), 'safe');
      fs.writeFileSync(outside, 'private');
      const linked = path.join(root, 'linked.bin');
      fs.symlinkSync(outside, linked);
      assert.throws(() => writeAtomicBufferFile(linked, Buffer.from('bad'), 16), /unsafe file/);
      assert.equal(readBoundedBufferFile(linked, 16), null);
      assert.equal(fs.readFileSync(outside, 'utf8'), 'private');
      if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o600);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('reads bounded text without following symlinks and appends bounded JSON lines', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bounded-log-'));
    const log = path.join(root, 'events.jsonl');
    const outside = path.join(root, 'outside.txt');
    try {
      assert.equal(readBoundedTextFile(log, 128), undefined);
      assert.equal(appendBoundedJsonLine(log, { event: 'created' }, 128), true);
      assert.match(readBoundedTextFile(log, 128) ?? '', /created/);
      assert.equal(appendBoundedJsonLine(log, { event: 'too-large', payload: 'x'.repeat(256) }, 128), false);
      assert.equal(appendBoundedJsonLine(log, { event: 'next' }, 128), true);
      fs.writeFileSync(outside, 'do-not-touch');
      const link = path.join(root, 'linked.jsonl');
      fs.symlinkSync(outside, link);
      assert.equal(appendBoundedJsonLine(link, { event: 'unsafe' }, 128), false);
      assert.equal(readBoundedTextFile(link, 128), null);
      assert.equal(fs.readFileSync(outside, 'utf8'), 'do-not-touch');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('bounds atomic JSON writes and preserves the previous file on rejection', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-json-write-limit-'));
    const target = path.join(root, 'state.json');
    try {
      writeAtomicJsonFile(target, { value: 'safe' }, 128);
      assert.throws(() => writeAtomicJsonFile(target, { value: 'x'.repeat(256) }, 128), /write limit/);
      assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { value: 'safe' });
      assert.deepEqual(fs.readdirSync(root), ['state.json']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('writes normalized auth atomically with owner-only permissions', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-auth-write-'));
    const authFile = path.join(root, 'auth.json');
    try {
      writeNormalizedAuthFile(authFile, { providers: [{ id: 'local' }] });
      assert.deepEqual(JSON.parse(fs.readFileSync(authFile, 'utf8')), { providers: [{ id: 'local' }] });
      if (process.platform !== 'win32') assert.equal(fs.statSync(authFile).mode & 0o777, 0o600);
      assert.deepEqual(fs.readdirSync(root), ['auth.json']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses to write through a symlinked auth directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-auth-write-link-'));
    const outside = path.join(root, 'outside');
    const linked = path.join(root, 'linked');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, linked, 'dir');
    try {
      assert.throws(() => writeNormalizedAuthFile(path.join(linked, 'auth.json'), {}), /real directory/);
      assert.deepEqual(fs.readdirSync(outside), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('normalizes provider auth with bounded collections and valid references', () => {
    const providers = Array.from({ length: 40 }, (_, index) => ({
      id: `provider-${index}`,
      name: 'x'.repeat(200),
      apiKey: 'k'.repeat(9000),
      model: 'm'.repeat(300),
      models: Array.from({ length: 120 }, (_, modelIndex) => `model-${modelIndex}`),
    }));
    const normalized = normalizeAuth({
      providers,
      activeProviderId: 'missing-provider',
      backupProviderId: 'missing-backup',
      activeComboId: 'missing-combo',
      combos: [{
        id: 'combo-1',
        name: 'x'.repeat(200),
        strategy: 'unknown',
        steps: [
          { providerId: 'provider-0', model: 'models/model-a', weight: 2 },
          { providerId: 'missing-provider', model: 'model-b', weight: 1 },
        ],
      }],
    });
    assert.equal(normalized.providers.length, 32);
    assert.equal(normalized.providers[0].apiKey.length, 8192);
    assert.equal(normalized.providers[0].model.length, 256);
    assert.equal(normalized.providers[0].models.length, 100);
    assert.equal(normalized.activeProviderId, 'provider-0');
    assert.equal(normalized.backupProviderId, null);
    assert.equal(normalized.activeComboId, null);
    assert.equal(normalized.combos.length, 1);
    assert.equal(normalized.combos[0].name.length, 128);
    assert.equal(normalized.combos[0].strategy, 'priority');
    assert.equal(normalized.combos[0].steps.length, 1);
    assert.equal(normalized.combos[0].steps[0].model, 'model-a');
  });


  it('uses the bounded reader and persists normalized legacy auth consistently', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-auth-load-'));
    const authFile = path.join(root, 'auth.json');
    try {
      fs.writeFileSync(authFile, JSON.stringify({ preset: 'fake', model: 'models/demo-model' }));
      const normalized = loadNormalizedAuthFile(authFile);
      assert.equal(normalized.providers[0].kind, 'fake');
      assert.equal(normalized.providers[0].model, 'demo-model');
      assert.deepEqual(JSON.parse(fs.readFileSync(authFile, 'utf8')), normalized);
      fs.unlinkSync(authFile);
      fs.symlinkSync(path.join(root, 'missing-target.json'), authFile);
      assert.equal(loadNormalizedAuthFile(authFile), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });


  it('reads bounded JSON objects and arrays while rejecting symlinks, invalid UTF-8 and oversized files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-json-safe-'));
    const objectFile = path.join(root, 'object.json');
    const arrayFile = path.join(root, 'array.json');
    const badFile = path.join(root, 'bad.json');
    const linkFile = path.join(root, 'link.json');
    try {
      fs.writeFileSync(objectFile, '{"safe":true}');
      fs.writeFileSync(arrayFile, '[1,2,3]');
      fs.writeFileSync(badFile, Buffer.from([0x7b, 0xff, 0x7d]));
      fs.symlinkSync(objectFile, linkFile);
      assert.deepEqual(readBoundedJsonFile(objectFile), { safe: true });
      assert.deepEqual(readBoundedJsonFile(arrayFile), [1, 2, 3]);
      assert.equal(readBoundedJsonFile(badFile), null);
      assert.equal(readBoundedJsonFile(path.join(root, 'missing.json')), undefined);
      assert.equal(readBoundedJsonFile(linkFile), null);
      assert.equal(readBoundedJsonFile(objectFile, 4), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('writes generic JSON atomically with owner-only permissions', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-json-write-'));
    const file = path.join(root, 'nested', 'state.json');
    try {
      writeAtomicJsonFile(file, [{ name: 'rule' }]);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [{ name: 'rule' }]);
      if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state.json']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

});
