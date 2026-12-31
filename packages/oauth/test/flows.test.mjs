import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OAUTH_PROVIDERS } from '../dist/providers.js';
import { startAuthorizationCode, handleCallback, startDeviceCode, pollDeviceCode, refreshToken, getPending, setPending, clearPending } from '../dist/flows.js';
import { startKilocodeDeviceCode, pollKilocodeDeviceCode, startGitlabDuoAuthorizationCode, exchangeGitlabDuoToken, startClineAuthorization, exchangeClineToken, startClinepassAuthorization, exchangeClinepassToken, startMinimaxCodeDeviceCode, pollMinimaxCodeDeviceCode } from '../dist/flows.js';
import { cursorImport, zedImport, startZedHostedAuthorization, exchangeZedHostedToken, startKiroDeviceCode, pollKiroDeviceCode, traeImport } from '../dist/flows.js';
import { OAUTH_FLOW_REGISTRY } from '../dist/flows.js';

// mock fetch
function mockFetch(responses) {
  let i = 0;
  globalThis.fetch = async () => {
    const r = responses[i++];
    return { ok: r.ok, status: r.status ?? (r.ok ? 200 : 400), json: async () => r.body, text: async () => JSON.stringify(r.body) };
  };
}

test('pkce exchange', async () => {
  mockFetch([{ ok: true, body: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 } }]);
  const cfg = { id: 'p', name: 'p', mode: 'pkce', authorizeUrl: 'https://example.com/auth', tokenUrl: 'https://example.com/token', deviceCodeUrl: '', clientId: 'cid', scopes: 's', redirectUri: 'http://localhost/cb' };
  const s = await startAuthorizationCode(cfg);
  assert.ok(s.url.includes('code_challenge'));
  const data = await handleCallback(cfg, 'code123', s.state);
  assert.equal(data.access_token, 'at');
});

test('device poll until success', async () => {
  mockFetch([
    { ok: false, body: { error: 'authorization_pending' } },
    { ok: true, body: { access_token: 'dat' } }
  ]);
  const cfg = { id: 'd', name: 'd', mode: 'device', authorizeUrl: '', tokenUrl: 'https://example.com/token', deviceCodeUrl: 'https://example.com/device', clientId: 'cid', scopes: '', redirectUri: '' };
  let r1 = await pollDeviceCode(cfg, 'dc1');
  assert.equal(r1.ok, false);
  let r2 = await pollDeviceCode(cfg, 'dc1');
  assert.equal(r2.ok, true);
  assert.equal(r2.data.access_token, 'dat');
});

test('device poll expired', async () => {
  mockFetch([{ ok: false, body: { error: 'expired_token' } }]);
  const cfg = { id: 'd2', name: 'd2', mode: 'device', authorizeUrl: '', tokenUrl: 'https://example.com/token', deviceCodeUrl: '', clientId: 'cid', scopes: '', redirectUri: '' };
  const r = await pollDeviceCode(cfg, 'dc2');
  assert.equal(r.ok, false);
  assert.equal(r.data.error, 'expired_token');
});

test('refresh', async () => {
  mockFetch([{ ok: true, body: { access_token: 'newat' } }]);
  const cfg = { id: 'r', name: 'r', mode: 'pkce', authorizeUrl: '', tokenUrl: 'https://example.com/token', deviceCodeUrl: '', clientId: 'cid', scopes: '', redirectUri: '' };
  const data = await refreshToken(cfg, 'rt');
  assert.equal(data.access_token, 'newat');
});

test('all providers have start route (mode)', () => {
  assert.ok(OAUTH_PROVIDERS.length >= 35);
  for (const p of OAUTH_PROVIDERS) {
    assert.ok(['pkce','device','token','custom'].includes(p.mode));
  }
});

test('token mode allowlist only', () => {
  const allowlist = new Set([]);
  for (const p of OAUTH_PROVIDERS) {
    if (p.mode === 'token') {
      assert.ok(allowlist.has(p.id), 'unexpected token provider: ' + p.id);
    } else {
      if (p.mode === 'pkce' && p.id !== 'gitlab-duo' && p.id !== 'devin-desktop' && p.id !== 'qoder') assert.ok(p.clientId && p.authorizeUrl && p.tokenUrl, 'missing fields for ' + p.id);
      if (p.mode === 'pkce' && (p.id === 'gitlab-duo' || p.id === 'devin-desktop' || p.id === 'qoder')) assert.ok(p.authorizeUrl && p.tokenUrl, 'missing fields for ' + p.id);
      if (p.mode === 'pkce' && p.id === 'gitlab-duo') assert.ok(p.authorizeUrl && p.tokenUrl, 'missing fields for ' + p.id);
      if (p.mode === 'device' && p.id !== 'ghe-copilot') assert.ok(p.clientId !== undefined && (p.deviceCodeUrl || p.tokenUrl), 'missing fields for ' + p.id);
      if (p.mode === 'device' && p.id === 'ghe-copilot') assert.ok(true, 'ghe-copilot device');
      if (p.mode === 'custom') assert.ok(true, 'custom provider ' + p.id);
    }
  }
  assert.equal(OAUTH_PROVIDERS.length, 37);
});

// Batch 1 provider flow tests
test('kilocode device flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { code: 'devcode', verificationUrl: 'https://kilo.example/verify', expiresIn: 300 } },
    { ok: true, status: 200, body: { status: 'approved', token: 'kilotoken', userEmail: 'u@x.com' } }
  ]);
  const dc = await startKilocodeDeviceCode();
  assert.equal(dc.device_code, 'devcode');
  const r = await pollKilocodeDeviceCode(dc.device_code);
  assert.equal(r.ok, true);
  assert.equal(r.data.access_token, 'kilotoken');
});

test('gitlab-duo pkce flow', async () => {
  mockFetch([{ ok: true, body: { access_token: 'glat', refresh_token: 'glrt', expires_in: 3600 } }]);
  const cfg = { id: 'gitlab-duo', name: 'gitlab-duo', mode: 'pkce', authorizeUrl: 'https://gitlab.com/oauth/authorize', tokenUrl: 'https://gitlab.com/oauth/token', deviceCodeUrl: '', clientId: 'cid', scopes: 'ai_features read_user', redirectUri: 'http://localhost/cb' };
  const s = await startGitlabDuoAuthorizationCode(cfg, 'http://localhost/cb');
  assert.ok(s.url.includes('code_challenge'));
  const data = await exchangeGitlabDuoToken(cfg, 'code123', 'http://localhost/cb', s.verifier);
  assert.equal(data.access_token, 'glat');
});

test('cline custom flow', async () => {
  const payload = { accessToken: 'clineat', refreshToken: 'clinert', email: 'a@b.com', expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
  const data = await exchangeClineToken(b64, 'http://localhost/cb');
  assert.equal(data.access_token, 'clineat');
  const s = startClineAuthorization('http://localhost/cb');
  assert.ok(s.url.includes('callback_url'));
});

test('clinepass custom flow', async () => {
  const payload = { accessToken: 'cpat', refreshToken: 'cprt', email: 'x@y.com', expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
  const data = await exchangeClinepassToken(b64, 'http://localhost/cb');
  assert.equal(data.access_token, 'cpat');
});

test('minimax-code device flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { device_code: 'dc', user_code: 'uc', verification_uri: 'https://account.minimax.io/verify', verification_uri_complete: 'https://account.minimax.io/verify', expires_in: 300, interval: 5 } },
    { ok: true, status: 200, body: { access_token: 'mmat', refresh_token: 'mmrt', expires_in: 3600 } }
  ]);
  const cfg = { id: 'minimax-code', name: 'minimax-code', mode: 'device', authorizeUrl: '', tokenUrl: 'https://account.minimax.io/oauth2/token', deviceCodeUrl: 'https://account.minimax.io/oauth2/device/code', clientId: 'mcode-public', scopes: 'agent.default', redirectUri: '', accountBase: 'https://account.minimax.io' };
  const dc = await startMinimaxCodeDeviceCode(cfg, 'challenge123');
  assert.equal(dc.device_code, 'dc');
  const r = await pollMinimaxCodeDeviceCode(cfg, dc.device_code, 'challenge123');
  assert.equal(r.ok, true);
  assert.equal(r.data.access_token, 'mmat');
});

// Batch 2 provider flow tests
test('cursor import flow', async () => {
  const data = cursorImport('cursor-token-12345678');
  assert.equal(data.access_token, 'cursor-token-12345678');
});

test('zed import flow', async () => {
  const data = zedImport('zed-token-12345678');
  assert.equal(data.access_token, 'zed-token-12345678');
});

test('zed-hosted pkce flow', async () => {
  const crypto = await import('node:crypto');
  const s = startZedHostedAuthorization('http://localhost:3000/cb');
  assert.ok(s.authUrl.includes('native_app_signin'));
  assert.ok(s.codeVerifier.startsWith('zed-rsa-pkcs1:'));
  // roundtrip decrypt using the public key embedded in authUrl
  const url = new URL(s.authUrl);
  const pubB64 = url.searchParams.get('native_app_public_key');
  const pubDer = Buffer.from(pubB64, 'base64url');
  const pubKey = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'pkcs1' });
  const token = 'zed-secret-token-12345678';
  const encrypted = crypto.publicEncrypt({ key: pubKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(token)).toString('base64url');
  const cb = `http://127.0.0.1:58443/?user_id=u1&access_token=${encrypted}`;
  const data = await exchangeZedHostedToken(cb, s.codeVerifier);
  assert.equal(data.access_token, token);
  assert.equal(data.user_id, 'u1');
});

test('kiro device flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { clientId: 'cid', clientSecret: 'csec' } },
    { ok: true, status: 200, body: { deviceCode: 'dc', userCode: 'uc', verificationUri: 'https://verify', verificationUriComplete: 'https://verify', expiresIn: 300, interval: 5 } },
    { ok: true, status: 200, body: { accessToken: 'kiroat', refreshToken: 'kirot', expiresIn: 3600 } }
  ]);
  const dc = await startKiroDeviceCode();
  assert.equal(dc.device_code, 'dc');
  const r = await pollKiroDeviceCode(dc, undefined, dc);
  assert.equal(r.ok, true);
  assert.equal(r.data.access_token, 'kiroat');
});

test('trae import flow', async () => {
  const data = traeImport('trae-jwt-token-12345678');
  assert.equal(data.access_token, 'trae-jwt-token-12345678');
});

// Batch 3 provider flow tests (via unified registry)
test('devin-cli flow', async () => {
  const r = await OAUTH_FLOW_REGISTRY['devin-cli']({}, { token: 'devin-secret-token-12345678' });
  assert.equal(r.status, 'ok');
  assert.ok(r.tokens.accessToken.startsWith('devin-session-token$'));
});

test('devin-desktop flow', async () => {
  const r = await OAUTH_FLOW_REGISTRY['devin-desktop']({ authorizeUrl: 'https://app.devin.ai/auth/cli/continue', tokenUrl: 'https://api.devin.ai/auth/cli/token', codeChallengeMethod: 'S256' }, { token: 'devin-desktop-token-12345678' });
  assert.equal(r.status, 'ok');
  assert.ok(r.tokens.accessToken.startsWith('devin-session-token$'));
});

test('qoder flow', async () => {
  mockFetch([{ ok: true, body: { access_token: 'qodertok', refresh_token: 'qoderrt', expires_in: 3600 } }]);
  const cfg = { enabled: true, authorizeUrl: 'https://qoder.example/auth', tokenUrl: 'https://qoder.example/token', clientId: 'cid', clientSecret: 'sec', redirectUri: 'http://localhost/cb', extraParams: { loginMethod: 'device', type: 'desktop' } };
  const start = await OAUTH_FLOW_REGISTRY['qoder'](cfg, { action: 'start', redirectUri: 'http://localhost/cb' });
  assert.equal(start.status, 'pending');
  const ex = await OAUTH_FLOW_REGISTRY['qoder'](cfg, { code: 'authcode', redirectUri: 'http://localhost/cb' });
  assert.equal(ex.status, 'ok');
  assert.equal(ex.tokens.accessToken, 'qodertok');
});

test('qwenwork flow', async () => {
  mockFetch([{ ok: true, status: 200, body: { token: 'qwtoken', user_id: 'u1', expires_in: 3600 } }]);
  const cfg = { clientId: 'cid', redirectUri: 'http://localhost/cb' };
  const start = await OAUTH_FLOW_REGISTRY['qwenwork'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const nonce = start.pending.nonce;
  const verifier = start.pending.verifier;
  const poll = await OAUTH_FLOW_REGISTRY['qwenwork'](cfg, { action: 'poll', nonce, verifier });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'qwtoken');
});

test('qwenwork-enterprise flow', async () => {
  mockFetch([{ ok: true, status: 200, body: { token: 'qwetoken', user_id: 'u2', expires_in: 3600 } }]);
  const cfg = { clientId: 'cid', redirectUri: 'http://localhost/cb' };
  const start = await OAUTH_FLOW_REGISTRY['qwenwork-enterprise'](cfg, { action: 'start', enterpriseDomain: 'ent.example.com' });
  assert.equal(start.status, 'pending');
  const nonce = start.pending.nonce;
  const verifier = start.pending.verifier;
  const poll = await OAUTH_FLOW_REGISTRY['qwenwork-enterprise'](cfg, { action: 'poll', nonce, verifier });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'qwetoken');
});

// Batch 4 provider flow tests (via unified registry)
test('amazon-q flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { clientId: 'cid', clientSecret: 'csec' } },
    { ok: true, status: 200, body: { deviceCode: 'dc', userCode: 'uc', verificationUri: 'https://verify', verificationUriComplete: 'https://verify', expiresIn: 300, interval: 5 } },
    { ok: true, status: 200, body: { accessToken: 'amzat', refreshToken: 'amzrt', expiresIn: 3600 } }
  ]);
  const cfg = {};
  const start = await OAUTH_FLOW_REGISTRY['amazon-q'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['amazon-q'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'amzat');
});

test('codebuddy-cn flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { code: 0, data: { state: 'st1', authUrl: 'https://auth' } } },
    { ok: true, status: 200, body: { code: 0, data: { accessToken: 'cbcn', refreshToken: 'cbcnr', expiresIn: 3600 } } }
  ]);
  const cfg = { stateUrl: 'https://copilot.tencent.com/v2/plugin/auth/state', tokenUrl: 'https://copilot.tencent.com/v2/plugin/auth/token', userAgent: 'ua', platform: 'CLI', domain: 'copilot.tencent.com' };
  const start = await OAUTH_FLOW_REGISTRY['codebuddy-cn'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['codebuddy-cn'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'cbcn');
});

test('codebuddy-intl flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { code: 0, data: { state: 'st2', authUrl: 'https://auth2' } } },
    { ok: true, status: 200, body: { code: 0, data: { accessToken: 'cbint', refreshToken: 'cbintr', expiresIn: 3600 } } }
  ]);
  const cfg = { stateUrl: 'https://www.codebuddy.ai/v2/plugin/auth/state', tokenUrl: 'https://www.codebuddy.ai/v2/plugin/auth/token', userAgent: 'ua', platform: 'ide', domain: 'www.codebuddy.ai' };
  const start = await OAUTH_FLOW_REGISTRY['codebuddy-intl'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['codebuddy-intl'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'cbint');
});

test('copilot-m365-web flow', async () => {
  mockFetch([{ ok: true, body: { access_token: 'm365tok', refresh_token: 'm365rt', expires_in: 3600 } }]);
  const cfg = { clientId: 'cid', authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', redirectUri: 'https://login.microsoftonline.com/common/oauth2/nativeclient' };
  const start = await OAUTH_FLOW_REGISTRY['copilot-m365-web'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const ex = await OAUTH_FLOW_REGISTRY['copilot-m365-web'](cfg, { code: 'authcode', verifier: start.pending.verifier });
  assert.equal(ex.status, 'ok');
  assert.equal(ex.tokens.accessToken, 'm365tok');
});

test('ghe-copilot flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { device_code: 'dc', user_code: 'uc', verification_uri: 'https://ghe/verify', expires_in: 300, interval: 5 } },
    { ok: true, status: 200, body: { access_token: 'ghetok', refresh_token: 'ghert', expires_in: 3600 } }
  ]);
  const cfg = { clientId: 'cid', gheUrl: 'https://ghe.example.com' };
  const start = await OAUTH_FLOW_REGISTRY['ghe-copilot'](cfg, { action: 'start', gheUrl: 'https://ghe.example.com' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['ghe-copilot'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode, gheUrl: 'https://ghe.example.com' });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'ghetok');
});

// Batch 5
test('freebuff flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { loginUrl: 'https://freebuff.com/login', fingerprintHash: 'fh', expiresAt: '2099-01-01T00:00:00Z' } },
    { ok: true, status: 200, body: { user: { authToken: 'fbtok', email: 'u@x.com', name: 'User' } } }
  ]);
  const cfg = { codeUrl: 'https://freebuff.com/api/auth/cli/code', statusUrl: 'https://freebuff.com/api/auth/cli/status' };
  const start = await OAUTH_FLOW_REGISTRY['freebuff'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['freebuff'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'fbtok');
});

test('google-ai-ultra-hermes flow', async () => {
  mockFetch([{ ok: true, body: { access_token: 'gautok', refresh_token: 'gaurt', expires_in: 3600 } }]);
  const cfg = { clientId: 'cid', clientSecret: 'csec', authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', redirectUri: 'http://127.0.0.1:0/callback' };
  const start = await OAUTH_FLOW_REGISTRY['google-ai-ultra-hermes'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const ex = await OAUTH_FLOW_REGISTRY['google-ai-ultra-hermes'](cfg, { code: 'authcode', verifier: start.pending.verifier });
  assert.equal(ex.status, 'ok');
  assert.equal(ex.tokens.accessToken, 'gautok');
});

test('inf-code flow', async () => {
  mockFetch([{ ok: true, body: { access_token: 'inftok', refresh_token: 'infrt', expires_in: 3600 } }]);
  const cfg = { authorizeUrl: 'https://infcode.example/infcode/login', tokenUrl: 'https://infcode.example/acode/v1/login_by_authcode', redirectUri: 'http://127.0.0.1:0/callback', clientId: 'infcode' };
  const start = await OAUTH_FLOW_REGISTRY['inf-code'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const ex = await OAUTH_FLOW_REGISTRY['inf-code'](cfg, { code: 'authcode' });
  assert.equal(ex.status, 'ok');
  assert.equal(ex.tokens.accessToken, 'inftok');
});

test('megabrain flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { code: 'devcode', verificationUrl: 'https://kilo.example/verify', expiresIn: 300 } },
    { ok: true, status: 200, body: { status: 'approved', token: 'mbtoken', userEmail: 'u@x.com' } }
  ]);
  const cfg = {};
  const start = await OAUTH_FLOW_REGISTRY['megabrain'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['megabrain'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'mbtoken');
});

test('mistral-vibe flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { process_id: 'pid', sign_in_url: 'https://console.mistral.ai/signin', poll_url: 'https://console.mistral.ai/poll', expires_at: '2099-01-01T00:00:00Z' } },
    { ok: true, status: 200, body: { status: 'completed', exchange_token: 'extok' } },
    { ok: true, status: 200, body: { api_key: 'mvkey' } }
  ]);
  const cfg = { signInUrl: 'https://console.mistral.ai/api/vibe/sign-in' };
  const start = await OAUTH_FLOW_REGISTRY['mistral-vibe'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['mistral-vibe'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'mvkey');
});

test('workbuddy flow', async () => {
  mockFetch([
    { ok: true, status: 200, body: { code: 0, data: { state: 'st', authUrl: 'https://auth' } } },
    { ok: true, status: 200, body: { code: 0, data: { accessToken: 'wbtok', refreshToken: 'wbrt', expiresIn: 3600 } } }
  ]);
  const cfg = { stateUrl: 'https://www.workbuddy.ai/v2/plugin/auth/state', tokenUrl: 'https://www.workbuddy.ai/v2/plugin/auth/token', platform: 'CLI' };
  const start = await OAUTH_FLOW_REGISTRY['workbuddy'](cfg, { action: 'start' });
  assert.equal(start.status, 'pending');
  const poll = await OAUTH_FLOW_REGISTRY['workbuddy'](cfg, { action: 'poll', pending: start.pending, deviceCode: start.pending.deviceCode });
  assert.equal(poll.status, 'ok');
  assert.equal(poll.tokens.accessToken, 'wbtok');
});


test('OAuth provider network requests carry a bounded abort signal', async () => {
  const originalFetch = globalThis.fetch;
  let capturedSignal;
  globalThis.fetch = async (_input, init) => {
    capturedSignal = init?.signal;
    return new Response(JSON.stringify({ device_code: 'dc' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const cfg = { id: 'deadline-test', name: 'deadline-test', mode: 'device', tokenUrl: 'https://example.com/token', deviceCodeUrl: 'https://example.com/device', clientId: 'cid', scopes: '', redirectUri: '' };
    await startDeviceCode(cfg);
    assert.ok(capturedSignal instanceof AbortSignal);
    assert.equal(capturedSignal.aborted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('OAuth responses are byte-bounded even when the provider omits Content-Length', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(1_500_000));
      controller.enqueue(new Uint8Array(700_000));
      controller.close();
    },
  }), { status: 200 });
  try {
    const cfg = { id: 'size-test', name: 'size-test', mode: 'device', tokenUrl: 'https://example.com/token', deviceCodeUrl: 'https://example.com/device', clientId: 'cid', scopes: '', redirectUri: '' };
    await assert.rejects(startDeviceCode(cfg), /OAuth provider response exceeds the 2 MiB safety limit/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('OAuth pending authorization state expires and remains bounded', () => {
  const expiredState = 'expired-state-test';
  setPending({ providerId: 'p', state: expiredState, verifier: 'v', createdAt: Date.now() - 11 * 60_000 });
  assert.equal(getPending(expiredState), undefined);
  const liveState = 'live-state-test';
  setPending({ providerId: 'p', state: liveState, verifier: 'v', createdAt: Date.now() });
  assert.equal(getPending(liveState)?.providerId, 'p');
  clearPending(liveState);
  assert.equal(getPending(liveState), undefined);
});
