import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPreview, captureScreenshot } from '../src/index.js';

describe('preview', () => {
  it('starts a static server, answers, and stops', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<h1>hi</h1>');
    const session: any = await startPreview(root, { port: 4991, timeoutMs: 10000 });
    assert.equal(session.url, 'http://127.0.0.1:4991');
    const res = await fetch(session.url);
    assert.equal(res.status, 200);
    await session.stop();
  });

  it('reports an honest error when no app exists', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-'));
    await assert.rejects(() => startPreview(root, { timeoutMs: 1000 }), /no runnable preview/i);
  });

  it('reports screenshot unavailable clearly', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-'));
    const result: any = await captureScreenshot('http://127.0.0.1:1', { root });
    assert.equal(result.available, false);
    assert.match(result.message, /No headless browser/i);
  });
});


describe('preview option and destination bounds', () => {
  it('rejects invalid preview ports and excessive startup timeouts', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-bounds-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<h1>local</h1>');
    await assert.rejects(() => startPreview(root, { port: 0 }), /port must be an integer/i);
    await assert.rejects(() => startPreview(root, { port: 65535 }), /port must be an integer/i);
    await assert.rejects(() => startPreview(root, { timeoutMs: 120_001 }), /timeout must be/i);
  });

  it('refuses screenshot URLs outside the local preview server', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-preview-url-'));
    const result = await captureScreenshot('https://example.com/', { root });
    assert.equal(result.available, false);
    assert.match(result.message, /restricted to the local preview/i);
  });
});
