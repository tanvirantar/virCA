import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWebServer } from '../src/web.js';

describe('@virca/cli - agent settings API', () => {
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
});
