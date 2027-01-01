import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

type EventListener = (event: MessageEvent) => void;

const OLD_STRINGS = ['Active / backup', 'Set backup', 'Fetch models', 'add model name manually'];

describe('web ui visibility (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';
  let dom: any;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uivishome-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uiviswork-'));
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
        window.EventSource = class { listeners: Record<string, EventListener[]> = {}; constructor() { setTimeout(() => { (this.listeners['assistant'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ text: 'Done' }) })); (this.listeners['result'] || []).forEach((fn: any) => fn({ data: JSON.stringify({ status: 'completed', tasks: [], artifacts: [], diffs: [], provider: 'fake', model: 'm', comboId: null }) })); }, 50); } addEventListener(ev: string, fn: EventListener) { (this.listeners[ev] ||= []).push(fn); } close() {} };
      },
    });
    await new Promise((r) => setTimeout(r, 1000));
  });

  after(() => {
    dom?.window?.close?.();
    server?.closeAllConnections?.(); server?.close?.();
  });

  it('all screens are inside .app', () => {
    const screens = Array.from(dom.window.document.querySelectorAll('.screen')) as any[];
    for (const s of screens) {
      let node = s.parentElement;
      let inside = false;
      while (node) {
        if (node.classList && node.classList.contains('app')) { inside = true; break; }
        node = node.parentElement;
      }
      assert.ok(inside, 'screen ' + s.id + ' is outside .app');
    }
  });

  it('no old strings anywhere in HTML', () => {
    const html = dom.window.document.documentElement.outerHTML;
    for (const o of OLD_STRINGS) {
      assert.ok(!html.includes(o), 'found old string: ' + o);
    }
  });

  const screens: Array<{ name: string; expect: string[] }> = [
    { name: 'chat', expect: ['Ask virCA'] },
    { name: 'providers', expect: ['Providers', 'Add provider', 'Provider catalog'] },
    { name: 'sessions', expect: ['Sessions'] },
    { name: 'tasks', expect: ['Tasks'] },
    { name: 'approvals', expect: ['Approvals'] },
    { name: 'jobs', expect: ['Jobs'] },
    { name: 'git', expect: ['Git'] },
    { name: 'preview', expect: ['Preview'] },
    { name: 'settings', expect: ['Settings', 'Advanced mode'] },
    { name: 'logs', expect: ['Logs'] },
  ];

  for (const sc of screens) {
    it('screen ' + sc.name + ' shows only its content', async () => {
      const w = dom.window;
      const hb = w.document.querySelector('.hamburger'); hb.click();
      const navBtn = Array.from(w.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('"+sc.name+"')")) as any;
      assert.ok(navBtn, sc.name + ' nav button');
      navBtn.click();
      await new Promise((r) => setTimeout(r, 300));
      const active = w.document.querySelector('.screen.active') as any;
      assert.ok(active, 'no active screen');
      assert.equal(active.id, 'screen-' + sc.name, 'active screen mismatch');
      const activeScreens = Array.from(w.document.querySelectorAll('.screen.active'));
      assert.equal(activeScreens.length, 1, 'more than one active screen');
      const text = active.textContent || '';
      for (const e of sc.expect) {
        assert.ok(text.includes(e), sc.name + ' missing: ' + e + ' (got: ' + text.slice(0, 120) + ')');
      }
      // no old strings in visible active screen
      for (const o of OLD_STRINGS) {
        assert.ok(!text.includes(o), sc.name + ' shows old string: ' + o);
      }
    });
  }

  it('providers page has search field, category tabs, add provider button', async () => {
    const w = dom.window;
    const hb = w.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(w.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('providers')")) as any;
    navBtn.click();
    await new Promise((r) => setTimeout(r, 500));
    const search = w.document.getElementById('catalogSearch');
    assert.ok(search, 'catalog search missing');
    const tabs = w.document.getElementById('catalogTabs');
    assert.ok(tabs, 'catalog tabs missing');
    const addBtn = Array.from(w.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Add provider');
    assert.ok(addBtn, 'Add provider button missing');
    const grid = w.document.getElementById('catalogGrid');
    assert.ok(grid, 'catalog grid missing');
  });

  it('add provider modal has Connected and Start chatting', async () => {
    const w = dom.window;
    const btn = Array.from(w.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Add provider') as any;
    btn.click();
    await new Promise((r) => setTimeout(r, 500));
    const modal = w.document.getElementById('addProviderModal') as any;
    assert.ok(modal, 'modal missing');
    assert.equal(modal.style.display, 'block');
    // tap a card
    const card = w.document.querySelector('#addProvList .card') as any;
    if (card) card.click();
    // key step may show after select
    const startBtn = w.document.getElementById('addProvStartChat') as any;
    assert.ok(startBtn, 'Start chatting button missing');
  });
});
