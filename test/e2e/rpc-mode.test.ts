import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

describe('rpc mode emits events', () => {
  it('streams session, tool and done events', async () => {
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [
          { id: '1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'x.txt', content: 'hi' }) } },
        ] }, finish_reason: 'tool_calls' }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-home-'));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-work-'));
    const cfgPath = path.join(work, 'virCA.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      profile: 'development', persistence: { driver: 'file', dir: '.virca' }, logging: { level: 'info' },
      limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 },
      providers: { provider: { kind: 'fake' } },
      org: { enabledDepartments: ['Models','Engineering','Research','Data','Integration','Creative','Quality','Security','Infrastructure','Experience'] },
    }));
    // auth
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));

    const proc = spawn(process.execPath, ['dist/packages/cli/src/main.js', 'run', '--mode', 'rpc', '--dir', work], {
      cwd: path.resolve('/workspace/chats/609f29f213d4fdee599b4b0d/virca-repo'),
      env: { ...process.env, HOME: tmp },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => { out += d.toString(); });
    proc.stderr.on('data', (d) => { err += d.toString(); });

    proc.stdin.write(JSON.stringify({ type: 'prompt', text: 'write a file' }) + '\n');

    await new Promise((r) => setTimeout(r, 1500));
    proc.stdin.write(JSON.stringify({ type: 'cancel' }) + '\n');
    await new Promise((r) => setTimeout(r, 500));
    proc.stdin.end();

    await new Promise((r) => setTimeout(r, 500));
    try { proc.kill(); } catch {}

    assert.match(out, /session_start/);
    assert.match(out, /tool_start/);
    assert.match(out, /done/);
    fake.close();
  });
});