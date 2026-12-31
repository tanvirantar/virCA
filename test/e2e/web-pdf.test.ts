import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('web chat pdf pipeline', () => {
  it('creates a real PDF via create_pdf aliases', async () => {
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        let n = 0;
        try { n = (fake as any).__n = ((fake as any).__n || 0) + 1; } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (n === 1) {
          res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'create_pdf', arguments: JSON.stringify({ input_file: 'project_summary.md', output_file: 'project_summary.pdf' }) } }] }, finish_reason: 'tool_calls' }] }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: 'Created project_summary.pdf.' } }] }));
        }
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webpdfhome-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webpdfwork-'));
    fs.writeFileSync(path.join(work, 'project_summary.md'), 'Hello PDF content from input file.');

    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);

    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;

    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'make one pdf' }),
    });
    const text = await r.text();
    assert.match(text, /result/);

    const pdfPath = path.join(work, 'project_summary.pdf');
    assert.ok(fs.existsSync(pdfPath), 'pdf should exist');
    const buf = fs.readFileSync(pdfPath);
    assert.ok(buf.length > 0, 'pdf should be non-empty');
    assert.ok(buf.toString('latin1').startsWith('%PDF'), 'should be a valid PDF');

    info.closeAllConnections?.(); info.close();
    fake.closeAllConnections?.(); fake.close();
  });
});