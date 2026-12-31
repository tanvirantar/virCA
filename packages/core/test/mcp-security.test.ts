import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadMcpConfig, saveMcpConfig } from '../src/mcp.js';

describe('MCP configuration safety and usability', () => {
  it('rejects invalid server definitions and duplicate names before saving', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-save-'));
    try {
      assert.throws(() => saveMcpConfig(root, [
        { name: 'valid', command: 'node' },
        { name: 'valid', command: 'node' },
      ]), /unique/);
      assert.throws(() => saveMcpConfig(root, [
        { name: '../escape', command: 'node' },
      ]), /invalid/);
      assert.throws(() => saveMcpConfig(root, [
        { name: 'bad-timeout', command: 'node', timeoutMs: 999999 },
      ]), /invalid/);
      assert.equal(fs.existsSync(path.join(root, '.virca', 'mcp.json')), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('loads only bounded, valid project server entries and preserves safe overrides', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-load-'));
    const configDir = path.join(root, '.virca');
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, 'mcp.json'), JSON.stringify({
      servers: [
        { name: 'safe-server', command: 'node', args: ['server.js'], env: { MODE: 'safe' }, timeoutMs: 5000 },
        { name: '../unsafe', command: 'node' },
        { name: 'bad-env', command: 'node', env: { 'BAD KEY': 'value' } },
        { name: 'bad-args', command: 'node', args: ['x'.repeat(9000)] },
      ],
    }));
    try {
      assert.deepEqual(loadMcpConfig(root), [{
        name: 'safe-server', command: 'node', args: ['server.js'],
        env: { MODE: 'safe' }, disabled: false, timeoutMs: 5000,
      }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects oversized and malformed config files without throwing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-oversized-'));
    const configDir = path.join(root, '.virca');
    fs.mkdirSync(configDir, { recursive: true });
    const configPath = path.join(configDir, 'mcp.json');
    try {
      fs.writeFileSync(configPath, Buffer.alloc(1_048_577, 0x20));
      assert.deepEqual(loadMcpConfig(root), []);
      fs.writeFileSync(configPath, '{invalid json');
      assert.deepEqual(loadMcpConfig(root), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
