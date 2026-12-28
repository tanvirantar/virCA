import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { writeBinaryFile, writeAsset, generateImage, generateSpeech } from '../src/index.js';

function startMock(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({ server, port: addr.port });
    });
  });
}

describe('assets', () => {
  it('writes and reads binary files with confinement', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bin-'));
    const buf = Buffer.from([1, 2, 3, 4]);
    const r = writeBinaryFile(root, 'a.bin', buf);
    assert.equal(r.bytes, 4);
    assert.throws(() => writeBinaryFile(root, '../escape.bin', buf), /escapes project root/i);
  });

  it('rejects invalid base64', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bin-'));
    assert.throws(() => writeBinaryFile(root, 'x.png', 'not-base64!!!', { encoding: 'base64' }), /invalid base64/i);
  });

  it('rejects oversized files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bin-'));
    const big = Buffer.alloc(10);
    assert.throws(() => writeBinaryFile(root, 'big.bin', big, { maxBytes: 5 }), /too large/i);
  });

  it('writeAsset tool saves confined and reports size', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bin-'));
    const b64 = Buffer.from('hello').toString('base64');
    const r = writeAsset(root, { path: 'assets/x.txt', content: b64, mime: 'text/plain' });
    assert.ok(r.path.includes(root));
    assert.equal(r.bytes, 5);
  });

  it('generates an image from a mock endpoint', async () => {
    const b64 = Buffer.from('PNGDATA').toString('base64');
    const { server, port } = await startMock(( _req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [{ b64_json: b64 }] }));
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-asset-'));
    const result: any = await generateImage({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', prompt: 'hi', model: 'img-1', root, out: 'assets/img.png' });
    assert.equal(result.bytes, Buffer.from('PNGDATA').length);
    assert.ok(fs.existsSync(result.path));
    server.close();
  });

  it('generates speech from a mock endpoint', async () => {
    const audio = Buffer.from('AUDIODATA');
    const { server, port } = await startMock(( _req, res) => {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.end(audio);
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-asset-'));
    const result: any = await generateSpeech({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', text: 'hi', model: 'tts-1', root, out: 'assets/s.mp3' });
    assert.equal(result.bytes, audio.length);
    assert.ok(fs.existsSync(result.path));
    server.close();
  });

  it('returns honest error when provider cannot generate images', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-asset-'));
    await assert.rejects(() => generateImage({ prompt: 'hi', root }), /cannot generate images/i);
  });

  it('surfaces API errors', async () => {
    const { server, port } = await startMock(( _req, res) => {
      res.statusCode = 400;
      res.end('bad request');
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-asset-'));
    await assert.rejects(() => generateImage({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', prompt: 'hi', model: 'img-1', root }), /HTTP 400/);
    server.close();
  });
});
