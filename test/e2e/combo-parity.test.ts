import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('combo parity (http)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cbpar-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'cbparw-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p', name: 'fake', kind: 'fake', preset: 'fake', baseUrl: '', apiKey: '', model: 'm', models: ['m'], disabledModels: [] }],
      activeProviderId: 'p', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    server = await web.createWebServer({ port: 0, dir: work });
    base = `http://127.0.0.1:${server.port}`;
    token = server.token;
  });

  after(() => { try { server?.close?.(); } catch {} });

  it('combo step enabled persists', async () => {
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    const cadd = await fetch(`${base}/api/combos?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'c', providerId: 'p', model: 'm', steps: [{ providerId: 'p', model: 'm', weight: 1, enabled: false }] }) });
    const cj: any = await cadd.json();
    const cid = cj.combo.id;
    assert.equal(cj.combo.steps[0].enabled, false);
    const cg: any = await (await fetch(`${base}/api/combos/${cid}?token=${token}`)).json();
    assert.equal(cg.combo.steps[0].enabled, false);
    // update step enabled
    await fetch(`${base}/api/combos/${cid}?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ steps: [{ providerId: 'p', model: 'm', weight: 1, enabled: true }] }) });
    const cg2: any = await (await fetch(`${base}/api/combos/${cid}?token=${token}`)).json();
    assert.equal(cg2.combo.steps[0].enabled, true);
  });

  it('playground endpoint works for fake provider', async () => {
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    const r = await fetch(`${base}/api/providers/p/playground?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ message: 'hi' }) });
    const j: any = await r.json();
    assert.equal(j.ok, true);
  });

  it('param filters persist', async () => {
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    await fetch(`${base}/api/providers/p?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ paramFilters: { blocked: 'temperature', allowed: 'model', autoLearn: true } }) });
    const r: any = await (await fetch(`${base}/api/providers/p?token=${token}`)).json();
    assert.equal(r.provider.paramFilters.blocked, 'temperature');
    assert.equal(r.provider.paramFilters.autoLearn, true);
  });

  it('web tool interception persists', async () => {
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    await fetch(`${base}/api/providers/p?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ webToolInterception: { search: true, fetch: false } }) });
    const r: any = await (await fetch(`${base}/api/providers/p?token=${token}`)).json();
    assert.equal(r.provider.webToolInterception.search, true);
    assert.equal(r.provider.webToolInterception.fetch, false);
  });
});
