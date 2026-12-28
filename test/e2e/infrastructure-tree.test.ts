import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('infrastructure tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/infrastructure-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('validates files and runs a passing command', async () => {
    const mod: any = await import('@virca/infrastructure-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-infra-'));
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'config.json', content: '{"ok":true}' }], summary: 'ok' }) });
    const result = await mod.runInfrastructureTask({ objective: 'infra', modelId: 'm', correlationId: 'c', invoke, cwd, commands: ['node -e "process.exit(0)"'] });
    assert.ok(result.artifacts.includes('config.json'));
    assert.ok(result.roles.includes('Validation'));
    assert.ok(result.commands.some((c: any) => c.exitCode === 0));
    assert.ok(fs.existsSync(path.join(cwd, 'config.json')));
  });

  it('fails on invalid json', async () => {
    const mod: any = await import('@virca/infrastructure-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-infra-'));
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'config.json', content: '{bad' }], summary: 'bad' }) });
    await assert.rejects(() => mod.runInfrastructureTask({ objective: 'infra', modelId: 'm', correlationId: 'c', invoke, cwd }), /invalid JSON/);
  });

  it('fails on failing command', async () => {
    const mod: any = await import('@virca/infrastructure-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-infra-'));
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'config.json', content: '{"ok":true}' }], summary: 'ok' }) });
    await assert.rejects(() => mod.runInfrastructureTask({ objective: 'infra', modelId: 'm', correlationId: 'c', invoke, cwd, commands: ['node -e "process.exit(2)"'] }), /infrastructure checks failed/);
  });
});