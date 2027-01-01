import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('web chat hi regression', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  let mock: any;

  before(async () => {
    const mockPort = 18987;
    mock = http.createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gemini-3.1-flash-lite' }] }));
        return;
      }
      if (req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return; }
      let body = '';
      req.on('data', (c) => body += c);
      await new Promise((r) => req.on('end', r));
      const j = JSON.parse(body || '{}');
      if (j.stream !== true) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise<void>((r) => mock.listen(mockPort, '127.0.0.1', r));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hichat-home-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hichat-work-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p_gemini', name: 'Gemini (Google AI Studio)', kind: 'openai', preset: 'gemini', baseUrl: `http://127.0.0.1:${mockPort}/v1`, apiKey: 'AIzaSyFAKEKEY1234567890', model: 'gemini-3.1-flash-lite', models: ['gemini-3.1-flash-lite'], disabledModels: [] }],
      activeProviderId: 'p_gemini', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    fs.chmodSync(authPath, 0o600);

    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    serverInfo = await web.createWebServer({ port: 0, dir: work });
    token = serverInfo.token;
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
  });

  after(() => {
    if (serverInfo) {
      serverInfo.closeAllConnections?.();
      serverInfo.close();
    }
    if (mock) {
      mock.closeAllConnections?.();
      mock.close();
    }
  });

  it('sends hi twice with no error reply', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${baseUrl}/api/run?token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
        body: JSON.stringify({ prompt: 'hi' }),
      });
      const text = await r.text();
      const errors: string[] = [];
      let hasReply = false;
      for (const line of text.split('\n')) {
        const m = line.match(/^data:\s*(.*)$/);
        if (!m) continue;
        const payload = (m[1] ?? '').trim();
        if (payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          if (j.error) errors.push(String(j.error));
          if (j.message) errors.push(String(j.message));
          if (typeof j.text === 'string' && j.text.trim()) hasReply = true;
          // assistant event may be in 'assistant' event; check raw for assistant text
        } catch {
          continue;
        }
      }
      // also check assistant events
      assert.equal(errors.length, 0, errors.join('; '));
      assert.ok(hasReply || /assistant/.test(text), 'expected a non-empty assistant reply');
      assert.match(text, /assistant|result/);
    }
  });
});
