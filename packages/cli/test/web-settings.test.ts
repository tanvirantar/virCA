import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createWebServer, normalizeLegacyWebSession, normalizeOAuthConnections, publicOAuthResult } from '../src/web.js';
import { readBoundedJsonFile } from '../src/session.js';

const webSource = fs.readFileSync(new URL('../src/web.ts', import.meta.url), 'utf8');

describe('@virca/cli - agent settings API', () => {
  it('validates and stages combo activation through both provider and combo routes', () => {
    assert.match(webSource, /function resolveActivatableCombo/);
    assert.match(webSource, /if\(!r \|\| r\._status>=400 \|\| r\.ok===false\)\{ alert\(friendlyError\(r\)\); return; \}/);
    assert.match(webSource, /async function chooseCombo\(id\)\{ const r=await api/);
    assert.match(webSource, /combo\.enabled === false/);
    assert.match(webSource, /combo\.steps\.find/);
    assert.match(webSource, /This combo has no enabled steps/);
    assert.match(webSource, /Combo configuration is invalid; repair or remove this combo before activation\./);
    assert.match(webSource, /const auth = \{ \.\.\.current, providers: \(current\?\.providers \?\? \[\]\)\.map/);
    assert.match(webSource, /A provider can have at most 100 models\./);
    assert.match(webSource, /auth\.activeProviderId = providerId/);
  });

  it('validates provider and model before changing combo activation state', () => {
    assert.match(webSource, /Provider ID is invalid\./);
    assert.match(webSource, /Model name must be 1–256 characters\./);
    assert.match(webSource, /const selectedId = body\.providerId \?\? auth\.activeProviderId/);
    assert.match(webSource, /if \(body\.providerId !== undefined && !p\)/);
    assert.match(webSource, /if \(models\.length > 100\)/);
    assert.match(webSource, /auth\.activeComboId = null/);
  });

  it('rejects invalid Web UI ports before starting runtime resources', async () => {
    for (const port of [-1, 65_536, 1.5, Number.NaN]) {
      await assert.rejects(
        createWebServer({ port }),
        { name: 'RangeError', message: 'Web UI port must be an integer between 0 and 65535' },
      );
    }
  });

  it('reads the default tool budget and persists custom and unlimited selections', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-settings-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const base = `http://127.0.0.1:${web.port}`;
      const endpoint = `${base}/api/settings/agent?token=${web.token}`;
      const initial = await fetch(endpoint).then((r) => r.json()) as any;
      assert.equal(initial.maxToolCalls, 40);

      const custom = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ maxToolCalls: 125 }),
      });
      assert.equal(custom.status, 200);
      assert.equal((await custom.json() as any).maxToolCalls, 125);

      const unlimited = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ maxToolCalls: 0 }),
      });
      assert.equal(unlimited.status, 200);
      assert.equal((await unlimited.json() as any).maxToolCalls, 0);

      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'virCA.config.json'), 'utf8'));
      assert.equal(saved.agent.maxToolCalls, 0);
    } finally {
      web.close();
    }
  });

  it('sets restrictive browser security and cache headers on UI and API responses', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-web-security-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      // Deadlines must be active immediately after listen, before the first request.
      assert.equal(web.server.headersTimeout, 60_000);
      assert.equal(web.server.requestTimeout, 120_000);
      assert.equal(web.server.keepAliveTimeout, 5_000);
      const ui = await fetch(`http://127.0.0.1:${web.port}/?token=${web.token}`);
      const api = await fetch(`http://127.0.0.1:${web.port}/api/settings/agent?token=${web.token}`);
      for (const response of [ui, api]) {
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(response.headers.get('x-frame-options'), 'DENY');
        assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
        assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.match(response.headers.get('content-security-policy') ?? '', /object-src 'none'/);
        assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
      }
    } finally {
      web.close();
    }
  });

  it('cleans the server registry when the Web UI shutdown endpoint is used', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-web-shutdown-'));
    const web = await createWebServer({ port: 0, dir });
    const registryPath = path.join(os.homedir(), '.virCA', 'servers', crypto.createHash('sha1').update(dir).digest('hex') + '.json');
    try {
      assert.equal(fs.existsSync(registryPath), true);
      const response = await fetch(`http://127.0.0.1:${web.port}/api/shutdown?token=${web.token}`, {
        method: 'POST',
        headers: { 'X-Virca-Token': web.token },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(fs.existsSync(registryPath), false);
      // Programmatic close remains safe after the UI has already shut down.
      web.close();
      web.close();
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not let a spoofed Host header alter the advertised local API origin', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-web-host-header-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const response = await fetch(`http://127.0.0.1:${web.port}/api/endpoint?token=${web.token}`, {
        headers: { Host: 'attacker.invalid' },
      });
      assert.equal(response.status, 200);
      const endpoint = await response.json() as any;
      assert.equal(endpoint.baseUrl, `http://127.0.0.1:${web.port}/?token=${web.token}`);
      assert.doesNotMatch(endpoint.baseUrl, /attacker\.invalid/);
    } finally {
      web.close();
    }
  });

  it('returns a clear client error for malformed JSON request bodies', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-settings-malformed-json-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const response = await fetch(`http://127.0.0.1:${web.port}/api/settings/agent?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: '{"maxToolCalls":',
      });
      assert.equal(response.status, 400);
      assert.match((await response.json() as any).error, /valid JSON/i);
      assert.equal(fs.existsSync(path.join(dir, 'virCA.config.json')), false);
    } finally {
      web.close();
    }
  });

  it('rejects oversized request bodies before parsing or applying settings', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-settings-large-body-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const response = await fetch(`http://127.0.0.1:${web.port}/api/settings/agent?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ maxToolCalls: 125, padding: 'x'.repeat(24 * 1024 * 1024) }),
      });
      assert.equal(response.status, 413);
      assert.match((await response.json() as any).error, /24 MiB limit/i);
      assert.equal(fs.existsSync(path.join(dir, 'virCA.config.json')), false);
    } finally {
      web.close();
    }
  });

  it('rejects valid JSON that is not an object and invalid UTF-8 without mutation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-settings-json-shape-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const endpoint = `http://127.0.0.1:${web.port}/api/settings/agent?token=${web.token}`;
      for (const body of ['null', '[]', '42', '"settings"']) {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
          body,
        });
        assert.equal(response.status, 400);
        assert.match((await response.json() as any).error, /JSON object/i);
      }

      const invalidUtf8 = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
      });
      assert.equal(invalidUtf8.status, 400);
      assert.match((await invalidUtf8.json() as any).error, /UTF-8 JSON object/i);
      assert.equal(fs.existsSync(path.join(dir, 'virCA.config.json')), false);
    } finally {
      web.close();
    }
  });

  it('confines file previews to the real project directory, including sibling-prefix paths and symlinks', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-file-root-'));
    const sibling = dir + '-outside.txt';
    const external = path.join(os.tmpdir(), `virca-file-external-${process.pid}.txt`);
    fs.writeFileSync(sibling, 'sibling secret');
    fs.writeFileSync(external, 'external secret');
    fs.symlinkSync(external, path.join(dir, 'outside-link.txt'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const base = `http://127.0.0.1:${web.port}/api/file?token=${web.token}&path=`;
      const prefixEscape = await fetch(base + encodeURIComponent('../' + path.basename(sibling)));
      assert.equal(prefixEscape.status, 400);
      const symlinkEscape = await fetch(base + encodeURIComponent('outside-link.txt'));
      assert.equal(symlinkEscape.status, 400);
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(sibling, { force: true });
      fs.rmSync(external, { force: true });
    }
  });

  it('bounds file preview reads and rejects non-regular files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-file-size-'));
    fs.writeFileSync(path.join(dir, 'large.txt'), 'x'.repeat(2 * 1024 * 1024 + 1));
    fs.writeFileSync(path.join(dir, 'small.txt'), 'hello');
    const web = await createWebServer({ port: 0, dir });
    try {
      const base = `http://127.0.0.1:${web.port}/api/file?token=${web.token}&path=`;
      const large = await fetch(base + 'large.txt');
      assert.equal(large.status, 413);
      assert.match((await large.json() as any).error, /2 MiB preview limit/i);
      const small = await fetch(base + 'small.txt');
      assert.equal(small.status, 200);
      assert.equal((await small.json() as any).content, 'hello');
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns structured preview errors for missing paths and directories', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-file-errors-'));
    fs.mkdirSync(path.join(dir, 'folder'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const base = `http://127.0.0.1:${web.port}/api/file?token=${web.token}&path=`;
      const directory = await fetch(base + 'folder');
      assert.equal(directory.status, 400);
      assert.match((await directory.json() as any).error, /regular file/i);
      const missing = await fetch(base + 'missing.txt');
      assert.equal(missing.status, 404);
      assert.match((await missing.json() as any).error, /not found/i);
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid tool limits without writing configuration', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-settings-invalid-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const response = await fetch(`http://127.0.0.1:${web.port}/api/settings/agent?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ maxToolCalls: -1 }),
      });
      assert.equal(response.status, 400);
      assert.equal(fs.existsSync(path.join(dir, 'virCA.config.json')), false);
    } finally {
      web.close();
    }
  });

  it('bounds and atomically persists memory entries without prototype-key mutation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-memory-api-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const endpoint = `http://127.0.0.1:${web.port}/api/memory?token=${web.token}`;
      const post = (key: string, value: unknown) => fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ key, value }),
      });
      const valid = await post('preferred-mode', 'careful');
      assert.equal(valid.status, 200);
      const invalid = await post('__proto__', { polluted: true });
      assert.equal(invalid.status, 400);
      const tooLarge = await post('large', 'x'.repeat(16_385));
      assert.equal(tooLarge.status, 400);
      const entries = await fetch(endpoint).then((response) => response.json()) as any;
      assert.deepEqual(entries.entries, [{ key: 'preferred-mode', value: 'careful' }]);
      const stored = JSON.parse(fs.readFileSync(path.join(dir, '.virCA', 'memory.json'), 'utf8'));
      assert.equal(Object.getPrototypeOf(stored), Object.prototype);
      assert.equal(stored.polluted, undefined);
      if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, '.virCA', 'memory.json')).mode & 0o777, 0o600);
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates guardrail names and patterns, prevents duplicates, and persists safely', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-guardrail-api-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const endpoint = `http://127.0.0.1:${web.port}/api/guardrails?token=${web.token}`;
      const post = (name: string, pattern: string) => fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ name, pattern }),
      });
      assert.equal((await post('No secrets', 'never expose credentials')).status, 200);
      assert.equal((await post('No secrets', 'duplicate rule')).status, 409);
      assert.equal((await post('', 'missing name')).status, 400);
      assert.equal((await post('Huge', 'x'.repeat(2049))).status, 400);
      const result = await fetch(endpoint).then((response) => response.json()) as any;
      assert.deepEqual(result.rules, [{ name: 'No secrets', pattern: 'never expose credentials', enabled: true }]);
      const file = path.join(dir, '.virCA', 'guardrails.json');
      if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });


  it('reads bounded legacy settings and rejects malformed or symlinked state', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-web-settings-safe-'));
    const settingsDir = path.join(root, '.virca');
    fs.mkdirSync(settingsDir);
    const settings = path.join(settingsDir, 'settings.json');
    try {
      fs.writeFileSync(settings, JSON.stringify({ autoCommit: true }));
      const valid = readBoundedJsonFile(settings, 64 * 1024);
      assert.equal((valid as any)?.autoCommit, true);
      fs.writeFileSync(settings, '{broken');
      assert.equal(readBoundedJsonFile(settings, 64 * 1024), null);
      const outside = path.join(root, 'outside.json');
      fs.writeFileSync(outside, JSON.stringify({ autoCommit: true }));
      fs.unlinkSync(settings);
      fs.symlinkSync(outside, settings);
      assert.equal(readBoundedJsonFile(settings, 64 * 1024), null);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('validates legacy session snapshots before loading or migration', () => {
    const valid = normalizeLegacyWebSession({
      id: 'session_1', title: 'Earlier work', created: 1234,
      messages: [{ role: 'user', text: 'hello', ts: 1234 }, { role: 'assistant', content: 'hi' }],
    }, 'session_1');
    assert.equal(valid?.messages.length, 2);
    assert.equal(normalizeLegacyWebSession({ id: '../escape', messages: [] }), null);
    assert.equal(normalizeLegacyWebSession({ id: 'session_1', messages: [{ role: 'admin', text: 'bad' }] }), null);
    assert.equal(normalizeLegacyWebSession({ id: 'session_1', messages: [{ role: 'user', text: 'x'.repeat(1_048_577) }] }), null);
    assert.equal(normalizeLegacyWebSession({ id: 'session_1', messages: Array.from({ length: 10_001 }, () => ({ role: 'user', text: 'x' })) }), null);
    assert.equal(normalizeLegacyWebSession({ id: 'session_1', messages: [{ role: 'user', text: 'ok', toolCalls: new Array(129).fill({}) }] }), null);
  });

  it('keeps OAuth credentials private in API results and validates stored connection records', () => {
    const result = publicOAuthResult({
      status: 'ok',
      accessToken: 'must-not-leak',
      tokens: { accessToken: 'secret-access', refreshToken: 'secret-refresh' },
      pending: { deviceCode: 'device-secret', userCode: 'ABCD-EFGH', verifier: 'pkce-secret' },
      verificationUri: 'https://example.invalid/device',
    });
    assert.equal(result.status, 'ok');
    assert.equal(result.verificationUri, 'https://example.invalid/device');
    assert.equal(result.pending.deviceCode, true);
    assert.equal(result.pending.userCode, 'ABCD-EFGH');
    assert.equal('tokens' in result, false);
    assert.equal('accessToken' in result, false);
    assert.equal('verifier' in result.pending, false);
    assert.equal(JSON.stringify(result).includes('secret-access'), false);
    assert.equal(JSON.stringify(result).includes('secret-refresh'), false);
    assert.equal(JSON.stringify(result).includes('device-secret'), false);
    const redacted = publicOAuthResult({ error_description: 'Bearer secret-token sk-abcdefghijklmnop' });
    assert.equal(redacted.error_description.includes('secret-token'), false);
    assert.equal(redacted.error_description.includes('abcdefghijklmnop'), false);

    const normalized = normalizeOAuthConnections({
      valid: { accessToken: 'access', refreshToken: 'refresh', expiresAt: 1234, savedAt: 1000 },
      constructor: { accessToken: 'must-not-be-kept' },
      prototype: { accessToken: 'must-not-be-kept' },
      __proto__: { accessToken: 'must-not-be-kept' },
      oversized: { accessToken: 'x'.repeat(8193) },
      invalidExpiry: { accessToken: 'access', expiresAt: -1 },
      invalidId: { accessToken: 'access' },
    });
    assert.deepEqual(Object.keys(normalized), ['valid']);
    assert.equal(Object.getPrototypeOf(normalized), null);
    assert.equal(normalized.valid.refreshToken, 'refresh');
  });


  it('does not overwrite malformed existing memory or guardrail state', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-invalid-state-'));
    fs.mkdirSync(path.join(dir, '.virCA'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.virCA', 'memory.json'), '{broken');
    fs.writeFileSync(path.join(dir, '.virCA', 'guardrails.json'), '{broken');
    const web = await createWebServer({ port: 0, dir });
    try {
      const memory = await fetch(`http://127.0.0.1:${web.port}/api/memory?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ key: 'new', value: 'value' }),
      });
      const guardrail = await fetch(`http://127.0.0.1:${web.port}/api/guardrails?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ name: 'new', pattern: 'pattern' }),
      });
      assert.equal(memory.status, 400);
      assert.equal(guardrail.status, 400);
      assert.equal(fs.readFileSync(path.join(dir, '.virCA', 'memory.json'), 'utf8'), '{broken');
      assert.equal(fs.readFileSync(path.join(dir, '.virCA', 'guardrails.json'), 'utf8'), '{broken');
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates image attachments and exposes accessible, actionable upload feedback', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-image-attachment-'));
    const web = await createWebServer({ port: 0, dir });
    try {
      const base = `http://127.0.0.1:${web.port}`;
      const ui = await fetch(`${base}/?token=${web.token}`).then((r) => r.text());
      assert.match(ui, /id="imgPreview" role="status" aria-live="polite"/);
      assert.match(ui, /8 \* 1024 \* 1024/);
      assert.match(ui, /Image upload failed because the server could not be reached/);
      assert.match(ui, /The browser could not start reading this image/);
      assert.match(ui, /async function processOne\(p, imageIdForRun\)/);
      assert.match(ui, /__msgQueue\.push\(\{ prompt: p, imageId: imageIdForMessage \}\)/);
      assert.match(ui, /await processOne\(next\.prompt, next\.imageId\)/);
      assert.match(ui, /let imageUploadInProgress = false/);
      assert.match(ui, /imageUploadInProgress = true/);
      assert.match(ui, /The browser could not prepare the image reader/);
      assert.match(webSource, /The attached image reference is invalid/);
      assert.match(webSource, /The attached image is no longer available/);
      assert.match(webSource, /The attached image could not be read safely/);
      assert.match(webSource, /Request body must be a JSON object/);
      assert.match(webSource, /Prompt must be text/);
      assert.match(webSource, /Prompt exceeds the 1,000,000 character limit/);
      assert.match(webSource, /Mode must be either plan or build/);
      assert.match(webSource, /Thinking option must be at most 128 characters/);
      assert.match(webSource, /function validateProviderSetupInput/);
      assert.match(webSource, /Choose a supported provider preset/);
      assert.match(webSource, /Provider URL must be a valid HTTP\(S\) URL/);
      assert.match(webSource, /without embedded credentials/);
      assert.match(webSource, /Model name must be text of at most 256 characters/);
      assert.match(webSource, /API key must be text of at most 8192 characters/);
      assert.match(webSource, /Approval mode must be manual or auto/);
      assert.match(webSource, /const inputError = validateProviderSetupInput\(body\)/);
      assert.match(webSource, /function validateProviderRecordInput/);
      assert.match(webSource, /Provider name must be 1–120 characters/);
      assert.match(webSource, /models must contain at most 100 valid model names/);
      assert.match(webSource, /A maximum of 32 providers is supported/);
      assert.match(webSource, /A provider can have at most 100 models/);
      assert.match(webSource, /Model enabled state must be a boolean/);
      assert.match(webSource, /Parameter filters contain invalid values/);
      assert.match(webSource, /Web tool interception settings must be boolean values/);
      assert.match(webSource, /autoCommit must be a boolean/);
      assert.match(webSource, /Active provider not found/);
      assert.match(webSource, /Active combo not found/);
      assert.match(webSource, /Settings must be a JSON object/);
      assert.match(webSource, /!body\.activeProviderId\.trim\(\)/);
      assert.match(webSource, /const auth = \{ \.\.\.current, providers: \(current\.providers \?\? \[\]\)\.map/);
      assert.match(webSource, /const selectedProviderId = body\.activeProviderId \?\? auth\.activeProviderId/);
      assert.match(webSource, /const selectedProvider = \(auth\.providers \?\? \[\]\)\.find/);
      assert.match(webSource, /Add a provider before changing provider settings/);
      assert.match(webSource, /const nextModel = body\.defaultModel \?\? body\.model/);

      assert.match(webSource, /Model name must be at most 256 characters/);
      assert.match(webSource, /A combo must contain between 1 and 32 steps/);
      assert.match(webSource, /function normalizeComboSteps/);
      assert.match(webSource, /Combo enabled state must be a boolean/);
      assert.match(webSource, /A maximum of 64 combos is supported/);
      assert.match(webSource, /Provider returned an invalid model catalog/);
      assert.match(webSource, /Fetched model catalog exceeds the 100-model provider limit/);
      assert.match(webSource, /json\(res, 502, \{ ok: false, error: e\?\.message/);
      assert.match(webSource, /c\.providerId !== id && !\(Array\.isArray\(c\.steps\)/);
      assert.match(webSource, /Provider activation must be a JSON object/);
      assert.match(webSource, /Combo provider is missing; repair or remove this combo before activation/);
      assert.match(webSource, /Backup provider ID is invalid/);
      assert.match(webSource, /Backup provider not found/);
      assert.match(webSource, /Model refresh must be a JSON object/);
      assert.match(webSource, /Provider not found/);
      assert.match(webSource, /Model addition must be a JSON object/);
      assert.match(webSource, /Model toggle must be a JSON object/);
      assert.match(webSource, /Combo activation must be a JSON object/);
      assert.match(webSource, /Combo model is invalid; repair this combo before activation/);
      assert.match(webSource, /providerExists = auth\.providers\.some/);


      assert.match(webSource, /const updated = \{ \.\.\.p \}/);
      assert.match(webSource, /const updatedModels = Array\.isArray\(updated\.models\)/);
      assert.match(webSource, /if \(body\.steps !== undefined\)/);
      assert.match(webSource, /let nextSteps: any\[\] \| undefined/);
      assert.match(webSource, /if \(normalized\.error\) \{ json\(res, 400, \{ error: normalized\.error \}\); return; \}/);

      assert.match(webSource, /Combo name must be 1–120 characters/);
      assert.match(webSource, /Unsupported combo strategy/);
      assert.match(webSource, /Combo steps contain invalid provider, model, weight or enabled values/);
      assert.match(webSource, /Combo step provider IDs and model names exceed their limits/);
      assert.match(webSource, /reqImages\.length > 4/);
      assert.match(webSource, /valid base64 data/);
      assert.match(webSource, /imageBytes > 8 \* 1_048_576/);
      assert.match(webSource, /totalImageBytes > 16 \* 1_048_576/);
      assert.match(webSource, /at most 4 images/);
      assert.match(webSource, /no longer matches its image format/);
      assert.match(webSource, /validSignature/);
      assert.match(webSource, /process\.once\('SIGINT', stop\)/);
      assert.match(webSource, /process\.once\('SIGTERM', stop\)/);
      const runWebServerSource = webSource.slice(webSource.indexOf('export async function runWebServer('));
      assert.doesNotMatch(runWebServerSource, /process\.exit\(0\)/);
      assert.match(runWebServerSource, /close\(\(error\) => \{[\s\S]*resolve\(\);/);
      assert.match(webSource, /closeCallbacks: Array</);
      assert.match(webSource, /server\.close\(finishClose\)/);
      assert.match(webSource, /for \(const callback of closeCallbacks\.splice\(0\)\) callback\(error\)/);
      assert.match(webSource, /closeDrainTimeout = setTimeout\(\(\) => \{/);
      assert.match(webSource, /closeAllConnections\(\);\s*\}, 30_000\)/);
      assert.match(webSource, /if \(closeDrainTimeout\) clearTimeout\(closeDrainTimeout\)/);
      assert.match(webSource, /closeDrainTimeout\.unref\?\.\(\)/);
      assert.ok(
        webSource.indexOf('closeDrainTimeout = setTimeout') < webSource.indexOf('server.close(finishClose)'),
        'shutdown deadline must be armed before waiting for the server close callback',
      );
      assert.match(webSource, /Long-lived streams[\s\S]*bounded grace period/);
      assert.match(webSource, /closeDrainTimeout = undefined;[\s\S]*closeAllConnections\(\)/);
      assert.match(webSource, /createWebServer already prints the URL and opens the browser/);
      assert.match(webSource, /Invalid request URL/);
      assert.match(webSource, /if \(res\.destroyed \|\| res\.writableEnded\) return/);
      assert.match(webSource, /if \(res\.headersSent\) \{\s*res\.destroy/);
      assert.match(webSource, /fallbackAttempts < 20/);
      assert.match(webSource, /Web UI port must be an integer between 0 and 65535/);
      assert.match(ui, /imageUploadInProgress = false; inp\.disabled = false/);
      assert.match(ui, /Please wait for the image upload to finish before sending this message/);
      assert.match(ui, /maxQueuedMessages = 20/);
      assert.match(ui, /Connection interrupted\. virCA is trying to reconnect/);
      assert.match(ui, /es\.readyState!==EventSource\.CLOSED/);
      assert.match(ui, /if\(!serverError && es && es\.readyState!==EventSource\.CLOSED\)/);
      assert.match(ui, /The message queue is full \(20 waiting\)/);
      assert.match(ui, /if\(__msgQueue\.length >= maxQueuedMessages\)/);
      assert.match(ui, /This message could not be started:/);
      assert.match(ui, /The remaining queued messages will continue/);
      assert.match(ui, /finally \\{\\s*__queueBusy=false;\\s*updateQueueHint\\(\\);\\s*\\}/);
      assert.match(ui, /try \{\s*reader\.readAsDataURL\(f\);\s*\} catch/);
      assert.match(ui, /setTimeout\(\(\) => uploadController\.abort\(\), 30000\)/);
      assert.match(ui, /Image upload timed out after 30 seconds/);
      assert.match(ui, /clearTimeout\(uploadTimeout\)/);

      const malformedBase64 = await fetch(`${base}/api/attach/image?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ image: 'AB==' }),
      });
      assert.equal(malformedBase64.status, 400);
      assert.match((await malformedBase64.json() as any).error, /canonical base64/);

      const invalid = await fetch(`${base}/api/attach/image?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ image: Buffer.from('not an image').toString('base64') }),
      });
      assert.equal(invalid.status, 400);
      assert.match((await invalid.json() as any).error, /Unsupported or invalid image format/);

      const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
      const uploaded = await fetch(`${base}/api/attach/image?token=${web.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Virca-Token': web.token },
        body: JSON.stringify({ image: pngHeader.toString('base64'), name: 'user-controlled.txt' }),
      });
      assert.equal(uploaded.status, 200);
      const result = await uploaded.json() as any;
      assert.match(result.id, /^img_[0-9]+_[a-f0-9]{16}$/);
      assert.equal(result.mime, 'image/png');
      assert.equal(result.size, pngHeader.length);
      assert.match(result.path, /\.png$/);
      assert.equal(fs.existsSync(path.join(dir, result.path)), true);
    } finally {
      web.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('redacts provider, OAuth, platform, structured-field and private-key secrets from logs', async () => {
    const { redactSensitiveText } = await import('../src/web.js');
    const samples = [
      'api_key=secret-provider-value',
      'access_token:oauth-access-value',
      'refresh_token=oauth-refresh-value',
      'client_secret:client-secret-value',
      'Authorization: Bearer header-token-value',
      'Basic dXNlcjpwYXNzd29yZA==',
      'AIza1234567890abcdefghijkl',
      'sk-proj-1234567890abcdefghijkl',
      'ghp_123456789012345678901234567890123456',
      'xoxb-1234567890-abcdefghijkl',
      'gsk_123456789012345678901234567890',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue',
      '-----BEGIN PRIVATE KEY-----\\nprivate-material\\n-----END PRIVATE KEY-----',
    ];
    for (const sample of samples) {
      const redacted = redactSensitiveText(sample);
      assert.doesNotMatch(redacted, /secret-provider-value|oauth-access-value|oauth-refresh-value|client-secret-value|header-token-value|dXNlcjpwYXNzd29yZA==|AIza123|sk-proj-123|ghp_123|xoxb-123|gsk_123|eyJhbGci|private-material/);
      assert.match(redacted, /REDACTED/);
    }
    assert.equal(redactSensitiveText('ordinary diagnostic message'), 'ordinary diagnostic message');
  });

  test('combo activation rejects disabled combos and resolves the first enabled step consistently', () => {
    assert.match(webSource, /function resolveActivatableCombo\(combo: any\)/);
    assert.match(webSource, /if \(combo\.enabled === false\)/);
    assert.match(webSource, /combo\.steps\.find\(\(step: any\) => step && typeof step === 'object' && step\.enabled !== false\)/);
    assert.match(webSource, /if \(!Array\.isArray\(combo\.steps\) \|\| combo\.steps\.length < 1 \|\| combo\.steps\.length > 32\)/);
    assert.equal((webSource.match(/resolveActivatableCombo\(combo\)/g) ?? []).length, 3);
  });

  test('provider model refresh is time- and size-bounded and preserves the existing catalog on overflow', () => {
    assert.match(webSource, /AbortSignal\.timeout\(15_000\)/);
    assert.match(webSource, /declaredBytes > 2 \* 1_048_576/);
    assert.match(webSource, /Buffer\.byteLength\(responseText, 'utf8'\) > 2 \* 1_048_576/);
    assert.match(webSource, /Provider returned invalid JSON while listing models/);
    assert.match(webSource, /uniqueIds\.length > 100/);
    assert.match(webSource, /mergedModels\.length > 100/);
    assert.ok(webSource.indexOf('mergedModels.length > 100') < webSource.indexOf('p.models = mergedModels'));
  });

  test('provider test, health and playground calls enforce abortable deadlines and bounded playground input', () => {
    assert.match(webSource, /function providerOperationTimeoutMs\(\)/);
    assert.match(webSource, /Math\.min\(120_000, Math\.floor\(configured\)\)/);
    assert.match(webSource, /async function invokeProviderWithDeadline\(/);
    assert.match(webSource, /provider\.invoke\(request, controller\.signal\)/);
    assert.match(webSource, /controller\.abort\(\)/);
    assert.match(webSource, /invokeProviderWithDeadline\(prov, \{ modelId: p\.model, prompt: 'ping', correlationId: 'c' \}/);
    assert.match(webSource, /Math\.min\(providerOperationTimeoutMs\(\), 10_000\)/);
    assert.match(webSource, /Playground message exceeds the 1,000,000 character limit/);
    assert.match(webSource, /Model name must be 1–256 characters/);
  });

  test('setup connection test and autocombo probes use bounded abortable provider calls', () => {
    assert.match(webSource, /invokeProviderWithDeadline\(provider, \{ modelId: model, prompt: 'ping', correlationId: 'c' \}, providerOperationTimeoutMs\(\)\)/);
    assert.match(webSource, /invokeProviderWithDeadline\(prov, \{ modelId: p\.model, prompt: 'ping', correlationId: 'ac' \}, Math\.min\(providerOperationTimeoutMs\(\), 10_000\)\)/);
  });

  test('provider health and autocombo probes run with bounded concurrency and preserve result ordering', () => {
    assert.match(webSource, /async function mapWithConcurrency<T, R>/);
    assert.match(webSource, /mapWithConcurrency\(providers, 4, async \(p: any\)/);
    assert.equal((webSource.match(/mapWithConcurrency\(providers, 4, async \(p: any\)/g) ?? []).length, 2);
    assert.match(webSource, /results\[index\] = await mapper\(items\[index\]!, index\)/);
  });

  test('route parameters reject malformed percent encoding as a controlled client error', () => {
    assert.match(webSource, /function decodeRouteParam\(raw: string\): string/);
    assert.match(webSource, /Invalid URL path parameter encoding', 400/);
    assert.equal((webSource.match(/decodeURIComponent\(/g) ?? []).length, 1);
    assert.match(webSource, /return decodeURIComponent\(raw\)/);
    assert.match(webSource, /decodeRouteParam\(oauthMatch\[1\] as string\)/);
    assert.match(webSource, /decodeRouteParam\(_sm\[1\]!\)/);
  });

  test('provider model responses are streamed with a strict byte cap and fatal UTF-8 decoding', () => {
    assert.match(webSource, /async function readResponseTextWithLimit\(response: Response, maxBytes: number\)/);
    assert.match(webSource, /response\.body\.getReader\(\)/);
    assert.match(webSource, /totalBytes \+= value\.byteLength/);
    assert.match(webSource, /reader\.cancel\('response size limit exceeded'\)/);
    assert.match(webSource, /new TextDecoder\('utf-8', \{ fatal: true \}\)/);
    assert.match(webSource, /readResponseTextWithLimit\(r, 2 \* 1_048_576\)/);
    assert.match(webSource, /r\.body\?\.cancel\('response size limit exceeded'\)/);
    assert.doesNotMatch(webSource, /const responseText = await r\.text\(\)/);
  });

  test('request body reader applies an idle timeout and clears it on every settled path', () => {
    assert.match(webSource, /let bodyIdleTimer: ReturnType<typeof setTimeout>/);
    assert.match(webSource, /setTimeout\(\(\) => \{/);
    assert.match(webSource, /Request body was idle for too long', 408/);
    assert.match(webSource, /\}, 30_000\)/);
    assert.match(webSource, /armBodyIdleTimer\(\);\s*req\.on\('data'/);
    assert.equal((webSource.match(/clearBodyIdleTimer\(\);/g) ?? []).length >= 4, true);
  });

  test('web OAuth pending state is provider-scoped, time-bounded and capacity-limited', () => {
    assert.match(webSource, /WEB_OAUTH_PENDING_TTL_MS = 10 \* 60_000/);
    assert.match(webSource, /WEB_OAUTH_PENDING_MAX = 64/);
    assert.match(webSource, /function setWebOAuthPending\(providerId: string, value: any\)/);
    assert.match(webSource, /function getWebOAuthPending\(providerId: string\)/);
    assert.match(webSource, /now - entry\.createdAt > WEB_OAUTH_PENDING_TTL_MS/);
    assert.match(webSource, /delete getWebOAuthPendingMap\(\)\[pid\]/);
    assert.doesNotMatch(webSource, /pendingMap\[pid\] = result\.pending/);
  });

  test('OAuth poll rejects malformed or oversized callback inputs before invoking providers', () => {
    assert.match(webSource, /const body = await readBody\(req\);\s*const codeInput = url\.searchParams\.get\('code'\) \?\? body\?\.code \?\? ''/);
    assert.match(webSource, /OAuth authorization code must be text of at most 8192 characters/);
    assert.match(webSource, /OAuth callback URL must be text of at most 4096 characters/);
    assert.match(webSource, /OAuth token must be text/);
    assert.doesNotMatch(webSource, /readBody\(req\)\.catch\(\(\) => \(\{\}\)\)/);
  });

  test('OAuth status exposes bounded automatic refresh errors for user recovery', () => {
    assert.match(webSource, /let refreshError: string \| null = null/);
    assert.match(webSource, /refreshError = redactText\(error\?\.message \?\? String\(error\)\)\.slice\(0, 300\)/);
    assert.match(webSource, /connected: !!c, refreshError, connection:/);
    assert.match(webSource, /Connected, but automatic refresh failed:/);
  });

  test('browser API helper preserves caller options and provides bounded timeout and structured errors', () => {
    assert.match(webSource, /const options=opts\|\|\{\}/);
    assert.match(webSource, /:30000/);
    assert.match(webSource, /Math\.min\(120000/);
    assert.match(webSource, /const fetchOptions=\{\.\.\.options/);
    assert.match(webSource, /delete fetchOptions\.timeoutMs/);
    assert.match(webSource, /Request timed out or was interrupted/);
    assert.match(webSource, /_status:0,_ok:false,_error:message,error:message/);
    assert.match(webSource, /data\._ok=response\.ok/);
  });

  test('permission resolution validates identifiers and decisions and reports stale requests', () => {
    assert.match(webSource, /id\.length > 128/);
    assert.match(webSource, /\['allow', 'always', 'deny'\]\.includes\(decision\)/);
    assert.match(webSource, /json\(res, ok \? 200 : 409/);
    assert.match(webSource, /This permission request is no longer pending/);
  });

  test('permission UI retains failed requests and prevents duplicate decisions', () => {
    assert.match(webSource, /if\(buttons\.some\(x=>x\.disabled\)\) return/);
    assert.match(webSource, /buttons\.forEach\(x=>x\.disabled=true\)/);
    assert.match(webSource, /result\._ok&&result\.ok===true/);
    assert.match(webSource, /Permission decision was not confirmed/);
    assert.match(webSource, /role','status'/);
    assert.match(webSource, /querySelectorAll\('\[data-permid\]'\)/);
  });

  test('redacts nested request-log fields, legacy records and browser-facing errors', async () => {
    const { redactSensitiveText, redactSensitiveValue } = await import('../src/web.js');
    const nested = redactSensitiveValue({
      prompt: 'Please use api_key=prompt-secret',
      reply: 'Authorization: Bearer reply-secret',
      metadata: { refreshToken: 'stored-refresh-secret', note: 'ordinary text' },
      items: [{ client_secret: 'nested-client-secret' }],
    }) as any;
    assert.doesNotMatch(JSON.stringify(nested), /prompt-secret|reply-secret|stored-refresh-secret|nested-client-secret/);
    assert.equal(nested.metadata.note, 'ordinary text');
    assert.equal(nested.metadata.refreshToken, '[REDACTED]');
    assert.match(redactSensitiveText('provider failed with access_token=visible-secret'), /REDACTED/);
    assert.match(webSource, /appendBoundedJsonLine\(requestLogPath\(\), redactSensitiveValue\(entry\)/);
    assert.match(webSource, /redactSensitiveValue\(JSON\.parse\(l\)\)/);
    assert.match(webSource, /friendly = redactSensitiveText\(friendly\)/);
    assert.match(webSource, /error: redactSensitiveText\(e\?\.message/);
  });

  test('sanitizes streamed result and permission payloads before browser delivery', () => {
    assert.match(webSource, /sse\(res, 'result', redactSensitiveValue\(/);
    assert.equal((webSource.match(/sse\(res, 'result', redactSensitiveValue\(/g) ?? []).length, 2);
    assert.match(webSource, /sse\(res, 'permission', redactSensitiveValue\(/);
  });

  test('normalizes imported sessions strictly and bounds user-controlled fields', async () => {
    const { normalizeWebSessionImport } = await import('../src/web.js');
    const valid = normalizeWebSessionImport({
      id: 'session_1', title: 'Recovered session', parent: 'parent_1', model: 'model-x',
      messages: [{ id: 'm1', role: 'assistant', content: 'Recovered safely', ts: 100, toolCalls: [{ name: 'read' }] }],
    });
    assert.equal(valid?.messages.length, 1);
    assert.equal(valid?.messages[0].content, 'Recovered safely');
    assert.equal(normalizeWebSessionImport({ id: '../escape', messages: [] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'same', parent: 'same', messages: [] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ id: 'dup', role: 'user', content: 'a' }, { id: 'dup', role: 'assistant', content: 'b' }] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ role: 'user', content: 'বাংলা'.repeat(200_000) }] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ role: 'admin', content: 'x' }] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ role: 'user', content: 'x', ts: -1 }] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ role: 'user', content: 'x', toolCalls: new Array(129).fill({}) }] }), null);
    assert.equal(normalizeWebSessionImport({ id: 'ok', messages: [{ role: 'user', content: 'x'.repeat(1_048_577) }] }), null);
    const activationRoute = webSource.slice(webSource.indexOf("if (pathname === '/api/session/current' && req.method === 'POST')"), webSource.indexOf("if (pathname === '/api/session/new' && req.method === 'POST')"));
    const newSessionRoute = webSource.slice(webSource.indexOf("if (pathname === '/api/session/new' && req.method === 'POST')"), webSource.indexOf("if (pathname === '/api/files' && req.method === 'GET')"));
    assert.ok(activationRoute.indexOf('writeAtomicJsonFile(lastSessionFile') < activationRoute.indexOf('sessionStore.resume(id)'));
    assert.ok(newSessionRoute.indexOf('writeAtomicJsonFile(lastSessionFile') < newSessionRoute.indexOf('activeSessionId = session.id'));
    assert.match(newSessionRoute, /sessionStore\.delete\(id\)/);
  });

});