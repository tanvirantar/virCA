import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { savePermissionRules } from './permissions.js';
import {
  storageBash,
  storageCopy,
  storageGrep,
  storageMkdir,
  storageRead,
  storageRemove,
  storageRename,
  storageWrite,
} from './storage.js';

test('storage operations reject paths outside the project root', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-storage-'));
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside.txt');
  fs.mkdirSync(root);
  fs.writeFileSync(outside, 'keep');

  try {
    assert.throws(() => storageRead(root, '../outside.txt'));
    assert.throws(() => storageWrite(root, '../outside.txt', 'changed'));
    assert.throws(() => storageMkdir(root, '../outside-dir'));
    assert.throws(() => storageRemove(root, '../outside.txt'));
    assert.throws(() => storageCopy(root, '../outside.txt', 'copy.txt'));
    assert.throws(() => storageRename(root, '../outside.txt', 'moved.txt'));
    assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
    assert.equal(fs.existsSync(path.join(parent, 'outside-dir')), false);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('storage operations reject symlink escapes and do not grep through symlinks', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-storage-link-'));
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');
  try {
    fs.symlinkSync(outside, path.join(root, 'linked'), 'dir');
  } catch (error) {
    fs.rmSync(parent, { recursive: true, force: true });
    if (process.platform === 'win32') {
      t.skip('directory symlinks require elevated privileges on Windows');
      return;
    }
    throw error;
  }

  try {
    assert.throws(() => storageRead(root, 'linked/secret.txt'));
    assert.throws(() => storageWrite(root, 'linked/new.txt', 'nope'));
    assert.deepEqual(storageGrep(root, 'outside-secret'), []);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('storage bash confines its working directory', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-storage-cwd-'));
  const root = path.join(parent, 'project');
  fs.mkdirSync(root);
  savePermissionRules(root, [{ effect: 'allow', tool: 'bash' }]);
  try {
    assert.throws(() => storageBash('pwd', parent, 30000, root));
    const result = storageBash('pwd', '.', 30000, root);
    assert.equal(result.status, 0);
    assert.equal(path.resolve(result.stdout.trim()), root);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
