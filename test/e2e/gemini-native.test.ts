import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

function makeNativeServer(mode: 'ok' | 'unauth' | 'notfound') {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/v1beta/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash' }] }));
      return;
    }
    const m = url.pathname.match(/^\/v1beta\/models\/([^:]+):(\w+)$/);
    if (m && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => body += c);

      req.on('end', () => {
        if (mode === 'unauth') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 401, message: 'API key not valid. Please pass a valid API key.' } }));
          return;
        }
        if (mode === 'notfound') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 404, message: 'models/gemini-2.5-flash is not found for API version v1beta.' } }));
          return;
        }
        const action = m[2];
        const text = body.includes('hello.txt')
          ? JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'created' })
          : 'I can help you build and edit files.';
        if (action === 'streamGenerateContent') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' } }] }) + '\n\n');
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' } }] }));
        }
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 404, message: 'not found' } }));
  });
  return server;
}

async function setup(mode: 'ok' | 'unauth' | 'notfound') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gmnative-home-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gmnative-work-'));
  const fake = makeNativeServer(mode);
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const fport = (fake.address() as any).port;
  const base = `http://127.0.0.1:${fport}/v1beta`;
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  const info = await web.createWebServer({ port: 0, dir: work });
  const token = info.token;
  const b = `http://127.0.0.1:${info.port}`;
  await fetch(`${b}/api/providers?token=${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
    body: JSON.stringify({ name: 'Gemini', kind: 'gemini', preset: 'gemini', baseUrl: base, apiKey: 'AIzaFakeKey1234567890', model: 'models/gemini-2.5-flash', models: ['models/gemini-2.5-flash'] }),
  });
  const auth = JSON.parse(fs.readFileSync(path.join(tmp, '.virCA', 'auth.json'), 'utf8'));
  const pid = auth.providers[0].id;
  await fetch(`${b}/api/providers/active?token=${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
    body: JSON.stringify({ activeProviderId: pid, activeModel: 'models/gemini-2.5-flash' }),
  });
  return { tmp, work, fake, info, token, baseUrl: b };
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
    try { const j = JSON.parse(payload); if (j.error) errors.push(String(j.error)); if (j.message) errors.push(String(j.message)); } catch {}
  }
  const logs = await (await fetch(`${baseUrl}/api/logs?token=${token}`)).json();
  return { raw, errors, logs };
}

describe('gemini native success', () => {
  let ctx: any;
  before(async () => { ctx = await setup('ok'); });
  after(() => { if (ctx) { ctx.info.close(); ctx.fake.close(); } });
  it('streams a direct answer for a capability question', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'what type of work you can do');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.match(out.raw, /I can help you build and edit files\./);
  });
  it('creates hello.txt from a streamed JSON reply', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'create a file hello.txt with text hello');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.ok(fs.existsSync(path.join(ctx.work, 'hello.txt')), 'file should exist');
    assert.equal(fs.readFileSync(path.join(ctx.work, 'hello.txt'), 'utf8'), 'hello');
  });
});

describe('gemini native 401', () => {
  let ctx: any;
  before(async () => { ctx = await setup('unauth'); });
  after(() => { if (ctx) { ctx.info.close(); ctx.fake.close(); } });
  it('shows a plain auth error and logs it', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'create a file hello.txt with text hello');
    assert.ok(out.errors.length > 0, 'expected an error event');
    assert.match(out.errors.join(' '), /Provider refused the key \(401\)/);
    const msgs = ((out.logs as any).lines || []).map((l: any) => l.message).join(" ");
    assert.match(msgs, /HTTP 401/);
  });
});

describe('gemini native 404', () => {
  let ctx: any;
  before(async () => { ctx = await setup('notfound'); });
  after(() => { if (ctx) { ctx.info.close(); ctx.fake.close(); } });
  it('shows a plain not-found error and logs it', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'create a file hello.txt with text hello');
    assert.ok(out.errors.length > 0, 'expected an error event');
    assert.match(out.errors.join(' '), /Provider model not found \(404\)/);
    const msgs = ((out.logs as any).lines || []).map((l: any) => l.message).join(" ");
    assert.match(msgs, /HTTP 404/);
  });
});