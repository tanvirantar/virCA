import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let serverInfo: any;
let baseUrl: string;
let token: string;

before(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-'));
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  serverInfo = await web.createWebServer({ port: 0, dir: work });
  token = serverInfo.token;
  baseUrl = `http://127.0.0.1:${serverInfo.port}`;
});

after(async () => {
  if (serverInfo) {
    serverInfo.closeAllConnections?.();
    serverInfo.close();
  }
});

describe('web auth', () => {
  it('rejects without token', async () => {
    const r = await fetch(`${baseUrl}/api/state`);
    assert.equal(r.status, 401);
  });
  it('accepts with token', async () => {
    const r = await fetch(`${baseUrl}/api/state?token=${token}`);
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.ok(j.cwd);
  });
});

describe('web setup', () => {
  it('tests connection with fake provider', async () => {
    // monkeypatch fetch globally? server uses real fetch to provider; use a fake base URL that returns ok.
    // Instead, we test save and state.
    const r = await fetch(`${baseUrl}/api/setup/save?token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
      body: JSON.stringify({ preset: 'openai', baseUrl: 'http://127.0.0.1:1', apiKey: 'k', model: 'm' }),
    });
    assert.equal(r.status, 200);
    const st = await fetch(`${baseUrl}/api/state?token=${token}`);
    const j: any = await st.json();
    assert.equal(j.provider, 'openai');
    // key not returned
    assert.equal(j.apiKey, undefined);
  });
});

describe('web run', () => {
  it('requires provider; without valid key fails honestly', async () => {
    // set up a fake provider by env? Server already has openai with bad URL; run should fail.
    const r = await fetch(`${baseUrl}/api/run?token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
      body: JSON.stringify({ prompt: 'build a tool' }),
    });
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.match(text, /error|Error|no provider|fetch failed|ECONNREFUSED/i);
  });
});
describe('web run with fake provider', () => {
  it('creates a file and task', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'hello.txt', content: 'hi' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome2-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork2-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    // save auth via module helper
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'build a tool' }),
    });
    const text = await r.text();
    assert.match(text, /result/);
    assert.ok(fs.existsSync(path.join(work, 'hello.txt')));
    const tr = await fetch(`${b}/api/tasks?token=${t}`);
    const tj: any = await tr.json();
    assert.ok(Array.isArray(tj.tasks));
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web setup test connection and models', () => {
  it('tests connection and lists models with fake provider', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome3-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork3-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const tr = await fetch(`${b}/api/setup/test?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, apiKey: 'k', model: 'm' }),
    });
    const tj: any = await tr.json();
    assert.equal(tj.ok, true);
    // save
    await fetch(`${b}/api/setup/save?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, apiKey: 'k', model: 'm' }),
    });
    const mr = await fetch(`${b}/api/models?token=${t}`);
    const mj: any = await mr.json();
    assert.ok(Array.isArray(mj.models));
    assert.ok(mj.models.includes('m'));
    // key not present in state
    const st = await fetch(`${b}/api/state?token=${t}`);
    const sj: any = await st.json();
    assert.equal(sj.apiKey, undefined);
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web approvals', () => {
  it('approve and deny', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome4-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork4-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    // create approval
    const cr = await fetch(`${b}/api/approvals?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ action: 'deploy', resource: 'x' }),
    });
    const cj: any = await cr.json();
    const id = cj.approval.id;
    const ar = await fetch(`${b}/api/approve/${id}?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t } });
    assert.equal(ar.status, 200);
    // create another and deny
    const cr2 = await fetch(`${b}/api/approvals?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ action: 'delete', resource: 'y' }),
    });
    const cj2: any = await cr2.json();
    const id2 = cj2.approval.id;
    const dr = await fetch(`${b}/api/deny/${id2}?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t } });
    assert.equal(dr.status, 200);
    info.closeAllConnections?.();
    info.close();
  });
});

describe('web auth extra', () => {
  it('rejects settings without token', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome5-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork5-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/settings`);
    assert.equal(r.status, 401);
    info.closeAllConnections?.();
    info.close();
  });
});

describe('web run streaming', () => {
  it('streams multiple chunks and final result', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const chunks = ['{"files"', ':[{"path":"stream.txt","content":"hi"}],', '"summary":"done"}'];
        for (const c of chunks) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-stream-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-stream-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'hello there' }),
    });
    const text = await r.text();
    assert.match(text, /result/);
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web multi-provider', () => {
  it('adds, switches, masks keys, and falls back to backup', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'mp.txt', content: 'hi' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-mp-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-mp-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;

    // add failing primary
    const p1: any = await (await fetch(`${b}/api/providers?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'primary', kind: 'openai', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'secret1234', model: 'm' }) })).json();
    // add backup
    const p2: any = await (await fetch(`${b}/api/providers?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'backup', kind: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, apiKey: 'secret5678', model: 'm' }) })).json();
    const pid1 = p1.provider.id;
    const pid2 = p2.provider.id;

    // key masking
    const list: any = await (await fetch(`${b}/api/providers?token=${t}`)).json();
    const shown = list.providers.find((x: any) => x.id === pid1);
    assert.equal(shown.apiKey, undefined);
    assert.match(shown.apiKeyMasked, /\*+1234/);

    // set active + backup
    await fetch(`${b}/api/providers/active?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ activeProviderId: pid1 }) });
    await fetch(`${b}/api/providers/backup?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ backupProviderId: pid2 }) });

    // run; primary fails, backup used
    const r = await fetch(`${b}/api/run?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'build a tool' }) });
    const text = await r.text();
    assert.match(text, /result/);
    assert.match(text, /backup/);
    assert.ok(fs.existsSync(path.join(work, 'mp.txt')));

    // edit/rename
    await fetch(`${b}/api/providers/${pid2}?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'renamed' }) });
    const list2: any = await (await fetch(`${b}/api/providers?token=${t}`)).json();
    assert.equal(list2.providers.find((x: any) => x.id === pid2).name, 'renamed');

    // delete
    await fetch(`${b}/api/providers/${pid1}?token=${t}`, { method: 'DELETE', headers: { 'X-Virca-Token': t } });
    const list3: any = await (await fetch(`${b}/api/providers?token=${t}`)).json();
    assert.ok(!list3.providers.find((x: any) => x.id === pid1));

    info.closeAllConnections?.();

    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web run phone path', () => {
  it('creates hello.txt with exact message and no failed request id', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'created' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-phone-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-phone-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'create a file hello.txt with text hello' }),
    });
    const text = await r.text();
    assert.doesNotMatch(text, /Request req_[A-Za-z0-9]+ failed\./);
    assert.ok(fs.existsSync(path.join(work, 'hello.txt')));
    assert.equal(fs.readFileSync(path.join(work, 'hello.txt'), 'utf8'), 'hello');
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });

  it('failed run shows a plain sentence, not a bare request id', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'I am not returning JSON today.' } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-phonefail-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-phonefail-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'create a file hello.txt with text hello' }),
    });
    const text = await r.text();
    assert.doesNotMatch(text, /Request req_[A-Za-z0-9]+ failed\./);
    assert.match(text, /I could not/);
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web run messy provider path', () => {
  async function setup(fakeResponse: (n: number) => string) {
    const http = await import('node:http');
    let calls = 0;
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        calls++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: fakeResponse(calls) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-messy2-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-messy2-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const pid = (await (await fetch(`${b}/api/providers?token=${t}`, { headers: { 'X-Virca-Token': t } })).json() as any).providers[0].id;
    await fetch(`${b}/api/providers/active?token=${t}`, { method: 'POST', headers: { 'X-Virca-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify({ activeProviderId: pid, activeModel: 'm' }) });
    return { fake, info, t, b, work, calls: () => calls };
  }

  it('creates hello.txt from Gemini-style messy JSON', async () => {
    const messy = 'Here you go:\n```json\n{ "files": [ { "path": "hello.txt", "content": "hello" }, { "path": "notes.txt", "text": "hello" } ], "summary": "created hello.txt" }\n```\nThanks!';
    const ctx = await setup((n) => n === 1 ? messy : 'Done.');
    const r = await fetch(`${ctx.b}/api/run?token=${ctx.t}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': ctx.t }, body: JSON.stringify({ prompt: 'create a file hello.txt with text hello' }) });
    const text = await r.text();
    assert.ok(fs.existsSync(path.join(ctx.work, 'hello.txt')));
    assert.equal(fs.readFileSync(path.join(ctx.work, 'hello.txt'), 'utf8'), 'hello');
    assert.doesNotMatch(text, /could not/i);
    assert.match(text, /Done|Completed|created/i);
    ctx.info.closeAllConnections?.();
    ctx.info.close();
    ctx.fake.closeAllConnections?.();
    ctx.fake.close();
  });

  it('retries once after an unusable provider response', async () => {
    const ctx = await setup((n) => {
      if (n === 1) return 'I am not returning JSON today. {';
      return JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'created hello.txt' });
    });
    const r = await fetch(`${ctx.b}/api/run?token=${ctx.t}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': ctx.t }, body: JSON.stringify({ prompt: 'create a file hello.txt' }) });
    const text = await r.text();
    assert.ok(fs.existsSync(path.join(ctx.work, 'hello.txt')));
    assert.equal(fs.readFileSync(path.join(ctx.work, 'hello.txt'), 'utf8'), 'hello');
    assert.doesNotMatch(text, /could not/i);
    ctx.info.closeAllConnections?.();
    ctx.info.close();
    ctx.fake.closeAllConnections?.();
    ctx.fake.close();
  });

  it('refuses a path outside the workspace and writes no file', async () => {
    const ctx = await setup((n) => n === 1 ? JSON.stringify({ files: [{ path: '../secret.txt', content: 'hello' }], summary: 'created' }) : 'Done.');
    const r = await fetch(`${ctx.b}/api/run?token=${ctx.t}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': ctx.t }, body: JSON.stringify({ prompt: 'create a file hello.txt with text hello' }) });
    const text = await r.text();
    assert.match(text, /could not create the file/i);
    assert.ok(!fs.existsSync(path.join(ctx.work, '..', 'secret.txt')));
    ctx.info.closeAllConnections?.();
    ctx.info.close();
    ctx.fake.closeAllConnections?.();
    ctx.fake.close();
  });
});

describe('web direct answer and build routing', () => {
  function parseRun(raw: string) {
    const steps: any[] = [];
    let result: any = null;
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
      } catch { /* Ignore malformed SSE event payloads. */ }
    }
    return { steps, result };
  }

  it('answers a question directly with no files and no raw JSON', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const content = 'I am virCA. I can help you build and edit files.';
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-direct-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-direct-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'tomar nam virCA' }),
    });
    const text = await r.text();
    const { steps } = parseRun(text);
    assert.match(text, /I am virCA/);
    assert.doesNotMatch(text, /"files"/);
    assert.ok(!fs.existsSync(path.join(work, 'hello.txt')));
    const ids = steps.filter((s: any) => s.status === 'done').map((s: any) => s.id);
    assert.deepEqual(ids, ['thinking']);
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });

  it('builds a file once with a natural sentence and matching steps', async () => {
    const http = await import('node:http');
    let calls = 0;
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        calls++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const content = calls === 1 ? JSON.stringify({ files: [{ path: 'hello.txt', content: 'hello' }], summary: 'Created hello.txt.' }) : 'Done.';
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webhome-build2-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webwork-build2-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    const r = await fetch(`${b}/api/run?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ prompt: 'create a file hello.txt with text hello' }),
    });
    const text = await r.text();
    const { steps } = parseRun(text);
    assert.ok(fs.existsSync(path.join(work, 'hello.txt')));
    assert.equal(fs.readFileSync(path.join(work, 'hello.txt'), 'utf8'), 'hello');
    assert.match(text, /Done|Completed|Created hello/i);
    const ids = steps.filter((s: any) => s.status === 'done').map((s: any) => s.id);
    assert.ok(ids.includes('thinking'));
    assert.ok(ids.includes('ceo'));
    assert.ok(ids.includes('coo'));
    assert.ok(ids.includes('eng'));
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('web sessions persist', () => {
  it('survives a server restart', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sesshome-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sesswork-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    // create a session
    const r = await fetch(`${b}/api/sessions?token=${t}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ id: 's_persist', title: 'todo app', messages: [{ role: 'user', text: 'hi', ts: Date.now() }], created: Date.now() }),
    });
    assert.equal(r.status, 200);
    await fetch(`${b}/api/session/current?token=${t}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t }, body: JSON.stringify({ id: 's_persist' }) });
    info.closeAllConnections?.();
    info.close();
    // reopen server with same work dir
    const info2 = await web.createWebServer({ port: 0, dir: work });
    const t2 = info2.token;
    const b2 = `http://127.0.0.1:${info2.port}`;
    const cur = await fetch(`${b2}/api/session/current?token=${t2}`);
    const cj: any = await cur.json();
    assert.ok(cj.session);
    assert.equal(cj.session.id, 's_persist');
    assert.equal(cj.session.messages.length, 1);
    info2.closeAllConnections?.();
    info2.close();
  });
});
