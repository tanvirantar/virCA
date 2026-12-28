import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('research tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/research-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/research-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'researchcheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });
});

describe('research real task', () => {
  it('runs and writes report with sources', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ subQuestions: ['q1'], findings: [{ claim: 'fact', source: 'README.md', confidence: 0.8 }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/research-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'researchtask-'));
    fs.writeFileSync(path.join(dir, 'README.md'), 'hello');
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runResearchTask({ objective: 'research x', modelId: 'm', correlationId: 'c', invoke, cwd: dir, contextFiles: ['README.md'] });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'research-report.md')));
    assert.equal(result.tests[0].status, 'passed');
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].source, 'README.md');
    fake.close();
  });

  it('fails honestly when finding has no source', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ subQuestions: ['q1'], findings: [{ claim: 'fact', source: '', confidence: 0.8 }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/research-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'researchfail-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    await assert.rejects(() => mod.runResearchTask({ objective: 'research x', modelId: 'm', correlationId: 'c', invoke, cwd: dir }), /finding without source/);
    fake.close();
  });
});
