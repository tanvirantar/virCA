import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('models tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/models-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('runChecks fails on missing file', async () => {
    const mod: any = await import('@virca/models-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelcheck-'));
    assert.throws(() => mod.runChecks([{ path: 'missing.md', content: 'x' }], dir), /check failed/);
  });
});

describe('models real task', () => {
  it('runs and writes recommendation', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ selectedModelId: 'm1', reason: 'best fit', summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/models-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modeltask-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const availableModels = [{ internalId: 'm1', capabilities: ['chat'], contextWindow: 1000, cost: { inputPerMTok: 1, outputPerMTok: 1 }, provider: 'fake', providerInstance: createFakeProvider() }];
    const result = await mod.runModelsTask({ objective: 'choose model', modelId: 'm', correlationId: 'c', invoke, cwd: dir, availableModels });
    assert.ok(Array.isArray(result.roles) && result.roles.length >= 4);
    assert.ok(fs.existsSync(path.join(dir, 'model-recommendation.md')));
    assert.equal(result.tests[0].status, 'passed');
    assert.equal(result.selectedModelId, 'm1');
    fake.close();
  });

  it('fails honestly when selected model is not configured', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ selectedModelId: 'nope', reason: 'x', summary: 'y' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as any).port;
    const mod: any = await import('@virca/models-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelfail-'));
    const invoke = async (prompt: string) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: prompt }] }) });
      const j: any = await r.json();
      return { text: j.choices[0].message.content };
    };
    const availableModels = [{ internalId: 'm1', capabilities: ['chat'], contextWindow: 1000, cost: { inputPerMTok: 1, outputPerMTok: 1 }, provider: 'fake', providerInstance: createFakeProvider() }];
    await assert.rejects(() => mod.runModelsTask({ objective: 'choose model', modelId: 'm', correlationId: 'c', invoke, cwd: dir, availableModels }), /not configured/);
    fake.close();
  });

  it('fails honestly when no configured models', async () => {
    const mod: any = await import('@virca/models-department');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelnone-'));
    const invoke = async () => ({ text: '{}' });
    await assert.rejects(() => mod.runModelsTask({ objective: 'choose model', modelId: 'm', correlationId: 'c', invoke, cwd: dir, availableModels: [] }), /no configured models/);
  });
});
