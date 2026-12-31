import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';

describe('web ui catalog (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';
  let dom: any;
  let fakeServer: any;
  let fakePort = 0;

  before(async () => {
    fakeServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let b = ''; req.on('data', c => b += c); req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'fake reply' } }] }));
        });
        return;
      }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((resolve) => fakeServer.listen(0, () => resolve()));
    fakePort = fakeServer.address().port;

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uicathome-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uicatwork-'));
    execFileSync('git', ['init'], { cwd: work });
    execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd: work });
    execFileSync('git', ['config', 'user.name', 't'], { cwd: work });
    fs.writeFileSync(path.join(work, 'a.txt'), 'hi');
    execFileSync('git', ['add', 'a.txt'], { cwd: work });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: work });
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
        window.EventSource = class {
          listeners: Record<string, EventListener[]> = {};
          constructor() {
            setTimeout(() => {
              (this.listeners['assistant'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ text: 'Done' }) }));
              (this.listeners['result'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ status: 'completed', tasks: [], artifacts: [], diffs: [], provider: 'fake', model: 'm', comboId: null }) }));
            }, 50);
          }
          addEventListener(ev: string, fn: EventListener) { (this.listeners[ev] ||= []).push(fn); }
          close() {}
        };
      },
    });
    await new Promise((r) => setTimeout(r, 1000));
    // navigate to providers
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('providers')")) as any;
    navBtn.click();
    await new Promise((r) => setTimeout(r, 300));
  });

  after(() => {
    dom?.window?.close?.();
    server?.closeAllConnections?.(); server?.close?.();
    fakeServer?.closeAllConnections?.(); fakeServer?.close?.();
  });

  it('catalog shows first 40 cards', () => {
    const cards = dom.window.document.querySelectorAll('#catalogGrid .prov-card');
    assert.equal(cards.length, 506);
  });

  it('search filters the list', () => {
    const input = dom.window.document.getElementById('catalogSearch') as any;
    input.value = 'groq';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    // allow render
    const cards = dom.window.document.querySelectorAll('#catalogGrid .prov-card');
    assert.ok(cards.length > 0 && cards.length < 506);
    const text = Array.from(cards).map((c: any) => c.textContent).join(' ');
    assert.match(text, /Groq/i);
  });

  it('category tab filters and shows counts', () => {
    // reset search
    const input = dom.window.document.getElementById('catalogSearch') as any;
    input.value = '';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const oauthTab = tabs.find((b: any) => String(b.textContent).startsWith('OAuth'));
    assert.ok(oauthTab);
    assert.match(oauthTab.textContent, /\(36\)/);
    oauthTab.click();
    const cards = dom.window.document.querySelectorAll('#catalogGrid .prov-card');
    assert.ok(cards.length > 0 && cards.length <= 506);
    assert.ok(cards.length === 36);
  });

  it('tapping a card opens the panel', async () => {
    const card = dom.window.document.querySelector('#catalogGrid .prov-card') as any;
    assert.ok(card);
    card.click();
    const modal = dom.window.document.getElementById('catalogPanelModal') as any;
    const deadline = Date.now() + 2000;
    while (modal.style.display !== 'block' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(modal.style.display, 'block');
    const title = dom.window.document.getElementById('catalogPanelTitle') as any;
    assert.ok(title.textContent.length > 0);
  });

  it('saving with only an API key works and shows Connected', async () => {
    // switch back to All tab
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const allTab = tabs.find((b: any) => String(b.textContent).startsWith('All'));
    allTab.click();
    await new Promise((r) => setTimeout(r, 50));
    // search groq and open its card
    const searchInput = dom.window.document.getElementById('catalogSearch') as any;
    searchInput.value = 'groq';
    searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const card = dom.window.document.querySelector('#catalogGrid .prov-card') as any;
    card.click();
    await new Promise((r) => setTimeout(r, 50));
    // auto-filled base URL
    const baseInput = dom.window.document.getElementById('cpBase') as any;
    assert.ok(baseInput && baseInput.value.length > 0);
    // set base URL to fake server (advanced)
    baseInput.removeAttribute('readonly');
    baseInput.value = `http://127.0.0.1:${fakePort}/v1/chat/completions`;
    const keyInput = dom.window.document.getElementById('cpKey') as any;
    keyInput.value = 'fakekey';
    // click Save
    const saveBtn = Array.from(dom.window.document.querySelectorAll('#catalogPanelModal button')).find((b: any) => String(b.textContent).trim() === 'Save') as any;
    assert.ok(saveBtn);
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 300));
    const status = dom.window.document.getElementById('catalogPanelStatus') as any;
    assert.match(status.textContent, /Connected/i);
    // badge on card
    const gridText = dom.window.document.getElementById('catalogGrid').textContent || '';
    assert.match(gridText, /Connected/);
  });

  it('an OAuth card is disabled with sign-in needed', async () => {
    const tabs = Array.from(dom.window.document.querySelectorAll('#catalogTabs button')) as any[];
    const searchInput = dom.window.document.getElementById('catalogSearch') as any;
    searchInput.value = '';
    searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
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

  it('Show more is not needed because all cards render', async () => {
    const more = dom.window.document.getElementById('catalogMore') as any;
    assert.ok(!more, 'Show more control should not exist when all cards render');
  });


  it('chat send button shows a reply', async () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('chat')")) as any;
    navBtn.click();
    await new Promise((r) => setTimeout(r, 50));
    const prompt = dom.window.document.getElementById('prompt') as any;
    prompt.value = 'hello';
    const sendBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.getAttribute('onclick')||'').trim() === 'send()') as any;
    sendBtn.click();
    await new Promise((r) => setTimeout(r, 200));
    const chat = dom.window.document.getElementById('chat') as any;
    assert.match(chat.textContent || '', /Done/);
  });
});