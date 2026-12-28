import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('data tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/data-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/data-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datacheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });
});

describe('data real task', () => {
  it('runs and writes analysis from JSON data', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ analysis: 'two records', files: [{ path: 'data-output.md', content: 'result' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/data-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datatask-'));
    fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify([{ a: 1 }, { a: 2 }]));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runDataTask({ objective: 'analyze data', modelId: 'm', correlationId: 'c', invoke, cwd: dir });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'data-output.md')));
    assert.equal(result.tests[0].status, 'passed');
    assert.equal(result.recordCount, 2);
    assert.deepEqual(result.columns, ['a']);
    fake.close();
  });

  it('fails honestly when no data file', async () => {
    const mod: any = await import('@virca/data-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datanone-'));
    const invoke = async () => ({ text: '{}' });
    await assert.rejects(() => mod.runDataTask({ objective: 'analyze data', modelId: 'm', correlationId: 'c', invoke, cwd: dir }), /no input data file found/);
  });

  it('fails honestly on invalid JSON', async () => {
    const mod: any = await import('@virca/data-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'databad-'));
    fs.writeFileSync(path.join(dir, 'data.json'), '{bad');
    const invoke = async () => ({ text: '{}' });
    await assert.rejects(() => mod.runDataTask({ objective: 'analyze data', modelId: 'm', correlationId: 'c', invoke, cwd: dir }), /invalid JSON/);
  });

  it('fails honestly on empty data', async () => {
    const mod: any = await import('@virca/data-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dataempty-'));
    fs.writeFileSync(path.join(dir, 'data.json'), '[]');
    const invoke = async () => ({ text: '{}' });
    await assert.rejects(() => mod.runDataTask({ objective: 'analyze data', modelId: 'm', correlationId: 'c', invoke, cwd: dir }), /no records/);
  });
});
