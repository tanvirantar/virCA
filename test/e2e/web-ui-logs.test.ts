import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('web ui logs (jsdom)', () => {
  let tmp = '', work = '', server: any, base = '', token = '', dom: any;
  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uilogs-home-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uilogs-work-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p_fake', name: 'fake', kind: 'fake', preset: 'fake', baseUrl: '', apiKey: '', model: 'm', models: ['m'], disabledModels: [] }],
      activeProviderId: 'p_fake', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    server = await web.createWebServer({ port: 0, dir: work });
    base = `http://127.0.0.1:${server.port}`;
    token = server.token;
    const res = await fetch(`${base}/?token=${token}`);
    const html = await res.text();
    const jd: any = await new Function('p', 'return import(p)')('jsdom');
    dom = new jd.JSDOM(html, { url: `${base}/?token=${token}`, resources: 'usable', runScripts: 'dangerously', beforeParse(window: any) {
      window.alert = () => {}; window.fetch = (input: any, init: any) => fetch(new URL(String(input), `${base}/`), init);
      window.EventSource = class { addEventListener(){} close(){} };
    } });
  });
  after(() => { if (server) { server.closeAllConnections?.(); server.close(); } });

  it('logs screen exists with controls', () => {
    const d = dom.window.document;
    assert.ok(d.getElementById('screen-logs'));
    assert.ok(d.getElementById('logTable'));
    assert.ok(d.getElementById('logStatusFilter'));
    assert.ok(d.getElementById('logSummaryCards'));
  });
});
