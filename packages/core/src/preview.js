import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const STATIC_SERVER_CODE = `
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.resolve(process.argv[2]);
const port = Number(process.argv[3] || 4173);
const types = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.txt':'text/plain' };
http.createServer((req,res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const full = path.resolve(root, '.' + p);
  if (!full.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
}).listen(port, '127.0.0.1', () => { console.log('READY ' + port); });
`;
function readPackageJson(root) {
    try {
        const file = path.join(root, 'package.json');
        if (!fs.existsSync(file))
            return undefined;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    catch {
        return undefined;
    }
}
export function detectPreviewCommand(root) {
    const safeRoot = path.resolve(String(root));
    const pkg = readPackageJson(safeRoot);
    const scripts = pkg?.scripts ?? {};
    for (const key of ['dev', 'start', 'preview', 'serve']) {
        if (typeof scripts[key] === 'string' && scripts[key].trim() !== '') {
            return { command: `npm run ${key}`, type: 'script' };
        }
    }
    if (fs.existsSync(path.join(safeRoot, 'index.html'))) {
        return { command: 'static', type: 'static' };
    }
    return { command: null, type: 'none', reason: 'no runnable preview found' };
}
function candidatePorts(preferred) {
    if (preferred)
        return [preferred, preferred + 1, 3000, 5173, 4173, 8080];
    return [3000, 5173, 4173, 8080, 5000];
}
async function probePort(port, timeoutMs = 1000) {
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        const res = await fetch(`http://127.0.0.1:${port}/`, { signal: ctrl.signal });
        clearTimeout(t);
        return res.status >= 200 && res.status < 500;
    }
    catch {
        return false;
    }
}
async function waitForPort(ports, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        for (const port of ports) {
            if (await probePort(port, 500))
                return port;
        }
        await new Promise((r) => setTimeout(r, 250));
    }
    return null;
}
export async function startPreview(root, options = {}) {
    const safeRoot = path.resolve(String(root));
    const detect = detectPreviewCommand(safeRoot);
    const timeoutMs = options.timeoutMs ?? 20000;
    const preferredPort = options.port;
    let child;
    let command;
    if (detect.type === 'script' && detect.command) {
        command = detect.command;
        const env = { ...process.env, PORT: String(preferredPort ?? 3000), BROWSER: 'none' };
        const parts = String(detect.command).split(' ');
        child = spawn(parts[0], parts.slice(1), {
            cwd: safeRoot,
            env,
            detached: true,
            stdio: 'ignore',
            shell: true,
        });
    }
    else if (detect.type === 'static') {
        command = 'static server';
        const port = preferredPort ?? 4173;
        const serverFile = path.join(safeRoot, '.virCA', 'preview-server.cjs');
        fs.mkdirSync(path.dirname(serverFile), { recursive: true });
        fs.writeFileSync(serverFile, STATIC_SERVER_CODE, 'utf8');
        child = spawn(process.execPath, [serverFile, safeRoot, String(port)], {
            cwd: safeRoot,
            detached: true,
            stdio: 'ignore',
        });
    }
    else {
        throw new Error(detect.reason ?? 'no runnable preview found');
    }
    const ports = detect.type === 'static'
        ? [preferredPort ?? 4173]
        : candidatePorts(preferredPort);
    const port = await waitForPort(ports, timeoutMs);
    if (!port) {
        try {
            if (child.pid)
                process.kill(-child.pid, 'SIGKILL');
        }
        catch {
            try {
                child.kill('SIGKILL');
            }
            catch { /* ignore */ }
        }
        throw new Error('preview server did not answer on any expected port within timeout');
    }
    const session = {
        root: safeRoot,
        url: `http://127.0.0.1:${port}`,
        port,
        pid: child.pid ?? null,
        command,
        startedAt: new Date().toISOString(),
        process: child,
        stop: async () => {
            try {
                if (child.pid)
                    process.kill(-child.pid, 'SIGTERM');
            }
            catch {
                try {
                    child.kill('SIGTERM');
                }
                catch { /* ignore */ }
            }
            await new Promise((r) => setTimeout(r, 300));
            try {
                if (child.pid)
                    process.kill(-child.pid, 'SIGKILL');
            }
            catch {
                try {
                    child.kill('SIGKILL');
                }
                catch { /* ignore */ }
            }
        },
    };
    return session;
}
export async function stopPreview(session) {
    await session.stop();
}
export async function captureScreenshot(url, options) {
    const root = options?.root ? path.resolve(String(options.root)) : null;
    const outDir = root ? path.join(root, '.virCA', 'preview') : path.resolve(process.cwd(), '.virCA', 'preview');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = options?.out ? path.resolve(outDir, options.out) : path.join(outDir, `screenshot-${Date.now()}.png`);
    // confinement check
    if (!outFile.startsWith(outDir)) {
        return { available: false, path: null, message: 'output path escapes preview folder' };
    }
    let playwright;
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        playwright = require('playwright');
    }
    catch {
        try {
            playwright = require('puppeteer');
        }
        catch {
            playwright = null;
        }
    }
    if (!playwright) {
        return {
            available: false,
            path: null,
            message: 'No headless browser is installed. Install one with: npm install playwright && npx playwright install chromium',
        };
    }
    try {
        if (playwright.chromium) {
            const browser = await playwright.chromium.launch({ headless: true });
            const page = await browser.newPage();
            await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
            await page.screenshot({ path: outFile, fullPage: true });
            await browser.close();
        }
        else {
            const browser = await playwright.launch({ headless: true });
            const page = await browser.newPage();
            await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
            await page.screenshot({ path: outFile, fullPage: true });
            await browser.close();
        }
        return { available: true, path: outFile, message: 'screenshot saved' };
    }
    catch (err) {
        return { available: false, path: null, message: `screenshot failed: ${err?.message ?? err}` };
    }
}
// Aliases
export const preview = startPreview;
export const runPreview = startPreview;
export const stop = stopPreview;
export const screenshot = captureScreenshot;
//# sourceMappingURL=preview.js.map