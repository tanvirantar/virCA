import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('quality tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/quality-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/quality-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualitycheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });

  it('throws when no checks configured', async () => {
    const mod: any = await import('@virca/quality-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualitynone-'));
    const invoke = async () => ({ text: JSON.stringify({ files: [], summary: 'done' }) });
    await assert.rejects(() => mod.runQualityTask({ objective: 'qa', modelId: 'm', correlationId: 'c', invoke, cwd: dir, commands: [] }), /no checks configured/);
  });
});

describe('quality real task', () => {
  it('runs checks and writes qa report when checks pass', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'qa-report.md', content: 'placeholder' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/quality-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualitytask-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runQualityTask({ objective: 'qa', modelId: 'm', correlationId: 'c', invoke, cwd: dir, commands: ['node -e "process.exit(0)"'] });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'qa-report.md')));
    assert.equal(result.tests[0].status, 'passed');
    fake.close();
  });

  it('fails honestly when a check fails', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/quality-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qualityfail-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    await assert.rejects(() => mod.runQualityTask({ objective: 'qa', modelId: 'm', correlationId: 'c', invoke, cwd: dir, commands: ['node -e "process.exit(1)"'] }), /quality checks failed/);
    assert.ok(fs.existsSync(path.join(dir, 'qa-report.md')));
    fake.close();
  });
});
