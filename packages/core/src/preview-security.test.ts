import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startPreview, stopPreview } from './preview.js';

async function unusedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('could not allocate a test port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test('static preview refuses to serve files through symlinks outside the project', async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-security-'));
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'index.html'), '<h1>preview</h1>');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');

  try {
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'linked-secret.txt'), 'file');
  } catch {
    fs.rmSync(parent, { recursive: true, force: true });
    t.skip('file symlinks are unavailable in this environment');
    return;
  }

  let session: Awaited<ReturnType<typeof startPreview>> | undefined;
  try {
    session = await startPreview(root, { port: await unusedPort(), timeoutMs: 5000 });
    const response = await fetch(session.url + '/linked-secret.txt');
    assert.equal(response.status, 403);
    assert.notEqual(await response.text(), 'outside-secret');
  } finally {
    if (session) await stopPreview(session);
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
