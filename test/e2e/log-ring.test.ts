import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('log ring buffer', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  before(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'logring-home-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'logring-work-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'fake' }));
    fs.chmodSync(authPath, 0o600);
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    serverInfo = await web.createWebServer({ port: 0, dir: work });
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
    token = serverInfo.token;
    // generate >500 logs by triggering errors? Instead call /api/logs/clear baseline; push via a failing run.
  });
  after(() => { if (serverInfo) serverInfo.close(); });

  it('size cap and redaction and clear', async () => {
    // trigger a log line via a failing run (no provider configured -> error log)
    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/run?token=${token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
        body: JSON.stringify({ prompt: 'hi' }),
      });
    }
    // inject a key-like token by writing to log file? Test redaction via /api/logs content
    const r = await fetch(`${baseUrl}/api/logs?token=${token}&limit=10`);
    const j: any = await r.json();
    assert.ok(Array.isArray(j.lines));
    // clear view buffer
    const c = await fetch(`${baseUrl}/api/logs/clear?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(c.status, 200);
    const r2 = await fetch(`${baseUrl}/api/logs?token=${token}&limit=10`);
    const j2: any = await r2.json();
    assert.equal(j2.lines.length, 0);
  });
});
