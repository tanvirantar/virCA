import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

describe('provider timeout', () => {
  let serverInfo: any;
  let baseUrl: string;
  let token: string;
  let mock: any;
  const originalHome = process.env.HOME;
  const originalProviderTestTimeout = process.env.VIRCA_PROVIDER_TEST_TIMEOUT_MS;

  before(async () => {
    process.env.VIRCA_PROVIDER_TEST_TIMEOUT_MS = '500';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ptimeout-home-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ptimeout-work-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    mock = http.createServer(async (req, res) => {
      if (req.url && req.url.startsWith('/v1/chat/completions')) {
        await new Promise(() => {});
        return;
      }
      if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'm' }] })); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((resolve, reject) => {
      mock.once('error', reject);
      mock.listen(0, '127.0.0.1', resolve);
    });
    const address = mock.address();
    if (!address || typeof address === 'string') throw new Error('Mock provider did not bind to a TCP port.');
    const mbase = `http://127.0.0.1:${address.port}/v1`;
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p_h', name: 'hang', kind: 'openai', preset: 'custom', baseUrl: mbase, apiKey: 'k', model: 'm', models: ['m'], disabledModels: [] }],
      activeProviderId: 'p_h', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    fs.chmodSync(authPath, 0o600);
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    serverInfo = await web.createWebServer({ port: 0, dir: work });
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
    token = serverInfo.token;
  });

  after(() => {
    if (serverInfo) {
      try { serverInfo.closeAllConnections?.(); } catch { /* Server may already be closed. */ }
      serverInfo.close();
    }
    if (mock) {
      // The hanging-provider fixture intentionally leaves its request pending; close sockets
      // explicitly so the Node test worker can exit after the timeout assertion.
      mock.closeAllConnections();
      mock.close();
    }
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalProviderTestTimeout === undefined) delete process.env.VIRCA_PROVIDER_TEST_TIMEOUT_MS;
    else process.env.VIRCA_PROVIDER_TEST_TIMEOUT_MS = originalProviderTestTimeout;
  });

  it('hanging provider times out and server lives', async () => {
    const r = await fetch(`${baseUrl}/api/providers/p_h/test?token=${token}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Virca-Token': token },
      body: JSON.stringify({}),
    });
    const j: any = await r.json();
    assert.equal(j.ok, false);
    assert.match(String(j.error), /timed out after 500ms/i);
    const r2 = await fetch(`${baseUrl}/api/state?token=${token}`);
    assert.equal(r2.status, 200);
  });
});
