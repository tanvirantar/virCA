import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('security tree roles', () => {
  it('intake rejects empty objective', async () => {
    const mod: any = await import('@virca/security-department');
    assert.throws(() => mod.intake(''), /empty objective/);
  });

  it('scans a clean project and writes a report', async () => {
    const mod: any = await import('@virca/security-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-sec-'));
    fs.writeFileSync(path.join(cwd, 'safe.ts'), 'export const answer = 42;\n');
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'security-report.md', content: 'clean' }], summary: 'clean' }) });
    const result = await mod.runSecurityTask({ objective: 'audit', modelId: 'm', correlationId: 'c', invoke, cwd });
    assert.ok(result.artifacts.includes('security-report.md'));
    assert.ok(result.roles.includes('Scan'));
    assert.equal(result.findings.length, 0);
    assert.ok(fs.existsSync(path.join(cwd, 'security-report.md')));
  });

  it('fails honestly when findings exist above threshold', async () => {
    const mod: any = await import('@virca/security-department');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-sec-'));
    fs.writeFileSync(path.join(cwd, 'bad.ts'), 'const password = "supersecretvalue";\n');
    const invoke = async () => ({ text: JSON.stringify({ files: [{ path: 'security-report.md', content: 'bad' }], summary: 'bad' }) });
    await assert.rejects(() => mod.runSecurityTask({ objective: 'audit', modelId: 'm', correlationId: 'c', invoke, cwd }), /security findings above threshold/);
    assert.ok(fs.existsSync(path.join(cwd, 'security-report.md')));
  });
});