import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('creative tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/creative-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/creative-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creativecheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });
});

describe('creative real task', () => {
  it('runs and validates SVG plus required markdown sections', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'diagram.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>' }, { path: 'copy.md', content: '# Title\n\n## Overview\n\nHello' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/creative-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creativetask-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runCreativeTask({ objective: 'design assets', modelId: 'm', correlationId: 'c', invoke, cwd: dir, requiredSections: ['## Overview'] });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'diagram.svg')));
    assert.ok(fs.existsSync(path.join(dir, 'copy.md')));
    assert.equal(result.tests[0].status, 'passed');
    fake.close();
  });

  it('fails honestly on invalid SVG', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'bad.svg', content: '<svg><rect></svg>' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/creative-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creativefail-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    await assert.rejects(() => mod.runCreativeTask({ objective: 'design assets', modelId: 'm', correlationId: 'c', invoke, cwd: dir }), /invalid XML/);
    fake.close();
  });

  it('fails honestly on missing required section', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'copy.md', content: '# Title' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/creative-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creativemiss-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    await assert.rejects(() => mod.runCreativeTask({ objective: 'design assets', modelId: 'm', correlationId: 'c', invoke, cwd: dir, requiredSections: ['## Overview'] }), /missing section/);
    fake.close();
  });
});
