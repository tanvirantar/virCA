#!/usr/bin/env node
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRuntime } from '@virca/runtime';
import { seedOrganization, seedDemoCapability, CANONICAL_DEPARTMENTS, DEPARTMENT_CAPABILITY } from '@virca/runtime';

import { describeRuntime } from '@virca/runtime';
import { readConfig, writeConfigIfAbsent, readBoundedFileBase64 } from './io.js';
import { PROVIDER_CATALOG } from './catalog.js';
import { attachRpcPermissionBridge } from './rpc-permissions.js';

const VERSION = '0.3.6';

function usage(): string {
  return 'Usage: virCA <init|run|status|doctor|approvals|approve|deny|verify|rollback|inspect|map|undo|redo|auto-commit|session|commands|mcp|preview|screenshot|asset|job|resume|git|install|providers|version|help> [args]';
}

async function createAgentSessionStore(dir: string, config: any) {
  const persistence: any = await import('@virca/persistence');
  if (config?.persistence?.driver !== 'file' && config?.persistence?.driver !== undefined) {
    return persistence.createSessionStore({ store: persistence.createMemoryStore() });
  }
  const storeDir = path.resolve(dir, config?.persistence?.dir || '.virca');
  fs.mkdirSync(storeDir, { recursive: true });
  const store = persistence.createFileStore({ dir: storeDir });
  return persistence.createSessionStore({ store });
}

function diagnosticMessage(error: unknown, maxChars = 500): string {
  const raw = error instanceof Error ? error.message : String(error);
  const safe = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!safe) return 'unknown error';
  return safe.length > maxChars ? `${safe.slice(0, maxChars - 1)}…` : safe;
}

function failUsage(msg: string): never {
  process.stderr.write(msg + '\n' + usage() + '\n');
  process.exit(64);
}

function failError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(msg + '\n');
  if (process.env.VIRCA_DEBUG) {
    if (err instanceof Error && err.stack) process.stderr.write(err.stack + '\n');
  }
  process.exit(1);
}

const MAX_CLI_ARGUMENTS = 256;
const MAX_CLI_ARGUMENT_CHARS = 32_768;

function parseArgs(argv: string[]) {
  if (!Array.isArray(argv) || argv.length > MAX_CLI_ARGUMENTS) failUsage('Too many command-line arguments');
  if (argv.some((value) => typeof value !== 'string' || value.length > MAX_CLI_ARGUMENT_CHARS)) {
    failUsage('A command-line argument is invalid or too long');
  }
  const cmd = argv[0];
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const seen = new Set<string>();
  const valueFlags: Record<string, string> = {
    '--dir': 'dir', '--offset': 'offset', '--limit': 'limit', '--search': 'search', '--q': 'search',
    '--category': 'category', '--cat': 'category', '--glob': 'glob', '--port': 'port', '--out': 'out',
    '--timeout': 'timeout', '--lines': 'lines', '--tokens': 'tokens', '--format': 'format',
    '--mode': 'mode', '--session': 'session', '--image': 'image',
  };
  const booleanFlags: Record<string, string> = {
    '--json': 'json', '--last': 'last', '--staged': 'staged', '--status': 'status',
    '--dry-run': 'dry-run', '--dryRun': 'dryRun', '--dry': 'dry', '--confirm': 'confirm',
    '--plan': 'plan', '--stop': 'stop',
  };
  let i = 1;
  while (i < argv.length) {
    const arg = argv[i]!;
    const valueKey = valueFlags[arg];
    const booleanKey = booleanFlags[arg];
    if (valueKey) {
      if (seen.has(valueKey)) failUsage(`Duplicate option: ${arg}`);
      const value = argv[i + 1];
      if (value === undefined || value.length === 0 || value.startsWith('--')) failUsage(`Missing or invalid value for ${arg}`);
      flags[valueKey] = value;
      seen.add(valueKey);
      i += 2;
    } else if (booleanKey) {
      if (seen.has(booleanKey)) failUsage(`Duplicate option: ${arg}`);
      flags[booleanKey] = true;
      seen.add(booleanKey);
      i++;
    } else if (arg.startsWith('--')) {
      failUsage(`Unknown flag ${arg}`);
    } else {
      positional.push(arg);
      i++;
    }
  }
  return { cmd, positional, flags };
}

function boundedIntegerFlag(flags: Record<string, string | boolean>, name: string, fallback: number, min: number, max: number): number {
  const raw = flags[name];
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) failUsage(`--${name} must be an integer between ${min} and ${max}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    failUsage(`--${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

async function cmdInit(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length > 0) failUsage('Unexpected argument');
  const dir2 = path.resolve(String(flags.dir ?? process.cwd()));
  const res = writeConfigIfAbsent(dir2);
  process.stdout.write(res.path + '\n');
  process.exit(0);
}

async function cmdStatus(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length > 0) failUsage('Unexpected argument');
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const cfg: any = readConfig(dir) ?? (await import('@virca/config')).DEFAULT_CONFIG;
  const runtime = createRuntime({ config: cfg });
  const desc = describeRuntime({ runtime });
  if (flags.json) {
    process.stdout.write(JSON.stringify(desc) + '\n');
  } else {
    process.stdout.write(`profile: ${desc.profile}\n`);
    process.stdout.write(`driver: ${desc.persistence.driver}\n`);
    process.stdout.write(`departments: ${desc.counts.departments}\n`);
    process.stdout.write(`workers: ${desc.counts.workers}\n`);
    process.stdout.write(`models: ${desc.counts.models}\n`);
    process.stdout.write(`providers: ${desc.counts.providers}\n`);
    process.stdout.write(`capabilities: ${desc.counts.capabilities}\n`);
    process.stdout.write(`tasks: ${desc.counts.tasks}\n`);
  }
  process.exit(0);
}

async function cmdRun(argv: string[]) {
  // keep stdout clean in print/json modes: route debug logs to stderr
  console.debug = (...args: any[]) => { try { process.stderr.write(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') + '\n'); } catch {} };
  const { positional, flags } = parseArgs(argv);
  if (String(flags.mode ?? '') !== 'rpc' && positional.length === 0) failUsage('Missing request text');
  if (positional.length > 1) failUsage('Unexpected extra argument');
  const text = positional[0]!;
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const images: string[] = [];
  if (flags.image) {
    try {
      images.push(readBoundedFileBase64(path.resolve(String(flags.image)), 10 * 1_048_576));
    } catch (error) {
      failUsage(error instanceof Error ? error.message : 'Unable to read image input safely');
    }
  }
  if (flags.plan) process.env.VIRCA_PLAN_MODE = '1';
  let config: any = readConfig(dir);
  if (!config) {
    config = { profile: 'development', persistence: { driver: 'file', dir: '.virca' }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 }, providers: {}, org: { enabledDepartments: [] } };
  }
  if (!config.org?.enabledDepartments || config.org.enabledDepartments.length === 0) {
    config = { ...config, org: { enabledDepartments: [...CANONICAL_DEPARTMENTS] } };
  }
  const providerCfg = config?.providers?.provider;
  if (!providerCfg) {
    if (flags.json) process.stdout.write(JSON.stringify({ ok: false, finalText: '', filesChanged: [], toolCalls: [], tokensIn: 0, tokensOut: 0, durationMs: 0, errors: ['No model provider configured.'] }) + '\n');
    else process.stderr.write('No model provider configured. Add providers.provider to virCA.config.json (kind openai-compatible with baseUrl, model, apiKeyEnv) or set a fake provider for testing.\n');
    process.exit(1);
  }
  // build provider instance
  let providerInstance: any;
  if (providerCfg.kind === 'fake') {
    const { createFakeProvider } = await import('@virca/providers');
    providerInstance = createFakeProvider();
  } else {
    const { createOpenAIChatProvider } = await import('@virca/providers');
    providerInstance = createOpenAIChatProvider({
      id: 'provider',
      name: 'provider',
      baseUrl: providerCfg.baseUrl,
      apiKeyEnv: providerCfg.apiKeyEnv,
      modelDefaults: { model: providerCfg.model },
    });
  }
  // persistence dir
  if (config.persistence?.driver === 'file') {
    const pd = path.resolve(dir, config.persistence.dir || '.virca');
    fs.mkdirSync(pd, { recursive: true });
  }

  const runtime = createRuntime({ config });
  seedOrganization({ runtime, departments: config.org.enabledDepartments });
  for (const dept of config.org.enabledDepartments) {
    const capability = (DEPARTMENT_CAPABILITY as any)[dept] ?? 'process';
    seedDemoCapability({ runtime, department: dept, capability, worker: `w-${String(dept).toLowerCase()}`, model: 'm', provider: providerCfg.kind, providerInstance });
  }
  // register provider in runtime.providers under 'default' and 'fake' keys
  runtime.providers['default'] = providerInstance;
  runtime.providers['fake'] = providerInstance;

  const candidates = [new URL('../../../ceo-runtime-bridge.js', import.meta.url), new URL('../../../dist/ceo-runtime-bridge.js', import.meta.url)];
  const bridgeUrl = candidates.find((u) => { try { return fs.existsSync(u.pathname); } catch { return false; } }) ?? candidates[0]!;
  const { createCEO } = await import(bridgeUrl.href);
  runtime.ceo = createCEO({ runtime });

  const rpcMode = String(flags.mode ?? '') === 'rpc';
  if (rpcMode) {
    const coreMod = await import('@virca/core');
    const rlMod = await import('node:readline');
    const rl = rlMod.createInterface({ input: process.stdin, crlfDelay: Infinity });
    const emit = (obj: any) => process.stdout.write(JSON.stringify(obj) + '\n');
    const receivePermissionResponse = attachRpcPermissionBridge(coreMod, emit);
    const sessionStore = await createAgentSessionStore(dir, config);
    const sessionId = typeof flags.session === 'string' && flags.session.trim()
      ? flags.session.trim()
      : `session_${randomUUID()}`;
    emit({ type: 'session_start', sessionId, ts: Date.now() });
    let cancelController: AbortController | null = null;
    let rpcPromptActive = false;
    rl.on('line', async (line: string) => {
      if (line.length > 1_048_576) {
        emit({ type: 'error', message: 'RPC input line exceeds the 1 MiB limit', ts: Date.now() });
        return;
      }
      let msg: any = null;
      try { msg = JSON.parse(line); } catch { msg = { type: 'prompt', text: line.trim() }; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      if (msg.type === 'permission_response') {
        const resolved = receivePermissionResponse(msg);
        emit({ type: 'permission_response_result', id: msg.id, resolved, ts: Date.now() });
        return;
      }
      if (msg.type === 'cancel') {
        try { cancelController?.abort(); } catch {}
        emit({ type: 'cancel', ts: Date.now() });
        return;
      }
      if (msg.type !== 'prompt') return;
      const prompt = String(msg.text ?? msg.prompt ?? '');
      if (!prompt.trim() || prompt.length > 32_768) {
        emit({ type: 'error', message: 'Prompt must contain 1–32,768 characters', ts: Date.now() });
        emit({ type: 'done', status: 'invalid_prompt', ts: Date.now() });
        return;
      }
      if (rpcPromptActive) {
        emit({ type: 'error', message: 'A prompt is already running; wait for its done event or cancel it first', ts: Date.now() });
        emit({ type: 'done', status: 'busy', ts: Date.now() });
        return;
      }
      rpcPromptActive = true;
      emit({ type: 'message_start', role: 'user', text: prompt, ts: Date.now() });
      cancelController = new AbortController();
      let ar: any;
      try {
        const agentConfig = readConfig(dir)?.agent;
        ar = await coreMod.runAgentLoop({
          provider: providerInstance,
          root: dir,
          prompt,
          images,
          maxSteps: 20,
          timeoutMs: 120000,
          maxToolCalls: agentConfig?.maxToolCalls ?? 40,
          contextBudgetTokens: agentConfig?.contextBudgetTokens ?? 8000,
          contextKeepLast: agentConfig?.contextKeepLast ?? 10,
          sessionStore,
          sessionId,
          planMode: !!flags.plan,
          disabledSkills: [],
          signal: cancelController.signal,
          onToolCall: (name: string, args: any) => emit({ type: 'tool_start', name, arguments: args, ts: Date.now() }),
          onToolResult: (name: string, r: any) => emit({ type: 'tool_end', name, result: r, ts: Date.now() }),
        });
      } catch (e: any) {
        emit({ type: 'error', message: e?.message ?? String(e), ts: Date.now() });
        emit({ type: 'done', ts: Date.now() });
        rpcPromptActive = false;
        cancelController = null;
        return;
      }
      emit({ type: 'message_start', role: 'assistant', ts: Date.now() });
      emit({ type: 'message_end', role: 'assistant', text: ar.finalText, ts: Date.now() });
      emit({ type: 'done', status: ar.reason, ts: Date.now() });
      rpcPromptActive = false;
      cancelController = null;
    });
    rl.on('close', () => process.exit(0));
    return;
  }
  const runStart = Date.now();
  const coreMod = await import('@virca/core');
  const sessionStore = await createAgentSessionStore(dir, config);
  const sessionId = typeof flags.session === 'string' && flags.session.trim()
    ? flags.session.trim()
    : `session_${randomUUID()}`;
  // Non-interactive CLI runs have no human approval channel; ask decisions fail closed.
  coreMod.setPermissionNotifier(null);
  let res: any;
  let jsonMode = false;
  const agentConfig = readConfig(dir)?.agent;
  try {
    const mode = String(flags.mode ?? '');
    jsonMode = mode === 'json' || mode === 'stream' || mode === 'stream-json';
  if (jsonMode) process.stdout.write(JSON.stringify({ type: 'start', prompt: text, ts: Date.now() }) + '\n');
  const ar = await coreMod.runAgentLoop({
      provider: providerInstance,
      root: dir,
      prompt: text,
      images,
      maxSteps: 20,
      timeoutMs: 120000,
      maxToolCalls: agentConfig?.maxToolCalls ?? 40,
      contextBudgetTokens: agentConfig?.contextBudgetTokens ?? 8000,
      contextKeepLast: agentConfig?.contextKeepLast ?? 10,
      sessionStore,
      sessionId,
      planMode: !!flags.plan,
      disabledSkills: [],
      onToolCall: (name: string, args: any) => { if (jsonMode) process.stdout.write(JSON.stringify({ type: 'tool_call', name, arguments: args, ts: Date.now() }) + '\n'); },
      onToolResult: (name: string, r: any) => { if (jsonMode) process.stdout.write(JSON.stringify({ type: 'tool_result', name, result: r, ts: Date.now() }) + '\n'); },
    });
    const _f = ar.cancelled || String(ar.reason || '').startsWith('error');
    const _rid = 'run_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    res = { status: _f ? 'failed' : 'completed', summary: ar.finalText || (String(ar.reason || '').startsWith('error') ? String(ar.reason) : ''), requestId: _rid };
    (globalThis as any).__agentResult = ar;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (flags.json) {
      process.stdout.write(JSON.stringify({ ok: false, finalText: '', filesChanged: [], toolCalls: [], tokensIn: 0, tokensOut: 0, durationMs: Date.now() - runStart, errors: [msg] }) + '\n');
    } else {
      process.stderr.write(`Run failed: ${msg}\n`);
    }
    process.exit(1);
  }
  const runDuration = Date.now() - runStart;
  // changed files via git
  let changedFiles: string[] = [];
  try {
    const out = execSync('git status --porcelain', { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    changedFiles = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => s.slice(3).trim()).filter(Boolean);
  } catch {
    changedFiles = [];
  }
  const ok = res.status === 'completed' || res.status === 'completed_with_warnings';
  if (jsonMode) {
    const obj = {
      type: 'result',
      ok,
      status: res.status,
      requestId: res.requestId,
      sessionId,
      finalText: String(res.summary ?? ''),
      filesChanged: changedFiles,
      toolCalls: (((globalThis as any).__agentResult?.toolCalls) ?? []).map((t: any) => ({ name: t.name, status: t.result && t.result.error ? 'error' : 'ok' })),
      durationMs: runDuration,
    };
    process.stdout.write(JSON.stringify(obj) + '\n');
    if (ok) process.exit(0);
    if (res.status === 'partial') process.exit(2);
    process.exit(1);
  }
  if (flags.json) {
    const obj = {
      ok,
      status: res.status,
      requestId: res.requestId,
      correlationId: res.requestId,
      sessionId,
      taskIds: [],
      finalText: String(res.summary ?? ''),
      filesChanged: changedFiles,
      toolCalls: (((globalThis as any).__agentResult?.toolCalls) ?? []).map((t: any) => ({ name: t.name, status: t.result && t.result.error ? 'error' : 'ok' })),
      tokensIn: 0,
      tokensOut: 0,
      durationMs: runDuration,
      errors: ok ? [] : [String(res.summary ?? 'failed')],
    };
    process.stdout.write(JSON.stringify(obj) + '\n');
  } else {
    // print mode: final answer text, or status if no text
    process.stdout.write(String(res.summary && String(res.summary).trim() ? res.summary : (res.status ?? 'completed')) + '\n');
  }
  if (ok) process.exit(0);
  if (res.status === 'partial') process.exit(2);
  process.exit(1);
}

async function cmdDoctor(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length > 0) failUsage('Unexpected argument');
  const dir = path.resolve(String(flags.dir ?? process.cwd()));

  // Validate configuration before creating directories or writing probe files.
  let config: any;
  try {
    config = readConfig(dir) ?? (await import('@virca/config')).DEFAULT_CONFIG;
  } catch (error) {
    process.stderr.write(`config: fail (${diagnosticMessage(error)})\\n`);
    process.exit(1);
  }
  const storeDir = path.resolve(dir, config?.persistence?.dir || '.virca');
  let ok = true;

  // Use an exclusive, unique probe and always attempt cleanup.
  let probePath: string | undefined;
  let probeIdentity: { dev: number; ino: number } | undefined;
  try {
    fs.mkdirSync(storeDir, { recursive: true });
    probePath = path.join(storeDir, `.virca_write_test_${randomUUID()}`);
    const descriptor = fs.openSync(probePath, 'wx', 0o600);
    try {
      const created = fs.fstatSync(descriptor);
      if (!created.isFile()) throw new Error('write probe is not a regular file');
      probeIdentity = { dev: created.dev, ino: created.ino };
      fs.writeFileSync(descriptor, 'ok');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    process.stdout.write('store dir writable: ok\\n');
  } catch (error) {
    process.stdout.write(`store dir writable: fail (${diagnosticMessage(error)})\\n`);
    ok = false;
  } finally {
    if (probePath && probeIdentity) {
      try {
        const current = fs.lstatSync(probePath);
        if (!current.isFile() || current.isSymbolicLink() || current.dev !== probeIdentity.dev || current.ino !== probeIdentity.ino) {
          throw new Error('write probe path changed before cleanup');
        }
        fs.unlinkSync(probePath);
      } catch (error) {
        process.stderr.write(`write probe cleanup: fail (${diagnosticMessage(error)})\\n`);
        ok = false;
      }
    }
  }

  let runtime: any;
  try {
    if (!config.org?.enabledDepartments || config.org.enabledDepartments.length === 0) {
      config = { ...config, org: { enabledDepartments: [...CANONICAL_DEPARTMENTS] } };
    }
    runtime = createRuntime({ config });
    seedOrganization({ runtime, departments: config.org.enabledDepartments });
    const providerCfg = config?.providers?.provider;
    if (providerCfg) {
      let providerInstance: any;
      if (providerCfg.kind === 'fake') {
        const { createFakeProvider } = await import('@virca/providers');
        providerInstance = createFakeProvider();
      } else {
        const { createOpenAIChatProvider } = await import('@virca/providers');
        providerInstance = createOpenAIChatProvider({
          id: 'provider', name: 'provider', baseUrl: providerCfg.baseUrl,
          apiKeyEnv: providerCfg.apiKeyEnv, modelDefaults: { model: providerCfg.model },
        });
      }
      for (const dept of config.org.enabledDepartments) {
        const capability = (DEPARTMENT_CAPABILITY as any)[dept] ?? 'process';
        seedDemoCapability({ runtime, department: dept, capability, worker: `w-${String(dept).toLowerCase()}`, model: 'm', provider: providerCfg.kind, providerInstance });
      }
    } else {
      process.stdout.write('provider: not configured (capability seeding skipped)\\n');
    }
  } catch (error) {
    process.stderr.write(`runtime bootstrap: fail (${diagnosticMessage(error)})\\n`);
    process.exit(1);
  }

  try {
    runtime.org.validate();
    process.stdout.write('org tree validates: ok\\n');
  } catch {
    process.stdout.write('org tree validates: fail\\n');
    ok = false;
  }
  try {
    const caps = runtime.store.list('capabilities') as any[];
    let allOk = true;
    for (const cap of caps) {
      const workers = runtime.workerRegistry.find(cap.capability ?? cap.name);
      if (!workers || workers.length === 0) allOk = false;
    }
    if (allOk) process.stdout.write('capabilities map to active workers: ok\\n');
    else { process.stdout.write('capabilities map to active workers: fail\\n'); ok = false; }
  } catch {
    process.stdout.write('capabilities map to active workers: fail\\n');
    ok = false;
  }
  process.exit(ok ? 0 : 1);
}


async function cmdApprovals(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length > 0) failUsage('Unexpected argument');
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  let config: any = readConfig(dir);
  if (!config) config = { profile: 'development', persistence: { driver: 'file', dir: '.virca' }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 }, providers: {}, org: { enabledDepartments: [] } };
  if (!config.org?.enabledDepartments || config.org.enabledDepartments.length === 0) config = { ...config, org: { enabledDepartments: [...CANONICAL_DEPARTMENTS] } };
  const runtime = createRuntime({ config });
  const now = Date.now();
  const pending = runtime.approvals.list({ status: 'pending' });
  for (const a of pending) {
    const age = Math.max(0, Math.floor((now - a.createdAt) / 1000));
    const dept = runtime.org?.get?.(a.requestedBy.id)?.name ?? a.requestedBy.id;
    process.stdout.write(`${a.id} ${a.action} ${a.resource} ${dept} ${age}\\n`);
  }
  process.exit(0);
}

async function cmdApprove(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length !== 1) failUsage('Missing approval id');
  const id = positional[0]!;
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const config: any = readConfig(dir) ?? (await import("@virca/config")).DEFAULT_CONFIG;
  const runtime = createRuntime({ config });
  try {
    runtime.approvals.approve(id, { kind: 'user', id: 'user', capabilities: [] });
  } catch (err) {
    failError(err);
  }
  process.stdout.write(`approved ${id}\\n`);
  process.exit(0);
}

async function cmdDeny(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length < 1 || positional.length > 2) failUsage('Missing approval id');
  const id = positional[0]!;
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const config: any = readConfig(dir) ?? (await import("@virca/config")).DEFAULT_CONFIG;
  const runtime = createRuntime({ config });
  try {
    runtime.approvals.deny(id, { kind: 'user', id: 'user', capabilities: [] });
  } catch (err) {
    failError(err);
  }
  process.stdout.write(`denied ${id}\\n`);
  process.exit(0);
}



async function cmdVerify(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length !== 1) failUsage('Missing task id');
  const taskId = positional[0]!;
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const config: any = readConfig(dir) ?? (await import('@virca/config')).DEFAULT_CONFIG;
  const runtime = createRuntime({ config });
  const { createVerifier } = await import('@virca/evidence');
  const verifier = createVerifier({ store: runtime.store });
  const result = verifier.verify({ taskId, requiredKinds: [] });
  for (const c of result.checks) {
    process.stdout.write(`${c.name}: ${c.status} - ${c.detail}\n`);
  }
  process.stdout.write(`status: ${result.status}\n`);
  process.exit(result.status === 'passed' ? 0 : 1);
}


async function cmdRollback(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const config: any = readConfig(dir) ?? (await import('@virca/config')).DEFAULT_CONFIG;
  const runtime = createRuntime({ config });
  let taskId = positional[0];
  if (flags.last) {
    const tasks = runtime.taskStore.list();
    if (tasks.length === 0) failUsage('No tasks available for rollback');
    taskId = tasks[tasks.length - 1]!.id;
  }
  if (!taskId) failUsage('Missing task id');
  const { rollbackTask } = await import('@virca/core');
  const task = runtime.taskStore.get(taskId);
  const root = (task as any)?.projectRoot || (task as any)?.cwd || dir;
  const result = rollbackTask(root, taskId);
  process.stdout.write(`restored: ${result.restored.join(', ') || '(none)'}\n`);
  process.stdout.write(`removed: ${result.removed.join(', ') || '(none)'}\n`);
  process.exit(0);
}

async function cmdInspect(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const sub = positional[0];
  if (sub === 'list') {
    const target = positional[1] ?? '.';
    process.stdout.write(JSON.stringify(core.listDirectory(dir, target), null, 2) + '\n');
  } else if (sub === 'glob') {
    const pattern = positional[1] ?? '*';
    process.stdout.write(JSON.stringify(core.globFiles(dir, pattern), null, 2) + '\n');
  } else if (sub === 'grep') {
    const pattern = positional[1] ?? '';
    const opts = flags.glob ? { glob: String(flags.glob) } : {};
    process.stdout.write(JSON.stringify(core.grepFiles(dir, pattern, opts), null, 2) + '\n');
  } else {
    let file = positional[0] ?? '';
    if (file === 'read') file = positional[1] ?? '';
    const offset = Number(flags.offset ?? 0);
    const limit = Number(flags.limit ?? 200);
    process.stdout.write(JSON.stringify(core.readFileRange(dir, file, offset, limit), null, 2) + '\n');
  }
  process.exit(0);
}

async function cmdMap(argv: string[]) {
  const { flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const tokens = Number(flags.tokens ?? flags.t ?? 1024);
  const map = core.getRepoMap({ root: dir, tokens });
  if (flags.json) {
    process.stdout.write(JSON.stringify({ files: map.files.length, tokens: map.tokens, text: map.text }, null, 2) + '\n');
  } else {
    process.stdout.write(map.text + '\n');
  }
  process.exit(0);
}

async function cmdUndo(argv: string[]) {
  const { flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const cs = core.getLastChangeSet(dir);
  if (!cs) { process.stderr.write('nothing to undo\n'); process.exit(1); }
  const files = cs.files.map((f: any) => f.path);
  if (core.hasForeignChanges(dir, files)) { process.stderr.write('refusing to undo: working tree has changes the agent did not make\n'); process.exit(1); }
  const restored = core.applyUndo(dir, cs);
  core.markUndone(dir, cs.id);
  process.stdout.write('undone: ' + restored.join(', ') + '\n');
  process.exit(0);
}

async function cmdRedo(argv: string[]) {
  const { flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const cs = core.getLastUndoneChangeSet(dir);
  if (!cs) { process.stderr.write('nothing to redo\n'); process.exit(1); }
  const restored = core.applyRedo(dir, cs);
  core.markRedone(dir, cs.id);
  process.stdout.write('redone: ' + restored.join(', ') + '\n');
  process.exit(0);
}

async function cmdAutoCommit(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const setting = positional[0];
  const settingsPath = path.join(dir, '.virca', 'settings.json');
  let settings: any = {};
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch {}
  if (setting === 'on') settings.autoCommit = true;
  else if (setting === 'off') settings.autoCommit = false;
  else if (setting === undefined) {
    process.stdout.write('auto-commit: ' + (settings.autoCommit ? 'on' : 'off') + '\n');
    process.exit(0);
  } else {
    process.stderr.write('usage: virCA auto-commit [on|off]\n'); process.exit(64);
  }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  // also update auth if present
  try {
    const authPath = path.join(dir, '.virCA', 'auth.json');
    const auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    auth.autoCommit = settings.autoCommit;
    fs.writeFileSync(authPath, JSON.stringify(auth, null, 2));
  } catch {}
  process.stdout.write('auto-commit: ' + (settings.autoCommit ? 'on' : 'off') + '\n');
  process.exit(0);
}

async function cmdCommands(argv: string[]) {
  const { flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const cmds = core.discoverCommands(dir);
  if (cmds.length === 0) { process.stdout.write('No custom commands found.\n'); process.exit(0); }
  for (const c of cmds) {
    process.stdout.write(`${c.name}\t${c.description}${c.argumentHint ? ' ' + c.argumentHint : ''}${c.mode ? ' [' + c.mode + ']' : ''}\n`);
  }
  process.exit(0);
}

async function cmdSession(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const sub = positional[0] || 'list';
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const config = readConfig(dir);
  const persistence: any = await import('@virca/persistence');
  const useFileStore = !config || config?.persistence?.driver === 'file';
  const storeDir = path.resolve(dir, config?.persistence?.dir || '.virca');
  if (useFileStore) fs.mkdirSync(storeDir, { recursive: true });
  const sessionStore = persistence.createSessionStore({
    store: useFileStore ? persistence.createFileStore({ dir: storeDir }) : persistence.createMemoryStore(),
  });
  const legacyDir = path.join(dir, '.virCA', 'sessions');

  if (sub === 'list') {
    const records = sessionStore.list({ limit: 500 });
    const seen = new Set<string>();
    for (const session of records) {
      seen.add(session.id);
      process.stdout.write(`${session.id}\t${session.status}\t${session.messages.length} messages\t${session.title || ''}\n`);
    }
    let legacyFiles: string[] = [];
    try { legacyFiles = fs.readdirSync(legacyDir).filter((f: string) => f.endsWith('.json')); } catch { legacyFiles = []; }
    for (const file of legacyFiles) {
      try {
        const legacy = JSON.parse(fs.readFileSync(path.join(legacyDir, file), 'utf8'));
        if (!seen.has(String(legacy.id ?? file.replace(/\.json$/, '')))) {
          process.stdout.write(`${legacy.id ?? file.replace(/\.json$/, '')}\tlegacy\t${Array.isArray(legacy.messages) ? legacy.messages.length : 0} messages\t${legacy.name || ''}\n`);
        }
      } catch { /* ignore malformed legacy session files */ }
    }
    process.exit(0);
  }

  if (sub === 'delete') {
    const id = positional[1];
    if (!id) failUsage('Missing session id');
    if (!flags.confirm) {
      process.stderr.write('Session deletion is permanent. Re-run with --confirm to proceed.\n');
      process.exit(64);
    }
    if (!sessionStore.delete(id)) {
      process.stderr.write('session not found\n');
      process.exit(1);
    }
    process.stdout.write(`deleted session ${id}\n`);
    process.exit(0);
  }

  if (sub === 'import') {
    const file = positional[1];
    if (!file) failUsage('Missing session JSON file');
    const source = path.resolve(String(file));
    let raw: string;
    try {
      const stat = fs.lstatSync(source);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024) {
        failUsage('Session import file must be a regular, non-symlink file no larger than 20 MiB');
      }
      const descriptor = fs.openSync(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const opened = fs.fstatSync(descriptor);
        if (!opened.isFile() || opened.size !== stat.size || opened.size > 20 * 1024 * 1024) {
          failUsage('Session import file changed or exceeded the 20 MiB limit');
        }
        raw = fs.readFileSync(descriptor, 'utf8');
      } finally {
        fs.closeSync(descriptor);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('Session import file')) throw error;
      process.stderr.write('session import file could not be read\\n');
      process.exit(1);
    }
    let record: any;
    try { record = JSON.parse(raw); }
    catch { process.stderr.write('session import file contains invalid JSON\n'); process.exit(1); }
    try {
      const imported = sessionStore.import(record);
      process.stdout.write(`imported session ${imported.id} (${imported.messages.length} messages)\n`);
      process.exit(0);
    } catch (error) {
      process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
      process.exit(1);
    }
  }

  if (sub === 'export') {
    const id = positional[1];
    if (!id) failUsage('Missing session id');
    const format = String(flags.format ?? 'md');
    let session: any = sessionStore.get(id);
    if (!session) {
      try { session = JSON.parse(fs.readFileSync(path.join(legacyDir, id + '.json'), 'utf8')); }
      catch { process.stderr.write('session not found\n'); process.exit(1); }
    }
    const messages = Array.isArray(session.messages) ? session.messages : [];
    if (format === 'json') {
      process.stdout.write(JSON.stringify(session, null, 2) + '\n');
      process.exit(0);
    }
    if (format === 'md') {
      let markdown = `# Session ${id}\n\n`;
      for (const message of messages) {
        markdown += `## ${message.role || 'message'}\n\n${message.content ?? message.text ?? ''}\n\n`;
        const calls = message.metadata?.tool_calls ?? message.toolCalls;
        if (Array.isArray(calls)) {
          for (const call of calls) markdown += `> tool: ${call.function?.name ?? call.name ?? 'unknown'}\n\n`;
        }
      }
      process.stdout.write(markdown);
      process.exit(0);
    }
    if (format === 'html') {
      const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
      })[char] ?? char);
      const body = messages.map((message: any) =>
        `<section class="msg"><b>${escapeHtml(message.role || 'message')}</b><pre>${escapeHtml(message.content ?? message.text ?? '')}</pre></section>`,
      ).join('\n');
      const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Session</title><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:20px auto;padding:0 20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f4f4;padding:12px;border-radius:6px}.msg{margin:16px 0}</style></head><body>' + body + '</body></html>';
      process.stdout.write(html);
      process.exit(0);
    }
    failUsage('Unknown format: ' + format);
  }
  failUsage('Unknown session subcommand: ' + sub);
}

async function cmdMcp(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const sub = positional[0] || 'list';
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  if (sub === 'list') {
    const statuses = await core.startMcpServers(dir);
    if (statuses.length === 0) { process.stdout.write('No MCP servers configured.\n'); process.exit(0); }
    for (const s of statuses) {
      process.stdout.write(`${s.name}\t${s.status}\t${s.tools.length} tools${s.error ? '  (' + s.error + ')' : ''}\n`);
      for (const t of s.tools) process.stdout.write(`  - ${t.name}${t.description ? ': ' + t.description : ''}\n`);
    }
    process.exit(0);
  }
  if (sub === 'test') {
    const name = positional[1];
    if (!name) failUsage('Missing server name');
    const cfgs = core.loadMcpConfig(dir);
    const cfg = cfgs.find((c: any) => c.name === name);
    if (!cfg) { process.stderr.write('unknown server: ' + name + '\n'); process.exit(1); }
    const status = await core.connectMcpServer(cfg);
    process.stdout.write(`${status.name}\t${status.status}\t${status.tools.length} tools${status.error ? '  (' + status.error + ')' : ''}\n`);
    for (const t of status.tools) process.stdout.write(`  - ${t.name}${t.description ? ': ' + t.description : ''}\n`);
    process.exit(status.status === 'connected' ? 0 : 1);
  }
  failUsage('Unknown mcp subcommand: ' + sub);
}

async function cmdProviders(argv: string[]) {
  const { flags } = parseArgs(argv);
  const q = String(flags.search ?? flags.q ?? '').toLowerCase().trim();
  const cat = String(flags.category ?? flags.cat ?? 'All');
  const limit = boundedIntegerFlag(flags, 'limit', 40, 1, 100);
  let items: any[] = (PROVIDER_CATALOG as any[]);
  if (cat && cat !== 'All') items = items.filter((p: any) => p.category === cat);
  if (q) items = items.filter((p: any) => [p.id, p.name, p.alias].some((v: any) => String(v ?? '').toLowerCase().includes(q)));
  const out = items.slice(0, limit).map((p: any) => ({ id: p.id, name: p.name, category: p.category, website: p.website, baseUrl: p.baseUrl }));
  process.stdout.write(JSON.stringify({ total: items.length, providers: out }, null, 2) + '\n');
  process.exit(0);
}

async function cmdPreview(argv: string[]) {
  const { flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const stop = !!flags.stop;
  if (stop) {
    process.stdout.write('stop requested\n');
    process.exit(0);
  }
  const port = flags.port === undefined ? undefined : boundedIntegerFlag(flags, 'port', 3000, 1, 65_535);
  const session = await core.startPreview(dir, { port, timeoutMs: 20000 });
  process.stdout.write(`url: ${session.url}\n`);
  process.stdout.write(`pid: ${session.pid}\n`);
  process.exit(0);
}

async function cmdScreenshot(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const url = positional[0];
  if (!url) failUsage('Missing url');
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const out = flags.out ? String(flags.out) : undefined;
  const core: any = await import('@virca/core');
  const result = await core.captureScreenshot(url, { root: dir, out });
  if (result.available) {
    process.stdout.write(`screenshot: ${result.path}\n`);
    process.exit(0);
  }
  process.stdout.write(`${result.message}\n`);
  process.exit(1);
}

async function cmdAsset(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const sub = positional[0];
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const auth: any = (await import('node:fs')).readFileSync((await import('node:os')).homedir() + '/.virCA/auth.json', 'utf8');
  let parsed: any = null;
  try { parsed = JSON.parse(auth); } catch { parsed = null; }
  const provider = (parsed?.providers ?? []).find((x: any) => x.id === parsed?.activeProviderId) ?? (parsed?.providers ?? [])[0];
  const core: any = await import('@virca/core');
  if (sub === 'image') {
    const prompt = positional.slice(1).join(' ') || positional[1] || '';
    const out = flags.out ? String(flags.out) : `assets/image-${Date.now()}.png`;
    const result = await core.generateImage({ baseUrl: provider?.baseUrl, apiKey: provider?.apiKey, prompt, model: flags.model ? String(flags.model) : provider?.model, size: flags.size ? String(flags.size) : undefined, root: dir, out });
    process.stdout.write(`image: ${result.path} (${result.bytes} bytes)\n`);
    process.exit(0);
  }
  if (sub === 'speech') {
    const text = positional.slice(1).join(' ') || positional[1] || '';
    const out = flags.out ? String(flags.out) : `assets/speech-${Date.now()}.mp3`;
    const result = await core.generateSpeech({ baseUrl: provider?.baseUrl, apiKey: provider?.apiKey, text, model: flags.model ? String(flags.model) : provider?.model, voice: flags.voice ? String(flags.voice) : undefined, root: dir, out });
    process.stdout.write(`speech: ${result.path} (${result.bytes} bytes)\n`);
    process.exit(0);
  }
  failUsage('Usage: virCA asset <image|speech> ...');
}

async function cmdJob(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const sub = positional[0];
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  if (sub === 'start') {
    const command = positional.slice(1).join(' ').trim();
    if (!command) failUsage('Missing job command');
    const timeoutMs = flags.timeout === undefined ? undefined : boundedIntegerFlag(flags, 'timeout', 60_000, 1, 86_400_000);
    const job = core.startJob(dir, command, { timeoutMs });
    process.stdout.write(`job: ${job.id} pid ${job.pid}\n`);
    process.exit(0);
  }
  if (sub === 'list') {
    const jobs = core.listJobs(dir);
    process.stdout.write(JSON.stringify(jobs, null, 2) + '\n');
    process.exit(0);
  }
  if (sub === 'status') {
    const job = core.getJob(dir, positional[1]);
    process.stdout.write(JSON.stringify(job, null, 2) + '\n');
    process.exit(0);
  }
  if (sub === 'logs') {
    if (!positional[1]) failUsage('Missing job id');
    const result = core.jobLogs(dir, positional[1], boundedIntegerFlag(flags, 'lines', 200, 1, 1000));
    process.stdout.write(result.lines.join('\n') + '\n');
    process.exit(0);
  }
  if (sub === 'stop') {
    const job = core.stopJob(dir, positional[1]);
    process.stdout.write(`stopped: ${job.id}\n`);
    process.exit(0);
  }
  failUsage('Usage: virCA job <start|list|status|logs|stop> ...');
}

async function cmdResume(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const taskstore: any = await import('@virca/taskstore');
  const persistence: any = await import('@virca/persistence');
  let cfg: any = readConfig(dir);
  if (!cfg) cfg = { persistence: { driver: 'file', dir: '.virca' } };
  const storeDir = path.resolve(dir, cfg?.persistence?.dir || '.virca');
  const store = taskstore.createTaskStore({ store: persistence.createFileStore({ dir: storeDir }) });
  const taskId = positional[0];
  if (!taskId) {
    const tasks = store.list ? store.list() : [];
    const resumable = tasks.filter((t: any) => t.resumable && t.status !== 'completed');
    process.stdout.write(JSON.stringify(resumable, null, 2) + '\n');
    process.exit(0);
  }
  const task = store.get(taskId);
  if (!task) {
    process.stderr.write('Task not found\n');
    process.exit(1);
  }
  const dryRun = !!(flags.status || flags['dry-run'] || flags.dryRun || flags.dry);
  const state = core.resumeTask(store, taskId, { status: dryRun });
  if (state.completed && !dryRun) {
    process.stdout.write('Task already completed.\n');
    process.exit(0);
  }
  if (dryRun) {
    process.stdout.write(JSON.stringify(state, null, 2) + '\n');
    process.exit(0);
  }
  // attempt real continuation using a runtime when possible
  try {
    const { createRuntime } = await import('@virca/runtime');
    const { createDepartmentRuntime } = await import('@virca/department');
    let config: any = readConfig(dir);
    if (!config) config = { profile: 'test', persistence: { driver: 'file', dir: '.virca' }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 }, providers: {}, org: { enabledDepartments: [] } };
    if (!config.org?.enabledDepartments || config.org.enabledDepartments.length === 0) config = { ...config, org: { enabledDepartments: [...CANONICAL_DEPARTMENTS] } };
    const providerCfg = config?.providers?.provider;
    const runtime = createRuntime({ config });
    seedOrganization({ runtime, departments: config.org.enabledDepartments });
    if (providerCfg) {
      let providerInstance: any;
      if (providerCfg.kind === 'fake') {
        const { createFakeProvider } = await import('@virca/providers');
        providerInstance = createFakeProvider();
      } else {
        const { createOpenAIChatProvider } = await import('@virca/providers');
        providerInstance = createOpenAIChatProvider({ id: 'provider', name: 'provider', baseUrl: providerCfg.baseUrl, apiKeyEnv: providerCfg.apiKeyEnv, modelDefaults: { model: providerCfg.model } });
      }
      for (const dept of config.org.enabledDepartments) {
        const capability = (DEPARTMENT_CAPABILITY as any)[dept] ?? 'process';
        seedDemoCapability({ runtime, department: dept, capability, worker: `w-${String(dept).toLowerCase()}`, model: 'm', provider: providerCfg.kind, providerInstance });
      }
    }
    const dr = createDepartmentRuntime({ org: runtime.org, catalog: runtime.capabilityCatalog, workers: runtime.workerRegistry, engine: runtime.workerEngine, tasks: store as any, store: runtime.store, audit: runtime.audit, clock: runtime.clock, policy: runtime.policy, approvals: runtime.approvals });
    // use file store for tasks instead of runtime's in-memory store
    const result = await dr.resume(taskId);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exit(0);
  } catch (err) {
    // Never report a stale pre-resume snapshot as a successful recovery.
    // Preserve the task for diagnosis/retry and return a non-zero exit code.
    failError(err);
  }
}

async function cmdGit(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const sub = positional[0];
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  if (sub === 'status') {
    process.stdout.write(JSON.stringify(core.gitStatus(dir), null, 2) + '\n');
    process.exit(0);
  }
  if (sub === 'diff') {
    process.stdout.write(core.gitDiff(dir, { staged: flags.staged }).stdout + '\n');
    process.exit(0);
  }
  if (sub === 'log') {
    process.stdout.write(core.gitLog(dir, { limit: boundedIntegerFlag(flags, 'limit', 10, 1, 1000) }).stdout + '\n');
    process.exit(0);
  }
  if (sub === 'commit') {
    const mIndex = argv.indexOf('-m');
    const message = mIndex >= 0 ? argv[mIndex+1] : positional.slice(1).join(' ');
    const res = core.gitCommit(dir, String(message));
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    process.exit(0);
  }
  if (sub === 'branch') {
    if (positional[1] === 'create') {
      const res = core.gitCreateBranch(dir, positional[2]);
      process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    } else if (positional[1] === 'switch') {
      const res = core.gitSwitchBranch(dir, positional[2]);
      process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    } else {
      process.stdout.write(core.gitBranch(dir).stdout + '\n');
    }
    process.exit(0);
  }
  failUsage('Usage: virCA git <status|diff|log|commit|branch> ...');
}

async function cmdInstall(argv: string[]) {
  const { positional, flags } = parseArgs(argv);
  const dir = path.resolve(String(flags.dir ?? process.cwd()));
  const core: any = await import('@virca/core');
  const res = core.installPackages(dir, positional, {});
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  process.exit(res.success ? 0 : 1);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--version' || argv[0] === '-v') {
    process.stdout.write(VERSION + '\n');
    process.exit(0);
  }
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(usage() + '\n');
    process.exit(0);
  }
  if (argv.length === 0) {
    const { runWebServer } = await import('./web.js');
    const portFlag = argv.includes('--port') ? Number(argv[argv.indexOf('--port')+1]) : undefined;
    await runWebServer({ port: portFlag, dir: process.cwd() } as any);
    return;
  }
  const { cmd } = parseArgs(argv);
  if (cmd === undefined || cmd === 'help') {
    process.stdout.write(usage() + '\n');
    process.exit(0);
  }
  if (cmd === 'version') {
    process.stdout.write(VERSION + '\n');
    process.exit(0);
  }
  try {
    if (cmd === 'init') await cmdInit(argv);
    else if (cmd === 'status') await cmdStatus(argv);
    else if (cmd === 'run') await cmdRun(argv);
    else if (cmd === 'doctor') await cmdDoctor(argv);
    else if (cmd === 'approvals') await cmdApprovals(argv);
    else if (cmd === 'approve') await cmdApprove(argv);
    else if (cmd === 'deny') await cmdDeny(argv);
    else if (cmd === 'verify') await cmdVerify(argv);
    else if (cmd === 'rollback') await cmdRollback(argv);
    else if (cmd === 'inspect') await cmdInspect(argv);
    else if (cmd === 'map') await cmdMap(argv);
    else if (cmd === 'undo') await cmdUndo(argv);
    else if (cmd === 'redo') await cmdRedo(argv);
    else if (cmd === 'auto-commit') await cmdAutoCommit(argv);
    else if (cmd === 'commands') await cmdCommands(argv);
    else if (cmd === 'mcp') await cmdMcp(argv);
    else if (cmd === 'session') await cmdSession(argv);
    else if (cmd === 'preview') await cmdPreview(argv);
    else if (cmd === 'screenshot') await cmdScreenshot(argv);
    else if (cmd === 'asset') await cmdAsset(argv);
    else if (cmd === 'job') await cmdJob(argv);
    else if (cmd === 'resume') await cmdResume(argv);
    else if (cmd === 'git') await cmdGit(argv);
    else if (cmd === 'install') await cmdInstall(argv);
    else if (cmd === 'providers') await cmdProviders(argv);
    else if (cmd === 'web') { const { flags } = parseArgs(argv); const { runWebServer } = await import('./web.js'); await runWebServer({ dir: flags.dir ? path.resolve(String(flags.dir)) : process.cwd(), port: flags.port ? Number(flags.port) : undefined } as any); }
    else if (cmd === 'tui') { const { flags } = parseArgs(argv); const { runTui } = await import('./tui.js'); await runTui({ dir: flags.dir ? path.resolve(String(flags.dir)) : process.cwd() } as any); }
    else failUsage(`Unknown command: ${cmd}`);
  } catch (err) {
    failError(err);
  }
}

main().catch(failError);
