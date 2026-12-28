import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('experience tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/experience-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('finds UI files and scans for issues', async () => {
    const mod: any = await import('@virca/experience-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-expe-'));
    fs.writeFileSync(path.join(cwd, 'index.html'), '<html><body><img src="a.png"></body></html>');
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'ux-report.md', content: 'report' }], summary: 'report' }) });
    const result = await mod.runExperienceTask({ objective: 'review', modelId: 'm', correlationId: 'c', invoke, cwd });
    assert.ok(result.artifacts.includes('ux-report.md'));
    assert.ok(result.roles.includes('Scan'));
    assert.ok(result.findings.length > 0);
  });

  it('fails when no UI files found', async () => {
    const mod: any = await import('@virca/experience-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-expe-'));
    const invoke = async () => ({ text: JSON.stringify({ files: [], summary: '' }) });
    await assert.rejects(() => mod.runExperienceTask({ objective: 'review', modelId: 'm', correlationId: 'c', invoke, cwd }), /no UI files found/);
  });
});