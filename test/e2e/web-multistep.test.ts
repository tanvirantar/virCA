import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('web chat multi-step task', () => {
  it('writes, edits, runs and creates a pdf', async () => {
    process.env.VIRCA_PERMISSION_TIMEOUT_MS = '10';
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        const n = (fake as any).__n = ((fake as any).__n || 0) + 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (n === 1) {
          res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [
            { id: '1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'note.txt', content: 'hello' }) } },
            { id: '2', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'note.txt', old: 'hello', new: 'hello world' }) } },
            { id: '3', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'test -s note.txt' }) } },
            { id: '4', type: 'function', function: { name: 'create_pdf', arguments: JSON.stringify({ path: 'note.pdf', content: 'hello world' }) } },
          ] }, finish_reason: 'tool_calls' }] }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: 'All done.' } }] }));
        }
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webmshome-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webmswork-'));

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
      body: JSON.stringify({ prompt: 'write edit run and pdf' }),
    });
    const text = await r.text();
    assert.match(text, /result/);

    assert.equal(fs.readFileSync(path.join(work, 'note.txt'), 'utf8'), 'hello world');
    const pdf = fs.readFileSync(path.join(work, 'note.pdf'));
    assert.ok(pdf.length > 0 && pdf.toString('latin1').startsWith('%PDF'));

    info.closeAllConnections?.(); info.close();
    fake.closeAllConnections?.(); fake.close();
  });
});