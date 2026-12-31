import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('web chat follow-up keeps original task', () => {
  it('acts on "make it pdf" using the original goal', async () => {
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        const n = (fake as any).__n = ((fake as any).__n || 0) + 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (n === 1) {
          res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [
            { id: '1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'note.txt', content: 'hello' }) } },
          ] }, finish_reason: 'tool_calls' }] }));
        } else if (n === 2) {
          res.end(JSON.stringify({ choices: [{ message: { content: 'wrote note' } }] }));
        } else if (n === 3) {
          res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [
            { id: '3', type: 'function', function: { name: 'create_pdf', arguments: JSON.stringify({ path: 'note.pdf', content: 'hello' }) } },
          ] }, finish_reason: 'tool_calls' }] }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: 'made pdf' } }] }));
        }
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wlfuhome-'));
    process.env.HOME = tmp;
    process.env.VIRCA_PERMISSION_TIMEOUT_MS = '10';
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wlfuwork-'));

    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);

    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;

    await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'write a note file' }),
    });
    await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'make it pdf' }),
    });

    for (let i=0;i<20 && !fs.existsSync(path.join(work,'note.pdf'));i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(fs.existsSync(path.join(work, 'note.pdf')));
    info.closeAllConnections?.(); info.close();
    fake.closeAllConnections?.(); fake.close();
  });
});