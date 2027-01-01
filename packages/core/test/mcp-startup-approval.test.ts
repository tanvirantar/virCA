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


test('direct MCP connection fails closed when no approval is supplied', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-no-approval-'));
  try {
    const { connectMcpServer } = await import('../src/mcp.js');
    const status = await connectMcpServer({ name: 'unapproved', command: 'must-not-spawn' }, async () => false);
    assert.equal(status.status, 'failed');
    assert.equal(status.error, 'startup approval denied');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('denying a repeated MCP startup cleans up the previously connected process', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-mcp-restart-denied-'));
  const marker = path.join(root, 'stopped');
  try {
    const script = [
      "const fs=require('node:fs');",
      "process.on('SIGTERM',()=>{fs.writeFileSync("+JSON.stringify(marker)+",'stopped');process.exit(0)});",
      "let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{input+=chunk;let i;while((i=input.indexOf(String.fromCharCode(10)))>=0){const line=input.slice(0,i);input=input.slice(i+1);try{const m=JSON.parse(line);if(m.id!==undefined){const result=m.method==='initialize'?{protocolVersion:'2024-11-05',capabilities:{},serverInfo:{name:'test',version:'1'}}:{tools:[]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+String.fromCharCode(10))}}catch{}}});",
    ].join("");
    saveMcpConfig(root, [{ name: 'repeat-server', command: process.execPath, args: ['-e', script] }]);
    const { connectMcpServer } = await import('../src/mcp.js');
    const connected = await connectMcpServer({ name: 'repeat-server', command: process.execPath, args: ['-e', script] }, async () => true);
    assert.equal(connected.status, 'connected');
    const denied = await startMcpServers(root, async () => false);
    assert.equal(denied[0]?.error, 'startup approval denied');
    for (let i = 0; i < 50 && !fs.existsSync(marker); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fs.existsSync(marker), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
