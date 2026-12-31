import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

async function makeServer() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gemreg-home-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gemreg-work-'));
  const authPath = path.join(tmp, '.virCA', 'auth.json');
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  const mockPort = 18123;
  const mock = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gemini-3.1-flash-lite' }] }));
      return;
    }
    if (req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return; }
    let body = '';
    req.on('data', c => body += c);
    await new Promise(r => req.on('end', r));
    const j = JSON.parse(body || '{}');
    if (j.stream !== true) {
      await new Promise(r => setTimeout(r, 200));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'Hello from Gemini mock.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 5 } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const chunks = ['Hello', ' ', 'from', ' ', 'Gemini', ' ', 'mock', '.'];
    for (const c of chunks) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
      await new Promise(r => setTimeout(r, 30));
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
  mock.listen(mockPort, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${mockPort}/v1`;
  fs.writeFileSync(authPath, JSON.stringify({
    providers: [{ id: 'p_gemini', name: 'Gemini', kind: 'openai', preset: 'gemini', baseUrl, apiKey: 'AIzaSyFAKEKEY1234567890', model: 'gemini-3.1-flash-lite', models: ['gemini-3.1-flash-lite'], disabledModels: [] }],
    activeProviderId: 'p_gemini', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
  }));
  fs.chmodSync(authPath, 0o600);
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  const info = await web.createWebServer({ port: 0, dir: work });
  return { info, tmp, work, mock };
}

async function runPrompt(baseUrl: string, token: string, prompt: string) {
  const r = await fetch(`${baseUrl}/api/run?token=${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
    body: JSON.stringify({ prompt }),
  });
  const raw = await r.text();
  const errors: string[] = [];
  for (const line of raw.split(/\n/)) {
    const m = line.match(/^data:\s*(.*)$/);
    if (!m) continue;
    const payload = (m[1] ?? '').trim();
    if (payload === '[DONE]') continue;
    try { const j = JSON.parse(payload); if (j.error) errors.push(String(j.error)); } catch {}
  }
  return { raw, errors };
}

describe('gemini regression', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  let mock: any;
  before(async () => {
    const s = await makeServer();
    serverInfo = s.info; token = serverInfo.token; baseUrl = `http://127.0.0.1:${serverInfo.port}`; mock = s.mock;
  });
  after(() => { if (serverInfo) serverInfo.close(); if (mock) mock.close(); });

  it('20 messages get replies and heap stays bounded', async () => {
    for (let i = 0; i < 20; i++) {
      const prompt = i === 0 ? 'hi' : `message ${i}: tell me a short fact`;
      const out = await runPrompt(baseUrl, token, prompt);
      assert.equal(out.errors.length, 0, out.errors.join('; '));
    }
    const heap = process.memoryUsage().heapUsed / 1024 / 1024;
    assert.ok(heap < 200, 'heap ' + heap + 'MB');
  });
});
