import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function makeServer() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-home-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-work-'));
  const authPath = path.join(tmp, '.virCA', 'auth.json');
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(authPath, JSON.stringify({ preset: 'fake' }));
  fs.chmodSync(authPath, 0o600);
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  const info = await web.createWebServer({ port: 0, dir: work });
  return { info, tmp, work };
}

async function runPrompt(baseUrl: string, token: string, prompt: string): Promise<{ raw: string; events: any[]; errors: string[] }> {
  const r = await fetch(`${baseUrl}/api/run?token=${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
    body: JSON.stringify({ prompt }),
  });
  const raw = await r.text();
  const events: any[] = [];
  const errors: string[] = [];
  for (const line of raw.split(/\n/)) {
    const m = line.match(/^data:\s*(.*)$/);
    if (!m) continue;
    const payload = (m[1] ?? '').trim();
    if (payload === '[DONE]') continue;
    try {
      const j = JSON.parse(payload);
      events.push(j);
      if (j.error) errors.push(String(j.error));
    } catch { /* ignore */ }
  }
  return { raw, events, errors };
}

describe('lifecycle messages', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;

  before(async () => {
    const s = await makeServer();
    serverInfo = s.info;
    token = serverInfo.token;
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
  });

  after(() => { if (serverInfo) serverInfo.close(); });

  it('vague input yields a clarification question', async () => {
    const out = await runPrompt(baseUrl, token, 'change it');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.ok(!/Illegal lifecycle/i.test(out.raw));
    assert.match(out.raw, /clarif/i);
  });

  it('sending hi then another message does not throw or show Illegal lifecycle', async () => {
    const first = await runPrompt(baseUrl, token, 'hi');
    assert.ok(!/Illegal lifecycle/i.test(first.raw));
    const second = await runPrompt(baseUrl, token, 'build a tool');
    assert.ok(!/Illegal lifecycle/i.test(second.raw));
    assert.equal(second.errors.length, 0, second.errors.join('; '));
  });

  it('a normal request reaches delegation and a reply', async () => {
    const out = await runPrompt(baseUrl, token, 'build a tool');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.match(out.raw, /result/);
  });

  it('terminal state from one request does not block the next', async () => {
    const first = await runPrompt(baseUrl, token, 'build a tool');
    assert.ok(!/Illegal lifecycle/i.test(first.raw));
    const second = await runPrompt(baseUrl, token, 'build a tool');
    assert.ok(!/Illegal lifecycle/i.test(second.raw));
    assert.equal(second.errors.length, 0, second.errors.join('; '));
  });
});