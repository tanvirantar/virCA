import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig, writeConfigIfAbsent, readBoundedFileBase64 } from '../src/io.js';

const ROOT = process.cwd();
const BIN = path.join(ROOT, 'dist', 'packages', 'cli', 'src', 'main.js');

function skipIfMissing(t: any) {
  if (!fs.existsSync(BIN)) {
    t.skip('dist missing');
    return true;
  }
  return false;
}

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' });
}

describe('@virca/cli', () => {
  it('parser rejects unknown command', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    const r = run(['frobnicate'], dir);
    assert.notEqual(r.status, 0);
    assert.equal(r.status, 64);
  });

  it('init writes once and refuses to overwrite', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    const r1 = run(['init', '--dir', dir], dir);
    assert.equal(r1.status, 0);
    const cfgPath = path.join(dir, 'virCA.config.json');
    assert.ok(fs.existsSync(cfgPath));
    const r2 = run(['init', '--dir', dir], dir);
    assert.equal(r2.status, 0);
    // still one file
    assert.ok(fs.existsSync(cfgPath));
  });

  it('status on temp dir exits 0 and prints counts', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    run(['init', '--dir', dir], dir);
    const r = run(['status', '--dir', dir], dir);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /departments:/);
  });

  it('run on temp dir exits 0 with completed summary', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    run(['init', '--dir', dir], dir);
    // enable fake provider for test
    const cfgPath = path.join(dir, 'virCA.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.providers = { provider: { kind: 'fake' } };
    cfg.org = { enabledDepartments: ['Engineering'] };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const r = run(['run', 'build a feature', '--dir', dir], dir);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /completed/i);
    assert.doesNotMatch(r.stderr, /Error:/);
  });

  it('persists CLI runs and exposes sessions through list and export', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-session-cli-'));
    run(['init', '--dir', dir], dir);
    const cfgPath = path.join(dir, 'virCA.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.providers = { provider: { kind: 'fake' } };
    cfg.org = { enabledDepartments: ['Engineering'] };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const sessionId = 'session-cli-test';
    const executed = run(['run', 'remember this task context', '--session', sessionId, '--dir', dir], dir);
    assert.equal(executed.status, 0, executed.stderr);
    const continued = run(['run', 'continue the previous task', '--session', sessionId, '--dir', dir], dir);
    assert.equal(continued.status, 0, continued.stderr);
    const storePath = path.join(dir, '.virca', 'agent_sessions.json');
    assert.ok(fs.existsSync(storePath));
    const stored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    assert.ok(Array.isArray(stored[sessionId]?.messages));
    assert.ok(stored[sessionId].messages.length >= 4);

    const listed = run(['session', 'list', '--dir', dir], dir);
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, new RegExp(sessionId));

    const exported = run(['session', 'export', sessionId, '--format', 'json', '--dir', dir], dir);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(JSON.parse(exported.stdout).id, sessionId);

    const archive = path.join(dir, 'session-export.json');
    fs.writeFileSync(archive, exported.stdout, 'utf8');
    const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-session-import-'));
    run(['init', '--dir', destination], destination);
    const imported = run(['session', 'import', archive, '--dir', destination], destination);
    assert.equal(imported.status, 0, imported.stderr);
    assert.match(imported.stdout, /imported session session-cli-test/);
    const importedStore = JSON.parse(fs.readFileSync(path.join(destination, '.virca', 'agent_sessions.json'), 'utf8'));
    assert.equal(importedStore[sessionId].messages.length, stored[sessionId].messages.length);
    const unconfirmedDelete = run(['session', 'delete', sessionId, '--dir', destination], destination);
    assert.equal(unconfirmedDelete.status, 64);
    const deleted = run(['session', 'delete', sessionId, '--confirm', '--dir', destination], destination);
    assert.equal(deleted.status, 0, deleted.stderr);
    const afterDelete = JSON.parse(fs.readFileSync(path.join(destination, '.virca', 'agent_sessions.json'), 'utf8'));
    assert.equal(afterDelete[sessionId], undefined);
  });

  it('doctor passes on healthy temp dir', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    run(['init', '--dir', dir], dir);
    const r = run(['doctor', '--dir', dir], dir);
    assert.equal(r.status, 0);
  });

  it('JSON mode output parses as JSON with status and requestId', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-'));
    run(['init', '--dir', dir], dir);
    const cfgPath = path.join(dir, 'virCA.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.providers = { provider: { kind: 'fake' } };
    cfg.org = { enabledDepartments: ['Engineering'] };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const r = run(['run', 'build a feature', '--json', '--dir', dir], dir);
    assert.equal(r.status, 0);
    const parsed = JSON.parse(r.stdout);
    assert.ok(parsed.status);
    assert.ok(parsed.requestId);
  });
});

describe('CLI provider combo failover policy', () => {
  it('does not fail over after streaming begins or on cancellation', async () => {
    const { shouldFailoverComboError } = await import('../src/session.js');
    assert.equal(shouldFailoverComboError(new Error('connection lost'), true), false);
    const controller = new AbortController();
    controller.abort();
    assert.equal(shouldFailoverComboError(new Error('connection lost'), false, controller.signal), false);
    assert.equal(shouldFailoverComboError(Object.assign(new Error('cancelled'), { code: 'ABORT_ERR' }), false), false);
  });

  it('does not fail over for authentication and non-retryable client errors', async () => {
    const { shouldFailoverComboError } = await import('../src/session.js');
    assert.equal(shouldFailoverComboError({ status: 401 }, false), false);
    assert.equal(shouldFailoverComboError({ status: 403 }, false), false);
    assert.equal(shouldFailoverComboError({ status: 422 }, false), false);
    assert.equal(shouldFailoverComboError({ code: 'INVALID_REQUEST' }, false), false);
  });

  it('permits fallback for rate limits, transient failures and server errors', async () => {
    const { shouldFailoverComboError } = await import('../src/session.js');
    assert.equal(shouldFailoverComboError({ status: 429 }, false), true);
    assert.equal(shouldFailoverComboError({ status: 503 }, false), true);
    assert.equal(shouldFailoverComboError(Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }), false), true);
  });
});

describe('CLI provider configuration normalization', () => {
  it('bounds provider, combo, model and step collections', async () => {
    const { normalizeAuth } = await import('../src/session.js');
    const auth = normalizeAuth({
      providers: Array.from({ length: 40 }, (_, index) => ({
        id: 'provider-' + index,
        kind: 'openai',
        model: 'model-' + index,
        models: Array.from({ length: 120 }, (_, modelIndex) => 'm' + modelIndex),
      })),
      combos: Array.from({ length: 80 }, (_, index) => ({
        id: 'combo-' + index,
        steps: Array.from({ length: 40 }, (_, stepIndex) => ({
          providerId: 'provider-' + index,
          model: 'm' + stepIndex,
          weight: 1,
        })),
      })),
    });
    assert.equal(auth.providers.length, 32);
    assert.equal(auth.providers[0].models.length, 100);
    assert.equal(auth.combos.length, 32);
    assert.ok(auth.combos.every((combo: any) => combo.steps.length <= 32));
  });

  it('removes duplicate combo steps and clamps invalid identifiers', async () => {
    const { normalizeAuth } = await import('../src/session.js');
    const auth = normalizeAuth({
      providers: [{ id: 'provider', kind: 'openai', model: 'm' }],
      combos: [{ id: 'combo', steps: [
        { providerId: 'provider', model: 'm', weight: 1 },
        { providerId: 'provider', model: 'm', weight: 2 },
      ] }],
    });
    assert.equal(auth.combos[0].steps.length, 1);
  });
});


describe('TUI output safety and resource bounds', () => {
  it('strips terminal control sequences and bidi overrides from untrusted text', async () => {
    const { sanitizeTerminalText, createTuiState, render } = await import('../src/tui.js');
    assert.equal(sanitizeTerminalText('hello\u001b[31mRED\u001b[0m\u202e!'), 'helloRED!');
    const state = createTuiState({ dir: '/safe\u001b]0;owned\u0007' });
    state.messages.push({ role: 'assistant', text: '\u001b[2Jdo not clear the terminal' });
    const output = render(state);
    assert.doesNotMatch(output, /\u001b\[2Jdo not clear/);
    assert.match(output, /do not clear the terminal/);
  });

  it('bounds input, streamed output, messages, activity and diffs', async () => {
    const { createTuiState, reduce, TUI_MAX_INPUT_CHARS, TUI_MAX_STREAM_CHARS } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'input', ch: 'x'.repeat(TUI_MAX_INPUT_CHARS + 1) });
    assert.equal(state.input.length, 0);
    state = reduce(state, { type: 'startStream' });
    state = reduce(state, { type: 'appendStream', text: 'x'.repeat(TUI_MAX_STREAM_CHARS + 1) });
    assert.equal(state.streamingText.length, 0);
    state = reduce(state, { type: 'setMessages', messages: Array.from({ length: 250 }, (_, i) => ({ role: 'user', text: String(i) })) });
    assert.equal(state.messages.length, 200);
    state = reduce(state, { type: 'setActivity', activity: Array.from({ length: 150 }, (_, i) => String(i)) });
    assert.equal(state.activity.length, 100);
    state = reduce(state, { type: 'setDiffs', diffs: Array.from({ length: 150 }, (_, i) => ({ path: String(i) })) });
    assert.equal(state.diffs.length, 100);
  });
});


describe('TUI server registry validation', () => {
  it('accepts only bounded loopback server credentials', async () => {
    const { validateServerRegistry } = await import('../src/tui.js');
    assert.equal(validateServerRegistry({ port: 3210, token: 'a'.repeat(32) }), true);
    assert.equal(validateServerRegistry({ port: 0, token: 'a'.repeat(32) }), false);
    assert.equal(validateServerRegistry({ port: 65_536, token: 'a'.repeat(32) }), false);
    assert.equal(validateServerRegistry({ port: 3210, token: 'short' }), false);
    assert.equal(validateServerRegistry({ port: '3210', token: 'a'.repeat(32) }), false);
    assert.equal(validateServerRegistry(null), false);
  });
});


describe('TUI bounded state ingestion', () => {
  it('clamps terminal dimensions and rejects invalid resize values', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'resize', cols: 10000, rows: 999 });
    assert.equal(state.cols, 500);
    assert.equal(state.rows, 200);
    state = reduce(state, { type: 'resize', cols: Number.NaN, rows: -1 });
    assert.equal(state.cols, 500);
    assert.equal(state.rows, 200);
  });

  it('sanitizes and bounds messages and stream chunks at ingestion', async () => {
    const { createTuiState, reduce, TUI_MAX_STREAM_CHARS } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'addMessage', message: { role: 'assistant\u001b[31m', text: 'hello\u001b[2J' + 'x'.repeat(TUI_MAX_STREAM_CHARS + 10) } });
    assert.equal(state.messages.length, 1);
    assert.equal(state.messages[0]!.role, 'assistant');
    assert.equal(state.messages[0]!.text.length, TUI_MAX_STREAM_CHARS);
    state = reduce(state, { type: 'addMessage', message: { role: 'user', text: 42 } });
    assert.equal(state.messages.length, 1);
    state = reduce(state, { type: 'startStream' });
    state = reduce(state, { type: 'appendStream', text: '\u001b[31mhello' });
    assert.equal(state.streamingText, 'hello');
  });

  it('filters malformed message snapshots and rejects unsupported themes', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'setMessages', messages: [{ role: 'assistant', text: 'ok' }, null, { role: 'user', text: 7 }] });
    assert.equal(state.messages.length, 1);
    state = reduce(state, { type: 'setTheme', theme: 'untrusted-terminal-theme' });
    assert.equal(state.theme, 'dark');
  });
});

describe('TUI bounded command response parsing', () => {
  it('caps command response bytes and rejects malformed or non-object JSON', () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /const commandJson = async/);
    assert.match(source, /1_048_576/);
    assert.match(source, /response\.body\.getReader\(\)/);
    assert.match(source, /new TextDecoder\('utf-8', \{ fatal: true \}\)/);
    assert.match(source, /Command returned invalid JSON/);
    assert.match(source, /Command returned an invalid response/);
    assert.match(source, /await commandJson\(r\)/);
    assert.doesNotMatch(source.slice(source.indexOf('const handleCommand'), source.indexOf('// raw mode')), /\.json\(\)/);
  });
});

describe('TUI command feedback and request deadlines', () => {
  it('applies bounded HTTP deadlines and surfaces command failures in the UI', async () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /const commandFetch = async/);
    assert.match(source, /AbortSignal\.timeout\(10_000\)/);
    assert.match(source, /if \(!response\.ok\) throw new Error/);
    assert.match(source, /Command failed: /);
    assert.match(source, /await commandFetch\(/);
  });
});

describe('TUI interrupt responsiveness', () => {
  it('handles Ctrl+C outside the serialized input queue and aborts the active run', async () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /let activeRunController: AbortController \| null = null/);
    assert.match(source, /fetch\(esUrl, \{ signal: runController\.signal \}\)/);
    assert.match(source, /if \(activeRunController\) activeRunController\.abort\(\)/);
    assert.match(source, /const input = chunk\.replaceAll\(/);
  });
});

describe('TUI stream and permission recovery safeguards', () => {
  it('bounds SSE buffering and never retries a failed run request implicitly', async () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /receivedBytes > 16 \* 1024 \* 1024/);
    assert.match(source, /buffer\.length > 1_048_576/);
    assert.match(source, /chunk\.length > 1_048_576/);
    assert.doesNotMatch(source, /catch \(e: any\) \{\s*try \{ await fetch\(esUrl\)/);
    assert.match(source, /reader\.releaseLock\(\)/);
  });

  it('reports permission submission failures rather than claiming approval was applied', async () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /Permission response failed; approval state may be unchanged/);
    assert.match(source, /permissionResponse\.ok/);
    assert.match(source, /AbortSignal\.timeout\(5_000\)/);
  });
});

describe('TUI polling and input ordering safeguards', () => {
  it('serializes incoming terminal chunks and bounds polling requests', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /let inputQueue: Promise<void> = Promise\.resolve\(\)/);
    assert.match(source, /inputQueue = inputQueue\.then\(\(\) => onData\(String\(d\)\)\)/);
    assert.match(source, /if \(refreshInFlight\) return/);
    assert.match(source, /AbortSignal\.timeout\(5_000\)/);
    assert.match(source, /pollTimer\.unref\?\.\(\)/);
  });
});

describe('TUI bounded rendering and malformed-state resilience', () => {
  it('keeps terminal output bounded by safe dimensions and viewport size', async () => {
    const { createTuiState, reduce, render } = await import('../src/tui.js');
    let state = createTuiState({ cols: 500, rows: 200 });
    state = reduce(state, { type: 'setMessages', messages: Array.from({ length: 200 }, (_, i) => ({ role: 'assistant', text: String(i) + 'x'.repeat(20_000) })) });
    state = reduce(state, { type: 'setActivity', activity: Array.from({ length: 100 }, (_, i) => 'activity ' + i) });
    const output = render(state);
    assert.equal(output.split('\n').length, 200);
    assert.ok(output.length <= 200 * 501 + 32);
  });

  it('renders safely when state dimensions and collections are malformed', async () => {
    const { render } = await import('../src/tui.js');
    const output = render({ cols: Number.NaN, rows: Number.POSITIVE_INFINITY, messages: [null, { role: 'assistant', text: 'safe' }], activity: [null, 1], tasks: [], diffs: [], input: 'ok', cursor: 999, dir: '', url: '', status: '', help: false } as any);
    assert.ok(output.startsWith('\x1b[2J\x1b[H'));
    assert.equal(output.split('\n').length, 24);
    assert.ok(output.includes('safe'));
  });
});

describe('TUI task, approval, connection and diff ingestion', () => {
  it('sanitizes bounded task, approval and activity snapshots', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'setTasks', tasks: [{ id: 'task\u001b[31m', detail: 'safe\u001b[2J', nested: { secret: 'not copied' } }, null] });
    state = reduce(state, { type: 'setApprovals', approvals: [{ id: 'approval', reason: 'review\u001b[31m' }] });
    state = reduce(state, { type: 'setActivity', activity: ['ok\u001b[2J', 9, 'done'] });
    assert.equal(state.tasks.length, 1);
    assert.equal(state.tasks[0]!.id, 'task');
    assert.equal(state.tasks[0]!.nested, undefined);
    assert.equal(state.approvals[0]!.reason, 'review');
    assert.deepEqual(state.activity, ['ok', 'done']);
  });

  it('rejects accessor-backed display records without invoking getters', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let getterCalls = 0;
    const task = Object.defineProperty({}, 'id', { enumerable: true, get() { getterCalls++; return 'unsafe'; } });
    const diff = Object.defineProperty({ path: 'safe.ts' }, 'added', { enumerable: true, get() { getterCalls++; return 10; } });
    let state = createTuiState();
    state = reduce(state, { type: 'setTasks', tasks: [task] });
    state = reduce(state, { type: 'setDiffs', diffs: [diff] });
    assert.equal(getterCalls, 0);
    assert.equal(state.tasks.length, 0);
    assert.equal(state.diffs.length, 0);
  });

  it('ignores malformed reducer actions and non-boolean running values', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    const state = createTuiState();
    assert.equal(reduce(state, null), state);
    const next = reduce(state, { type: 'setRunning', running: 'false' });
    assert.equal(next.running, false);
  });

  it('validates connection metadata and normalizes diff paths and lines', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'setConnection', url: 'http://localhost\u001b[2J', token: 'secret\u0000value' });
    assert.equal(state.url, 'http://localhost');
    assert.equal(state.token, '');
    state = reduce(state, { type: 'setDiffs', diffs: [null, { path: 'src/a.ts\u001b[31m', added: 2, removed: -1, lines: [{ type: 'add', text: 'new\u001b[2J' }, { type: 'bad', text: 'drop' }] }] });
    assert.equal(state.diffs.length, 1);
    assert.equal(state.diffs[0]!.path, 'src/a.ts');
    assert.equal(state.diffs[0]!.removed, 0);
    assert.equal(state.diffs[0]!.lines.length, 1);
    assert.equal(state.diffs[0]!.lines[0]!.text, 'new');
  });
});

describe('TUI Unicode editing and collection reconciliation', () => {
  it('moves and deletes across Unicode code points without corrupting surrogate pairs', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'input', ch: 'A😀B' });
    assert.equal(state.input, 'A😀B');
    state = reduce(state, { type: 'cursorLeft' });
    assert.equal(state.cursor, 3);
    state = reduce(state, { type: 'backspace' });
    assert.equal(state.input, 'AB');
    assert.equal(state.cursor, 1);
    state = reduce(state, { type: 'cursorRight' });
    assert.equal(state.cursor, 2);
  });

  it('bounds task and approval snapshots and clears stale selected diffs', async () => {
    const { createTuiState, reduce } = await import('../src/tui.js');
    let state = createTuiState();
    state = reduce(state, { type: 'setTasks', tasks: Array.from({ length: 250 }, (_, i) => ({ id: i })) });
    state = reduce(state, { type: 'setApprovals', approvals: Array.from({ length: 250 }, (_, i) => ({ id: i })) });
    assert.equal(state.tasks.length, 200);
    assert.equal(state.approvals.length, 200);
    state = reduce(state, { type: 'setDiffs', diffs: [{ path: 'a.ts' }] });
    state = reduce(state, { type: 'selectDiff', path: 'a.ts' });
    state = reduce(state, { type: 'setDiffs', diffs: [] });
    assert.equal(state.selectedDiff, null);
    assert.equal(state.selectedDiffPath, '');
  });
});


describe('CLI argument and file input boundaries', () => {
  it('rejects missing values and duplicate options with usage errors', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-cli-args-'));
    const missing = run(['init', '--dir'], dir);
    assert.equal(missing.status, 64);
    assert.match(missing.stderr, /Missing or invalid value/);
    const duplicate = run(['init', '--dir', dir, '--dir', dir], dir);
    assert.equal(duplicate.status, 64);
    assert.match(duplicate.stderr, /Duplicate option/);
  });

  it('rejects out-of-range numeric options before starting services or jobs', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-cli-numeric-'));
    const providers = run(['providers', '--limit', '0'], dir);
    assert.equal(providers.status, 64);
    const preview = run(['preview', '--port', '70000', '--dir', dir], dir);
    assert.equal(preview.status, 64);
    const job = run(['job', 'start', 'echo hello', '--timeout', '0', '--dir', dir], dir);
    assert.equal(job.status, 64);
  });

  it('rejects symlinked and oversized image inputs before reading them', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-cli-image-'));
    const outside = path.join(dir, 'outside.png');
    const link = path.join(dir, 'linked.png');
    fs.writeFileSync(outside, 'not an image');
    fs.symlinkSync(outside, link);
    const result = run(['run', 'describe image', '--image', link, '--dir', dir], dir);
    assert.equal(result.status, 64);
    assert.match(result.stderr, /regular file/);
  });

  it('rejects symlinked session import archives', (t) => {
    if (skipIfMissing(t)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-cli-import-'));
    const outside = path.join(dir, 'outside.json');
    const link = path.join(dir, 'linked.json');
    fs.writeFileSync(outside, '{}');
    fs.symlinkSync(outside, link);
    const result = run(['session', 'import', link, '--dir', dir], dir);
    assert.equal(result.status, 64);
    assert.match(result.stderr, /non-symlink/);
  });
});


describe('CLI config file safety and initialization', () => {
  it('rejects symlinked configuration instead of following it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-config-link-'));
    const outside = path.join(dir, 'outside.json');
    const config = path.join(dir, 'virCA.config.json');
    fs.writeFileSync(outside, JSON.stringify({ profile: 'development' }));
    fs.symlinkSync(outside, config);
    assert.throws(() => readConfig(dir), /regular, non-symlink/);
  });

  it('rejects oversized and invalid UTF-8 configuration files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-config-size-'));
    const config = path.join(dir, 'virCA.config.json');
    fs.writeFileSync(config, Buffer.alloc(1_048_577, 0x20));
    assert.throws(() => readConfig(dir), /no larger than 1 MiB/);
    fs.writeFileSync(config, Buffer.from([0xff, 0xfe, 0xfd]));
    assert.throws(() => readConfig(dir), /valid UTF-8/);
  });

  it('initializes config exclusively and never overwrites an existing file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-config-init-'));
    const first = writeConfigIfAbsent(dir);
    const config = path.join(dir, 'virCA.config.json');
    const stat = fs.statSync(config);
    assert.equal(first.written, true);
    assert.equal(stat.mode & 0o777, 0o600);
    const before = fs.readFileSync(config, 'utf8');
    const second = writeConfigIfAbsent(dir);
    assert.equal(second.written, false);
    assert.equal(fs.readFileSync(config, 'utf8'), before);
  });
});


describe('CLI dangling config path handling', () => {
  it('does not mistake a dangling config symlink for an absent config', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-config-dangling-'));
    fs.symlinkSync(path.join(dir, 'missing-target.json'), path.join(dir, 'virCA.config.json'));
    assert.throws(() => readConfig(dir), /regular, non-symlink/);
    const result = writeConfigIfAbsent(dir);
    assert.equal(result.written, false);
  });
});


describe('CLI bounded file input reads', () => {
  it('reads valid files without allocating or returning beyond the configured limit', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bounded-input-'));
    const file = path.join(dir, 'image.bin');
    const content = Buffer.from('safe image bytes');
    fs.writeFileSync(file, content);
    assert.equal(Buffer.from(readBoundedFileBase64(file, 64), 'base64').toString(), content.toString());
    assert.throws(() => readBoundedFileBase64(file, 4), /regular, non-symlink/);
  });

  it('rejects symlinks and invalid read limits', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-bounded-input-link-'));
    const target = path.join(dir, 'target.bin');
    const link = path.join(dir, 'link.bin');
    fs.writeFileSync(target, 'content');
    fs.symlinkSync(target, link);
    assert.throws(() => readBoundedFileBase64(link, 64), /regular, non-symlink/);
    assert.throws(() => readBoundedFileBase64(target, 0), /Invalid file read limit/);
  });
});


describe('CLI resume failure reporting', () => {
  it('does not turn a failed resume attempt into a successful stale-state response', () => {
    const source = fs.readFileSync(path.join(ROOT, 'packages', 'cli', 'src', 'main.ts'), 'utf8');
    const start = source.indexOf('async function cmdResume');
    const end = source.indexOf('async function cmdGit', start);
    assert.ok(start >= 0 && end > start);
    const resumeImplementation = source.slice(start, end);
    const catchIndex = resumeImplementation.lastIndexOf('  } catch (err) {');
    assert.ok(catchIndex >= 0);
    const catchBlock = resumeImplementation.slice(catchIndex);
    assert.ok(catchBlock.includes('failError(err);'));
    assert.equal(catchBlock.includes('JSON.stringify(state, null, 2)'), false);
    assert.equal(catchBlock.includes('process.exit(0)'), false);
  });
});


describe('CLI doctor safe diagnostics', () => {
  it('bounds and sanitizes diagnostic errors and verifies probe identity before cleanup', () => {
    const source = fs.readFileSync(path.join(ROOT, 'packages', 'cli', 'src', 'main.ts'), 'utf8');
    assert.ok(source.includes('function diagnosticMessage(error: unknown, maxChars = 500)'));
    assert.ok(source.includes("raw.replace(/[\u0000-\\u001f\\u007f]/g, ' ')"));
    assert.ok(source.includes('current.dev !== probeIdentity.dev || current.ino !== probeIdentity.ino'));
    assert.ok(source.includes('write probe path changed before cleanup'));
    assert.ok(source.includes('store dir writable: fail ('));
  });

  it('loads and validates configuration before filesystem probes', () => {
    const source = fs.readFileSync(path.join(ROOT, 'packages', 'cli', 'src', 'main.ts'), 'utf8');
    const start = source.indexOf('async function cmdDoctor');
    const end = source.indexOf('async function cmdApprovals', start);
    assert.ok(start >= 0 && end > start);
    const doctor = source.slice(start, end);
    const configRead = doctor.indexOf('config = readConfig(dir)');
    const directoryCreate = doctor.indexOf('fs.mkdirSync(storeDir');
    assert.ok(configRead >= 0 && directoryCreate > configRead);
    assert.ok(doctor.includes("openSync(probePath, 'wx', 0o600)"));
    assert.ok(doctor.includes('fs.unlinkSync(probePath)'));
    assert.ok(!doctor.includes('catch { // ignore'));
  });
});


describe('TUI command JSON structural limits', () => {
  it('rejects arrays, deep structures, excessive nodes, unsafe keys and non-finite numbers', async () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    assert.match(source, /Array\.isArray\(parsed\)/);
    assert.match(source, /nodes > 20_000/);
    assert.match(source, /depth > 32/);
    assert.match(source, /value\.length > 262_144/);
    assert.match(source, /value\.length > 1_000/);
    assert.match(source, /entries\.length > 1_000/);
    assert.match(source, /key === '__proto__'/);
    assert.match(source, /Number\.isFinite\(value\)/);
  });
});


describe('TUI independent bounded state refresh', () => {
  it('bounds and isolates each state endpoint so one bad snapshot cannot block the others', () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    const refresh = source.slice(source.indexOf('const refresh = async'), source.indexOf('const sendPrompt'));
    assert.match(refresh, /const loadSnapshot = async/);
    assert.match(refresh, /AbortSignal\.timeout\(5_000\)/);
    assert.match(refresh, /await commandJson\(response\)/);
    assert.match(refresh, /if \(!response\.ok\)/);
    assert.match(refresh, /return null/);
    assert.match(refresh, /if \(state && Array\.isArray\(state\.tasks\)\)/);
    assert.match(refresh, /if \(approvals && Array\.isArray\(approvals\.approvals\)\)/);
    assert.match(refresh, /if \(messages && Array\.isArray\(messages\.messages\)\)/);
    assert.match(refresh, /finally \{\s*refreshInFlight = false/);
    assert.doesNotMatch(refresh, /\.json\(\)/);
  });
});


describe('TUI refresh latency and failed response cleanup', () => {
  it('loads independent snapshots concurrently and cancels failed command response bodies', () => {
    const source = fs.readFileSync(new URL('../src/tui.ts', import.meta.url), 'utf8');
    const refresh = source.slice(source.indexOf('const refresh = async'), source.indexOf('const sendPrompt'));
    assert.match(refresh, /Promise\.all\(\[/);
    assert.match(refresh, /loadSnapshot\('\/api\/state'\)/);
    assert.match(refresh, /loadSnapshot\('\/api\/approvals'\)/);
    assert.match(refresh, /loadSnapshot\('\/api\/messages'\)/);
    const commandFetch = source.slice(source.indexOf('const commandFetch'), source.indexOf('const commandJson'));
    assert.match(commandFetch, /await response\.body\?\.cancel\(\)\.catch\(\(\) => \{\}\)/);
  });
});
