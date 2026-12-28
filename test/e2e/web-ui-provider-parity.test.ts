import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';

describe('web ui provider parity (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';
  let dom: any;
  let fakeServer: any;


  before(async () => {
    fakeServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'fake-model' }] })); return; }
      if (req.url === '/v1/chat/completions') { let b = ''; req.on('data', c => b += c); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'fake reply' } }] })); }); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((resolve) => fakeServer.listen(0, () => resolve()));

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uiparityhome-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uiparitywork-'));
    try {
      execSync('git init', { cwd: work });
      execSync('git config user.email t@t.com', { cwd: work });
      execSync('git config user.name t', { cwd: work });
      fs.writeFileSync(path.join(work, 'a.txt'), 'hi');
      execSync('git add a.txt && git commit -m init', { cwd: work });
    } catch { /* Git metadata setup is best-effort for this UI test. */ }
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      providers: [{ id: 'p_fake', name: 'fake', kind: 'fake', preset: 'fake', baseUrl: '', apiKey: '', model: 'm', models: ['m'], disabledModels: [] }],
      activeProviderId: 'p_fake', backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null,
    }));
    const web = await import(path.resolve(process.cwd(), 'packages/cli/dist/web.js'));
    server = await web.createWebServer({ port: 0, dir: work });
    base = `http://127.0.0.1:${server.port}`;
    token = server.token;
    const res = await fetch(`${base}/?token=${token}`);
    const html = await res.text();
    const jsdomModule = 'jsdom';
    const jd: any = await import(jsdomModule);
    dom = new jd.JSDOM(html, {
      url: `${base}/?token=${token}`,
      resources: 'usable',
      runScripts: 'dangerously',
      beforeParse(window: any) {
        window.alert = () => {};
        window.fetch = (input: any, init: any) => fetch(new URL(String(input), `${base}/`), init);
        window.__consoleErrors = [];
        window.addEventListener('error', (e: any) => window.__consoleErrors.push(e.message));
        window.addEventListener('unhandledrejection', (e: any) => window.__consoleErrors.push(String(e.reason)));
        window.EventSource = class { listeners: Record<string, ((event: any) => void)[]> = {}; constructor() { setTimeout(() => { (this.listeners['assistant'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ text: 'Done' }) })); (this.listeners['result'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ status: 'completed', tasks: [], artifacts: [], diffs: [], provider: 'fake', model: 'm', comboId: null }) })); }, 50); } addEventListener(ev: string, fn: (event: any) => void) { (this.listeners[ev] ||= []).push(fn); } close() {} };
      },
    });
    await new Promise((r) => setTimeout(r, 1000));
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('providers')")) as any;
    navBtn.click();
    await new Promise((r) => setTimeout(r, 300));
  });

  after(() => {
    try { dom?.window?.close?.(); } catch { /* Ignore jsdom cleanup errors. */ }
    server?.closeAllConnections?.();
    server?.close?.();
    fakeServer?.closeAllConnections?.();
    fakeServer?.close?.();
  });

  it('category tabs include all categories with counts', () => {
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const labels = tabs.map((b: any) => String(b.textContent));
    for (const cat of ['API key', 'OAuth', 'Local', 'No-auth']) {
      assert.ok(labels.some((l) => l.startsWith(cat)), 'missing tab ' + cat);
    }
    const localTab = tabs.find((b: any) => String(b.textContent).startsWith('Local'));
    assert.match(String(localTab.textContent), /\(21\)/);
  });

  it('onboarding wizard button opens modal', async () => {
    const btn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).includes('Onboarding Wizard')) as any;
    assert.ok(btn);
    btn.click();
    await new Promise((r) => setTimeout(r, 50));
    const m = dom.window.document.getElementById('onboardingModal') as any;
    assert.equal(m.style.display, 'block');
  });

  it('compatible providers section has add buttons', () => {
    const text = dom.window.document.body.textContent || '';
    assert.match(text, /Add Anthropic Compatible/);
    assert.match(text, /Add OpenAI Compatible/);
    assert.match(text, /Add System One/);
  });

  it('API-key provider detail shows Fetch and new OmniRoute controls', async () => {
    const searchInput = dom.window.document.getElementById('catalogSearch') as any;
    searchInput.value = 'groq';
    searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const card = dom.window.document.querySelector('#catalogGrid .prov-card') as any;
    card.click();
    await new Promise((r) => setTimeout(r, 50));
    const body = dom.window.document.getElementById('catalogPanelBody') as any;
    const btnTexts = Array.from(body.querySelectorAll('button')).map((b: any) => String(b.textContent).trim());
    for (const lbl of ['Save', 'Fetch', 'Import from /models', 'Auto-fetch upstream', 'Clear all', 'Auto-Sync']) {
      assert.ok(btnTexts.includes(lbl), 'missing button ' + lbl);
    }
    for (const lbl of ['All', 'Visible only', 'Hidden only', 'Free only', 'Paid only']) {
      assert.ok(btnTexts.includes(lbl), 'missing filter ' + lbl);
    }
    for (const lbl of ['Playground', 'Param filters', 'Web tool interception']) {
      assert.ok(btnTexts.includes(lbl), 'missing control ' + lbl);
    }
  });

  it('OAuth provider detail shows Sign-in needed and disabled Connect', async () => {
    const searchInput = dom.window.document.getElementById('catalogSearch') as any;
    searchInput.value = '';
    searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const oauthTab = tabs.find((b: any) => String(b.textContent).startsWith('OAuth'));
    oauthTab.click();
    await new Promise((r) => setTimeout(r, 50));
    const card = dom.window.document.querySelector('#catalogGrid .prov-card') as any;
    card.click();
    await new Promise((r) => setTimeout(r, 50));
    const body = dom.window.document.getElementById('catalogPanelBody') as any;
    assert.match(body.textContent, /Sign-in needed/i);
    const btn = Array.from(body.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Connect') as any;
    assert.ok(btn && btn.disabled);
  });

  it('Local provider detail shows not available yet', async () => {
    const searchInput = dom.window.document.getElementById('catalogSearch') as any;
    searchInput.value = '';
    searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const localTab = tabs.find((b: any) => String(b.textContent).startsWith('Local'));
    localTab.click();
    await new Promise((r) => setTimeout(r, 50));
    const card = dom.window.document.querySelector('#catalogGrid .prov-card') as any;
    card.click();
    await new Promise((r) => setTimeout(r, 50));
    const body = dom.window.document.getElementById('catalogPanelBody') as any;
    assert.match(body.textContent, /Not available yet/i);
  });

  it('all new detail buttons are wired (click does not throw)', async () => {
    const body = dom.window.document.getElementById('catalogPanelBody') as any;
    const btns = Array.from(body.querySelectorAll('button')) as any[];
    for (const b of btns) {
      if (b.disabled) continue;
      try { b.click(); } catch { assert.fail('button threw: ' + b.textContent); }
    }
    assert.ok(true);
  });
});