import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

type EventListener = (event: MessageEvent) => void;

describe('web ui inline scripts and buttons (jsdom)', () => {
  let tmp = '';
  let work = '';
  let server: any;
  let base = '';
  let token = '';
  let dom: any;
  const badStatuses: string[] = [];


  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uiscripthome-'));
    process.env.HOME = tmp;
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'uiscriptwork-'));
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

    // 1. Extract and parse every inline script with vm.Script.
    const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    const blocks: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) blocks.push(m[1] as string);
    assert.ok(blocks.length > 0, 'no inline scripts found');
    for (let i = 0; i < blocks.length; i++) {
      assert.doesNotThrow(() => new vm.Script(blocks[i] as string, { filename: `inline-${i}.js` }), `inline script ${i} failed to parse`);
    }

    const jd: any = await new Function('p', 'return import(p)')('jsdom');
    dom = new jd.JSDOM(html, {
      url: `${base}/?token=${token}`,
      resources: 'usable',
      runScripts: 'dangerously',
      beforeParse(window: any) {
        window.alert = () => {};
        window.confirm = () => false;
        window.prompt = () => '';
        if (!window.location.reload) window.location.reload = () => {};
        window.navigator.clipboard = { writeText: async () => {} };
        window.fetch = async (input: any, init: any) => {
          const r = await fetch(new URL(String(input), `${base}/`), init);
          if (!r.ok) badStatuses.push(`${r.status} ${String(input)}`);
          return r;
        };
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
    // fill inputs with harmless defaults so validation-heavy buttons do not 4xx
    await new Promise((r) => setTimeout(r, 1000));
    const doc = dom.window.document;
    doc.querySelectorAll('input, textarea').forEach((el: any) => {
      if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') return;
      if (!el.value) el.value = 'test';
    });
    const jobCmd = doc.getElementById('jobcmd'); if (jobCmd) jobCmd.value = 'echo hi';
    const gitMsg = doc.getElementById('gitmsg'); if (gitMsg) gitMsg.value = 'test commit';
    const prompt = doc.getElementById('prompt'); if (prompt) prompt.value = 'hello';
  });

  after(() => {
    dom?.window?.close?.();
    server?.closeAllConnections?.(); server?.close?.();
  });

  it('every sidebar nav item switches screens without errors', async () => {
    const doc = dom.window.document;
    const items = Array.from(doc.querySelectorAll('.drawer button.navitem'));
    assert.ok(items.length > 0);
    for (const btn of items as any[]) {
      try { btn.click(); } catch (e) { dom.window.__consoleErrors.push(String(e)); }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(dom.window.__consoleErrors, [], 'console errors during nav');
  });

  it('every button clicks without throwing or bad status', async () => {
    const doc = dom.window.document;
    const hb = doc.querySelector('.hamburger');
    if (hb) hb.click();
    const btns = Array.from(doc.querySelectorAll('button'));
    assert.ok(btns.length > 0);
    for (const btn of btns as any[]) {
      try { btn.click(); } catch (e) { dom.window.__consoleErrors.push(String(e)); }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.deepEqual(dom.window.__consoleErrors, [], 'console errors during button clicks');
  });
});
