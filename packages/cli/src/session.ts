import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { readConfig } from './io.js';

export const VERSION = '0.3.6';
const MAX_AUTH_FILE_BYTES = 2 * 1_048_576;
const MAX_CONFIGURED_PROVIDERS = 32;
const MAX_CONFIGURED_COMBOS = 64;
const MAX_COMBO_STEPS = 32;
const MAX_PROVIDER_MODELS = 100;

function authPath(): string { return path.join(os.homedir(), '.virCA', 'auth.json'); }

export function readBoundedAuthFile(filePath: string): any | null {
  let descriptor: number | undefined;
  try {
    const parent = fs.lstatSync(path.dirname(filePath));
    if (!parent.isDirectory() || parent.isSymbolicLink()) return null;
    const before = fs.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_AUTH_FILE_BYTES) return null;
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size > MAX_AUTH_FILE_BYTES ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return null;
    const bytes = Buffer.alloc(MAX_AUTH_FILE_BYTES + 1);
    let total = 0;
    while (total < bytes.length) {
      const count = fs.readSync(descriptor, bytes, total, bytes.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > MAX_AUTH_FILE_BYTES || total !== opened.size) return null;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total));
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
  finally { if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} } }
}

export function readBoundedJsonFile(filePath: string, maxBytes = 1_048_576): unknown | null | undefined {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576) return null;
  let descriptor: number | undefined;
  try {
    let parent: fs.Stats;
    try { parent = fs.lstatSync(path.dirname(filePath)); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!parent.isDirectory() || parent.isSymbolicLink()) return null;
    let before: fs.Stats;
    try { before = fs.lstatSync(filePath); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) return null;
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size > maxBytes ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return null;
    const bytes = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < bytes.length) {
      const count = fs.readSync(descriptor, bytes, total, bytes.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > maxBytes || total !== opened.size) return null;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total)));
  } catch { return null; }
  finally { if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} } }
}

export function readBoundedTextFile(filePath: string, maxBytes = 5 * 1_048_576): string | null | undefined {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576) return null;
  let descriptor: number | undefined;
  try {
    let parent: fs.Stats;
    try { parent = fs.lstatSync(path.dirname(filePath)); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!parent.isDirectory() || parent.isSymbolicLink()) return null;
    let before: fs.Stats;
    try { before = fs.lstatSync(filePath); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) return null;
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size > maxBytes ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return null;
    const bytes = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < bytes.length) {
      const count = fs.readSync(descriptor, bytes, total, bytes.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > maxBytes || total !== opened.size) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total));
  } catch { return null; }
  finally { if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} } }
}

export function writeAtomicBufferFile(filePath: string, data: Buffer, maxBytes = 8 * 1_048_576): void {
  if (!Buffer.isBuffer(data) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576 || data.length > maxBytes) {
    throw new Error('Binary file exceeds the write limit');
  }
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const parent = fs.lstatSync(directory);
  if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('Refusing to write through a non-real directory');
  let existing: fs.Stats | undefined;
  try { existing = fs.lstatSync(filePath); }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error; }
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('Refusing to replace an unsafe file');
  const temporary = path.join(directory, `.tmp-${process.pid}-${randomBytes(8).toString('hex')}`);
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    let offset = 0;
    while (offset < data.length) {
      const written = fs.writeSync(descriptor, data, offset, data.length - offset, offset);
      if (written <= 0) throw new Error('Unable to complete binary file write');
      offset += written;
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    if (existing) {
      const current = fs.lstatSync(filePath);
      if (!current.isFile() || current.isSymbolicLink() || (existing.ino !== 0 && current.ino !== 0 && (existing.dev !== current.dev || existing.ino !== current.ino))) {
        throw new Error('Target file changed during write');
      }
    }
    fs.renameSync(temporary, filePath);
    try { const dirFd = fs.openSync(directory, fs.constants.O_RDONLY); try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); } } catch {}
  } catch (error) {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}

export function readBoundedBufferFile(filePath: string, maxBytes = 8 * 1_048_576): Buffer | null | undefined {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576) return null;
  let descriptor: number | undefined;
  try {
    let parent: fs.Stats;
    try { parent = fs.lstatSync(path.dirname(filePath)); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!parent.isDirectory() || parent.isSymbolicLink()) return null;
    let before: fs.Stats;
    try { before = fs.lstatSync(filePath); }
    catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null; }
    if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) return null;
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size > maxBytes ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return null;
    const output = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < output.length) {
      const count = fs.readSync(descriptor, output, offset, output.length - offset, offset);
      if (count <= 0) return null;
      offset += count;
    }
    return output;
  } catch { return null; }
  finally { if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} } }
}

export function appendBoundedJsonLine(filePath: string, value: unknown, maxBytes = 5 * 1_048_576): boolean {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576) return false;
  let line: string;
  try { line = JSON.stringify(value) + '\n'; } catch { return false; }
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length > maxBytes) return false;
  let descriptor: number | undefined;
  try {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const parent = fs.lstatSync(directory);
    if (!parent.isDirectory() || parent.isSymbolicLink()) return false;
    let before: fs.Stats | undefined;
    try { before = fs.lstatSync(filePath); }
    catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') return false; }
    if (before && (!before.isFile() || before.isSymbolicLink() || before.size + bytes.length > maxBytes)) return false;
    descriptor = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size + bytes.length > maxBytes ||
        (before && before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return false;
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (written <= 0) return false;
      offset += written;
    }
    return true;
  } catch { return false; }
  finally { if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} } }
}

export function writeAtomicJsonFile(filePath: string, value: unknown, maxBytes = 16 * 1_048_576): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1_048_576) throw new Error('Invalid JSON write limit');
  let serialized: string | undefined;
  try { serialized = JSON.stringify(value, null, 2); } catch { throw new Error('JSON value cannot be serialized'); }
  if (serialized === undefined || Buffer.byteLength(serialized + '\n', 'utf8') > maxBytes) throw new Error('JSON value exceeds the write limit');
  writeNormalizedAuthFile(filePath, value);
}

export function writeNormalizedAuthFile(filePath: string, value: unknown): void {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const directoryStat = fs.lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error('Auth directory must be a real directory');
  const temporary = path.join(directory, '.auth-' + randomUUID() + '.tmp');
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + '\n', 'utf8');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, filePath);
    try {
      const directoryFd = fs.openSync(directory, fs.constants.O_RDONLY);
      try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
    } catch { /* directory fsync is not supported on every platform */ }
  } catch (error) {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}

function normalizeModel(m: any): string { return String(m ?? '').replace(/^models\//i, '').trim(); }

function normalizeProvider(p: any): any {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const isGem = p.kind === 'gemini' || p.preset === 'gemini' || /generativelanguage/i.test(String(p.baseUrl ?? ''));
  let baseUrl = p.baseUrl;
  if (isGem && /generativelanguage/i.test(String(baseUrl ?? ''))) baseUrl = 'https://generativelanguage.googleapis.com/v1beta/models';
  const model = normalizeModel(p.model).slice(0, 256);
  const models = Array.isArray(p.models) ? p.models.slice(0, MAX_PROVIDER_MODELS).map(normalizeModel).filter((value: string) => value.length > 0 && value.length <= 256) : (model ? [model] : []);
  return {
    ...p,
    id: typeof p.id === 'string' && p.id.trim() && p.id.length <= 128 ? p.id.trim() : ('p_' + Math.random().toString(36).slice(2)),
    name: typeof p.name === 'string' ? p.name.slice(0, 128) : p.name,
    kind: isGem ? 'gemini' : (p.kind ?? 'openai'),
    baseUrl: typeof baseUrl === 'string' ? baseUrl.slice(0, 2048) : undefined,
    apiKey: typeof p.apiKey === 'string' ? p.apiKey.slice(0, 8192) : undefined,
    model,
    models: [...new Set(models)],
    disabledModels: Array.isArray(p.disabledModels) ? p.disabledModels.slice(0, MAX_PROVIDER_MODELS).filter((value: unknown) => typeof value === 'string').map((value: string) => value.slice(0, 256)) : [],
  };
}

function normalizeCombo(c: any, auth: any): any {
  if (!c || typeof c !== 'object') return null;
  let steps: any[] = [];
  if (Array.isArray(c.steps) && c.steps.length) {
    steps = c.steps.slice(0, MAX_COMBO_STEPS).map((s: any) => ({
      providerId: String(s?.providerId ?? c.providerId ?? ''),
      model: normalizeModel(s?.model ?? c.model),
      weight: Number.isFinite(s?.weight) && Number(s.weight) > 0 && Number(s.weight) <= 100 ? Number(s.weight) : 1,
    })).filter((s: any) => s.providerId && s.model && s.providerId.length <= 128 && s.model.length <= 256);
  } else if (c.providerId && c.model) {
    steps = [{ providerId: String(c.providerId).slice(0, 128), model: normalizeModel(c.model).slice(0, 256), weight: 1 }];
  }
  if (!steps.length) return null;
  // Keep only unique steps whose provider still exists.
  const seenSteps = new Set<string>();
  steps = steps.filter((step: any) => {
    if (!(auth?.providers ?? []).some((provider: any) => provider.id === step.providerId)) return false;
    const key = step.providerId + '\\0' + step.model;
    if (seenSteps.has(key)) return false;
    seenSteps.add(key);
    return true;
  });
  if (!steps.length) return null;
  return {
    id: c.id ?? ('c_' + Math.random().toString(36).slice(2)),
    name: String(c.name ?? 'combo').slice(0, 128),
    strategy: ['priority', 'round-robin', 'weighted'].includes(c.strategy) ? c.strategy : 'priority',
    steps,
    enabled: c.enabled !== false,
    providerId: steps[0].providerId,
    model: steps[0].model,
  };
}

export function normalizeAuth(auth: any): any {
  if (!auth) return null;
  if (Array.isArray(auth.providers)) {
    const providers = auth.providers.slice(0, MAX_CONFIGURED_PROVIDERS).map(normalizeProvider).filter(Boolean);
    const combos = (Array.isArray(auth.combos) ? auth.combos.slice(0, MAX_CONFIGURED_COMBOS) : [])
      .map((c: any) => normalizeCombo(c, { providers }))
      .filter(Boolean);
    const activeComboId = combos.some((c: any) => c.id === auth.activeComboId) ? auth.activeComboId : null;
    return {
      ...auth,
      providers,
      combos,
      activeProviderId: providers.some((p: any) => p.id === auth.activeProviderId) ? auth.activeProviderId : (providers[0]?.id ?? null),
      backupProviderId: providers.some((p: any) => p.id === auth.backupProviderId) ? auth.backupProviderId : null,
      activeComboId,
      approvals: auth.approvals ?? 'manual',
    };
  }
  if (auth.preset || auth.baseUrl || auth.apiKey || auth.model) {
    const id = 'p_legacy';
    const isGem = auth.preset === 'gemini' || /generativelanguage/i.test(String(auth.baseUrl ?? ''));
    const model = normalizeModel(auth.model);
    const providers = [{ id, name: auth.preset ?? 'provider', kind: auth.preset === 'fake' ? 'fake' : (isGem ? 'gemini' : 'openai'), preset: auth.preset, baseUrl: isGem ? 'https://generativelanguage.googleapis.com/v1beta/models' : auth.baseUrl, apiKey: auth.apiKey, model, models: model ? [model] : [], disabledModels: [] }];
    return { providers, activeProviderId: id, backupProviderId: null, approvals: auth.approvals ?? 'manual', combos: [], activeComboId: null };
  }
  return auth;
}

export function loadNormalizedAuthFile(filePath: string): any | null {
  const raw = readBoundedAuthFile(filePath);
  const normalized = normalizeAuth(raw);
  if (normalized && raw && normalized !== raw) {
    try { writeNormalizedAuthFile(filePath, normalized); } catch { /* keep safe in-memory settings usable */ }
  }
  return normalized;
}


async function createProviderInstance(p: any) {
  if (p.kind === 'fake' || p.preset === 'fake') {
    const { createFakeProvider } = await import('@virca/providers');
    return createFakeProvider({ responses: { ping: 'pong' } });
  }
  const isGemini = p.kind === 'gemini' || p.preset === 'gemini' || /generativelanguage/i.test(String(p.baseUrl ?? ''));
  const model = normalizeModel(p.model);
  if (isGemini) {
    const { createGeminiChatProvider } = await import('@virca/providers');
    return createGeminiChatProvider({ id: p.id, name: p.name ?? p.id, baseUrl: p.baseUrl, apiKey: p.apiKey, modelDefaults: { model } });
  }
  const { createOpenAIChatProvider } = await import('@virca/providers');
  return createOpenAIChatProvider({ id: p.id, name: p.name ?? p.id, baseUrl: p.baseUrl, apiKey: p.apiKey, modelDefaults: { model: p.model ?? '' } });
}

export function shouldFailoverComboError(error: unknown, hasStreamed: boolean, signal?: AbortSignal): boolean {
  if (signal?.aborted || hasStreamed) return false;
  const value = error as any;
  const name = String(value?.name ?? '');
  const code = String(value?.code ?? '').toUpperCase();
  const status = Number(value?.status ?? value?.statusCode ?? value?.response?.status ?? value?.details?.status);
  if (name === 'AbortError' || code === 'ABORT_ERR' || code.includes('CANCEL') || code.includes('AUTH') ||
      code.includes('PERMISSION') || code.includes('INVALID_REQUEST')) return false;
  if (status === 401 || status === 403) return false;
  if (status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status)) return false;
  return true;
}

function notifyComboObserver(callback: (() => void) | undefined): void {
  try { callback?.(); } catch { /* UI telemetry must not alter provider execution */ }
}

async function createComboProvider(combo: any, auth: any, runtime: any) {
  const steps = (combo.steps ?? []).map((s: any) => {
    const p = (auth.providers ?? []).find((x: any) => x.id === s.providerId);
    return p ? { step: s, provider: p } : null;
  }).filter(Boolean);
  const instances = await Promise.all(steps.map(async (x: any) => ({ ...x, instance: await createProviderInstance(x.provider) })));
  let rr = 0;
  function ordered() {
    if (combo.strategy === 'round-robin') {
      const start = rr % Math.max(1, instances.length);
      rr++;
      return instances.slice(start).concat(instances.slice(0, start));
    }
    if (combo.strategy === 'weighted') {
      return [...instances].sort((a: any, b: any) => (b.step.weight ?? 1) - (a.step.weight ?? 1));
    }
    return instances;
  }
  async function run(kind: 'invoke' | 'stream', req: any, onChunk?: (c: string) => void, signal?: AbortSignal) {
    const list = ordered();
    let lastErr: any;
    for (let i = 0; i < list.length; i++) {
      const x: any = list[i];
      const target = `${x.provider.name} / ${x.step.model}`;
      if (signal?.aborted) throw signal.reason ?? Object.assign(new Error('Provider combo cancelled'), { name: 'AbortError', code: 'ABORT_ERR' });
      let emittedChunk = false;
      try {
        notifyComboObserver(runtime.comboAttemptCallback ? () => runtime.comboAttemptCallback({ comboId: combo.id, target, index: i, total: list.length, failed: false }) : undefined);
        if (kind === 'stream') {
          const wrappedChunk = (chunk: string) => { emittedChunk = true; onChunk?.(chunk); };
          const result = await x.instance.stream({ ...req, modelId: x.step.model }, wrappedChunk, signal);
          notifyComboObserver(runtime.comboSuccessCallback ? () => runtime.comboSuccessCallback({ comboId: combo.id, target }) : undefined);
          return result;
        }
        const result = await x.instance.invoke({ ...req, modelId: x.step.model }, signal);
        notifyComboObserver(runtime.comboSuccessCallback ? () => runtime.comboSuccessCallback({ comboId: combo.id, target }) : undefined);
        return result;
      } catch (error) {
        if (!shouldFailoverComboError(error, emittedChunk, signal)) throw error;
        lastErr = error;
        notifyComboObserver(runtime.comboAttemptCallback ? () => runtime.comboAttemptCallback({
          comboId: combo.id, target, index: i, total: list.length, failed: true,
          error: (error as any)?.message ?? String(error),
        }) : undefined);
      }
    }
    throw lastErr ?? new Error('combo failed');
  }
  return {
    id: combo.id,
    name: combo.name,
    capabilities: ['chat', 'completion'],
    invoke: (request: any, signal?: AbortSignal) => run('invoke', request, undefined, signal),
    stream: (request: any, onChunk: (chunk: string) => void, signal?: AbortSignal) => run('stream', request, onChunk, signal),
  };
}

export async function createSession(dir: string): Promise<any> {
  const cfgMod: any = await import('@virca/config');
  const cfg: any = readConfig(dir) ?? cfgMod.DEFAULT_CONFIG;
  const { createRuntime, seedOrganization, seedDemoCapability } = await import('@virca/runtime');
  const candidates = [new URL('../../../ceo-runtime-bridge.js', import.meta.url), new URL('../../../dist/ceo-runtime-bridge.js', import.meta.url)];
  const bridgeUrl = candidates.find((u) => { try { return fs.existsSync(u.pathname); } catch { return false; } }) ?? candidates[0]!;
  const bridgeHref = bridgeUrl.href;
  const { createCEO } = await import(bridgeHref);

  const runtime: any = createRuntime({ config: cfg });
  const depts = cfg?.org?.enabledDepartments?.length ? cfg.org.enabledDepartments : ['Engineering'];
  seedOrganization({ runtime, departments: depts });

  const auth = loadNormalizedAuthFile(authPath());

  const providers = Array.isArray(auth?.providers) ? auth.providers : [];
  const activeCombo = auth?.activeComboId ? (auth.combos ?? []).find((c: any) => c.id === auth.activeComboId && c.enabled !== false) : null;
  const active = activeCombo ? null : (providers.find((p: any) => p.id === auth?.activeProviderId) ?? providers[0]);
  const backup = providers.find((p: any) => p.id === auth?.backupProviderId);

  if (activeCombo) {
    const comboProvider = await createComboProvider(activeCombo, auth, runtime);
    runtime.providers['web'] = comboProvider;
    for (const dept of depts) {
      try { seedDemoCapability({ runtime, department: dept, capability: (await import('@virca/runtime')).DEPARTMENT_CAPABILITY?.[dept] ?? 'process', worker: `w-${String(dept).toLowerCase()}`, model: activeCombo.name, provider: 'web', providerInstance: comboProvider }); } catch { /* ignore */ }
    }
    runtime.activeProviderId = activeCombo.id;
    runtime.activeProviderName = activeCombo.name;
    runtime.activeModel = activeCombo.name;
    runtime.activeComboId = activeCombo.id;
  } else if (active) {
    const siblings = providers.filter((p: any) => p.kind === active.kind);
    if (siblings.length > 1) {
      const autoCombo = { id: 'auto-connections', name: active.name ?? active.id, strategy: 'priority', steps: siblings.map((p: any) => ({ providerId: p.id, model: p.model, weight: 1 })), enabled: true };
      const comboProvider = await createComboProvider(autoCombo, auth, runtime);
      runtime.providers['web'] = comboProvider;
      for (const dept of depts) {
        try { seedDemoCapability({ runtime, department: dept, capability: (await import('@virca/runtime')).DEPARTMENT_CAPABILITY?.[dept] ?? 'process', worker: `w-${String(dept).toLowerCase()}`, model: active.model, provider: 'web', providerInstance: comboProvider }); } catch { /* ignore */ }
      }
      runtime.activeProviderId = active.id;
      runtime.activeProviderName = active.name ?? active.id;
      runtime.activeModel = active.model;
      runtime.activeComboId = null;
    } else {
      const provider = await createProviderInstance(active);
      for (const dept of depts) {
        try { seedDemoCapability({ runtime, department: dept, capability: (await import('@virca/runtime')).DEPARTMENT_CAPABILITY?.[dept] ?? 'process', worker: `w-${String(dept).toLowerCase()}`, model: active.model, provider: 'web', providerInstance: provider }); } catch { /* ignore */ }
      }
      runtime.activeProviderId = active.id;
      runtime.activeProviderName = active.name ?? active.id;
      runtime.activeModel = active.model;
      runtime.activeComboId = null;
    }

    if (backup) {
      const backupInstance = await createProviderInstance(backup);
      runtime.providers['web-backup'] = backupInstance;
      runtime.backupProviderId = backup.id;
      runtime.backupProviderName = backup.name ?? backup.id;
      runtime.backupModelMap = runtime.backupModelMap ?? {};
      for (const dept of depts) {
        const backupModelId = `${String(dept).toLowerCase()}-${backup.model}-backup`;
        if (!runtime.modelRegistry.findByKey(backupModelId)) {
          runtime.modelRegistry.register({ modelId: backupModelId, providerId: 'web-backup', apiModelId: backup.model, capabilities: ['chat'], limits: { maxInputTokens: 1000, maxOutputTokens: 1000 } });
        }
        const activeModelId = `${String(dept).toLowerCase()}-${active.model}`;
        runtime.backupModelMap[activeModelId] = backupModelId;
      }
    }
  }

  runtime.ceo = createCEO({ runtime });
  return { runtime, dir, auth, cfg };
}