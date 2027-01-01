import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { saveMcpConfig, startMcpServers } from '../src/mcp.js';

test('MCP server process is not spawned when startup approval is denied', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-approval-'));
  try {
    saveMcpConfig(root, [{
      name: 'blocked-server',
      command: 'virca-command-that-must-not-be-spawned',
      args: [],
    }]);
    let asked = false;
    const statuses = await startMcpServers(root, async (config) => {
      asked = config.name === 'blocked-server';
      return false;
    });
    assert.equal(asked, true);
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0]?.status, 'failed');
    assert.equal(statuses[0]?.error, 'startup approval denied');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
