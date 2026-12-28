import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';

const ZIP = process.env.VIRCA_ZIP || path.resolve('virca-0.3.3.zip');

function makeNativeServer() {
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
        const text = body.includes('hello.txt')
          ? JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'created hello.txt' })
          : 'I can help you build and edit files.';
        const action = m[2];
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

async function setup() {
  if (!fs.existsSync(ZIP)) throw new Error('zip not found: ' + ZIP);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgdist-home-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgdist-work-'));
  const unzipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgdist-unzip-'));
  execSync(`unzip -q ${JSON.stringify(ZIP)} -d ${JSON.stringify(unzipDir)}`);
  const root = unzipDir;
  const imp = new Function('p', 'return import(p)');
  const web = await imp(path.join(root, 'dist', 'packages', 'cli', 'src', 'web.js'));
  const fake = makeNativeServer();
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const fport = (fake.address() as any).port;
  const base = `http://127.0.0.1:${fport}/v1beta`;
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
  const steps: any[] = [];
  let result: any = null;
  let error: string | null = null;
  let currentEvent = '';
  for (const line of raw.split(/\n/)) {
    const em = line.match(/^event:\s*(.*)$/);
    if (em) { currentEvent = (em[1] ?? '').trim(); continue; }
    const m = line.match(/^data:\s*(.*)$/);
    if (!m) continue;
    const payload = (m[1] ?? '').trim();
    if (payload === '[DONE]') continue;
    try {
      const j = JSON.parse(payload);
      if (currentEvent === 'step') steps.push(j);
      if (currentEvent === 'result') result = j;
      if (j.error) error = j.error.message || String(j.error);
      if (j.message && currentEvent === 'error') error = error || j.message;
    } catch { /* Ignore malformed event payloads. */ }
  }
  return { raw, steps, result, error };
}

describe('packaged dist phone path', { skip: fs.existsSync(ZIP) ? false : `release archive not available (set VIRCA_ZIP): ${ZIP}` }, () => {
  let ctx: any;
  before(async () => { ctx = await setup(); });
  after(() => { if (ctx) { try { ctx.info.server.closeAllConnections(); } catch { /* Ignore malformed event payloads. */ } ; ctx.info.close(); try { ctx.fake.closeAllConnections(); } catch { /* Ignore malformed event payloads. */ } ; ctx.fake.close(); } });
  it('answers a capability question directly', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'what type of work you can do');
    assert.equal(out.error, null, out.error || '');
    assert.ok(out.result, 'missing result');
    assert.equal(out.result.status, 'completed', JSON.stringify(out.result));
    assert.match(out.raw, /I can help you build and edit files\./);
    assert.doesNotMatch(out.raw, /Files written/i);
  });
  it('creates hello.txt from a packaged server', async () => {
    const out = await runPrompt(ctx.baseUrl, ctx.token, 'create a file hello.txt with text hello');
    assert.equal(out.error, null, out.error || '');
    assert.ok(out.result, 'missing result');
    assert.equal(out.result.status, 'completed', JSON.stringify(out.result));
    assert.ok(fs.existsSync(path.join(ctx.work, 'hello.txt')), 'hello.txt should exist');
    assert.equal(fs.readFileSync(path.join(ctx.work, 'hello.txt'), 'utf8'), 'hello');
    assert.match(out.raw, /created hello\.txt|Files written/i);
    assert.doesNotMatch(out.raw, /I could not complete that request/);
    const doneSteps = out.steps.filter((s: any) => s.status === 'done');
    assert.ok(doneSteps.some((s: any) => /eng|file|writ/i.test(String(s.label || s.id || ''))), 'missing engineering/file step');
  });
});