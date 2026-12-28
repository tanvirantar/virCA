import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('engineering tree roles', () => {
  it('review rejects empty file changes', async () => {
    const mod = await import('../../CEO/COO/Department/Engineering/pipeline.js');
    assert.throws(() => mod.review([{ path: 'a.txt', content: '' }]), /empty file/);
  });

  it('runChecks records passed for written files', async () => {
    const mod = await import('../../CEO/COO/Department/Engineering/pipeline.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engtree-'));
    fs.writeFileSync(path.join(dir, 'x.txt'), 'hi');
    const res = mod.runChecks([{ path: 'x.txt', content: 'hi' }], dir);
    assert.equal(res[0]!.status, "passed");
  });

  it('intake rejects empty objective', async () => {
    const mod = await import('../../CEO/COO/Department/Engineering/pipeline.js');
    assert.throws(() => mod.intake(''), /empty objective/);
  });
});
describe('engineering real task', () => {
  it('runs through roles, writes files, records roles', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'eng.txt', content: 'hi' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('../../CEO/COO/Department/Engineering/pipeline.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engtask-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const result = await mod.runEngineeringTask({ objective: 'build', modelId: 'm', correlationId: 'c', invoke, cwd: dir });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'eng.txt')));
    assert.equal(result.tests[0].status, 'passed');
    fake.close();
  });

  it('fails honestly when check fails', async () => {
    const mod: any = await import('../../CEO/COO/Department/Engineering/pipeline.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engfail-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.txt', content: 'x' }], dir), /check failed/);
  });
});
