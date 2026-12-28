import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('integration tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/integration-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/integration-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intcheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });
});

describe('integration real task', () => {
  it('runs and tests endpoint with real fetch', async () => {
    const http = await import('node:http');
    const srv = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as any).port;
    const url = `http://127.0.0.1:${port}/health`;
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'integration.md', content: 'notes' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const mod: any = await import('@virca/integration-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inttask-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${fport}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runIntegrationTask({ objective: 'connect service', modelId: 'm', correlationId: 'c', invoke, cwd: dir, endpointUrl: url, envKeys: ['MISSING_ENV_KEY'] });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'integration.md')));
    assert.equal(result.endpointStatus, 200);
    assert.deepEqual(result.missingEnv, ['MISSING_ENV_KEY']);
    srv.close(); fake.close();
  });

  it('fails honestly on bad endpoint', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'x.md', content: 'y' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const mod: any = await import('@virca/integration-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intfail-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${fport}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    await assert.rejects(() => mod.runIntegrationTask({ objective: 'connect service', modelId: 'm', correlationId: 'c', invoke, cwd: dir, endpointUrl: 'http://127.0.0.1:1/nope' }), /integration endpoint failed/);
    fake.close();
  });
});
