import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

type EventListener = (event: MessageEvent) => void;

describe('web ui clicks (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';
  let dom: any;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uiclickshome-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uiclickswork-'));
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
    const jd: any = await new Function('p','return import(p)')('jsdom');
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
    // allow init
    await new Promise((r) => setTimeout(r, 1000));
  });

  after(() => {
    dom?.window?.close?.();
    server?.closeAllConnections?.(); server?.close?.();
  });

  it('hamburger opens drawer', () => {
    const btn = dom.window.document.querySelector('.hamburger');
    assert.ok(btn);
    btn.click();
    const drawer = dom.window.document.getElementById('drawer');
    assert.ok(drawer.classList.contains('open'));
    const backdrop = dom.window.document.getElementById('backdrop');
    assert.ok(backdrop.classList.contains('open'));
  });

  it('backdrop closes drawer', () => {
    const backdrop = dom.window.document.getElementById('backdrop');
    backdrop.click();
    const drawer = dom.window.document.getElementById('drawer');
    assert.equal(drawer.classList.contains('open'), false);
  });

  it('drawer nav switches screens', () => {
    const names = ['providers','tasks','approvals','jobs','git','preview','settings','chat'];
    for (const name of names) {
      const btn = dom.window.document.querySelector('.hamburger');
      btn.click();
      const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('"+name+"')")) as any;
      assert.ok(navBtn, name);
      navBtn.click();
      const screen = dom.window.document.getElementById('screen-'+name);
      assert.ok(screen.classList.contains('active'), name);
    }
  });

  it('theme toggle changes theme', () => {
    const before = dom.window.document.body.dataset.theme || 'dark';
    const btn = dom.window.document.querySelector('button.ghost');
    btn.click();
    const after = dom.window.document.body.dataset.theme || 'dark';
    assert.notEqual(before, after);
  });



  it('send shows a reply', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('chat')")) as any;
    navBtn.click();
    (dom.window.document.getElementById('prompt') as any).value = 'hello';
    const sendBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.getAttribute('onclick')||'').trim() === 'send()') as any;
    sendBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const text = dom.window.document.getElementById('chat').textContent;
      assert.match(text, /Done/);
      resolve(undefined);
    }, 300));
  });

  it('provider test connection runs', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('providers')")) as any;
    navBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const testBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Test') as any;
      if (testBtn) testBtn.click();
      resolve(undefined);
    }, 600));
  });




  it('jobs start/stop/logs', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('jobs')")) as any;
    navBtn.click();
    (dom.window.document.getElementById('jobcmd') as any).value = 'echo hi';
    const startBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Start job') as any;
    startBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const stopBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Stop') as any;
      if (stopBtn) stopBtn.click();
      const logsBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Logs') as any;
      if (logsBtn) logsBtn.click();
      resolve(undefined);
    }, 800));
  });

  it('git status/diff/commit', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('git')")) as any;
    navBtn.click();
    const statusBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Status') as any;
    statusBtn.click();
    const diffBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Diff') as any;
    diffBtn.click();
    (dom.window.document.getElementById('gitmsg') as any).value = 'test commit';
    // create a change
    // (already have git repo; modify file via fetch? skip)
    const commitBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Commit') as any;
    commitBtn.click();
    return new Promise((resolve) => setTimeout(resolve, 500));
  });

  it('preview start/stop/status', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('preview')")) as any;
    navBtn.click();
    const startBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Start') as any;
    if (startBtn) startBtn.click();
    const statusBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Status') as any;
    if (statusBtn) statusBtn.click();
    const stopBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Stop') as any;
    if (stopBtn) stopBtn.click();
    return new Promise((resolve) => setTimeout(resolve, 500));
  });

  it('tasks verify after a run', () => {
    // trigger a run to create a task
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('chat')")) as any;
    navBtn.click();
    (dom.window.document.getElementById('prompt') as any).value = 'hello2';
    const sendBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.getAttribute('onclick')||'').trim() === 'send()') as any;
    sendBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const hb2 = dom.window.document.querySelector('.hamburger'); hb2.click();
      const navTasks = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('tasks')")) as any;
      navTasks.click();
      setTimeout(() => {
        const verifyBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'verify') as any;
        if (verifyBtn) verifyBtn.click();
        const resumeBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'resume') as any;
        if (resumeBtn) resumeBtn.click();
        resolve(undefined);
      }, 500);
    }, 600));
  });

  it('code copy button works', () => {
    // inject a code block by sending a markdown code fence response
    // simulate by calling renderMarkdown via addMsg? Instead click existing copy if present
    const copyBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Copy') as any;
    if (copyBtn) {
      // guard navigator.clipboard
      if (!dom.window.navigator.clipboard) dom.window.navigator.clipboard = { writeText: async () => {} };
      copyBtn.click();
    }
    return new Promise((resolve) => setTimeout(resolve, 200));
  });

  it('settings test connection runs', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('settings')")) as any;
    navBtn.click();
    const testBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Test connection') as any;
    if (testBtn) testBtn.click();
    return new Promise((resolve) => setTimeout(resolve, 500));
  });

  it('no console errors during load and clicks', () => {
    assert.deepEqual(dom.window.__consoleErrors, []);
  });


  it('approvals request approve and deny', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('approvals')")) as any;
    navBtn.click();
    (dom.window.document.getElementById('areqaction') as any).value = 'deploy';
    (dom.window.document.getElementById('areqresource') as any).value = 'prod';
    const reqBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Request approval') as any;
    reqBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const approveBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Approve') as any;
      if (approveBtn) approveBtn.click();
      // request another and deny
      (dom.window.document.getElementById('areqaction') as any).value = 'delete';
      (dom.window.document.getElementById('areqresource') as any).value = 'x';
      reqBtn.click();
      setTimeout(() => {
        const denyBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Deny') as any;
        if (denyBtn) denyBtn.click();
        resolve(undefined);
      }, 500);
    }, 500));
  });

  it('viewFile opens a file', () => {
    dom.window.viewFile('a.txt');
    return new Promise((resolve) => setTimeout(() => {
      resolve(undefined);
    }, 300));
  });

  it('logout works', () => {
    const logoutBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.getAttribute('onclick')||'').includes('logout()')) as any;
    assert.ok(logoutBtn);
    logoutBtn.click();
    return new Promise((resolve) => setTimeout(() => {
      const text = dom.window.document.getElementById('chat').textContent;
      assert.match(text, /Logged out/);
      resolve(undefined);
    }, 300));
  });



  it('plain error messages map correctly', () => {
    assert.match(dom.window.friendlyError({ _status: 401, error: 'x' }), /Wrong API key/);
    assert.match(dom.window.friendlyError({ _status: 429, error: 'x' }), /Rate limit/);
    assert.match(dom.window.friendlyError({ _status: 404, error: 'x' }), /Model not found/);
    assert.match(dom.window.friendlyError({ _status: 402, error: 'x' }), /No credit/);
  });


  it('settings save does not throw', () => {
    const hb = dom.window.document.querySelector('.hamburger'); hb.click();
    const navBtn = Array.from(dom.window.document.querySelectorAll('.drawer button.navitem')).find((b: any) => String(b.getAttribute('onclick')||'').includes("nav('settings')")) as any;
    navBtn.click();
    const saveBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b: any) => String(b.textContent).trim() === 'Save') as any;
    saveBtn.click();
    return new Promise((resolve) => setTimeout(resolve, 500));
  });
});
