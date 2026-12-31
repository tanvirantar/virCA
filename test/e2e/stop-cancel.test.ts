import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('stop cancels stream', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  let mock: any;
  before(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stopcancel-home-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'stopcancel-work-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    const mockPort = 18126;
    mock = http.createServer(async (req, res) => {
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'start' } }] })}\n\n`);
        await new Promise(r => setTimeout(r, 5000));
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'end' } }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'm' }] })); return; }
      res.writeHead(404); res.end();
    });
    mock.listen(mockPort, '127.0.0.1');
    const mbase = `http://127.0.0.1:${mockPort}/v1`;
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p_s', name: 'slow', kind: 'openai', preset: 'custom', baseUrl: mbase, apiKey: 'k', model: 'm', models: ['m'], disabledModels: [] }],
      activeProviderId: 'p_s', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    fs.chmodSync(authPath, 0o600);
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    serverInfo = await web.createWebServer({ port: 0, dir: work });
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
    token = serverInfo.token;
  });
  after(() => { if (serverInfo) serverInfo.close(); if (mock) mock.close(); });

  it('aborted stream allows next message', async () => {
    const ac = new AbortController();
    const p = fetch(`${baseUrl}/api/run?token=${token}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
      body: JSON.stringify({ prompt: 'hi' }), signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 300);
    try { await p; } catch {}
    // wait a bit
    await new Promise(r => setTimeout(r, 500));
    const r2 = await fetch(`${baseUrl}/api/run?token=${token}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
      body: JSON.stringify({ prompt: 'hi' }),
    });
    assert.equal(r2.status, 200);
  });
});
