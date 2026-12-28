import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('tui state reducer', () => {
  it('handles input and backspace', async () => {
    const imp = new Function('p', 'return import(p)');
    const tui = await imp('../../../packages/cli/dist/tui.js');
    let s = tui.createTuiState({ cols: 80, rows: 24 });
    s = tui.reduce(s, { type: 'input', ch: 'hi' });
    assert.equal(s.input, 'hi');
    assert.equal(s.cursor, 2);
    s = tui.reduce(s, { type: 'backspace' });
    assert.equal(s.input, 'h');
    assert.equal(s.cursor, 1);
  });
});

describe('tui render', () => {
  it('renders at 80x24 and 40x20', async () => {
    const imp = new Function('p', 'return import(p)');
    const tui = await imp('../../../packages/cli/dist/tui.js');
    let s = tui.createTuiState({ cols: 80, rows: 24 });
    s = tui.reduce(s, { type: 'addMessage', message: { role: 'user', text: 'hello' } });
    const r1 = tui.render(s);
    assert.ok(typeof r1 === 'string' && r1.length > 0);
    s = tui.reduce(s, { type: 'resize', cols: 40, rows: 20 });
    const r2 = tui.render(s);
    assert.ok(typeof r2 === 'string' && r2.length > 0);
  });
});

describe('tui sync with web server', () => {
  it('web -> tui messages and tui -> web', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 't.txt', content: 't' }], summary: 'done' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tuihome-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tuiwork-'));
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k' }));
    fs.chmodSync(authPath, 0o600);
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    // TUI -> web: send via GET with source tui
    await fetch(`${b}/api/run?token=${t}&prompt=${encodeURIComponent('build t')}&source=tui`);
    const mr = await fetch(`${b}/api/messages?token=${t}`);
    const mj: any = await mr.json();
    assert.ok((mj.messages || []).some((m: any) => m.source === 'tui'));
    // web -> tui: messages endpoint visible
    const mr2 = await fetch(`${b}/api/messages?token=${t}`);
    const mj2: any = await mr2.json();
    assert.ok(Array.isArray(mj2.messages));
    info.closeAllConnections?.();
    info.close();
    fake.closeAllConnections?.();
    fake.close();
  });
});

describe('tui approvals sync', () => {
  it('approval created via http shows in web', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tuihome2-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tuiwork2-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const t = info.token;
    const b = `http://127.0.0.1:${info.port}`;
    // TUI-style create approval
    await fetch(`${b}/api/approvals?token=${t}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Virca-Token': t },
      body: JSON.stringify({ action: 'deploy', resource: 'x' }),
    });
    const ar = await fetch(`${b}/api/approvals?token=${t}`);
    const aj: any = await ar.json();
    assert.ok((aj.approvals || []).length > 0);
    info.closeAllConnections?.();
    info.close();
  });
});

describe('tui no second server', () => {
  it('attaches to existing server', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tuihome3-'));
    process.env.HOME = tmp;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tuiwork3-'));
    const imp = new Function('p', 'return import(p)');
    const web = await imp('../../../packages/cli/dist/web.js');
    const info = await web.createWebServer({ port: 0, dir: work });
    const tui = await imp('../../../packages/cli/dist/tui.js');
    const conn = await tui.discoverOrStart(work);
    assert.equal(conn.started, false);
    assert.equal(conn.token, info.token);
    info.closeAllConnections?.();
    info.close();
  });
});

describe('tui streaming display', () => {
  it('shows streamed text in render', async () => {
    const imp = new Function('p', 'return import(p)');
    const tui = await imp('../../../packages/cli/dist/tui.js');
    let s = tui.createTuiState({ cols: 80, rows: 24 });
    s = tui.reduce(s, { type: 'startStream' });
    s = tui.reduce(s, { type: 'appendStream', text: 'hello stream' });
    const r = tui.render(s);
    assert.match(r, /hello stream/);
    assert.match(r, /streaming/i);
    s = tui.reduce(s, { type: 'endStream' });
    assert.equal(s.streaming, false);
  });
});

describe('tui diff summary', () => {
  it('shows changed files and counts', async () => {
    const imp = new Function('p', 'return import(p)');
    const tui = await imp('../../../packages/cli/dist/tui.js');
    const diff = { path: 'a.txt', added: 2, removed: 1, lines: [{ type: 'add', text: 'x' }, { type: 'remove', text: 'y' }] };
    let s = tui.createTuiState({ cols: 80, rows: 24 });
    s = tui.reduce(s, { type: 'setDiffs', diffs: [diff] });
    const r = tui.render(s);
    assert.match(r, /a\.txt/);
    assert.match(r, /\+2/);
    assert.match(r, /-1/);
    assert.equal(tui.formatDiffSummary(diff), 'a.txt +2 -1');
    const c = tui.compactDiff(diff, 80, 10);
    assert.ok(c.length > 0);
  });
});
