import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function makeServer() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clar-home-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clar-work-'));
  const authPath = path.join(tmp, '.virCA', 'auth.json');
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(authPath, JSON.stringify({ preset: 'fake' }));
  fs.chmodSync(authPath, 0o600);
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  const info = await web.createWebServer({ port: 0, dir: work });
  return { info, tmp, work };
}

async function runPrompt(baseUrl: string, token: string, prompt: string): Promise<{ raw: string; errors: string[] }> {
  const r = await fetch(`${baseUrl}/api/run?token=${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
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

describe('clarification', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  let work: string;

  before(async () => {
    const s = await makeServer();
    serverInfo = s.info;
    token = serverInfo.token;
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
    work = s.work;
  });

  after(() => { if (serverInfo) serverInfo.close(); });

  it('vague prompt produces a question and zero file changes', async () => {
    const beforeFiles = fs.readdirSync(work);
    const out = await runPrompt(baseUrl, token, 'change it');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.match(out.raw, /clarif/i);
    const afterFiles = fs.readdirSync(work);
    // no new files created
    const newFiles = afterFiles.filter((f) => !beforeFiles.includes(f) && f !== '.virca');
    assert.equal(newFiles.length, 0, 'unexpected new files: ' + newFiles.join(', '));
    assert.ok(!fs.existsSync(path.join(work, 'hello.txt')), 'hello.txt should not be created');
  });

  it('greeting gets a direct answer without tools', async () => {
    const out = await runPrompt(baseUrl, token, 'hi');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.match(out.raw, /virCA/i);
    assert.doesNotMatch(out.raw, /Files written/i);
  });

  it('clear task still runs', async () => {
    const out = await runPrompt(baseUrl, token, 'build a tool');
    assert.equal(out.errors.length, 0, out.errors.join('; '));
    assert.match(out.raw, /result/);
  });

  it('greeting via web GET path (EventSource) does not become empty prompt', async () => {
    const r = await fetch(`${baseUrl}/api/run?token=${token}&prompt=${encodeURIComponent('hi')}&mode=build`);
    const raw = await r.text();
    const errors: string[] = [];
    for (const line of raw.split(/\n/)) {
      const m = line.match(/^data:\s*(.*)$/);
      if (!m) continue;
      const payload = (m[1] ?? '').trim();
      if (payload === '[DONE]') continue;
      try { const j = JSON.parse(payload); if (j.error) errors.push(String(j.error)); } catch {}
    }
    assert.equal(errors.length, 0, errors.join('; '));
    assert.doesNotMatch(raw, /empty prompt/i);
    assert.match(raw, /virCA/i);
  });
});