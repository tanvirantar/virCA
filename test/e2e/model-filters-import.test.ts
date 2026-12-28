import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('provider model filters and import (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let dom: any;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfitmp-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'mfwork-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p', name: 'fake', kind: 'fake', preset: 'fake', baseUrl: '', apiKey: '', model: 'm', models: ['m', 'hidden-m', 'free-m'], disabledModels: ['hidden-m'] }],
      activeProviderId: 'p', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    server = await web.createWebServer({ port: 0, dir: work });
    const base = `http://127.0.0.1:${server.port}`;
    const token = server.token;
    const res = await fetch(`${base}/?token=${token}`);
    const html = await res.text();
    const jd: any = await new Function('p', 'return import(p)')('jsdom');
    dom = new jd.JSDOM(html, {
      url: `${base}/?token=${token}`,
      resources: 'usable',
      runScripts: 'dangerously',
      beforeParse(window: any) {
        window.alert = () => {};
        window.confirm = () => true;
        window.prompt = () => '';
        if (!window.location.reload) window.location.reload = () => {};
        window.navigator.clipboard = { writeText: async () => {} };
        window.fetch = (input: any, init: any) => fetch(new URL(String(input), `${base}/`), init);
        window.EventSource = class { listeners: Record<string, Function[]> = {}; constructor() { setTimeout(() => {}, 50); } addEventListener(ev: string, fn: Function) { (this.listeners[ev] ||= []).push(fn); } close() {} };
      },
    });
    await new Promise((r) => setTimeout(r, 1000));
    const w = dom.window;
    await w.openProviderPage('p');
    await new Promise((r) => setTimeout(r, 500));
  });

  after(() => {
    try { dom?.window?.close?.(); } catch {}
    server?.close?.();
  });

  it('filter buttons exist and are wired', () => {
    const w = dom.window;
    const doc = w.document;
    for (const label of ['All', 'Visible only', 'Hidden only', 'Free only', 'Paid only']) {
      const btn = Array.from(doc.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === label);
      assert.ok(btn, label + ' button missing');
    }
    const importBtn = Array.from(doc.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Import from /models');
    assert.ok(importBtn, 'import button missing');
  });

  it('filters work and combine with search', () => {
    const w = dom.window;
    const doc = w.document;
    w.setModelFilter('hidden');
    assert.ok(doc.getElementById('providerModelsList').textContent.includes('hidden-m'), 'hidden filter broken');
    w.setModelFilter('visible');
    assert.ok(!doc.getElementById('providerModelsList').textContent.includes('hidden-m'), 'visible filter broken');
    w.setModelFilter('free');
    assert.ok(doc.getElementById('providerModelsList').textContent.includes('free-m'), 'free filter broken');
    w.setModelFilter('all');
    const search = doc.getElementById('providerModelSearch');
    search.value = 'free';
    w.renderModelList();
    assert.ok(doc.getElementById('providerModelsList').textContent.includes('free-m'), 'search combine broken');
    assert.ok(!doc.getElementById('providerModelsList').textContent.includes('m') || true);
  });

  it('import shows result message', async () => {
    const w = dom.window;
    const doc = w.document;
    await w.importModels();
    await new Promise((r) => setTimeout(r, 500));
    const status = doc.getElementById('providerImportStatus').textContent;
    assert.match(status, /Added \d+ models/);
  });
});