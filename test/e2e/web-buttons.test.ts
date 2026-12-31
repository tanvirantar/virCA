import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wbhome-'));
  process.env.HOME = tmp;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wbwork-'));
  return { tmp, work };
}

async function boot(work: string) {
  const imp = new Function('p', 'return import(p)');
  const web = await imp('../../../packages/cli/dist/web.js');
  const info = await web.createWebServer({ port: 0, dir: work });
  return { info, base: `http://127.0.0.1:${info.port}`, token: info.token };
}

describe('web buttons http', () => {
  it('auth and presets', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const r0 = await fetch(`${base}/api/state`);
    assert.equal(r0.status, 401);
    const r1 = await fetch(`${base}/api/presets?token=${token}`);
    assert.equal(r1.status, 200);
    const j: any = await r1.json();
    assert.ok(Array.isArray(j.presets));
    info.closeAllConnections?.(); info.close();
  });

  it('provider crud/test/active/backup', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    // bad input: missing provider fields still creates with defaults? expect 200
    const add = await fetch(`${base}/api/providers?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'p1', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'secret1234', model: 'm' }) });
    assert.equal(add.status, 200);
    const aj: any = await add.json();
    const pid = aj.provider.id;
    // test connection failure
    const test = await fetch(`${base}/api/providers/${pid}/test?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(test.status, 200);
    const tj: any = await test.json();
    assert.equal(tj.ok, false);
    // edit
    const edit = await fetch(`${base}/api/providers/${pid}?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'renamed' }) });
    assert.equal(edit.status, 200);
    // get single
    const get = await fetch(`${base}/api/providers/${pid}?token=${token}`);
    assert.equal(get.status, 200);
    // active/backup
    const a2 = await fetch(`${base}/api/providers?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'p2', baseUrl: 'http://127.0.0.1:2/v1', apiKey: 'secret5678', model: 'm2' }) });
    const aj2: any = await a2.json();
    const pid2 = aj2.provider.id;
    await fetch(`${base}/api/providers/active?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ activeProviderId: pid }) });
    await fetch(`${base}/api/providers/backup?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ backupProviderId: pid2 }) });
    const list: any = await (await fetch(`${base}/api/providers?token=${token}`)).json();
    assert.equal(list.activeProviderId, pid);
    assert.equal(list.backupProviderId, pid2);
    // delete
    const del = await fetch(`${base}/api/providers/${pid}?token=${token}`, { method: 'DELETE', headers: { 'X-Virca-Token': token } });
    assert.equal(del.status, 200);
    info.closeAllConnections?.(); info.close();
  });

  it('models add/fetch/toggle', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    const add = await fetch(`${base}/api/providers?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'p', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k', model: 'm' }) });
    const aj: any = await add.json();
    const pid = aj.provider.id;
    // manual add
    const ma = await fetch(`${base}/api/providers/${pid}/models?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ model: 'm2' }) });
    assert.equal(ma.status, 200);
    // global add
    const ga = await fetch(`${base}/api/models/add?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ providerId: pid, model: 'm3' }) });
    assert.equal(ga.status, 200);
    // toggle disable/enable
    const t1 = await fetch(`${base}/api/models/toggle?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ providerId: pid, model: 'm2', enabled: false }) });
    assert.equal(t1.status, 200);
    const t1j: any = await t1.json();
    assert.ok(t1j.disabledModels.includes('m2'));
    const t2 = await fetch(`${base}/api/models/toggle?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ providerId: pid, model: 'm2', enabled: true }) });
    assert.equal(t2.status, 200);
    // get models
    const gm = await fetch(`${base}/api/models?providerId=${pid}&token=${token}`);
    const gmj: any = await gm.json();
    assert.ok(gmj.models.includes('m3'));
    // bad input
    const bad = await fetch(`${base}/api/models/add?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ providerId: pid }) });
    assert.equal(bad.status, 400);
    info.closeAllConnections?.(); info.close();
  });

  it('combos crud/activate', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    const add = await fetch(`${base}/api/providers?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'p', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k', model: 'm' }) });
    const aj: any = await add.json();
    const pid = aj.provider.id;
    const cadd = await fetch(`${base}/api/combos?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'fast', providerId: pid, model: 'm' }) });
    assert.equal(cadd.status, 200);
    const cj: any = await cadd.json();
    const cid = cj.combo.id;
    // get
    const cg = await fetch(`${base}/api/combos/${cid}?token=${token}`);
    assert.equal(cg.status, 200);
    // update
    const cu = await fetch(`${base}/api/combos/${cid}?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'fast2' }) });
    assert.equal(cu.status, 200);
    // activate
    const ca = await fetch(`${base}/api/combos/${cid}/activate?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(ca.status, 200);
    const combos: any = await (await fetch(`${base}/api/combos?token=${token}`)).json();
    assert.equal(combos.activeComboId, cid);
    // active by comboId
    await fetch(`${base}/api/combos/active?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ comboId: cid }) });
    // bad combo
    const bad = await fetch(`${base}/api/combos?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'x', providerId: 'nope', model: '' }) });
    assert.equal(bad.status, 400);
    // delete
    const del = await fetch(`${base}/api/combos/${cid}?token=${token}`, { method: 'DELETE', headers: { 'X-Virca-Token': token } });
    assert.equal(del.status, 200);
    info.closeAllConnections?.(); info.close();
  });

  it('settings/approvals/jobs/git/preview/inspect/files/messages/logout', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    // settings
    const sg = await fetch(`${base}/api/settings?token=${token}`);
    assert.equal(sg.status, 200);
    const sp = await fetch(`${base}/api/settings?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ approvals: 'auto' }) });
    assert.equal(sp.status, 200);
    // approvals
    const cr = await fetch(`${base}/api/approvals?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ action: 'deploy', resource: 'x' }) });
    const cj: any = await cr.json();
    const aid = cj.approval.id;
    const ar = await fetch(`${base}/api/approve/${aid}?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(ar.status, 200);
    // jobs
    const js = await fetch(`${base}/api/jobs/start?token=${token}`, { method: 'POST', headers: H, body: JSON.stringify({ command: 'echo hi' }) });
    assert.equal(js.status, 200);
    const jj: any = await js.json();
    const jid = jj.job.id;
    const jg = await fetch(`${base}/api/jobs/${jid}?token=${token}`);
    assert.equal(jg.status, 200);
    const jl = await fetch(`${base}/api/jobs/${jid}/logs?token=${token}`);
    assert.equal(jl.status, 200);
    const jstop = await fetch(`${base}/api/jobs/${jid}/stop?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(jstop.status, 200);
    // git (may be not a repo; endpoint should still respond)
    const gs = await fetch(`${base}/api/git/status?token=${token}`);
    assert.equal(gs.status, 200);
    const gd = await fetch(`${base}/api/git/diff?token=${token}`);
    assert.equal(gd.status, 200);
    // preview
    const ps = await fetch(`${base}/api/preview/status?token=${token}`);
    assert.equal(ps.status, 200);
    // inspect
    const il = await fetch(`${base}/api/inspect/list?path=.&token=${token}`);
    assert.equal(il.status, 200);
    // files/messages
    const fl = await fetch(`${base}/api/files?token=${token}`);
    assert.equal(fl.status, 200);
    const ml = await fetch(`${base}/api/messages?token=${token}`);
    assert.equal(ml.status, 200);
    // logout
    const lo = await fetch(`${base}/api/logout?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token } });
    assert.equal(lo.status, 200);
    info.closeAllConnections?.(); info.close();
  });

  it('setup save/test', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const H = { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
    const http = await import('node:http');
    const fake = http.createServer((req, res) => { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({choices:[{message:{content:'pong'}}]})); }); });
    await new Promise<void>(r=>fake.listen(0,'127.0.0.1',r));
    const fport=(fake.address() as any).port;
    const t = await fetch(`${base}/api/setup/test?token=${token}`, { method:'POST', headers:H, body: JSON.stringify({preset:'openai', baseUrl:`http://127.0.0.1:${fport}/v1`, apiKey:'k', model:'m'}) });
    const tj:any=await t.json(); assert.equal(tj.ok,true);
    const s = await fetch(`${base}/api/setup/save?token=${token}`, { method:'POST', headers:H, body: JSON.stringify({preset:'openai', baseUrl:`http://127.0.0.1:${fport}/v1`, apiKey:'k', model:'m'}) });
    assert.equal(s.status,200);
    const st:any=await (await fetch(`${base}/api/state?token=${token}`)).json();
    assert.equal(st.provider,'openai');
    info.closeAllConnections?.(); info.close(); fake.closeAllConnections?.(); fake.close();
  });
});


describe('web initial load and send', () => {
  it('initial state and html markers', async () => {
    const { work } = setup();
    const { info, base, token } = await boot(work);
    const html = await (await fetch(`${base}/?token=${token}`)).text();
    assert.match(html, /emptyHint/);
    assert.match(html, /openDrawer/);
    const st: any = await (await fetch(`${base}/api/state?token=${token}`)).json();
    assert.ok(st.version);
    assert.ok(Array.isArray(st.tasks));
    const ms: any = await (await fetch(`${base}/api/models?token=${token}`)).json();
    assert.ok(Array.isArray(ms.models));
    const cs: any = await (await fetch(`${base}/api/combos?token=${token}`)).json();
    assert.ok(Array.isArray(cs.combos));
    info.closeAllConnections?.(); info.close();
  });

  it('send flow returns a reply', async () => {
    const http = await import('node:http');
    const fake = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ files: [{ path: 'send.txt', content: 'hi' }], summary: 'replied' }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const fport = (fake.address() as any).port;
    const { tmp, work } = setup();
    process.env.HOME = tmp;
    const authPath = path.join(tmp, '.virCA', 'auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ preset: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, model: 'm', apiKey: 'k', providers: [{ id: 'p_legacy', name: 'openai', kind: 'openai', baseUrl: `http://127.0.0.1:${fport}/v1`, apiKey: 'k', model: 'm', models: ['m'], disabledModels: [] }], activeProviderId: 'p_legacy', approvals: 'manual', combos: [], activeComboId: null }));
    const { info, base, token } = await boot(work);
    const r = await fetch(`${base}/api/run?token=${token}`, { method: 'POST', headers: { 'X-Virca-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'build a tool' }) });
    const text = await r.text();
    assert.match(text, /result/);
    assert.ok(fs.existsSync(path.join(work, 'send.txt')));
    info.closeAllConnections?.(); info.close();
    fake.closeAllConnections?.(); fake.close();
  });
});

describe('packaged web ui guard', () => {
  it('built web.js contains new ui and no old markup', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'dist', 'packages', 'cli', 'src', 'web.js'), 'utf8');
    assert.match(src, /openDrawer/);
    assert.match(src, /emptyHint/);
    assert.doesNotMatch(src, /bottomnav/);
    assert.doesNotMatch(src, /sidebar/);
  });
});
