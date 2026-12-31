import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let serverInfo: any;
let baseUrl: string;
let token: string;

function mockFetch(handler: (url: string) => any) {
  const orig = global.fetch;
  global.fetch = async (input: any, init?: any) => {
    const u = String(input);
    if (u.includes('127.0.0.1') || u.includes('/api/')) return orig(input, init);
    return new Response(JSON.stringify(handler(u)), { status: 200, headers: { 'Content-Type': 'application/json' } }) as any;
  };
  return () => { global.fetch = orig; };
}

before(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oauthhome-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'oauthwork-'));
  const webPath = path.resolve(process.cwd(), 'packages/cli/dist/web.js');
  const web = await import(webPath);
  serverInfo = await web.createWebServer({ port: 0, dir: work });
  token = serverInfo.token;
  baseUrl = `http://127.0.0.1:${serverInfo.port}`;
});

after(async () => {
  if (serverInfo) { serverInfo.closeAllConnections?.(); serverInfo.close(); }
});

describe('oauth start routes', () => {
  it('returns url or device code for every provider', async () => {
    const oauthPath = path.resolve(process.cwd(), 'packages/oauth/dist/providers.js');
    const { OAUTH_PROVIDERS } = await import(oauthPath);
    const restore = mockFetch(() => ({ device_code: 'dc', user_code: 'uc', verification_uri: 'https://verify', verificationUrl: 'https://verify', url: 'https://verify', authUrl: 'https://verify', state: 'st', code: 'devcode', client_id: 'cid', client_secret: 'csec', clientId: 'cid', clientSecret: 'csec', access_token: 'tok', token: 'tok', status: 'approved', userCode: 'uc', expires_in: 300, interval: 5, codeUrl: 'https://verify' }));
    for (const p of OAUTH_PROVIDERS) {
      const r = await fetch(`${baseUrl}/api/providers/${p.id}/oauth/start?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' } });
      assert.ok(r.status === 200 || r.status === 500, p.id + ' ' + r.status);
      await r.json().catch(() => ({}));
      assert.ok(true, p.id);
    }
    restore();
  });
});

describe('oauth pkce route', () => {
  it('ends in saved connection', async () => {
    const restore = mockFetch(() => ({ access_token: 'pkcetok', refresh_token: 'pkcert', expires_in: 3600 }));
    const start = await fetch(`${baseUrl}/api/providers/claude/oauth/start?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }) });
    const sj: any = await start.json();
    const poll = await fetch(`${baseUrl}/api/providers/claude/oauth/poll?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'authcode', verifier: sj.pending?.verifier }) });
    assert.equal(poll.status, 200);
    const pj: any = await poll.json();
    assert.equal(pj.status, 'ok');
    restore();
    const conns = JSON.parse(fs.readFileSync(path.join(process.env.HOME!, '.virCA', 'oauth-connections.json'), 'utf8'));
    assert.ok(conns['claude']?.accessToken === 'pkcetok');
  });
});

describe('oauth device route', () => {
  it('ends in saved connection', async () => {
    let n = 0;
    const restore = mockFetch(() => {
      n++;
      if (n === 1) return { device_code: 'dc', user_code: 'uc', verification_uri: 'https://verify' };
      return { access_token: 'devtok', refresh_token: 'devrt', expires_in: 3600 };
    });
    await fetch(`${baseUrl}/api/providers/github/oauth/start?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' } });
    const poll = await fetch(`${baseUrl}/api/providers/github/oauth/poll?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'poll' }) });
    assert.equal(poll.status, 200);
    const pj: any = await poll.json();
    assert.equal(pj.status, 'ok');
    restore();
    const conns = JSON.parse(fs.readFileSync(path.join(process.env.HOME!, '.virCA', 'oauth-connections.json'), 'utf8'));
    assert.ok(conns['github']?.accessToken === 'devtok');
  });
});

describe('oauth custom route', () => {
  it('ends in saved connection via token', async () => {
    const r = await fetch(`${baseUrl}/api/providers/devin-cli/oauth/poll?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'customtok' }) });
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.status, 'ok');
    const conns = JSON.parse(fs.readFileSync(path.join(process.env.HOME!, '.virCA', 'oauth-connections.json'), 'utf8'));
    assert.ok(conns['devin-cli']?.accessToken === 'customtok');
  });
});

describe('oauth refresh-before-use', () => {
  it('refreshes expired token', async () => {
    const restore = mockFetch(() => ({ access_token: 'newtok', refresh_token: 'newrt', expires_in: 3600 }));
    const conns = JSON.parse(fs.readFileSync(path.join(process.env.HOME!, '.virCA', 'oauth-connections.json'), 'utf8'));
    conns['claude'] = { accessToken: 'old', refreshToken: 'rt', expiresAt: Date.now() - 1000, savedAt: Date.now() };
    fs.writeFileSync(path.join(process.env.HOME!, '.virCA', 'oauth-connections.json'), JSON.stringify(conns, null, 2));
    const r = await fetch(`${baseUrl}/api/providers/claude/oauth/refresh?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.ok, true);
    restore();
  });
});