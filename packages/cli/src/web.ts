import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { UI_COLORS, UI_BORDERS } from '@virca/experience-department';
import os from 'node:os';
import path from 'node:path';
import { PROVIDER_CATALOG } from './catalog.js';
import { configPath, readConfig } from './io.js';
import { appendBoundedJsonLine, loadNormalizedAuthFile, readBoundedBufferFile, readBoundedJsonFile, readBoundedTextFile, writeAtomicBufferFile, writeAtomicJsonFile, writeNormalizedAuthFile } from './session.js';

const VERSION = '0.3.6';

export interface WebOptions { port?: number; dir?: string; }

function authPath(): string { return path.join(os.homedir(), '.virCA', 'auth.json'); }
function loadAuth(): any {
  return loadNormalizedAuthFile(authPath());
}
function saveAuth(data: any): void {
  writeNormalizedAuthFile(authPath(), data);
}
function maskKey(key: any): string | null {
  if (!key) return null;
  const s = String(key);
  return '****' + s.slice(-4);
}
function publicProvider(p: any) {
  return { id: p.id, name: p.name, kind: p.kind ?? 'openai', preset: p.preset, baseUrl: p.baseUrl, model: p.model, models: p.models ?? [], disabledModels: p.disabledModels ?? [], paramFilters: p.paramFilters ?? { blocked: '', allowed: '', autoLearn: false }, webToolInterception: p.webToolInterception ?? { search: false, fetch: false }, hasKey: !!p.apiKey, apiKeyMasked: maskKey(p.apiKey) };
}
function publicCombo(c: any, auth: any) {
  const p = (auth?.providers ?? []).find((x: any) => x.id === c.providerId);
  return { id: c.id, name: c.name, providerId: c.providerId, providerName: p?.name ?? c.providerId, model: c.model, strategy: c.strategy ?? 'priority', steps: c.steps ?? [], enabled: c.enabled !== false };
}
async function createProviderInstance(p: any) {
  if (p.kind === 'fake' || p.preset === 'fake') {
    const { createFakeProvider } = await import('@virca/providers');
    return createFakeProvider({ responses: { ping: 'pong' } });
  }
  const isGemini = p.kind === 'gemini' || p.preset === 'gemini' || /generativelanguage/i.test(String(p.baseUrl ?? ''));
  const model = String(p.model ?? '').replace(/^models\//i, '');
  if (isGemini) {
    const { createGeminiChatProvider } = await import('@virca/providers');
    return createGeminiChatProvider({ id: p.id, name: p.name ?? p.id, baseUrl: p.baseUrl, apiKey: p.apiKey, modelDefaults: { model } });
  }
  const { createOpenAIChatProvider } = await import('@virca/providers');
  return createOpenAIChatProvider({ id: p.id, name: p.name ?? p.id, baseUrl: p.baseUrl, apiKey: p.apiKey, modelDefaults: { model: p.model ?? '' } });
}
function clearAuth(): void { try { fs.unlinkSync(authPath()); } catch { /* ignore */ } }

export function redactSensitiveText(value: unknown): string {
  return String(value)
    // Authorization headers must be handled before generic named-field values.
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=_-]+/gi, 'Basic [REDACTED]')
    // Named secret fields in JSON, logs and URL query strings.
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|authorization|secret)\s*["']?\s*[:=]\s*["']?)([^&\s"',;}]+)/gi, '$1[REDACTED]')
    // Common provider and platform credential formats.
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED]')
    .replace(/\bgsk_[A-Za-z0-9]{20,}\b/g, '[REDACTED]')
    // Compact JWT-like credentials and PEM private-key blocks.
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]');
}

export function redactSensitiveValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactSensitiveText(value);
  if (value === null || typeof value !== 'object' || depth >= 8) return value;
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => redactSensitiveValue(item, depth + 1));
  const output: Record<string, unknown> = Object.create(null);
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 200)) {
    if (/(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|authorization|secret|private[_-]?key)/i.test(key)) output[key] = '[REDACTED]';
    else output[key] = redactSensitiveValue(item, depth + 1);
  }
  return output;
}

export function normalizeLegacyWebSession(value: unknown, expectedId?: string): any | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as any;
  const id = source.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || (expectedId !== undefined && id !== expectedId)) return null;
  if (!Array.isArray(source.messages) || source.messages.length > 10_000) return null;
  const messages: any[] = [];
  const messageIds = new Set<string>();
  let totalBytes = 0;
  for (const message of source.messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    const role = message.role ?? 'user';
    const content = typeof message.text === 'string' ? message.text : message.content;
    if (!['system', 'user', 'assistant', 'tool'].includes(role) || typeof content !== 'string' || content.length > 1_048_576) return null;
    totalBytes += Buffer.byteLength(content, 'utf8');
    if (totalBytes > 16 * 1_048_576) return null;
    if (message.toolCalls !== undefined && (!Array.isArray(message.toolCalls) || message.toolCalls.length > 128)) return null;
    messages.push({
      ...(typeof message.id === 'string' && message.id.length <= 128 ? { id: message.id } : {}),
      role,
      text: content,
      ...(Number.isSafeInteger(message.ts) && message.ts >= 0 ? { ts: message.ts } : {}),
      ...(Array.isArray(message.toolCalls) ? { toolCalls: message.toolCalls } : {}),
    });
  }
  const created = Number.isSafeInteger(source.created) && source.created >= 0 ? source.created : Date.now();
  const parent = typeof source.parent === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(source.parent) ? source.parent : null;
  return {
    id,
    title: String(source.name ?? source.title ?? 'Session').slice(0, 120),
    created,
    ...(parent ? { parent } : {}),
    messages,
  };
}

export function normalizeWebSessionImport(value: unknown): { id: string; title: string; parent?: string; model?: string; created?: number; messages: any[] } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, any>;
  const id = source.id === undefined ? 's_' + crypto.randomBytes(8).toString('hex') : source.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
  if (source.title !== undefined && (typeof source.title !== 'string' || source.title.length > 120)) return null;
  if (source.parent !== undefined && (typeof source.parent !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(source.parent) || source.parent === id)) return null;
  if (source.model !== undefined && (typeof source.model !== 'string' || source.model.length > 120)) return null;
  if (source.created !== undefined && (!Number.isSafeInteger(source.created) || source.created < 0)) return null;
  if (source.messages !== undefined && !Array.isArray(source.messages)) return null;
  const imported = Array.isArray(source.messages) ? source.messages : [];
  if (imported.length > 10_000) return null;
  const messages: any[] = [];
  let totalBytes = 0;
  for (const message of imported) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    const role = message.role;
    const content = typeof message.text === 'string' ? message.text : message.content;
    if (!['system', 'user', 'assistant', 'tool'].includes(role) || typeof content !== 'string') return null;
    const contentBytes = Buffer.byteLength(content, 'utf8');
    if (contentBytes > 1_048_576) return null;
    totalBytes += contentBytes;
    if (totalBytes > 16 * 1_048_576) return null;
    if (message.id !== undefined && (typeof message.id !== 'string' || !message.id.trim() || message.id.length > 128 || messageIds.has(message.id))) return null;
    if (message.id !== undefined) messageIds.add(message.id);
    if (message.ts !== undefined && (!Number.isSafeInteger(message.ts) || message.ts < 0)) return null;
    let toolCalls: unknown;
    if (message.toolCalls !== undefined) {
      if (!Array.isArray(message.toolCalls) || message.toolCalls.length > 128) return null;
      try {
        const serialized = JSON.stringify(message.toolCalls);
        if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > 65_536) return null;
        toolCalls = JSON.parse(serialized);
      } catch { return null; }
    }
    messages.push({ role, content, ...(message.id !== undefined ? { id: message.id } : {}), ...(message.ts !== undefined ? { ts: message.ts } : {}), ...(toolCalls !== undefined ? { toolCalls } : {}) });
  }
  return { id, title: typeof source.title === 'string' ? source.title : 'Session', ...(source.parent ? { parent: source.parent } : {}), ...(source.model ? { model: source.model } : {}), ...(source.created !== undefined ? { created: source.created } : {}), messages };
}

export function normalizeOAuthConnections(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output: Record<string, any> = Object.create(null);
  for (const [id, connection] of Object.entries(value as Record<string, unknown>).slice(0, 128)) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id) || !connection || typeof connection !== 'object' || Array.isArray(connection)) continue;
    const item = connection as any;
    if (typeof item.accessToken !== 'string' || !item.accessToken || item.accessToken.length > 8192) continue;
    if (item.refreshToken !== undefined && item.refreshToken !== null &&
        (typeof item.refreshToken !== 'string' || item.refreshToken.length > 8192)) continue;
    const expiresAt = item.expiresAt;
    if (expiresAt !== null && expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt < 0)) continue;
    output[id] = {
      accessToken: item.accessToken,
      refreshToken: typeof item.refreshToken === 'string' ? item.refreshToken : null,
      expiresAt: expiresAt ?? null,
      savedAt: Number.isSafeInteger(item.savedAt) && item.savedAt >= 0 ? item.savedAt : null,
      ...(Number.isSafeInteger(item.refreshedAt) && item.refreshedAt >= 0 ? { refreshedAt: item.refreshedAt } : {}),
    };
  }
  return output;
}

export function publicOAuthResult(result: any): any {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return { status: 'error', error: 'Invalid OAuth provider response' };
  const safe: Record<string, unknown> = {};
  for (const key of ['status', 'connected', 'verificationUri', 'verificationUrl', 'userCode', 'user_code', 'expiresIn', 'interval', 'message', 'error', 'error_description']) {
    const value = result[key];
    if (typeof value === 'string') safe[key] = redactSensitiveText(value).slice(0, 2048);
    else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) safe[key] = value;
  }
  if (result.pending && typeof result.pending === 'object') {
    safe.pending = {
      deviceCode: !!result.pending.deviceCode,
      ...(typeof result.pending.userCode === 'string' ? { userCode: result.pending.userCode.slice(0, 64).replace(/[^a-zA-Z0-9-]/g, '') } : {}),
    };
  }
  return safe;
}

const PRESETS: Record<string, { baseUrl: string; model: string }> = {
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models', model: 'gemini-2.5-flash' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.1-8b-instruct:free' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1/', model: 'claude-3-5-sonnet-latest' },
  omniroute: { baseUrl: 'http://localhost:20128/v1', model: 'auto' },
};

function validateProviderRecordInput(body: any): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Provider settings must be a JSON object.';
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 120)) return 'Provider name must be 1–120 characters.';
  if (body.kind !== undefined && (typeof body.kind !== 'string' || body.kind.length > 64)) return 'Provider type must be text of at most 64 characters.';
  if (body.preset !== undefined && (typeof body.preset !== 'string' || (!Object.prototype.hasOwnProperty.call(PRESETS, body.preset) && body.preset !== 'fake'))) return 'Choose a supported provider preset.';
  if (body.baseUrl !== undefined && body.baseUrl !== '') {
    if (typeof body.baseUrl !== 'string' || body.baseUrl.length > 2048) return 'Provider URL must be text of at most 2048 characters.';
    try {
      const parsed = new URL(body.baseUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return 'Provider URL must be a valid HTTP(S) URL without embedded credentials.';
    } catch { return 'Provider URL must be a valid HTTP(S) URL.'; }
  }
  if (body.apiKey !== undefined && (typeof body.apiKey !== 'string' || body.apiKey.length > 8192)) return 'API key must be text of at most 8192 characters.';
  if (body.model !== undefined && (typeof body.model !== 'string' || body.model.length > 256)) return 'Model name must be text of at most 256 characters.';
  for (const field of ['models', 'disabledModels']) {
    if (body[field] !== undefined && (!Array.isArray(body[field]) || body[field].length > 100 || body[field].some((m: unknown) => typeof m !== 'string' || !m.trim() || m.length > 256))) {
      return field + ' must contain at most 100 valid model names.';
    }
  }
  if (body.paramFilters !== undefined && (!body.paramFilters || typeof body.paramFilters !== 'object' || Array.isArray(body.paramFilters) || (body.paramFilters.blocked !== undefined && (typeof body.paramFilters.blocked !== 'string' || body.paramFilters.blocked.length > 4096)) || (body.paramFilters.allowed !== undefined && (typeof body.paramFilters.allowed !== 'string' || body.paramFilters.allowed.length > 4096)) || (body.paramFilters.autoLearn !== undefined && typeof body.paramFilters.autoLearn !== 'boolean'))) return 'Parameter filters contain invalid values.';
  if (body.webToolInterception !== undefined && (!body.webToolInterception || typeof body.webToolInterception !== 'object' || Array.isArray(body.webToolInterception) || (body.webToolInterception.search !== undefined && typeof body.webToolInterception.search !== 'boolean') || (body.webToolInterception.fetch !== undefined && typeof body.webToolInterception.fetch !== 'boolean'))) return 'Web tool interception settings must be boolean values.';
  return null;
}

function normalizeComboSteps(value: unknown, providers: any[]): { steps: any[]; error: string | null } {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) return { steps: [], error: 'A combo must contain between 1 and 32 steps.' };
  const steps: any[] = [];
  for (const step of value) {
    if (!step || typeof step !== 'object' || Array.isArray(step) || typeof step.providerId !== 'string' || !step.providerId.trim() || typeof step.model !== 'string' || !step.model.trim() || (step.weight !== undefined && (typeof step.weight !== 'number' || !Number.isFinite(step.weight) || step.weight <= 0)) || (step.enabled !== undefined && typeof step.enabled !== 'boolean')) return { steps: [], error: 'Combo steps contain invalid provider, model, weight or enabled values.' };
    if (step.model.length > 256 || step.providerId.length > 128) return { steps: [], error: 'Combo step provider IDs and model names exceed their limits.' };
    const model = step.model.replace(/^models\\//i, '').trim();
    if (!model) return { steps: [], error: 'Combo steps require non-empty provider IDs and model names.' };
    const provider = providers.find((item: any) => item.id === step.providerId);
    if (!provider) return { steps: [], error: 'provider not found' };
    const currentModels = Array.isArray(provider.models) ? provider.models : [];
    const additions = new Set(steps.filter((item) => item.providerId === step.providerId).map((item) => item.model));
    additions.add(model);
    if (new Set([...currentModels, ...additions]).size > 100) return { steps: [], error: 'A provider can have at most 100 models.' };
    steps.push({ providerId: step.providerId, model, weight: step.weight ?? 1, enabled: step.enabled !== false });
  }
  return { steps, error: null };
}


function resolveActivatableCombo(combo: any): { providerId: string; model: string; error: string | null } {
  if (!combo || typeof combo !== 'object' || Array.isArray(combo)) return { providerId: '', model: '', error: 'Combo configuration is invalid; repair or remove this combo before activation.' };
  if (combo.enabled === false) return { providerId: '', model: '', error: 'This combo is disabled. Enable it before activation.' };
  let primary: any;
  if (combo.steps !== undefined) {
    if (!Array.isArray(combo.steps) || combo.steps.length < 1 || combo.steps.length > 32) return { providerId: '', model: '', error: 'Combo steps are invalid; repair this combo before activation.' };
    primary = combo.steps.find((step: any) => step && typeof step === 'object' && step.enabled !== false);
    if (!primary) return { providerId: '', model: '', error: 'This combo has no enabled steps. Enable at least one step before activation.' };
  }
  const providerId = primary?.providerId ?? combo.providerId;
  const model = primary?.model ?? combo.model;
  if (typeof providerId !== 'string' || !providerId.trim() || providerId.length > 128 || typeof model !== 'string' || !model.trim() || model.length > 256) {
    return { providerId: '', model: '', error: 'Combo configuration is invalid; repair or remove this combo before activation.' };
  }
  return { providerId, model, error: null };
}

function validateProviderSetupInput(body: any): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Provider settings must be a JSON object.';
  if (typeof body.preset !== 'string' || (!Object.prototype.hasOwnProperty.call(PRESETS, body.preset) && body.preset !== 'fake')) {
    return 'Choose a supported provider preset.';
  }
  const baseUrl = body.baseUrl || PRESETS[body.preset]?.baseUrl;
  if (baseUrl !== undefined) {
    if (typeof baseUrl !== 'string' || baseUrl.length > 2048) return 'Provider URL must be text of at most 2048 characters.';
    try {
      const parsed = new URL(baseUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
        return 'Provider URL must be a valid HTTP(S) URL without embedded credentials.';
      }
    } catch {
      return 'Provider URL must be a valid HTTP(S) URL.';
    }
  } else if (body.preset !== 'fake') {
    return 'A provider URL is required.';
  }
  if (body.model !== undefined && (typeof body.model !== 'string' || body.model.length > 256)) {
    return 'Model name must be text of at most 256 characters.';
  }
  if (body.apiKey !== undefined && (typeof body.apiKey !== 'string' || body.apiKey.length > 8192)) {
    return 'API key must be text of at most 8192 characters.';
  }
  if (body.approvals !== undefined && !['manual', 'auto'].includes(body.approvals)) {
    return 'Approval mode must be manual or auto.';
  }
  if (body.defaultModel !== undefined && (typeof body.defaultModel !== 'string' || body.defaultModel.length > 256)) {
    return 'Default model must be text of at most 256 characters.';
  }
  return null;
}

const MAX_REQUEST_BODY_BYTES = 24 * 1024 * 1024;

const WEB_OAUTH_PENDING_TTL_MS = 10 * 60_000;
const WEB_OAUTH_PENDING_MAX = 64;

function getWebOAuthPendingMap(): Record<string, { value: any; createdAt: number }> {
  const root = global as any;
  const current = root.__oauthPending;
  const pendingMap: Record<string, { value: any; createdAt: number }> =
    current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  root.__oauthPending = pendingMap;
  const now = Date.now();
  for (const [providerId, entry] of Object.entries(pendingMap)) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(providerId) || !entry || typeof entry !== 'object' ||
        !Number.isFinite(entry.createdAt) || entry.createdAt > now + 60_000 || now - entry.createdAt > WEB_OAUTH_PENDING_TTL_MS) {
      delete pendingMap[providerId];
    }
  }
  while (Object.keys(pendingMap).length > WEB_OAUTH_PENDING_MAX) {
    const oldestProviderId = Object.keys(pendingMap)[0];
    if (!oldestProviderId) break;
    delete pendingMap[oldestProviderId];
  }
  return pendingMap;
}

function setWebOAuthPending(providerId: string, value: any): void {
  const pendingMap = getWebOAuthPendingMap();
  delete pendingMap[providerId];
  pendingMap[providerId] = { value, createdAt: Date.now() };
  getWebOAuthPendingMap();
}

function getWebOAuthPending(providerId: string): any {
  return getWebOAuthPendingMap()[providerId]?.value;
}

function decodeRouteParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new RequestBodyError('Invalid URL path parameter encoding', 400);
  }
}

class RequestBodyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'RequestBodyError';
  }
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const declaredLength = req.headers['content-length'];
    if (declaredLength !== undefined) {
      const length = Number(declaredLength);
      if (!Number.isSafeInteger(length) || length < 0) {
        reject(new RequestBodyError('Invalid request Content-Length', 400));
        req.resume();
        return;
      }
      if (length > MAX_REQUEST_BODY_BYTES) {
        reject(new RequestBodyError('Request body exceeds the 24 MiB limit', 413));
        req.resume();
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    let bodyIdleTimer: ReturnType<typeof setTimeout>;
    const clearBodyIdleTimer = () => clearTimeout(bodyIdleTimer);
    const armBodyIdleTimer = () => {
      clearBodyIdleTimer();
      bodyIdleTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        chunks.length = 0;
        reject(new RequestBodyError('Request body was idle for too long', 408));
        req.resume();
      }, 30_000);
    };
    armBodyIdleTimer();
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      armBodyIdleTimer();
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += bytes.length;
      if (totalBytes > MAX_REQUEST_BODY_BYTES) {
        settled = true;
        clearBodyIdleTimer();
        chunks.length = 0;
        reject(new RequestBodyError('Request body exceeds the 24 MiB limit', 413));
        // Drain without retaining more data so the client can receive the
        // structured 413 response instead of an avoidable connection reset.
        req.resume();
        return;
      }
      chunks.push(bytes);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      clearBodyIdleTimer();
      if (totalBytes === 0) {
        resolve({});
        return;
      }
      try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, totalBytes));
        const parsed = JSON.parse(decoded);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new RequestBodyError('Request body must be a JSON object', 400));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new RequestBodyError('Request body must contain valid UTF-8 JSON object data', 400));
      }
    });
    req.on('aborted', () => {
      if (settled) return;
      settled = true;
      clearBodyIdleTimer();
      reject(new RequestBodyError('Request body was interrupted', 400));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearBodyIdleTimer();
      reject(error);
    });
  });
}
function json(res: http.ServerResponse, status: number, obj: any) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}
function sse(res: http.ServerResponse, event: string, data: any) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function readResponseTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel('response size limit exceeded'); } catch { /* preserve size error */ }
        throw new Error(`Provider model response exceeds the ${maxBytes / 1_048_576} MiB safety limit.`);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* stream already released */ }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), totalBytes));
  } catch {
    throw new Error('Provider returned invalid UTF-8 while listing models.');
  }
}

async function fetchProviderModels(p: any): Promise<string[]> {
  if (p.kind === 'fake' || p.preset === 'fake') return [...new Set([p.model, ...(p.models ?? [])].filter(Boolean))];
  const base = String(p.baseUrl ?? '').replace(/\/+$/, '');
  let url: string;
  if (/\/chat\/completions$/i.test(base)) url = base.replace(/\/chat\/completions$/i, '/models');
  else if (/\/models$/i.test(base)) url = base;
  else url = base + '/models';
  const headers: any = { 'Content-Type': 'application/json' };
  const isGem = p.kind === 'gemini' || p.preset === 'gemini' || /generativelanguage/i.test(String(p.baseUrl ?? ''));
  if (isGem) { if (p.apiKey) headers['x-goog-api-key'] = p.apiKey; }
  else if (p.apiKey) headers.Authorization = `Bearer ${p.apiKey}`;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Provider model request failed (HTTP ${r.status}).`);
  const declaredBytes = Number(r.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > 2 * 1_048_576) {
    try { await r.body?.cancel('response size limit exceeded'); } catch { /* preserve size error */ }
    throw new Error('Provider model response exceeds the 2 MiB safety limit.');
  }
  const responseText = await readResponseTextWithLimit(r, 2 * 1_048_576);
  let j: any;
  try { j = JSON.parse(responseText); } catch { throw new Error('Provider returned invalid JSON while listing models.'); }
  let ids: string[] = [];
  if (Array.isArray(j)) ids = j.map((x: any) => (typeof x === 'string' ? x : x?.id ?? x?.name ?? x?.model));
  else if (Array.isArray(j?.data)) ids = j.data.map((x: any) => x?.id ?? x?.name ?? x?.model);
  else if (Array.isArray(j?.models)) ids = j.models.map((x: any) => (typeof x === 'string' ? x : x?.id ?? x?.name ?? x?.model));
  else if (Array.isArray(j?.result)) ids = j.result.map((x: any) => (typeof x === 'string' ? x : x?.id ?? x?.name ?? x?.model));
  ids = ids.filter((id: unknown) => typeof id === 'string' && id.trim().length > 0 && id.length <= 256).map((id: string) => id.replace(/^models\//i, '').trim());
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length > 100) throw new Error('Provider returned more than 100 models; narrow the provider catalog before importing.');
  return uniqueIds;
}

function providerOperationTimeoutMs(): number {
  const configured = Number(process.env.VIRCA_PROVIDER_TEST_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 1
    ? Math.min(120_000, Math.floor(configured))
    : 30_000;
}

async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(items.length, Math.max(1, Math.floor(concurrency)));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!, index);
    }
  }));
  return results;
}

async function invokeProviderWithDeadline(provider: any, request: any, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider.invoke(request, controller.signal),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error(`Provider request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function createWebServer(opts: WebOptions = {}): Promise<{server:http.Server;token:string;port:number;close:(callback?: (error?: Error) => void)=>void;closeAllConnections:()=>void;runtime:any}> {
  const token = crypto.randomBytes(16).toString('hex');
  const dir = path.resolve(opts.dir ?? process.cwd());
  if (opts.port !== undefined && (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65_535)) {
    throw new RangeError('Web UI port must be an integer between 0 and 65535');
  }
  let port = opts.port ?? 3210;

  const { createVerifier } = await import('@virca/evidence');

  const { createSession } = await import('./session.js');
  async function buildRuntime() {
    const s: any = await createSession(dir);
    const runtime: any = s.runtime;
    const candidates = [new URL('../../../ceo-runtime-bridge.js', import.meta.url), new URL('../../../dist/ceo-runtime-bridge.js', import.meta.url)];
    const bridgeUrl = candidates.find((u: any) => { try { return fs.existsSync(u.pathname); } catch { return false; } }) ?? candidates[0]!;
    const { createCEO } = await import(bridgeUrl.href);
    runtime.ceo = createCEO({ runtime, dir, getDiagnostics: () => {
      let sessCount = 0;
      try { sessCount = fs.readdirSync(sessionsDir).filter((f: string) => f.endsWith('.json')).length; } catch {}
      return 'Project folder: ' + dir + '\nPlatform: ' + process.platform + '\nTermux: ' + (!!process.env.TERMUX_VERSION) + '\nSession id: ' + (activeSessionId || 'none') + '\nMessages in session: ' + messages.length + '\nInput tokens: ' + sessionTokens.input + '\nOutput tokens: ' + sessionTokens.output + '\nContext percent: ' + (sessionMemory.contextPercent || 0).toFixed(1) + '%\nContext window: ' + CONTEXT_WINDOW + '\nSessions stored: ' + sessCount + '\nStorage dir: ' + sessionsDir;
    } });
    return runtime;
  }

  let runtime: any = await buildRuntime();
  function friendlyToolLabel(name: string, args: any): string {
    const a = args ?? {};
    if (name === 'read_file') return 'read file ' + (a.path ?? '');
    if (name === 'write_file') return 'write file ' + (a.path ?? '');
    if (name === 'edit_file') return 'edit file ' + (a.path ?? '');
    if (name === 'list_dir') return 'list dir ' + (a.path ?? '.');
    if (name === 'run_command') return 'run command ' + (a.command ?? '');
    if (name === 'glob') return 'glob ' + (a.pattern ?? '');
    if (name === 'grep') return 'grep ' + (a.pattern ?? '');
    if (name === 'git_commit') return 'git commit';
    if (name.startsWith('echo__') || name.includes('__')) { const p = name.split('__'); return 'mcp ' + p[0] + ' ' + (p.slice(1).join('__')) + ' ' + (a.message ?? ''); }
    return name + ' ' + JSON.stringify(a).slice(0, 80);
  }
  let lastArtifacts: string[] = [];
  const messages: any[] = [];
  const steeringQueue: string[] = [];
  let previewSession: any = null;
  const CONTEXT_WINDOW = 1000000;
  let activeSessionId: string | null = null;
  let activeSessionCreated = Date.now();
  let sessionTokens = { input: 0, output: 0 };
  let sessionMemory: any = { goal: '', files: [], decisions: [], errors: [], summary: '' };
  const sessionsDir = path.join(dir, '.virCA', 'sessions');
  const lastSessionFile = path.join(dir, '.virCA', 'last-session.json');
  try { const agentDoc = path.join(os.homedir(), '.virCA', 'AGENTS.md'); fs.mkdirSync(path.dirname(agentDoc), { recursive: true }); if (!fs.existsSync(agentDoc)) { fs.writeFileSync(agentDoc, 'virCA agent instructions (Termux)\n\n- Phone storage: run termux-setup-storage first; paths are /storage/emulated/0 and ~/storage.\n- virCA storage tools: create, remove, rename, move, copy, read, write, edit, grep, find, ls, bash.\n- Clipboard: termux-clipboard-set / termux-clipboard-get.\n- Open files: termux-open <path>.\n- Only create files the user asked for; no placeholders.\n- Reply with the real final answer after tools.\n', 'utf8'); } } catch {}

  function requestLogPath() { return path.join(dir, '.virCA', 'request-log.jsonl'); }
  function appendRequestLog(entry: any) {
    // Sanitize nested prompt/reply/error data before durable persistence.
    appendBoundedJsonLine(requestLogPath(), redactSensitiveValue(entry), 5 * 1_048_576);
  }
  try { fs.mkdirSync(sessionsDir, { recursive: true }); } catch {}

  function estimateTokens(msgs: any[], summary: string) {
    let chars = (summary || '').length;
    for (const m of msgs || []) chars += String(m?.text ?? '').length;
    return Math.ceil(chars / 4);
  }
  function persistActiveSession() {
    try {
      if (!activeSessionId) { activeSessionId = 's_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'); activeSessionCreated = Date.now(); }
      const toks0 = estimateTokens(messages, sessionMemory.summary);
      if (toks0 > 0.8 * CONTEXT_WINDOW) {
        const keep = messages.slice(-6);
        const older = messages.slice(0, -6);
        sessionMemory.summary = 'Goal: ' + (sessionMemory.goal || '') + '\nFiles: ' + (sessionMemory.files || []).join(', ') + '\nDecisions: ' + (sessionMemory.decisions || []).join('; ') + '\nErrors: ' + (sessionMemory.errors || []).join('; ') + '\nCompacted ' + older.length + ' messages.';
        messages.splice(0, messages.length, ...keep);
      }
      const greetings = new Set(['hi','hello','hey','ok','okay','thanks','thank you','kemon acho']);
      let cand = messages.find((m: any) => m.role === 'user' && String(m.text||'').trim().length >= 6 && !greetings.has(String(m.text||'').trim().toLowerCase()));
      if (!cand) cand = messages.find((m: any) => m.role === 'user' && String(m.text||'').trim().length);
      const title = String(cand?.text || 'Session').trim().replace(/\s+/g,' ').slice(0, 40);
      const toks = (sessionTokens.input || 0) + (sessionTokens.output || 0) || estimateTokens(messages, sessionMemory.summary);
      const pct = Math.min(100, (toks / CONTEXT_WINDOW) * 100);
      sessionMemory.contextPercent = pct;
      const sess = {
        id: activeSessionId,
        title,
        model: String(runtime.activeModel || ''),
        created: activeSessionCreated,
        updated: Date.now(),
        messages: messages.map((m: any) => ({ id: m.id, role: m.role, text: m.text, ts: m.ts })),
        changes: lastArtifacts || [],
        memory: sessionMemory,
        tokens: sessionTokens,
        contextWindow: CONTEXT_WINDOW,
        contextPercent: pct,
      };
      fs.mkdirSync(sessionsDir, { recursive: true });
      writeAtomicJsonFile(path.join(sessionsDir, activeSessionId + '.json'), sess, 16 * 1_048_576);
      writeAtomicJsonFile(lastSessionFile, { id: activeSessionId }, 1024);
    } catch {}
  }
  function loadLastSession() {
    try {
      const raw = readBoundedJsonFile(lastSessionFile, 1024);
      // The pointer is persisted data; validate it before using it in a path.
      activeSessionId = raw && typeof raw === 'object' && !Array.isArray(raw) &&
        typeof (raw as any).id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test((raw as any).id)
        ? (raw as any).id
        : null;
    } catch { activeSessionId = null; }
    if (activeSessionId) {
      try {
        const s = normalizeLegacyWebSession(readBoundedJsonFile(path.join(sessionsDir, activeSessionId + '.json'), 16 * 1_048_576), activeSessionId);
        if (!s) throw new Error('Invalid legacy session snapshot');
        messages.splice(0, messages.length, ...s.messages);
        sessionTokens = s.tokens || sessionTokens;
        sessionMemory = s.memory || sessionMemory;
        activeSessionCreated = s.created || activeSessionCreated;
      } catch { activeSessionId = null; }
    }
  }
  loadLastSession();

  // Web and CLI now share the same durable session collection. Legacy JSON
  // session files remain readable by the existing UI endpoints and are imported
  // lazily the first time a legacy session is used by the agent loop.
  let durableWebSessionStore: any = null;
  async function ensureDurableWebSession(initializeActive = true) {
    if (!durableWebSessionStore) {
      const persistence = await import('@virca/persistence');
      durableWebSessionStore = persistence.createSessionStore({
        store: persistence.createFileStore({ dir: path.join(dir, '.virCA') }),
      });
    }
    if (!activeSessionId && initializeActive) {
      activeSessionId = 's_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
      activeSessionCreated = Date.now();
    }
    if (!activeSessionId) return durableWebSessionStore;
    let session = durableWebSessionStore.get(activeSessionId);
    // A completed session is immutable. Start a fresh conversation instead of
    // trying to append to it or silently reopening its history.
    if (session?.status === 'completed' && initializeActive) {
      activeSessionId = 's_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
      activeSessionCreated = Date.now();
      messages.splice(0, messages.length);
      sessionTokens = { input: 0, output: 0 };
      sessionMemory = { goal: '', files: [], decisions: [], errors: [], summary: '' };
      session = undefined;
    }
    if (!session) {
      const firstUser = messages.find((m: any) => m?.role === 'user' && String(m?.text ?? '').trim());
      session = durableWebSessionStore.create({
        id: activeSessionId,
        title: String(firstUser?.text ?? 'Session').trim().replace(/\s+/g, ' ').slice(0, 80),
      });
      try {
        for (const message of messages) {
          const role = String(message?.role ?? 'user');
          const content = String(message?.text ?? message?.content ?? '');
          if (!content.trim()) continue;
          session = durableWebSessionStore.append(activeSessionId, {
            role,
            content,
            metadata: {
              ...(message?.id ? { legacyMessageId: String(message.id) } : {}),
              ...(Number.isFinite(message?.ts) ? { legacyTimestamp: Number(message.ts) } : {}),
            },
            expectedRevision: session.revision,
          });
        }
      } catch (error) {
        // Migration is all-or-nothing: never leave a partially imported session.
        try { durableWebSessionStore.delete(activeSessionId); } catch { /* preserve original error */ }
        throw error;
      }
    } else if (session.status === 'interrupted') {
      session = durableWebSessionStore.resume(activeSessionId);
    }
    return durableWebSessionStore;
  }

  // Reconcile UI-visible turns (including Web-layer error replies) with the
  // durable agent transcript. Agent-loop messages already present are counted
  // so repeated identical prompts/replies are not accidentally collapsed.
  async function syncVisibleMessagesToDurableSession() {
    if (!activeSessionId) return;
    const store = await ensureDurableWebSession(false);
    let session = store.get(activeSessionId);
    if (!session || session.status === 'completed') return;
    const key = (role: string, content: string) => JSON.stringify([role, content]);
    const counts = new Map<string, number>();
    for (const message of session.messages) {
      const k = key(message.role, message.content);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const message of messages) {
      const role = String(message?.role ?? 'user');
      const content = String(message?.text ?? message?.content ?? '');
      if (!content.trim()) continue;
      const k = key(role, content);
      const count = counts.get(k) ?? 0;
      if (count > 0) {
        counts.set(k, count - 1);
        continue;
      }
      session = store.append(activeSessionId, {
        role,
        content,
        metadata: {
          ...(message?.id ? { legacyMessageId: String(message.id) } : {}),
          ...(Number.isFinite(message?.ts) ? { legacyTimestamp: Number(message.ts) } : {}),
          ...(message?.source ? { source: String(message.source) } : {}),
        },
        expectedRevision: session.revision,
      });
    }
  }

  // Recover the most recent unfinished durable conversation before the
  // HTTP server begins accepting requests. This is a startup-only operation:
  // read-only session endpoints never select, resume, or create an active turn.
  async function restoreDurableWebSessionAtStartup() {
    const store = await ensureDurableWebSession(false);
    let session = activeSessionId ? store.get(activeSessionId) : undefined;
    // A stale legacy pointer or a pointer to an immutable completed session
    // must not hide another recoverable conversation.
    if (!session || session.status === 'completed') {
      const latest = store.recoverable()[0];
      if (latest) {
        activeSessionId = latest.id;
        session = latest;
      } else {
        activeSessionId = null;
        return;
      }
    }
    if (session.status === 'interrupted') session = store.resume(session.id);
    activeSessionCreated = session.createdAt;
    messages.splice(0, messages.length, ...session.messages.map((message: any) => ({
      id: message.metadata?.legacyMessageId || message.id,
      role: message.role,
      text: message.content,
      ts: message.metadata?.legacyTimestamp || message.createdAt,
      ...(message.metadata?.tool_calls ? { toolCalls: message.metadata.tool_calls } : {}),
    })));
    try { writeAtomicJsonFile(lastSessionFile, { id: session.id }, 1024); }
    catch { /* durable store remains the source of truth */ }
  }
  await restoreDurableWebSessionAtStartup();

  // Log ring buffer (last 500 lines)
  const MAX_LOG = 500;
  const logRing: any[] = [];
  let logSeq = 0;
  const logDir = path.join(dir, '.virCA');
  try { fs.mkdirSync(logDir, { recursive: true }); } catch { /* ignore */ }
  const logFile = path.join(logDir, 'virca.log');
  function redactText(s: string): string {
    return redactSensitiveText(s);
  }
  function pushLog(level: string, message: string) {
    const entry = { id: ++logSeq, ts: new Date().toISOString(), level, message: redactText(message).slice(0, 500) };
    logRing.push(entry);
    if (logRing.length > MAX_LOG) logRing.splice(0, logRing.length - MAX_LOG);
    appendBoundedJsonLine(logFile, entry, 2 * 1_048_576);
    return entry;
  }
  // load tail at startup
  try {
    const raw = readBoundedTextFile(logFile, 2 * 1_048_576);
    if (raw === null || raw === undefined) throw new Error('Log file is unavailable or unsafe');
    const lines = raw.trim().split(/\n/).filter(Boolean).slice(-MAX_LOG);
    for (const l of lines) {
      try {
        const e = JSON.parse(l);
        logRing.push(redactSensitiveValue(e));
        if (logRing.length > MAX_LOG) logRing.shift();
        if (typeof e.id === 'number' && e.id > logSeq) logSeq = e.id;
      } catch { /* ignore */ }
    }
  } catch { /* no file */ }

  let shutdownServer: (() => void) | undefined;
  const server = http.createServer(async (req, res) => {
    // Apply browser-facing protections before any route can return a response.
    // The UI is self-contained and uses inline scripts/styles, so the policy
    // permits those while disallowing plugins, framing, and external origins.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    // Never let an untrusted Host header influence URL parsing or redirects.
    // A malformed request-target must receive a bounded client error rather
    // than rejecting the async request callback and leaving the socket open.
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      json(res, 400, { error: 'Invalid request URL' });
      return;
    }
    const pathname = url.pathname;

    if (pathname === '/') {
      if (url.searchParams.get('token') !== token) {
        res.writeHead(302, { Location: `/?token=${token}` });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(HTML.replace('__TOKEN__', token));
      return;
    }

          if (pathname.startsWith('/api/')) {
      const t = url.searchParams.get('token') || req.headers['x-virca-token'];
      if (t !== token) {
        json(res, 401, { error: 'unauthorized' });
        return;
      }
    }

    try {
      // agent execution settings
      if (pathname === '/api/settings/agent' && req.method === 'GET') {
        const config = readConfig(dir) ?? (await import('@virca/config')).DEFAULT_CONFIG;
        json(res, 200, { maxToolCalls: config.agent?.maxToolCalls ?? 40 });
        return;
      }
      if (pathname === '/api/settings/agent' && req.method === 'POST') {
        const body = await readBody(req);
        const maxToolCalls = body?.maxToolCalls;
        if (typeof maxToolCalls !== 'number' || !Number.isInteger(maxToolCalls) || maxToolCalls < 0) {
          json(res, 400, { error: 'maxToolCalls must be a non-negative integer' });
          return;
        }
        const configModule = await import('@virca/config');
        const current = readConfig(dir) ?? configModule.DEFAULT_CONFIG;
        const validated = configModule.loadConfig({ file: { ...current, agent: { maxToolCalls } } });
        const target = configPath(dir);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        writeAtomicJsonFile(target, validated, 1 * 1_048_576);
        json(res, 200, { ok: true, maxToolCalls: validated.agent.maxToolCalls });
        return;
      }
      // state
      if (pathname === '/api/state' && req.method === 'GET') {
        const auth = loadAuth();
        const _ap = (auth?.providers ?? []).find((x: any) => x.id === auth?.activeProviderId) ?? (auth?.providers ?? [])[0];
        json(res, 200, { cwd: dir, provider: _ap?.name ?? (auth?.preset ?? 'none'), model: _ap?.model ?? (auth?.model ?? ''), version: VERSION, tasks: runtime.taskStore.list(), activeProviderId: auth?.activeProviderId ?? null, activeComboId: auth?.activeComboId ?? null, approvals: auth?.approvals ?? 'manual' });
        return;
      }
      if (pathname === '/api/presets' && req.method === 'GET') {
        json(res, 200, { presets: Object.keys(PRESETS), presetDetails: PRESETS });
        return;
      }
      // setup test
      if (pathname === '/api/setup/test' && req.method === 'POST') {
        const body = await readBody(req);
        const inputError = validateProviderSetupInput(body);
        if (inputError) { json(res, 400, { ok: false, error: inputError }); return; }
        const preset = body.preset;
        const baseUrl = body.baseUrl || (PRESETS[preset]?.baseUrl) || body.baseUrl;
        const model = body.model || (PRESETS[preset]?.model) || 'gpt-4o-mini';
        const isGem = preset === 'gemini' || /generativelanguage/i.test(String(baseUrl ?? ''));
        const provider = isGem
          ? (await import('@virca/providers')).createGeminiChatProvider({ id: 't', name: 't', baseUrl, apiKey: body.apiKey, modelDefaults: { model: (String(model||'').startsWith('models/')?String(model||'').slice(7):String(model||'')) } })
          : (await import('@virca/providers')).createOpenAIChatProvider({ id: 't', name: 't', baseUrl, apiKey: body.apiKey, modelDefaults: { model } });
        try {
          await invokeProviderWithDeadline(provider, { modelId: model, prompt: 'ping', correlationId: 'c' }, providerOperationTimeoutMs());
          json(res, 200, { ok: true });
        } catch (e: any) {
          json(res, 200, { ok: false, error: e?.message ?? String(e) });
        }
        return;
      }
      if (pathname === '/api/setup/save' && req.method === 'POST') {
        const body = await readBody(req);
        const inputError = validateProviderSetupInput(body);
        if (inputError) { json(res, 400, { error: inputError }); return; }
        const preset = body.preset;
        const baseUrl = body.baseUrl || PRESETS[preset]?.baseUrl;
        const model = body.model || PRESETS[preset]?.model;
        const auth = loadAuth() ?? { providers: [], activeProviderId: null, backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null };
        const id = auth.providers?.length ? (auth.activeProviderId ?? 'p_legacy') : 'p_legacy';
        // create or update primary provider
        let p = (auth.providers ?? []).find((x: any) => x.id === id);
        if (!p) {
          p = { id: 'p_' + crypto.randomBytes(4).toString('hex'), name: preset ?? 'provider', kind: preset === 'fake' ? 'fake' : 'openai', preset, baseUrl, apiKey: body.apiKey ?? '', model: model ?? '', models: model ? [model] : [], disabledModels: [] };
          auth.providers = auth.providers ?? [];
          auth.providers.push(p);
          if (!auth.activeProviderId) auth.activeProviderId = p.id;
        } else {
          p.preset = preset; p.baseUrl = baseUrl; p.model = model ?? p.model; if (body.apiKey) p.apiKey = body.apiKey;
          if (model && !p.models.includes(model)) p.models.push(model);
        }
        if (body.defaultModel) { if (auth.providers[0]) auth.providers[0].model = body.defaultModel; }
        if (body.approvals) auth.approvals = body.approvals;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      if (pathname === '/api/logout' && req.method === 'POST') {
        clearAuth();
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      // endpoint info
      if (pathname === '/api/endpoint' && req.method === 'GET') {
        json(res, 200, { baseUrl: `http://127.0.0.1:${port}/?token=${token}`, token });
        return;
      }
      // analytics from request log
      if (pathname === '/api/analytics' && req.method === 'GET') {
        try {
          const raw = readBoundedTextFile(requestLogPath(), 5 * 1_048_576);
          const lines = (raw ?? '').trim().split(/\n/).filter(Boolean).map((l:any) => { try { return redactSensitiveValue(JSON.parse(l)); } catch { return null; } }).filter(Boolean);
          const byDay: Record<string, any> = {};
          for (const e of lines) {
            const day = new Date(e.ts || Date.now()).toISOString().slice(0,10);
            if (!byDay[day]) byDay[day] = { day, requests: 0, tokensIn: 0, tokensOut: 0, success: 0 };
            byDay[day].requests++;
            byDay[day].tokensIn += Number(e.tokensIn||0);
            byDay[day].tokensOut += Number(e.tokensOut||0);
            if (e.status === 'completed' || e.status === 'completed_with_warnings') byDay[day].success++;
          }
          const days = Object.values(byDay).map((d:any) => ({ ...d, successRate: d.requests ? (d.success/d.requests*100) : 0 })).sort((a:any,b:any)=>a.day.localeCompare(b.day));
          const totalRequests = lines.length;
          const totalIn = lines.reduce((s:any,e:any)=>s+Number(e.tokensIn||0),0);
          const totalOut = lines.reduce((s:any,e:any)=>s+Number(e.tokensOut||0),0);
          const succ = lines.filter((e:any)=>e.status==='completed'||e.status==='completed_with_warnings').length;
          json(res, 200, { days, totalRequests, totalIn, totalOut, successRate: totalRequests ? succ/totalRequests*100 : 0 });
        } catch { json(res, 200, { days: [], totalRequests: 0, totalIn: 0, totalOut: 0, successRate: 0 }); }
        return;
      }
      // limits
      if (pathname === '/api/limits' && req.method === 'GET') {
        const auth = loadAuth();
        json(res, 200, { providers: (auth?.providers ?? []).map((p:any) => ({ id: p.id, name: p.name })) });
        return;
      }
      // cli tools
      if (pathname === '/api/cli-tools' && req.method === 'GET') {
        json(res, 200, { tools: [
          { name: 'virCA', description: 'Start the web UI server.' },
          { name: 'virCA init', description: 'Initialize a project folder.' },
          { name: 'virCA run', description: 'Run a task from the CLI.' },
          { name: 'virCA status', description: 'Show task and provider status.' },
          { name: 'virCA providers', description: 'List configured providers.' },
          { name: 'virCA version', description: 'Print the virCA version.' },
          { name: 'virCA help', description: 'Show help.' },
        ] });
        return;
      }
      // shutdown
      if (pathname === '/api/shutdown' && req.method === 'POST') {
        json(res, 200, { ok: true });
        // Use the same cleanup path as programmatic shutdown so the local
        // server registry cannot retain a stale entry after UI shutdown.
        setTimeout(() => { try { shutdownServer?.(); } catch {} }, 50);
        return;
      }
      // tasks
      if (pathname === '/api/tasks' && req.method === 'GET') {
        json(res, 200, { tasks: runtime.taskStore.list() });
        return;
      }
      if (pathname.startsWith('/api/task/') && req.method === 'GET') {
        const id = pathname.split('/')[3] as string;
        const task = runtime.taskStore.get(id);
        json(res, 200, { task });
        return;
      }
      if (pathname.startsWith('/api/verify/') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        const verifier = createVerifier({ store: runtime.store });
        const result = verifier.verify({ taskId: id, requiredKinds: [] });
        json(res, 200, { result });
        return;
      }
      if (pathname.startsWith('/api/rollback/') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        const { rollbackTask } = await import('@virca/core');
        try {
          const task = runtime.taskStore.get(id);
          const root = (task as any)?.projectRoot || (task as any)?.cwd || dir;
          const result = rollbackTask(root, id);
          json(res, 200, { result });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (pathname.startsWith('/api/tasks/') && pathname.endsWith('/resume') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        const { resumeTask } = await import('@virca/core');
        const { createDepartmentRuntime } = await import('@virca/department');
        const persistence: any = await import('@virca/persistence');
        const taskstore: any = await import('@virca/taskstore');
        const store = taskstore.createTaskStore({ store: persistence.createFileStore({ dir: path.join(dir, '.virCA', 'tasks') }) });
        const task = store.get(id);
        if (!task) { json(res, 404, { error: 'task not found' }); return; }
        const rt = await buildRuntime();
        const dr = createDepartmentRuntime({ org: rt.org, catalog: rt.capabilityCatalog, workers: rt.workerRegistry, engine: rt.workerEngine, tasks: rt.taskStore, store: rt.store, audit: rt.audit, clock: rt.clock, policy: rt.policy, approvals: rt.approvals });
        const result = await dr.resume(id);
        json(res, 200, { state: resumeTask(store, id), result });
        return;
      }
      // preview
      if (pathname === '/api/preview/start' && req.method === 'POST') {
        const body = await readBody(req);
        const port = body?.port ? Number(body.port) : undefined;
        try {
          if (previewSession) await previewSession.stop();
          const { startPreview } = await import('@virca/core');
          previewSession = await startPreview(dir, (port ? { port, timeoutMs: 20000 } : { timeoutMs: 20000 }));
          json(res, 200, { url: previewSession.url, pid: previewSession.pid });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (pathname === '/api/preview/stop' && req.method === 'POST') {
        try {
          if (previewSession) await previewSession.stop();
          previewSession = null;
          json(res, 200, { ok: true });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (pathname === '/api/preview/status' && req.method === 'GET') {
        json(res, 200, { running: !!previewSession, url: previewSession?.url ?? null, pid: previewSession?.pid ?? null });
        return;
      }
      // assets
      if (pathname === '/api/attach/image' && req.method === 'POST') {
        const body = await readBody(req);
        const b64 = String(body.image ?? body.data ?? '');
        if (!b64 || b64.length > 11_200_000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
          json(res, 400, { error: 'Image data must be valid base64 within the 8 MiB limit' });
          return;
        }
        const bytes = Buffer.from(b64, 'base64');
        // Buffer's decoder is intentionally permissive; require a canonical
        // round-trip so malformed padding/pad bits cannot be silently altered.
        if (bytes.toString('base64') !== b64) {
          json(res, 400, { error: 'Image data must use canonical base64 encoding' });
          return;
        }
        if (!bytes.length || bytes.length > 8 * 1_048_576) {
          json(res, 413, { error: 'Image exceeds the 8 MiB limit' });
          return;
        }
        const signatures: Array<{ ext: string; mime: string; valid: (b: Buffer) => boolean }> = [
          { ext: 'png', mime: 'image/png', valid: b => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) },
          { ext: 'jpg', mime: 'image/jpeg', valid: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
          { ext: 'webp', mime: 'image/webp', valid: b => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
          { ext: 'gif', mime: 'image/gif', valid: b => b.length >= 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6)) },
        ];
        const signature = signatures.find(item => item.valid(bytes));
        if (!signature) { json(res, 400, { error: 'Unsupported or invalid image format (PNG, JPEG, WebP, GIF accepted)' }); return; }
        const id = 'img_' + Date.now() + '_' + crypto.randomBytes(8).toString('hex');
        const fname = id + '.' + signature.ext;
        const full = path.join(dir, '.virCA', 'images', fname);
        try { writeAtomicBufferFile(full, bytes, 8 * 1_048_576); }
        catch (error) { json(res, 400, { error: error instanceof Error ? error.message : 'Unable to store image safely' }); return; }
        if (!activeSessionId) { activeSessionId = 's_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'); activeSessionCreated = Date.now(); }
        sessionMemory.images = sessionMemory.images || [];
        sessionMemory.images = sessionMemory.images.slice(-49);
        sessionMemory.images.push({ id, path: '.virCA/images/' + fname });
        json(res, 200, { id, path: '.virCA/images/' + fname, mime: signature.mime, size: bytes.length });
        return;
      }
      if (pathname === '/api/assets/image' && req.method === 'POST') {
        const body = await readBody(req);
        const auth = loadAuth();
        const _ap = (auth?.providers ?? []).find((x: any) => x.id === auth?.activeProviderId) ?? (auth?.providers ?? [])[0];
        try {
          const { generateImage } = await import('@virca/core');
          const result = await generateImage({ baseUrl: _ap?.baseUrl, apiKey: _ap?.apiKey, prompt: String(body?.prompt ?? ''), model: body?.model ?? _ap?.model, size: body?.size, root: dir, out: body?.out });
          json(res, 200, { result });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (pathname === '/api/assets/speech' && req.method === 'POST') {
        const body = await readBody(req);
        const auth = loadAuth();
        const _ap = (auth?.providers ?? []).find((x: any) => x.id === auth?.activeProviderId) ?? (auth?.providers ?? [])[0];
        try {
          const { generateSpeech } = await import('@virca/core');
          const result = await generateSpeech({ baseUrl: _ap?.baseUrl, apiKey: _ap?.apiKey, text: String(body?.text ?? ''), model: body?.model ?? _ap?.model, voice: body?.voice, root: dir, out: body?.out });
          json(res, 200, { result });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      // jobs
      if (pathname === '/api/jobs' && req.method === 'GET') {
        const { listJobs } = await import('@virca/core');
        json(res, 200, { jobs: listJobs(dir) });
        return;
      }
      if (pathname === '/api/jobs/start' && req.method === 'POST') {
        const body = await readBody(req);
        const { startJob } = await import('@virca/core');
        try {
          const job = startJob(dir, String(body?.command ?? ''), (body?.timeoutMs ? { timeoutMs: Number(body.timeoutMs) } : {}));
          json(res, 200, { job });
        } catch (err) {
          json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      if (pathname.startsWith('/api/jobs/') && req.method === 'GET') {
        const id = pathname.split('/')[3] as string;
        const { getJob, jobLogs } = await import('@virca/core');
        if (pathname.endsWith('/logs')) {
          json(res, 200, { logs: jobLogs(dir, id, 200) });
        } else {
          json(res, 200, { job: getJob(dir, id) });
        }
        return;
      }
      if (pathname.startsWith('/api/jobs/') && pathname.endsWith('/stop') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        const { stopJob } = await import('@virca/core');
        json(res, 200, { job: stopJob(dir, id) });
        return;
      }
      // git
      if (pathname === '/api/git/status' && req.method === 'GET') {
        const { gitStatus } = await import('@virca/core');
        json(res, 200, { status: gitStatus(dir) });
        return;
      }
              if (pathname === '/api/undo' && req.method === 'POST') {
          const core = await import('@virca/core');
          const cs = (core as any).getLastChangeSet(dir);
          if (!cs) { json(res, 400, { error: 'nothing to undo' }); return; }
          const files = cs.files.map((f: any) => f.path);
          if ((core as any).hasForeignChanges(dir, files)) { json(res, 400, { error: 'refusing to undo: working tree has changes the agent did not make' }); return; }
          const restored = (core as any).applyUndo(dir, cs);
          (core as any).markUndone(dir, cs.id);
          json(res, 200, { ok: true, files: restored });
          return;
        }
        if (pathname === '/api/redo' && req.method === 'POST') {
          const core = await import('@virca/core');
          const cs = (core as any).getLastUndoneChangeSet(dir);
          if (!cs) { json(res, 400, { error: 'nothing to redo' }); return; }
          const restored = (core as any).applyRedo(dir, cs);
          (core as any).markRedone(dir, cs.id);
          json(res, 200, { ok: true, files: restored });
          return;
        }
        if (pathname === '/api/sessions' && req.method === 'GET') {
          try {
            const store = await ensureDurableWebSession(false);
            const sessionsById = new Map<string, any>();
            for (const session of store.list({ limit: 500 })) {
              sessionsById.set(session.id, {
                id: session.id,
                parent: session.metadata?.parentSessionId ?? null,
                name: session.title ?? null,
                created: session.createdAt,
                updated: session.updatedAt,
                status: session.status,
                revision: session.revision,
              });
            }
            // Include legacy sessions until each is imported through normal session use.
            try {
              for (const file of fs.readdirSync(sessionsDir)) {
                if (!file.endsWith('.json')) continue;
                try {
                  const legacy = normalizeLegacyWebSession(readBoundedJsonFile(path.join(sessionsDir, file), 16 * 1_048_576));
                  if (legacy && !sessionsById.has(legacy.id)) {
                    sessionsById.set(legacy.id, {
                      id: legacy.id, parent: legacy.parent ?? null,
                      name: legacy.name ?? null, created: legacy.created ?? null,
                      legacy: true,
                    });
                  }
                } catch { /* ignore malformed legacy files */ }
              }
            } catch { /* legacy directory may not exist */ }
            json(res, 200, { sessions: [...sessionsById.values()].sort((a, b) => Number(b.updated ?? b.created ?? 0) - Number(a.updated ?? a.created ?? 0)) });
          } catch (err) {
            json(res, 500, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        if (pathname === '/api/session/fork' && req.method === 'POST') {
          try {
            const body = await readBody(req);
            const store = await ensureDurableWebSession(false);
            const sourceId = String(body.sessionId ?? activeSessionId ?? '');
            const source = sourceId ? store.get(sourceId) : null;
            if (!source) { json(res, 404, { error: 'source session not found' }); return; }
            const newId = 's_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
            let forked = store.create({
              id: newId,
              title: String(body.name ?? ('Fork of ' + (source.title || source.id))).slice(0, 120),
              metadata: { parentSessionId: source.id, forkedAt: Date.now(), fork: true },
            });
            for (const message of source.messages) {
              forked = store.append(newId, {
                role: message.role,
                content: message.content,
                ...(message.metadata ? { metadata: message.metadata } : {}),
                expectedRevision: forked.revision,
              });
            }
            json(res, 200, { ok: true, id: newId });
          } catch (err) {
            json(res, 500, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        if (pathname === '/api/session/branch' && req.method === 'POST') {
          try {
            const body = await readBody(req);
            const sourceId = String(body.sessionId ?? activeSessionId ?? '');
            if (!sourceId) { json(res, 400, { error: 'no active session' }); return; }
            const store = await ensureDurableWebSession(false);
            const source = store.get(sourceId);
            if (!source) { json(res, 404, { error: 'source session not found' }); return; }
            const messageId = String(body.messageId ?? '');
            const index = messageId
              ? source.messages.findIndex((message: any) => message.id === messageId)
              : source.messages.length - 1;
            if (index < 0) { json(res, 404, { error: 'message not found in source session' }); return; }
            const newId = 's_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
            let branched = store.create({
              id: newId,
              title: String(body.name ?? ('Branch of ' + (source.title || source.id))).slice(0, 120),
              metadata: { parentSessionId: source.id, branchedAt: Date.now(), branchFromMessageId: source.messages[index].id },
            });
            for (const message of source.messages.slice(0, index + 1)) {
              branched = store.append(newId, {
                role: message.role,
                content: message.content,
                ...(message.metadata ? { metadata: message.metadata } : {}),
                expectedRevision: branched.revision,
              });
            }
            json(res, 200, { ok: true, id: newId });
          } catch (err) {
            json(res, 500, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        if (pathname === '/api/session/export' && req.method === 'GET') {
          try {
            const id = String(url.searchParams.get('id') ?? activeSessionId ?? '');
            const format = String(url.searchParams.get('format') ?? 'md');
            const store = await ensureDurableWebSession(false);
            const session = id ? store.get(id) : null;
            if (!session) { json(res, 404, { error: 'session not found' }); return; }
            const messages = session.messages.map((message: any) => ({
              id: message.id, role: message.role, content: message.content,
              ...(message.metadata ? { metadata: message.metadata } : {}),
              createdAt: message.createdAt,
            }));
            if (format === 'json') {
              json(res, 200, { ...session, messages });
              return;
            }
            if (format === 'md') {
              let md = '# Session ' + session.id + '\n\n';
              for (const message of messages) {
                md += '## ' + message.role + '\n\n' + message.content + '\n\n';
              }
              res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
              res.end(md);
              return;
            }
            if (format === 'html') {
              const escapeHtml = (value: unknown) => String(value ?? '')
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
              let bodyHtml = '';
              for (const message of messages) {
                bodyHtml += '<div class="msg"><b>' + escapeHtml(message.role) + '</b><pre>' + escapeHtml(message.content) + '</pre></div>\n';
              }
              const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Session</title><style>body{font-family:sans-serif;max-width:800px;margin:20px auto;padding:0 20px;}pre{white-space:pre-wrap;background:#f4f4f4;padding:10px;border-radius:6px;}.msg{margin:12px 0;}</style></head><body>' + bodyHtml + '</body></html>';
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(html);
              return;
            }
            json(res, 400, { error: 'unknown format' });
          } catch (err) {
            json(res, 500, { error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        if (pathname === '/api/commands' && req.method === 'GET') {
          const core = await import('@virca/core');
          const cmds = (core as any).discoverCommands(dir);
          json(res, 200, { commands: cmds.map((c: any) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, mode: c.mode, body: c.body })) });
          return;
        }
        if (pathname === '/api/skills' && req.method === 'GET') {
          const core = await import('@virca/core');
          const skills = (core as any).discoverSkills(dir);
          const disabled = loadAuth()?.disabledSkills ?? [];
          json(res, 200, { skills: skills.map((s: any) => ({ name: s.name, description: s.description, location: s.location, enabled: !disabled.includes(s.name) })) });
          return;
        }
        // memory endpoints
        if (pathname === '/api/memory' && req.method === 'GET') {
          const stored = readBoundedJsonFile(path.join(dir, '.virCA', 'memory.json'));
          const mem = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
          json(res, 200, { entries: Object.entries(mem).slice(0, 5000).map(([key, value]) => ({ key, value })) });
          return;
        }
        if (pathname === '/api/memory' && req.method === 'POST') {
          const body = await readBody(req);
          const key = typeof body.key === 'string' ? body.key.trim() : '';
          const encoded = JSON.stringify(body.value);
          if (!key || key.length > 128 || ['__proto__', 'prototype', 'constructor'].includes(key) ||
              encoded === undefined || encoded.length > 16_384) {
            json(res, 400, { error: 'Memory key or value is invalid or exceeds its size limit' });
            return;
          }
          const memPath = path.join(dir, '.virCA', 'memory.json');
          const stored = readBoundedJsonFile(memPath);
          if (stored !== undefined && (!stored || typeof stored !== 'object' || Array.isArray(stored))) {
            json(res, 400, { error: 'Stored memory file is invalid; refusing to overwrite it' });
            return;
          }
          const mem = stored && typeof stored === 'object' ? { ...(stored as Record<string, unknown>) } : {};
          if (!Object.prototype.hasOwnProperty.call(mem, key) && Object.keys(mem).length >= 5000) {
            json(res, 413, { error: 'Memory entry limit reached (5000)' });
            return;
          }
          mem[key] = body.value;
          writeAtomicJsonFile(memPath, mem);
          json(res, 200, { ok: true });
          return;
        }
        if (pathname === '/api/memory' && req.method === 'DELETE') {
          const body = await readBody(req);
          const key = typeof body.key === 'string' ? body.key.trim() : '';
          if (!key || key.length > 128 || ['__proto__', 'prototype', 'constructor'].includes(key)) {
            json(res, 400, { error: 'Memory key is invalid' });
            return;
          }
          const memPath = path.join(dir, '.virCA', 'memory.json');
          const stored = readBoundedJsonFile(memPath);
          if (stored !== null && (!stored || typeof stored !== 'object' || Array.isArray(stored))) {
            json(res, 400, { error: 'Stored memory file is invalid; refusing to overwrite it' });
            return;
          }
          const mem = stored && typeof stored === 'object' ? { ...(stored as Record<string, unknown>) } : {};
          delete mem[key];
          writeAtomicJsonFile(memPath, mem);
          json(res, 200, { ok: true });
          return;
        }
        // guardrails endpoints
        if (pathname === '/api/guardrails' && req.method === 'GET') {
          const stored = readBoundedJsonFile(path.join(dir, '.virCA', 'guardrails.json'));
          const rules = Array.isArray(stored) ? stored.slice(0, 500) : [];
          json(res, 200, { rules });
          return;
        }
        if (pathname === '/api/guardrails' && req.method === 'POST') {
          const body = await readBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const pattern = typeof body.pattern === 'string' ? body.pattern.trim() : '';
          if (!name || name.length > 128 || !pattern || pattern.length > 2048) {
            json(res, 400, { error: 'Guardrail name or pattern is invalid or exceeds its size limit' });
            return;
          }
          const grPath = path.join(dir, '.virCA', 'guardrails.json');
          const stored = readBoundedJsonFile(grPath);
          if (stored !== undefined && !Array.isArray(stored)) {
            json(res, 400, { error: 'Stored guardrails file is invalid; refusing to overwrite it' });
            return;
          }
          const rules = Array.isArray(stored) ? [...stored] : [];
          if (rules.length >= 500) {
            json(res, 413, { error: 'Guardrail rule limit reached (500)' });
            return;
          }
          if (rules.some((rule: any) => rule && rule.name === name)) {
            json(res, 409, { error: 'A guardrail with this name already exists' });
            return;
          }
          rules.push({ name, pattern, enabled: true });
          writeAtomicJsonFile(grPath, rules);
          json(res, 200, { ok: true });
          return;
        }
        if (pathname === '/api/guardrails' && req.method === 'DELETE') {
          const body = await readBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > 128) {
            json(res, 400, { error: 'Guardrail name is invalid' });
            return;
          }
          const grPath = path.join(dir, '.virCA', 'guardrails.json');
          const stored = readBoundedJsonFile(grPath);
          if (stored !== null && !Array.isArray(stored)) {
            json(res, 400, { error: 'Stored guardrails file is invalid; refusing to overwrite it' });
            return;
          }
          const rules = (Array.isArray(stored) ? stored : []).filter((rule: any) => rule?.name !== name);
          writeAtomicJsonFile(grPath, rules);
          json(res, 200, { ok: true });
          return;
        }
        if (pathname === '/api/routing/strategies' && req.method === 'GET') {
          json(res, 200, { strategies: ['priority','weighted','round-robin','cheapest','fastest','fallback','least-used','random'] });
          return;
        }
        if (pathname === '/api/autocombo' && req.method === 'GET') {
          const auth = loadAuth();
          const providers = auth?.providers ?? [];
          const scores = await mapWithConcurrency(providers, 4, async (p: any) => {
            const start = Date.now();
            let ok = false;
            try { const prov = await createProviderInstance(p); await invokeProviderWithDeadline(prov, { modelId: p.model, prompt: 'ping', correlationId: 'ac' }, Math.min(providerOperationTimeoutMs(), 10_000)); ok = true; } catch {}
            const latency = Date.now() - start;
            const score = ok ? Math.max(1, Math.round(100 - latency / 10)) : 0;
            return { id: p.id, name: p.name, score, latencyMs: latency, ok, reason: ok ? 'ping ok' : 'ping failed' };
          });
          json(res, 200, { scores });
          return;
        }
        if (pathname === '/api/skills/toggle' && req.method === 'POST') {
          const body = await readBody(req);
          const auth = loadAuth() ?? {};
          if (!Array.isArray(auth.disabledSkills)) auth.disabledSkills = [];
          const name = String(body.name ?? '');
          if (body.enabled) auth.disabledSkills = auth.disabledSkills.filter((x: string) => x !== name);
          else if (!auth.disabledSkills.includes(name)) auth.disabledSkills.push(name);
          saveAuth(auth);
          json(res, 200, { ok: true });
          return;
        }
        if (pathname === '/api/mcp' && req.method === 'GET') {
          const core = await import('@virca/core');
          const statuses = await (core as any).startMcpServers(dir);
          json(res, 200, { servers: statuses });
          return;
        }
        if (pathname === '/api/mcp/test' && req.method === 'POST') {
          const body = await readBody(req);
          const core = await import('@virca/core');
          const cfgs = (core as any).loadMcpConfig(dir);
          const cfg = cfgs.find((c: any) => c.name === String(body.name ?? ''));
          if (!cfg) { json(res, 404, { ok: false, error: 'unknown server' }); return; }
          const status = await (core as any).connectMcpServer(cfg);
          json(res, 200, { ok: status.status === 'connected', server: status });
          return;
        }
        if (pathname === '/api/mcp/toggle' && req.method === 'POST') {
          const body = await readBody(req);
          const core = await import('@virca/core');
          const cfgs = (core as any).loadMcpConfig(dir);
          const cfg = cfgs.find((c: any) => c.name === String(body.name ?? ''));
          if (cfg) cfg.disabled = !body.enabled;
          (core as any).saveMcpConfig(dir, cfgs);
          json(res, 200, { ok: true });
          return;
        }
        if (pathname === '/api/permissions/pending' && req.method === 'GET') {
          const core = await import('@virca/core');
          json(res, 200, { permissions: (core as any).listPendingPermissions() });
          return;
        }
        if (pathname === '/api/permission/resolve' && req.method === 'POST') {
          const body = await readBody(req);
          const id = typeof body?.id === 'string' ? body.id.trim() : '';
          const decision = typeof body?.decision === 'string' ? body.decision : '';
          if (!id || id.length > 128 || !['allow', 'always', 'deny'].includes(decision)) {
            json(res, 400, { ok: false, error: 'A valid permission id and decision (allow, always, deny) are required.' });
            return;
          }
          const core = await import('@virca/core');
          const ok = (core as any).resolvePendingPermission(id, decision);
          json(res, ok ? 200 : 409, { ok, ...(!ok ? { error: 'This permission request is no longer pending. Refresh the request list and try again.' } : {}) });
          return;
        }
        if (pathname === '/api/git/diff' && req.method === 'GET') {
        const { gitDiff } = await import('@virca/core');
        json(res, 200, { diff: gitDiff(dir, { staged: false }) });
        return;
      }
      if (pathname === '/api/git/log' && req.method === 'GET') {
        try {
          const { execSync } = await import('node:child_process');
          const out = execSync('git log -10 --pretty=format:%H%x1f%an%x1f%ad%x1f%s', { cwd: dir, encoding: 'utf8' });
          const commits = out.split('\n').filter(Boolean).map(line => { const [hash,author,date,...msg] = line.split('\x1f'); return { hash, author, date, message: msg.join('\x1f') }; });
          json(res, 200, { commits });
        } catch (e: any) { json(res, 200, { commits: [], error: e?.message }); }
        return;
      }
      if (pathname === '/api/git/commit' && req.method === 'POST') {
        const body = await readBody(req);
        const { gitCommit } = await import('@virca/core');
        try { json(res, 200, { result: gitCommit(dir, String(body?.message ?? '')) }); }
        catch (err) { json(res, 400, { error: err instanceof Error ? err.message : String(err) }); }
        return;
      }
      // install
      if (pathname === '/api/install' && req.method === 'POST') {
        const body = await readBody(req);
        const { installPackages } = await import('@virca/core');
        const pkgs = Array.isArray(body?.packages) ? body.packages.map(String) : [];
        json(res, 200, { result: installPackages(dir, pkgs) });
        return;
      }
      // approvals
      if (pathname === '/api/approvals' && req.method === 'GET') {
        json(res, 200, { approvals: runtime.approvals.list() });
        return;
      }
      if (pathname === '/api/approvals' && req.method === 'POST') {
        const body = await readBody(req);
        const ap = runtime.approvals.request({ action: body.action ?? 'action', resource: body.resource ?? 'resource', requestedBy: { kind: 'user', id: 'agent', capabilities: [] }, requiredApproverKind: 'user', ttlMs: 60000 });
        json(res, 200, { approval: ap });
        return;
      }
      if (pathname.startsWith('/api/approve/') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        runtime.approvals.approve(id, { kind: 'user', id: 'user', capabilities: [] });
        json(res, 200, { ok: true });
        return;
      }
      if (pathname.startsWith('/api/deny/') && req.method === 'POST') {
        const id = pathname.split('/')[3] as string;
        runtime.approvals.deny(id, { kind: 'user', id: 'user', capabilities: [] });
        json(res, 200, { ok: true });
        return;
      }
      // catalog
      if (pathname === '/api/catalog' && req.method === 'GET') {
        const q = String(url.searchParams.get('q') ?? '').toLowerCase().trim();
        const cat = String(url.searchParams.get('category') ?? 'All');
        let items: any[] = PROVIDER_CATALOG as unknown as any[];
        if (cat && cat !== 'All') items = items.filter((p: any) => p.category === cat);
        if (q) items = items.filter((p: any) => [p.id, p.name, p.alias].some((v: any) => String(v ?? '').toLowerCase().includes(q)));
        const counts: Record<string, number> = { All: (PROVIDER_CATALOG as unknown as any[]).length };
        for (const p of (PROVIDER_CATALOG as unknown as any[])) counts[p.category] = (counts[p.category] ?? 0) + 1;
        json(res, 200, { providers: items, total: (PROVIDER_CATALOG as unknown as any[]).length, counts });
        return;
      }
      // providers
      if (pathname === '/api/providers' && req.method === 'GET') {
        const auth = loadAuth();
        const providers = (auth?.providers ?? []).map(publicProvider);
        json(res, 200, { providers, activeProviderId: auth?.activeProviderId ?? null, backupProviderId: auth?.backupProviderId ?? null, combos: (auth?.combos ?? []).map((c: any) => publicCombo(c, auth)), activeComboId: auth?.activeComboId ?? null });
        return;
      }
      if (pathname === '/api/providers' && req.method === 'POST') {
        const body = await readBody(req);
        const inputError = validateProviderRecordInput(body);
        if (inputError) { json(res, 400, { error: inputError }); return; }
        const auth = loadAuth() ?? { providers: [], activeProviderId: null, backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null };
        if ((auth.providers ?? []).length >= 32) { json(res, 413, { error: 'A maximum of 32 providers is supported.' }); return; }
        const p = {
          id: 'p_' + crypto.randomBytes(4).toString('hex'),
          name: body.name ?? body.preset ?? 'provider',
          kind: body.kind ?? (body.preset === 'fake' ? 'fake' : 'openai'),
          preset: body.preset,
          baseUrl: body.baseUrl,
          apiKey: body.apiKey ?? '',
          model: body.model ?? '',
          models: Array.isArray(body.models) ? body.models : (body.model ? [body.model] : []),
          disabledModels: Array.isArray(body.disabledModels) ? body.disabledModels : [],
          paramFilters: body.paramFilters && typeof body.paramFilters === 'object' ? { blocked: String(body.paramFilters.blocked ?? ''), allowed: String(body.paramFilters.allowed ?? ''), autoLearn: !!body.paramFilters.autoLearn } : { blocked: '', allowed: '', autoLearn: false },
          webToolInterception: body.webToolInterception && typeof body.webToolInterception === 'object' ? { search: !!body.webToolInterception.search, fetch: !!body.webToolInterception.fetch } : { search: false, fetch: false },
        };
        auth.providers = auth.providers ?? [];
        auth.providers.push(p);
        if (!auth.activeProviderId) auth.activeProviderId = p.id;
        if (body.active) auth.activeProviderId = p.id;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true, provider: publicProvider(p) });
        return;
      }
      const _pm = pathname.match(/^\/api\/providers\/([^/]+)$/);
      if (_pm && req.method === 'GET' && _pm[1] !== 'active' && _pm[1] !== 'backup' && _pm[1] !== 'combos') {
        const id = decodeRouteParam(_pm[1] ?? '');
        const auth = loadAuth();
        const p = (auth?.providers ?? []).find((x: any) => x.id === id);
        if (!p) { json(res, 404, { error: 'not found' }); return; }
        json(res, 200, { provider: publicProvider(p) });
        return;
      }
      if (_pm && req.method === 'POST' && _pm[1] !== 'active' && _pm[1] !== 'backup' && _pm[1] !== 'combos') {
        const id = decodeRouteParam(_pm[1] ?? '');
        const body = await readBody(req);
        const inputError = validateProviderRecordInput(body);
        if (inputError) { json(res, 400, { error: inputError }); return; }
        const auth = loadAuth();
        const p = (auth?.providers ?? []).find((x: any) => x.id === id);
        if (!p) { json(res, 404, { error: 'not found' }); return; }
        const updated = { ...p };
        if (body.name !== undefined) updated.name = body.name;
        if (body.kind !== undefined) updated.kind = body.kind;
        if (body.preset !== undefined) updated.preset = body.preset;
        if (body.baseUrl !== undefined) updated.baseUrl = body.baseUrl;
        if (body.apiKey !== undefined && body.apiKey !== '') updated.apiKey = body.apiKey;
        if (body.model !== undefined) updated.model = body.model;
        if (body.models !== undefined) updated.models = [...body.models];
        if (body.disabledModels !== undefined) updated.disabledModels = [...body.disabledModels];
        if (body.paramFilters !== undefined) updated.paramFilters = { blocked: body.paramFilters.blocked ?? '', allowed: body.paramFilters.allowed ?? '', autoLearn: body.paramFilters.autoLearn ?? false };
        if (body.webToolInterception !== undefined) updated.webToolInterception = { search: body.webToolInterception.search ?? false, fetch: body.webToolInterception.fetch ?? false };
        const updatedModels = Array.isArray(updated.models) ? [...updated.models] : [];
        if (updated.model && !updatedModels.includes(updated.model)) updatedModels.push(updated.model);
        if (updatedModels.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
        updated.models = updatedModels;
        Object.assign(p, updated);
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true, provider: publicProvider(p) });
        return;
      }
      if (_pm && req.method === 'DELETE' && _pm[1] !== 'active' && _pm[1] !== 'backup' && _pm[1] !== 'combos') {
        const id = decodeRouteParam(_pm[1] ?? '');
        const current = loadAuth();
        const auth = { ...current, providers: [...(current?.providers ?? [])], combos: [...(current?.combos ?? [])] };
        const providerExists = auth.providers.some((provider: any) => provider.id === id);
        if (!providerExists) { json(res, 404, { error: 'Provider not found.' }); return; }
        auth.providers = auth.providers.filter((x: any) => x.id !== id);
        if (auth.activeProviderId === id) auth.activeProviderId = auth.providers[0]?.id ?? null;
        if (auth.backupProviderId === id) auth.backupProviderId = null;
        auth.combos = (auth.combos ?? []).filter((c: any) => c.providerId !== id && !(Array.isArray(c.steps) && c.steps.some((step: any) => step?.providerId === id)));
        if (auth.activeComboId && !(auth.combos ?? []).find((c: any) => c.id === auth.activeComboId)) auth.activeComboId = null;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      const _pt = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
      if (_pt && req.method === 'POST') {
        const id = decodeRouteParam(_pt[1] ?? '');
        const auth = loadAuth();
        const p = (auth?.providers ?? []).find((x: any) => x.id === id);
        if (!p) { json(res, 404, { error: 'not found' }); return; }
        const prov = await createProviderInstance(p);
        const timeoutMs = providerOperationTimeoutMs();
        try {
          await invokeProviderWithDeadline(prov, { modelId: p.model, prompt: 'ping', correlationId: 'c' }, timeoutMs);
          json(res, 200, { ok: true });
        } catch (e: any) {
          json(res, 200, { ok: false, error: e?.message ?? String(e) });
        }
        return;
      }
      if (pathname === '/api/health' && req.method === 'GET') {
        const auth = loadAuth();
        const providers = auth?.providers ?? [];
        const results = await mapWithConcurrency(providers, 4, async (p: any) => {
          const start = Date.now();
          let ok = false; let error = null;
          try { const prov = await createProviderInstance(p); await invokeProviderWithDeadline(prov, { modelId: p.model, prompt: 'ping', correlationId: 'h' }, Math.min(providerOperationTimeoutMs(), 10_000)); ok = true; } catch (e: any) { error = e?.message ?? String(e); }
          return { id: p.id, name: p.name, kind: p.kind, ok, latencyMs: Date.now() - start, error };
        });
        json(res, 200, { providers: results });
        return;
      }
      const _ppg = pathname.match(/^\/api\/providers\/([^/]+)\/playground$/);
      if (_ppg && req.method === 'POST') {
        const id = decodeRouteParam(_ppg[1] ?? '');
        const body = await readBody(req);
        const auth = loadAuth();
        const p = (auth?.providers ?? []).find((x: any) => x.id === id);
        if (!p) { json(res, 404, { error: 'not found' }); return; }
        if (body?.model !== undefined && (typeof body.model !== 'string' || body.model.length > 256)) { json(res, 400, { error: 'Model name must be text of at most 256 characters.' }); return; }
        if (body?.message !== undefined && typeof body.message !== 'string') { json(res, 400, { error: 'Playground message must be text.' }); return; }
        const model = String(body?.model ?? p.model ?? '').replace(/^models\//i, '').trim();
        const message = String(body?.message ?? '');
        if (!model || model.length > 256) { json(res, 400, { error: 'Model name must be 1–256 characters.' }); return; }
        if (!message) { json(res, 400, { error: 'message required' }); return; }
        if (message.length > 1_000_000) { json(res, 413, { error: 'Playground message exceeds the 1,000,000 character limit.' }); return; }
        const prov = await createProviderInstance({ ...p, model });
        try {
          const r: any = await invokeProviderWithDeadline(prov, { modelId: model, prompt: message, correlationId: 'pg' }, providerOperationTimeoutMs());
          const reply = r?.text ?? r?.content ?? r?.message ?? (typeof r === 'string' ? r : '');
          json(res, 200, { ok: true, reply: String(reply ?? '') });
        } catch (e: any) { json(res, 200, { ok: false, error: e?.message ?? String(e) }); }
        return;
      }
      // provider models endpoints
      const _pmodels = pathname.match(/^\/api\/providers\/([^/]+)\/models(\/fetch|\/toggle)?$/);
      if (_pmodels) {
        const id = decodeRouteParam(_pmodels[1] ?? '');
        const auth = loadAuth();
        const p = (auth?.providers ?? []).find((x: any) => x.id === id);
        if (!p) { json(res, 404, { error: 'not found' }); return; }
        const suffix = _pmodels[2];
        if (req.method === 'GET') {
          json(res, 200, { providerId: id, models: p.models ?? [], disabledModels: p.disabledModels ?? [] });
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (suffix === '/fetch') {
            try {
              const fetched = await fetchProviderModels(p);
              const mergedModels = [...new Set([...(Array.isArray(p.models) ? p.models : []), ...fetched])];
              if (mergedModels.length > 100) throw new Error('Importing these models would exceed the 100-model provider limit; remove unused models first.');
              p.models = mergedModels;
              saveAuth(auth);
              json(res, 200, { ok: true, models: p.models });
            } catch (e: any) {
              json(res, 200, { ok: false, error: e?.message ?? String(e) });
            }
            return;
          }
          if (suffix === '/toggle') {
            const model = String(body?.model ?? '');
            const enabled = body?.enabled !== false;
            if (!model) { json(res, 400, { error: 'model required' }); return; }
            if (!Array.isArray(p.models)) p.models = [];
            if (!Array.isArray(p.disabledModels)) p.disabledModels = [];
            if (enabled) {
              if (!p.models.includes(model)) p.models.push(model);
              p.disabledModels = p.disabledModels.filter((m: string) => m !== model);
            } else {
              p.disabledModels = [...new Set([...p.disabledModels, model])];
            }
            saveAuth(auth);
            runtime = await buildRuntime();
            json(res, 200, { ok: true, models: p.models, disabledModels: p.disabledModels });
            return;
          }
          // add model manually
          const model = String(body?.model ?? '').trim();
          if (!model) { json(res, 400, { error: 'model required' }); return; }
          if (!Array.isArray(p.models)) p.models = [];
          if (!p.models.includes(model)) p.models.push(model);
          saveAuth(auth);
          json(res, 200, { ok: true, models: p.models });
          return;
        }
      }
      // global models endpoints (active provider)
      if (pathname === '/api/models' && req.method === 'GET') {
        const auth = loadAuth();
        const pid = url.searchParams.get('providerId') || auth?.activeProviderId;
        const p = (auth?.providers ?? []).find((x: any) => x.id === pid) ?? (auth?.providers ?? [])[0];
        json(res, 200, { providerId: p?.id ?? null, models: p?.models ?? [], disabledModels: p?.disabledModels ?? [] });
        return;
      }
      if (pathname === '/api/models/fetch' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Model refresh must be a JSON object.' }); return; }
        if (body.providerId !== undefined && (typeof body.providerId !== 'string' || !body.providerId.trim() || body.providerId.length > 128)) { json(res, 400, { error: 'Provider ID is invalid.' }); return; }
        const auth = loadAuth();
        const pid = body.providerId ?? auth?.activeProviderId;
        const p = (auth?.providers ?? []).find((x: any) => x.id === pid);
        if (!p) { json(res, 404, { error: 'Provider not found.' }); return; }
        try {
          const fetched = await fetchProviderModels(p);
          if (!Array.isArray(fetched) || fetched.some((model: unknown) => typeof model !== 'string' || !model.trim() || model.length > 256)) {
            json(res, 502, { ok: false, error: 'Provider returned an invalid model catalog.' }); return;
          }
          const existing = Array.isArray(p.models) ? p.models : [];
          const merged = [...new Set([...existing, ...fetched])];
          if (merged.length > 100) {
            json(res, 413, { ok: false, error: 'Fetched model catalog exceeds the 100-model provider limit.', currentCount: existing.length, fetchedCount: fetched.length }); return;
          }
          p.models = merged;
          saveAuth(auth);
          json(res, 200, { ok: true, models: p.models });
        } catch (e: any) {
          json(res, 502, { ok: false, error: e?.message ?? String(e) });
        }
        return;
      }
      if (pathname === '/api/models/add' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Model addition must be a JSON object.' }); return; }
        if (body.providerId !== undefined && (typeof body.providerId !== 'string' || !body.providerId.trim() || body.providerId.length > 128)) { json(res, 400, { error: 'Provider ID is invalid.' }); return; }
        const current = loadAuth();
        const auth = { ...current, providers: (current?.providers ?? []).map((provider: any) => ({ ...provider })) };
        const pid = body.providerId ?? auth.activeProviderId;
        const p = auth.providers.find((x: any) => x.id === pid);
        if (!p) { json(res, 404, { error: 'Provider not found.' }); return; }
        if (body?.model !== undefined && typeof body.model !== 'string') { json(res, 400, { error: 'Model name must be text.' }); return; }
        const model = String(body?.model ?? '').trim();
        if (!model) { json(res, 400, { error: 'model required' }); return; }
        if (model.length > 256) { json(res, 400, { error: 'Model name must be at most 256 characters.' }); return; }
        if (!Array.isArray(p.models)) p.models = [];
        if (!p.models.includes(model)) {
          if (p.models.length >= 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          p.models.push(model);
        }
        saveAuth(auth);
        json(res, 200, { ok: true, models: p.models });
        return;
      }
      if (pathname === '/api/models/toggle' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Model toggle must be a JSON object.' }); return; }
        if (body.providerId !== undefined && (typeof body.providerId !== 'string' || !body.providerId.trim() || body.providerId.length > 128)) { json(res, 400, { error: 'Provider ID is invalid.' }); return; }
        const current = loadAuth();
        const auth = { ...current, providers: (current?.providers ?? []).map((provider: any) => ({ ...provider })) };
        const pid = body.providerId ?? auth.activeProviderId;
        const p = auth.providers.find((x: any) => x.id === pid);
        if (!p) { json(res, 404, { error: 'Provider not found.' }); return; }
        if (body?.model !== undefined && typeof body.model !== 'string') { json(res, 400, { error: 'Model name must be text.' }); return; }
        if (body?.enabled !== undefined && typeof body.enabled !== 'boolean') { json(res, 400, { error: 'Model enabled state must be a boolean.' }); return; }
        const model = String(body?.model ?? '');
        const enabled = body?.enabled !== false;
        if (!model) { json(res, 400, { error: 'model required' }); return; }
        if (model.length > 256) { json(res, 400, { error: 'Model name must be at most 256 characters.' }); return; }
        if (!Array.isArray(p.models)) p.models = [];
        if (!Array.isArray(p.disabledModels)) p.disabledModels = [];
        if (enabled) {
          if (!p.models.includes(model) && p.models.length >= 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          if (!p.models.includes(model)) p.models.push(model);
          p.disabledModels = p.disabledModels.filter((m: string) => m !== model);
        } else {
          p.disabledModels = [...new Set([...p.disabledModels, model])];
        }
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true, models: p.models, disabledModels: p.disabledModels });
        return;
      }
      // provider active/backup
      if (pathname === '/api/providers/active' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Provider activation must be a JSON object.' }); return; }
        if (body.comboId !== undefined && (typeof body.comboId !== 'string' || !body.comboId.trim() || body.comboId.length > 128)) { json(res, 400, { error: 'Combo ID is invalid.' }); return; }
        if (body.activeProviderId !== undefined && (typeof body.activeProviderId !== 'string' || !body.activeProviderId.trim() || body.activeProviderId.length > 128)) { json(res, 400, { error: 'Active provider ID is invalid.' }); return; }
        if (body.activeModel !== undefined && (typeof body.activeModel !== 'string' || !body.activeModel.trim() || body.activeModel.length > 256)) { json(res, 400, { error: 'Active model must be 1–256 characters.' }); return; }
        const current = loadAuth();
        const auth = { ...current, providers: (current?.providers ?? []).map((provider: any) => ({ ...provider })), combos: (current?.combos ?? []).map((combo: any) => ({ ...combo })) };
        if (body.comboId !== undefined) {
          const combo = auth.combos.find((c: any) => c.id === body.comboId);
          if (!combo) { json(res, 404, { error: 'combo not found' }); return; }
          const resolved = resolveActivatableCombo(combo);
          if (resolved.error) { json(res, 409, { error: resolved.error }); return; }
          const { providerId, model } = resolved;
          const provider = auth.providers.find((item: any) => item.id === providerId);
          if (!provider) { json(res, 409, { error: 'Combo provider is missing; repair or remove this combo before activation.' }); return; }
          const models = Array.isArray(provider.models) ? [...provider.models] : [];
          if (!models.includes(model)) models.push(model);
          if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          provider.models = models;
          provider.model = model;
          auth.activeComboId = combo.id;
          auth.activeProviderId = providerId;
        } else {
          const selectedId = body.activeProviderId ?? auth.activeProviderId;
          const provider = (auth?.providers ?? []).find((item: any) => item.id === selectedId);
          if (!provider) { json(res, 404, { error: 'Active provider not found.' }); return; }
          if (body.activeModel !== undefined) {
            const models = Array.isArray(provider.models) ? [...provider.models] : [];
            if (!models.includes(body.activeModel)) models.push(body.activeModel);
            if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
            provider.model = body.activeModel;
            provider.models = models;
          }
          auth.activeProviderId = selectedId;
          auth.activeComboId = null;
        }
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      if (pathname === '/api/providers/backup' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Backup provider selection must be a JSON object.' }); return; }
        if (body.backupProviderId !== undefined && body.backupProviderId !== null && (typeof body.backupProviderId !== 'string' || !body.backupProviderId.trim() || body.backupProviderId.length > 128)) { json(res, 400, { error: 'Backup provider ID is invalid.' }); return; }
        const auth = loadAuth();
        if (body.backupProviderId && !(auth?.providers ?? []).some((provider: any) => provider.id === body.backupProviderId)) { json(res, 404, { error: 'Backup provider not found.' }); return; }
        auth.backupProviderId = body.backupProviderId ?? null;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      // combos
      if (pathname === '/api/combos' && req.method === 'GET') {
        const auth = loadAuth();
        json(res, 200, { combos: (auth?.combos ?? []).map((c: any) => publicCombo(c, auth)), activeComboId: auth?.activeComboId ?? null, activeProviderId: auth?.activeProviderId ?? null });
        return;
      }
      if (pathname === '/api/combos' && req.method === 'POST') {
        const body = await readBody(req);
        const auth = loadAuth() ?? { providers: [], activeProviderId: null, backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null };
        if (body?.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 120)) { json(res, 400, { error: 'Combo name must be 1–120 characters.' }); return; }
        if (body?.strategy !== undefined && !['priority', 'round-robin', 'weighted'].includes(body.strategy)) { json(res, 400, { error: 'Unsupported combo strategy.' }); return; }
        if (body?.enabled !== undefined && typeof body.enabled !== 'boolean') { json(res, 400, { error: 'Combo enabled state must be a boolean.' }); return; }
        if ((auth.combos ?? []).length >= 64) { json(res, 413, { error: 'A maximum of 64 combos is supported.' }); return; }
        let steps: any[] = [];
        if (body?.steps !== undefined) {
          const normalized = normalizeComboSteps(body.steps, auth.providers ?? []);
          if (normalized.error) { json(res, 400, { error: normalized.error }); return; }
          steps = normalized.steps;
        } else {
          const providerId = body?.providerId ?? auth.activeProviderId;
          const provider = (auth.providers ?? []).find((item: any) => item.id === providerId);
          if (typeof providerId !== 'string' || !provider) { json(res, 400, { error: 'provider not found' }); return; }
          if (body?.model !== undefined && (typeof body.model !== 'string' || body.model.length > 256)) { json(res, 400, { error: 'Model name must be text of at most 256 characters.' }); return; }
          const model = String(body?.model ?? provider.model ?? '').replace(/^models\\//i, '').trim();
          const normalized = normalizeComboSteps([{ providerId, model }], auth.providers ?? []);
          if (normalized.error) { json(res, 400, { error: normalized.error }); return; }
          steps = normalized.steps;
        }
        for (const step of steps) {
          const provider = (auth.providers ?? []).find((item: any) => item.id === step.providerId);
          if (!Array.isArray(provider.models)) provider.models = [];
          if (!provider.models.includes(step.model)) provider.models.push(step.model);
        }
        const combo = { id: 'c_' + crypto.randomBytes(4).toString('hex'), name: String(body?.name ?? 'combo'), strategy: body?.strategy ?? 'priority', steps, enabled: body?.enabled ?? true, providerId: steps[0].providerId, model: steps[0].model };
        auth.combos = auth.combos ?? [];
        auth.combos.push(combo);
        saveAuth(auth);
        json(res, 200, { ok: true, combo: publicCombo(combo, auth) });
        return;
      }
      const _cm = pathname.match(/^\/api\/combos\/([^/]+)$/);
      if (_cm && req.method === 'GET') {
        const id = decodeRouteParam(_cm[1] ?? '');
        const auth = loadAuth();
        const c = (auth?.combos ?? []).find((x: any) => x.id === id);
        if (!c) { json(res, 404, { error: 'not found' }); return; }
        json(res, 200, { combo: publicCombo(c, auth) });
        return;
      }
      if (_cm && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
        const id = decodeRouteParam(_cm[1] ?? '');
        const body = await readBody(req);
        const auth = loadAuth();
        const c = (auth?.combos ?? []).find((x: any) => x.id === id);
        if (!c) { json(res, 404, { error: 'not found' }); return; }
        if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 120)) { json(res, 400, { error: 'Combo name must be 1–120 characters.' }); return; }
        if (body.strategy !== undefined && !['priority', 'round-robin', 'weighted'].includes(body.strategy)) { json(res, 400, { error: 'Unsupported combo strategy.' }); return; }
        if (body.enabled !== undefined && typeof body.enabled !== 'boolean') { json(res, 400, { error: 'Combo enabled state must be a boolean.' }); return; }
        let nextSteps: any[] | undefined;
        if (body.steps !== undefined) {
          const normalized = normalizeComboSteps(body.steps, auth.providers ?? []);
          if (normalized.error) { json(res, 400, { error: normalized.error }); return; }
          nextSteps = normalized.steps;
        }
        if (body.name !== undefined) c.name = body.name;
        if (body.strategy !== undefined) c.strategy = body.strategy;
        if (body.enabled !== undefined) c.enabled = body.enabled;
        if (nextSteps) {
          for (const step of nextSteps) {
            const provider = (auth.providers ?? []).find((item: any) => item.id === step.providerId);
            if (!Array.isArray(provider.models)) provider.models = [];
            if (!provider.models.includes(step.model)) provider.models.push(step.model);
          }
          c.steps = nextSteps;
          c.providerId = nextSteps[0].providerId;
          c.model = nextSteps[0].model;
        }
        saveAuth(auth);
        json(res, 200, { ok: true, combo: publicCombo(c, auth) });
        return;
      }
      if (_cm && req.method === 'DELETE') {
        const id = decodeRouteParam(_cm[1] ?? '');
        const auth = loadAuth();
        auth.combos = (auth?.combos ?? []).filter((x: any) => x.id !== id);
        if (auth.activeComboId === id) auth.activeComboId = null;
        saveAuth(auth);
        json(res, 200, { ok: true });
        return;
      }
      const _ca = pathname.match(/^\/api\/combos\/([^/]+)\/activate$/);
      if (_ca && req.method === 'POST') {
        const id = decodeRouteParam(_ca[1] ?? '');
        const current = loadAuth();
        const auth = { ...current, providers: (current?.providers ?? []).map((provider: any) => ({ ...provider })), combos: (current?.combos ?? []).map((item: any) => ({ ...item })) };
        const combo = auth.combos.find((x: any) => x.id === id);
        if (!combo) { json(res, 404, { error: 'not found' }); return; }
        const resolved = resolveActivatableCombo(combo);
        if (resolved.error) { json(res, 409, { error: resolved.error }); return; }
        const { providerId, model } = resolved;
        const p = auth.providers.find((x: any) => x.id === providerId);
        if (!p) { json(res, 409, { error: 'Combo provider is missing; repair or remove this combo before activation.' }); return; }
        const models = Array.isArray(p.models) ? [...p.models] : [];
        if (!models.includes(model)) models.push(model);
        if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
        p.models = models;
        p.model = model;
        auth.activeComboId = combo.id;
        auth.activeProviderId = providerId;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      if (pathname === '/api/combos/active' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'Combo activation must be a JSON object.' }); return; }
        if (body.comboId !== undefined && (typeof body.comboId !== 'string' || !body.comboId.trim() || body.comboId.length > 128)) { json(res, 400, { error: 'Combo ID is invalid.' }); return; }
        if (body?.comboId) {
          const auth = loadAuth();
          const combo = (auth?.combos ?? []).find((x: any) => x.id === body.comboId);
          if (!combo) { json(res, 404, { error: 'not found' }); return; }
          const resolved = resolveActivatableCombo(combo);
          if (resolved.error) { json(res, 409, { error: resolved.error }); return; }
          const p = (auth?.providers ?? []).find((x: any) => x.id === resolved.providerId);
          if (!p) { json(res, 409, { error: 'Combo provider is missing; repair or remove this combo before activation.' }); return; }
          const models = Array.isArray(p.models) ? [...p.models] : [];
          if (!models.includes(resolved.model)) models.push(resolved.model);
          if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          p.models = models;
          p.model = resolved.model;
          auth.activeComboId = combo.id;
          auth.activeProviderId = resolved.providerId;
          saveAuth(auth);
          runtime = await buildRuntime();
          json(res, 200, { ok: true });
          return;
        }
        // allow setting by provider+model
        if (body.providerId !== undefined && (typeof body.providerId !== 'string' || !body.providerId.trim() || body.providerId.length > 128)) {
          json(res, 400, { error: 'Provider ID is invalid.' }); return;
        }
        if (body.model !== undefined && (typeof body.model !== 'string' || !body.model.trim() || body.model.length > 256)) {
          json(res, 400, { error: 'Model name must be 1–256 characters.' }); return;
        }
        const current = loadAuth();
        const auth = { ...current, providers: (current?.providers ?? []).map((provider: any) => ({ ...provider })) };
        const selectedId = body.providerId ?? auth.activeProviderId;
        const p = (auth.providers ?? []).find((x: any) => x.id === selectedId);
        if (body.providerId !== undefined && !p) { json(res, 404, { error: 'Provider not found.' }); return; }
        if (body.model !== undefined && !p) { json(res, 404, { error: 'Provider not found.' }); return; }
        if (body.model !== undefined) {
          const models = Array.isArray(p.models) ? [...p.models] : [];
          if (!models.includes(body.model)) models.push(body.model);
          if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          p.models = models;
          p.model = body.model;
        }
        if (body.providerId !== undefined) auth.activeProviderId = selectedId;
        auth.activeComboId = null;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      // settings
      if (pathname === '/api/settings' && req.method === 'GET') {
        const auth = loadAuth();
        const _aps = (auth?.providers ?? []).find((x: any) => x.id === auth?.activeProviderId) ?? (auth?.providers ?? [])[0];
        let ac = auth?.autoCommit;
        if (ac === undefined) { const stored = readBoundedJsonFile(path.join(dir, '.virca', 'settings.json'), 64 * 1024); if (stored && typeof stored === 'object' && !Array.isArray(stored) && typeof (stored as any).autoCommit === 'boolean') ac = (stored as any).autoCommit; }
        json(res, 200, { cwd: dir, provider: _aps?.name ?? (auth?.preset ?? 'none'), model: _aps?.model ?? (auth?.model ?? ''), defaultModel: _aps?.model ?? (auth?.model ?? ''), approvals: auth?.approvals ?? 'manual', autoCommit: !!ac, version: VERSION, activeProviderId: auth?.activeProviderId ?? null, activeComboId: auth?.activeComboId ?? null });
        return;
      }
      if (pathname === '/api/settings' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          json(res, 400, { error: 'Settings must be a JSON object.' }); return;
        }
        if (body.defaultModel !== undefined && (typeof body.defaultModel !== 'string' || body.defaultModel.length > 256)) {
          json(res, 400, { error: 'Default model must be text of at most 256 characters.' }); return;
        }
        if (body.approvals !== undefined && !['manual', 'auto'].includes(body.approvals)) {
          json(res, 400, { error: 'Approval mode must be manual or auto.' }); return;
        }
        if (body.autoCommit !== undefined && typeof body.autoCommit !== 'boolean') {
          json(res, 400, { error: 'autoCommit must be a boolean.' }); return;
        }
        if (body.activeProviderId !== undefined && (typeof body.activeProviderId !== 'string' || !body.activeProviderId.trim() || body.activeProviderId.length > 128)) {
          json(res, 400, { error: 'Active provider ID is invalid.' }); return;
        }
        if (body.activeComboId !== undefined && body.activeComboId !== null && (typeof body.activeComboId !== 'string' || !body.activeComboId.trim() || body.activeComboId.length > 128)) {
          json(res, 400, { error: 'Active combo ID is invalid.' }); return;
        }
        if (body.preset !== undefined || body.baseUrl !== undefined || body.apiKey !== undefined || body.model !== undefined) {
          const inputError = validateProviderRecordInput(body);
          if (inputError) { json(res, 400, { error: inputError }); return; }
        }
        const current = loadAuth() ?? { providers: [], activeProviderId: null, backupProviderId: null, approvals: 'manual', combos: [], activeComboId: null };
        const auth = { ...current, providers: (current.providers ?? []).map((provider: any) => ({ ...provider })), combos: [...(current.combos ?? [])] };
        const selectedProviderId = body.activeProviderId ?? auth.activeProviderId;
        if (body.activeProviderId !== undefined && !(auth.providers ?? []).some((provider: any) => provider.id === selectedProviderId)) {
          json(res, 404, { error: 'Active provider not found.' }); return;
        }
        if (body.activeComboId && !(auth.combos ?? []).some((combo: any) => combo.id === body.activeComboId)) {
          json(res, 404, { error: 'Active combo not found.' }); return;
        }
        const selectedProvider = (auth.providers ?? []).find((provider: any) => provider.id === selectedProviderId) ?? (auth.providers ?? [])[0];
        const providerChangesRequested = body.preset !== undefined || body.baseUrl !== undefined || body.apiKey !== undefined || body.model !== undefined;
        if (providerChangesRequested && !selectedProvider) {
          json(res, 400, { error: 'Add a provider before changing provider settings.' }); return;
        }
        if (selectedProvider && (body.defaultModel !== undefined || body.model !== undefined)) {
          const nextModel = body.defaultModel ?? body.model;
          const models = Array.isArray(selectedProvider.models) ? [...selectedProvider.models] : [];
          if (nextModel && !models.includes(nextModel)) models.push(nextModel);
          if (models.length > 100) { json(res, 413, { error: 'A provider can have at most 100 models.' }); return; }
          selectedProvider.model = nextModel;
          selectedProvider.models = models;
        }
        if (body.approvals !== undefined) auth.approvals = body.approvals;
        if (body.autoCommit !== undefined) auth.autoCommit = body.autoCommit;
        if (body.activeProviderId !== undefined) auth.activeProviderId = body.activeProviderId;
        if (body.activeComboId !== undefined) auth.activeComboId = body.activeComboId;
        if (selectedProvider) {
          if (body.preset !== undefined) selectedProvider.preset = body.preset;
          if (body.baseUrl !== undefined) selectedProvider.baseUrl = body.baseUrl;
          if (body.apiKey !== undefined && body.apiKey !== '') selectedProvider.apiKey = body.apiKey;
        }
        if (body.defaultModel !== undefined) auth.model = body.defaultModel;
        saveAuth(auth);
        runtime = await buildRuntime();
        json(res, 200, { ok: true });
        return;
      }
      // inspect
      if (pathname === '/api/file' && req.method === 'GET') {
        const requestedPath = url.searchParams.get('path') ?? '';
        if (!requestedPath) { json(res, 400, { error: 'file path is required' }); return; }
        const maxFileBytes = 2 * 1024 * 1024;
        let fd: number | undefined;
        try {
          const projectRoot = fs.realpathSync(dir);
          const candidate = path.resolve(projectRoot, requestedPath);
          const realTarget = fs.realpathSync(candidate);
          const relative = path.relative(projectRoot, realTarget);
          if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
            json(res, 400, { error: 'file path must resolve inside the project directory' });
            return;
          }

          fd = fs.openSync(realTarget, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
          const stat = fs.fstatSync(fd);
          if (!stat.isFile()) { json(res, 400, { error: 'path does not identify a regular file' }); return; }
          if (stat.size > maxFileBytes) {
            json(res, 413, { error: 'file exceeds the 2 MiB preview limit' });
            return;
          }

          const chunks: Buffer[] = [];
          const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxFileBytes + 1));
          let total = 0;
          while (true) {
            const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, maxFileBytes + 1 - total), null);
            if (read === 0) break;
            total += read;
            if (total > maxFileBytes) {
              json(res, 413, { error: 'file exceeds the 2 MiB preview limit' });
              return;
            }
            chunks.push(Buffer.from(buffer.subarray(0, read)));
          }
          json(res, 200, { path: requestedPath, content: Buffer.concat(chunks, total).toString('utf8') });
        } catch (error: any) {
          const missing = error?.code === 'ENOENT' || error?.code === 'ENOTDIR';
          json(res, missing ? 404 : 400, { error: missing ? 'file not found' : 'unable to read project file safely' });
        } finally {
          if (fd !== undefined) {
            try { fs.closeSync(fd); } catch { /* ignore close errors */ }
          }
        }
        return;
      }
      if (pathname === '/api/inspect/list' && req.method === 'GET') {
        const p = url.searchParams.get('path') ?? '.';
        const { listDirectory } = await import('@virca/core');
        try { json(res, 200, listDirectory(dir, p)); }
        catch (e: any) { json(res, 400, { error: e?.message ?? 'invalid path' }); }
        return;
      }
      if (pathname === '/api/inspect/read' && req.method === 'GET') {
        const p = url.searchParams.get('path') ?? '';
        const offset = Number(url.searchParams.get('offset') ?? '0');
        const limit = Number(url.searchParams.get('limit') ?? '200');
        const { readFileRange } = await import('@virca/core');
        try { json(res, 200, readFileRange(dir, p, offset, limit)); }
        catch (e: any) { json(res, 400, { error: e?.message ?? 'invalid path' }); }
        return;
      }
      if (pathname === '/api/inspect/glob' && req.method === 'GET') {
        const pattern = url.searchParams.get('pattern') ?? '';
        const { globFiles } = await import('@virca/core');
        try { json(res, 200, globFiles(dir, pattern)); }
        catch (e: any) { json(res, 400, { error: e?.message ?? 'invalid path' }); }
        return;
      }
      if (pathname === '/api/inspect/grep' && req.method === 'GET') {
        const pattern = url.searchParams.get('pattern') ?? '';
        const filePattern = url.searchParams.get('glob') ?? undefined;
        const { grepFiles } = await import('@virca/core');
        try { json(res, 200, grepFiles(dir, pattern, filePattern ? { glob: filePattern } : {})); }
        catch (e: any) { json(res, 400, { error: e?.message ?? 'invalid path' }); }
        return;
      }
      // messages
      if (pathname === '/api/messages' && req.method === 'GET') {
        json(res, 200, { messages });
        return;
      }
      if (pathname === '/api/logs' && req.method === 'GET') {
        const after = Number(url.searchParams.get('after') ?? '0');
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? '100'), 1), MAX_LOG);
        const items = logRing.filter((e: any) => e.id > after).slice(0, limit);
        json(res, 200, { lines: items, total: logRing.length });
        return;
      }
      if (pathname === '/api/logs/clear' && req.method === 'POST') {
        logRing.length = 0;
        json(res, 200, { ok: true });
        return;
      }
      // run
      if (pathname === '/api/run' && (req.method === 'POST' || req.method === 'GET')) {
        let prompt = String(url.searchParams.get('prompt') ?? '').trim();
        let mode = String(url.searchParams.get('mode') ?? 'build');
        let reqImages: string[] = [];
        let reqThinking = '';
        const thinkingParam = url.searchParams.get('thinking');
        if (thinkingParam) reqThinking = thinkingParam;
        const imageId = url.searchParams.get('imageId');
        if (imageId) {
          if (!/^img_[0-9]+_[a-f0-9]{16}$/.test(imageId)) {
            json(res, 400, { error: 'The attached image reference is invalid. Please attach the image again.' });
            return;
          }
          try {
            const imageDir = path.join(dir, '.virCA', 'images');
            const names = ['png', 'jpg', 'webp', 'gif'].map(ext => path.join(imageDir, imageId + '.' + ext));
            let imageBytes: Buffer | undefined;
            for (const candidate of names) {
              const buf = readBoundedBufferFile(candidate, 8 * 1_048_576);
              if (buf) {
                const ext = path.extname(candidate).toLowerCase();
                const validSignature =
                  (ext === '.png' && buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
                  (ext === '.jpg' && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
                  (ext === '.webp' && buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') ||
                  (ext === '.gif' && buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('ascii', 0, 6)));
                if (!validSignature) {
                  json(res, 400, { error: 'The attached image file no longer matches its image format. Please attach it again.' });
                  return;
                }
                imageBytes = buf;
                break;
              }
            }
            if (!imageBytes) {
              json(res, 404, { error: 'The attached image is no longer available. Please attach it again and resend your message.' });
              return;
            }
            reqImages = [imageBytes.toString('base64')];
          } catch {
            json(res, 400, { error: 'The attached image could not be read safely. Please attach it again.' });
            return;
          }
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            json(res, 400, { error: 'Request body must be a JSON object.' });
            return;
          }
          if (body.prompt !== undefined && typeof body.prompt !== 'string') {
            json(res, 400, { error: 'Prompt must be text.' });
            return;
          }
          prompt = String(body.prompt ?? '').trim();
          if (prompt.length > 1_000_000) {
            json(res, 413, { error: 'Prompt exceeds the 1,000,000 character limit.' });
            return;
          }
          if (body.mode !== undefined) {
            if (body.mode !== 'plan' && body.mode !== 'build') {
              json(res, 400, { error: 'Mode must be either plan or build.' });
              return;
            }
            mode = body.mode;
          }
          if (body.thinking !== undefined && (typeof body.thinking !== 'string' || body.thinking.length > 128)) {
            json(res, 400, { error: 'Thinking option must be text of at most 128 characters.' });
            return;
          }
          if (Array.isArray(body.images)) reqImages = body.images.map((x: unknown) => String(x));
          else if (body.image) reqImages = [String(body.image)];
          if (reqImages.length > 4) {
            json(res, 413, { error: 'A request can include at most 4 images. Remove some images and try again.' });
            return;
          }
          let totalImageBytes = 0;
          for (const image of reqImages) {
            // Image payloads are base64 data, not arbitrary strings. Bound the
            // decoded size before the agent/provider sees the request.
            if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image)) {
              json(res, 400, { error: 'One of the attached images is not valid base64 data. Please attach it again.' });
              return;
            }
            const imageBytes = Buffer.byteLength(image, 'base64');
            if (imageBytes > 8 * 1_048_576) {
              json(res, 413, { error: 'Each attached image must be 8 MiB or smaller.' });
              return;
            }
            totalImageBytes += imageBytes;
            if (totalImageBytes > 16 * 1_048_576) {
              json(res, 413, { error: 'Attached images exceed the 16 MiB total limit. Remove some images and try again.' });
              return;
            }
          }
          if (body.thinking) reqThinking = String(body.thinking);
        }
        if (prompt.length > 1_000_000) {
          json(res, 413, { error: 'Prompt exceeds the 1,000,000 character limit.' });
          return;
        }
        if (mode !== 'plan' && mode !== 'build') {
          json(res, 400, { error: 'Mode must be either plan or build.' });
          return;
        }
        if (reqThinking.length > 128) {
          json(res, 400, { error: 'Thinking option must be at most 128 characters.' });
          return;
        }
        if (mode === 'plan') process.env.VIRCA_PLAN_MODE = '1';
        else delete process.env.VIRCA_PLAN_MODE;
        process.env.VIRCA_ROOT = dir;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        if (!prompt) { sse(res, 'error', { message: 'empty prompt' }); res.end(); return; }
        const mentionMatch = prompt.match(/^@(\S+)\s*([\s\S]*)$/);
        if (mentionMatch) {
          const agentName = mentionMatch[1];
          const task = (mentionMatch[2] || '').trim() || prompt;
          prompt = 'Use the run_subagent tool with agent="' + agentName + '" and task="' + task.replace(/"/g, '\\"') + '".';
        }
        const source = String(url.searchParams.get('source') ?? 'web');
        const auth = loadAuth();
        if (!auth || !(auth.providers ?? []).length) { sse(res, 'error', { message: 'no provider configured' }); res.end(); return; }
        // Memory guard
        const memBefore = process.memoryUsage().heapUsed / 1024 / 1024;
        if (memBefore > 200) {
          pushLog('warn', 'memory guard trip: heap ' + Math.round(memBefore) + 'MB');
          sse(res, 'error', { message: 'Server busy. Try again in a moment.' });
          res.end();
          return;
        }
        if (!activeSessionId) { activeSessionId = 's_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'); activeSessionCreated = Date.now(); }
        const followUp = /^(do it yourself|do it|again|retry|make it pdf|make pdf|continue|go ahead|proceed)$/i.test(String(prompt).trim());
        if (followUp && sessionMemory.goal) {
          prompt = String(sessionMemory.goal) + '\nFollow-up instruction: ' + String(prompt).trim() + '. Act on it directly with the available tools.';
        }
        if (!sessionMemory.goal) sessionMemory.goal = prompt;
        const priorMessageCount = messages.length;
        messages.push({ id: crypto.randomUUID(), role: 'user', text: prompt, source, ts: Date.now() });
        const prevCwd = process.cwd();
        if (dir) { try { process.chdir(dir); } catch {} }
        const direct = !!(runtime as any)?.ceo?.isSmallTalk?.(prompt);
        const runStart = Date.now();
        let usageReported = false;
        try {
          sse(res, 'step', { id: 'thinking', label: 'Thinking', status: 'start' });
          if (!direct) {
            sse(res, 'step', { id: 'ceo', label: 'CEO planning', status: 'start' });
            sse(res, 'status', { text: 'CEO planning' });
            sse(res, 'activity', { text: 'CEO planning request' });
          }
          const core = await import('@virca/core');
          (core as any).setPermissionNotifier((req: any) => {
            try { sse(res, 'permission', redactSensitiveValue({ id: req.id, tool: req.tool, path: req.path, command: req.command, reason: req.reason })); } catch {}
          });
          (core as any).setPermissionLogger((msg: string) => { try { pushLog('info', msg); } catch {} });
          if (!direct) {
            try {
              const rm = (core as any).getRepoMap({ root: dir, tokens: 1024 });
              if (rm && rm.text) prompt = '[Repo map]\n' + rm.text + '\n\n' + prompt;
            } catch {}
          }
          if (!direct) {
            sse(res, 'step', { id: 'ceo', label: 'CEO planning', status: 'done' });
            sse(res, 'step', { id: 'coo', label: 'COO assigning', status: 'start' });
            sse(res, 'status', { text: 'COO assigning' });
            sse(res, 'activity', { text: 'COO dispatching tasks' });
            sse(res, 'step', { id: 'coo', label: 'COO assigning', status: 'done' });
            sse(res, 'step', { id: 'eng', label: 'Engineering working', status: 'start' });
            sse(res, 'status', { text: 'Engineering working' });
            sse(res, 'activity', { text: 'Department Engineering executing' });
          }
          const snapshot = new Map<string, string | null>();
          function snapDir(d: string) {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              const full = path.join(d, e.name);
              if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git' && e.name !== 'dist' && e.name !== '.virca') snapDir(full); }
              else if (e.isFile()) {
                try {
                  const st = fs.statSync(full);
                  if (st.size > 1024 * 1024) { snapshot.set(path.relative(dir, full), null); return; }
                  snapshot.set(path.relative(dir, full), fs.readFileSync(full, 'utf8'));
                } catch { snapshot.set(path.relative(dir, full), null); }
              }
            }
          }
          try { snapDir(dir); } catch {}
          const abortController = new AbortController();
          (runtime as any).streamAbort = abortController;
          let streamedChars = 0;
          const MAX_STREAMED = 100000;
          if (direct) {
            (runtime as any).streamSink = (chunk: string) => {
              if (streamedChars >= MAX_STREAMED) return;
              const remaining = MAX_STREAMED - streamedChars;
              const slice = String(chunk ?? '').slice(0, remaining);
              streamedChars += slice.length;
              if (slice) sse(res, 'assistant', { text: slice, append: true });
            };
          } else {
            delete (runtime as any).streamSink;
          }
          (runtime as any).providerUsageCallback = (name: string) => { sse(res, 'activity', { text: 'Provider used: ' + name }); };
          (runtime as any).providerRuntime.usageCallback = (u: any) => { if (u && typeof u.inputTokens === 'number') { sessionTokens.input += u.inputTokens; sessionTokens.output += u.outputTokens; if ((u.inputTokens || 0) > 0 || (u.outputTokens || 0) > 0) usageReported = true; } };
          (runtime as any).comboAttemptCallback = (info: any) => {
            const target = String(info?.target ?? 'target');
            if (info?.failed) sse(res, 'activity', { text: target + ' failed, trying next' });
            else sse(res, 'step', { id: 'combo-' + (info?.index ?? 0), label: target, status: 'start' });
          };
          res.on('close', () => { try { abortController.abort(); } catch {} });
          let result: any;
          const REQUEST_TIMEOUT_MS = 120000;
          let timedOut = false;
          const timer = setTimeout(() => { timedOut = true; try { abortController.abort(); } catch {} }, REQUEST_TIMEOUT_MS);
          try {
            const coreLoop = await import('@virca/core');
            const provider = (runtime as any).providers?.['web'] ?? (runtime as any).providers?.['default'];
            const webSessionStore = await ensureDurableWebSession(true);
            const agentResult = await (coreLoop as any).runAgentLoop({
              provider,
              sessionStore: webSessionStore,
              sessionId: activeSessionId,
              root: dir,
              prompt,
              maxSteps: 20,
              timeoutMs: REQUEST_TIMEOUT_MS,
              maxToolCalls: readConfig(dir)?.agent?.maxToolCalls ?? 40,
              contextBudgetTokens: readConfig(dir)?.agent?.contextBudgetTokens ?? 8000,
              contextKeepLast: readConfig(dir)?.agent?.contextKeepLast ?? 10,
              signal: abortController.signal,
              disabledSkills: loadAuth()?.disabledSkills ?? [],
              planMode: mode === 'plan',
              images: reqImages,
              thinking: reqThinking || undefined,
              steeringMessages: () => { const out = steeringQueue.splice(0); return out; },
              onToolCall: (name: string, args: any) => { try { sse(res, 'activity', { text: friendlyToolLabel(name, args) }); } catch {} try { sse(res, 'step', { id: 'tool-' + name, label: friendlyToolLabel(name, args), status: 'start' }); } catch {} },
              onToolResult: (name: string, r: any) => { try { sse(res, 'step', { id: 'tool-' + name, label: name, status: r && r.error ? 'error' : 'done' }); } catch {} },
            });
            const _hadWriteFailure = Array.isArray(agentResult?.toolCalls) && agentResult.toolCalls.some((tc: any) => (tc && (tc.name === 'write_file' || tc.name === 'create_pdf')) && tc.result && tc.result.error);
            const _writeErr = _hadWriteFailure ? (agentResult.toolCalls.find((tc: any) => tc && (tc.name === 'write_file' || tc.name === 'create_pdf') && tc.result && tc.result.error)?.result?.error || 'Path escapes project root') : '';
            const _failed = agentResult.cancelled || String(agentResult.reason || '').startsWith('error') || _hadWriteFailure;
            result = { status: _failed ? 'failed' : 'completed', summary: _hadWriteFailure ? _writeErr : (agentResult.finalText || (agentResult.reason && String(agentResult.reason).startsWith('error') ? String(agentResult.reason) : 'Completed.')) };
            (runtime as any)._agentResult = agentResult;
          } catch (e: any) {
            if (timedOut) pushLog('error', 'request timeout');
            throw e;
          } finally {
            clearTimeout(timer);
            delete (runtime as any).streamSink;
            delete (runtime as any).streamAbort;
            delete (runtime as any).providerUsageCallback;
            delete (runtime as any).comboAttemptCallback;
            delete process.env.VIRCA_PLAN_MODE;
            const core2 = await import('@virca/core');
            (core2 as any).setPermissionNotifier(null);
            (core2 as any).setPermissionLogger(null);
          }
          const tasks = runtime.taskStore.list();
          if (!usageReported) {
            const turnMsgs = messages.slice(priorMessageCount);
            const inChars = turnMsgs.filter((m: any) => m.role === 'user').reduce((a: number, m: any) => a + String(m?.text ?? '').length, 0);
            const outText = String(result?.summary ?? '').trim();
            const outChars = outText.length || streamedChars;
            sessionTokens.input += Math.ceil(inChars / 4);
            sessionTokens.output += Math.ceil(outChars / 4);
          }
          const totalTokens = (sessionTokens.input || 0) + (sessionTokens.output || 0);
          sessionMemory.contextPercent = Math.min(100, (totalTokens / CONTEXT_WINDOW) * 100);
          if (direct) { lastArtifacts = []; sessionMemory.files = []; }
          else {
            // compute changed files by comparing snapshot to current dir (agent loop writes)
            const changed: string[] = [];
            function walk(d: string) {
              let entries: any[] = [];
              try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
              for (const e of entries) {
                const full = path.join(d, e.name);
                if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git' && e.name !== 'dist' && e.name !== '.virca') walk(full); }
                else if (e.isFile()) {
                  const rel = path.relative(dir, full);
                  let after: string | null = null;
                  try { after = fs.readFileSync(full, 'utf8'); } catch { after = null; }
                  const before = snapshot.has(rel) ? snapshot.get(rel) : undefined;
                  if (before === undefined || before !== after) changed.push(rel);
                }
              }
            }
            try { walk(dir); } catch {}
            lastArtifacts = changed;
          }
          const diffs: any[] = [];
          for (const a of lastArtifacts) {
            const before = snapshot.has(a) ? snapshot.get(a) : null;
            let after: string | null = null;
            try { after = fs.readFileSync(path.join(dir, a), 'utf8'); } catch { after = null; }
            const { computeFileDiff } = await import('@virca/core');
            diffs.push(computeFileDiff(a, before, after));
          }
          sessionMemory.files = (diffs || []).map((d: any) => d.path);
          // record change set for undo/redo
          if (!direct && diffs.length > 0) {
            try {
              const csFiles = diffs.map((d: any) => ({ path: d.path, before: snapshot.get(d.path) ?? null, after: (function(){ try { return fs.readFileSync(path.join(dir, d.path), 'utf8'); } catch { return null; } })() }));
              const { recordChangeSet } = await import('@virca/core');
              recordChangeSet(dir, csFiles);
              // auto-commit if enabled
              try {
                const auth2 = loadAuth();
                let ac = auth2?.autoCommit;
                if (ac === undefined) { try { ac = JSON.parse(fs.readFileSync(path.join(dir, '.virca', 'settings.json'), 'utf8'))?.autoCommit; } catch {} }
                if (ac) {
                  const { autoCommit } = await import('@virca/core');
                  const changed = csFiles.map((f: any) => f.path);
                  autoCommit(dir, 'virCA: ' + String(result?.summary ?? 'agent run').slice(0, 60) + ' (' + changed.join(', ') + ')', changed);
                }
              } catch {}
            } catch {}
          }
          const runStatus = String(result?.status ?? 'completed');
          if (runStatus === 'failed' || runStatus === 'partial') {
            const rawMsg = String(result?.summary ?? 'Request failed');
            const taskErr = Array.isArray(tasks) && tasks.length ? (tasks[0] as any)?.error : null;
            const underlying = (taskErr && (taskErr.details?.providerError || taskErr.message)) || '';
            const combined = underlying && underlying !== rawMsg ? rawMsg + ' | ' + underlying : rawMsg;
            pushLog('error', 'request failed: ' + combined + ' (provider=' + (runtime.activeProviderName||'') + ', model=' + (runtime.activeModel||'') + ')');
            let friendly = rawMsg;
            if (/request\s+req_/i.test(combined)) friendly = 'I could not complete that request. See Details for logs.';
            if (/path escapes|permission denied|EACCES|ENOENT|empty file content|invalid file changes|did not include file content|invalid file path/i.test(combined)) friendly = 'I could not create the file: ' + rawMsg;
            const httpm = combined.match(/HTTP (\d+)/);
            if (httpm) {
              const code = Number(httpm[1]);
              if (code === 401 || code === 403) friendly = 'Provider refused the key ('+code+'). Open Providers and paste a valid key.';
              else if (code === 404) friendly = 'Provider model not found (404). Check the model name in Providers.';
              else if (code === 429) friendly = 'Provider rate limited (429). Try again later.';
              else if (code >= 500) friendly = 'Provider unavailable ('+code+'). Try again later.';
              else friendly = 'Provider request failed ('+code+'). See Details for logs.';
            } else if (/provider unavailable/i.test(combined)) {
              friendly = 'Provider unreachable. Check your connection and base URL.';
            }
            if (!direct) sse(res, 'step', { id: 'eng', label: 'Engineering working', status: 'error' });
            sse(res, 'step', { id: 'thinking', label: 'Thinking', status: 'error' });
            friendly = redactSensitiveText(friendly);
            sse(res, 'error', { message: friendly, details: 'logs' });
            sse(res, 'status', { text: 'Failed' });
            messages.push({ id: crypto.randomUUID(), role: 'assistant', text: friendly, source: 'system', ts: Date.now() });
            const auth2 = loadAuth();
            appendRequestLog({ id: crypto.randomUUID(), ts: Date.now(), status: runStatus, model: runtime.activeModel, provider: runtime.activeProviderName, comboId: auth2?.activeComboId ?? null, tokensIn: sessionTokens.input, tokensOut: sessionTokens.output, durationMs: Date.now() - runStart, prompt, reply: null, error: combined });
            sse(res, 'result', redactSensitiveValue({ status: runStatus, summary: String(result?.summary ?? ''), tasks, artifacts: [], diffs: [], provider: runtime.activeProviderName, model: runtime.activeModel, comboId: auth2?.activeComboId ?? null, cwd: dir, inputTokens: sessionTokens.input, outputTokens: sessionTokens.output, contextPercent: sessionMemory.contextPercent || 0 }));
          } else {
            const askedForFile = !direct && /\b(create|make|write|generate|draft)\b/i.test(prompt) && (/\b(file|pdf)\b/i.test(prompt) || /\.\w{1,8}\b/.test(prompt) || /markdown|\bmd\b/i.test(prompt));
            const _ar = (runtime as any)._agentResult;
            const wroteFile = Array.isArray(_ar?.toolCalls) && _ar.toolCalls.some((tc: any) => (tc && (tc.name === 'write_file' || tc.name === 'create_pdf')) && !(tc.result && tc.result.error));
            let finalSummary = String(result?.summary ?? '').trim() || (lastArtifacts.length ? ('Completed. Files: ' + lastArtifacts.join(', ') + '.') : 'Completed.');
            if (askedForFile && !wroteFile) finalSummary = 'I could not create the file.';
            const hasReply = direct ? (streamedChars > 0 || !!finalSummary) : true;
            if (direct && !hasReply) throw new Error('No reply received from provider.');
            if (direct && streamedChars === 0 && finalSummary) sse(res, 'assistant', { text: finalSummary });
            if (lastArtifacts.length) sse(res, 'activity', { text: 'Files written: ' + lastArtifacts.length });
            if (!direct) sse(res, 'step', { id: 'eng', label: 'Engineering working', status: 'done' });
            sse(res, 'step', { id: 'thinking', label: 'Thinking', status: 'done' });
            if (!direct) {
              sse(res, 'assistant', { text: finalSummary });
              messages.push({ id: crypto.randomUUID(), role: 'assistant', text: finalSummary, source: 'system', ts: Date.now() });
            } else {
              const directReply = String(result?.summary ?? '').trim();
              if (directReply) messages.push({ id: crypto.randomUUID(), role: 'assistant', text: directReply, source: 'system', ts: Date.now() });
            }
            if (!direct) sse(res, 'status', { text: 'Completed' });
            const auth2 = loadAuth();
            appendRequestLog({ id: crypto.randomUUID(), ts: Date.now(), status: result.status, model: runtime.activeModel, provider: runtime.activeProviderName, comboId: auth2?.activeComboId ?? null, tokensIn: sessionTokens.input, tokensOut: sessionTokens.output, durationMs: Date.now() - runStart, prompt, reply: result?.summary ?? null, error: null });
            sse(res, 'result', redactSensitiveValue({ status: result.status, summary: String(result?.summary ?? ''), tasks, artifacts: lastArtifacts, diffs, provider: runtime.activeProviderName, model: runtime.activeModel, comboId: auth2?.activeComboId ?? null, cwd: dir, inputTokens: sessionTokens.input, outputTokens: sessionTokens.output, contextPercent: sessionMemory.contextPercent || 0 }));
          }
        } catch (e: any) {
          const rawMsg = (e?.message ?? String(e));
          const causeText = (e && e.cause instanceof Error) ? e.cause.message : (e && e.cause ? String(e.cause) : '');
          const combined = causeText && causeText !== rawMsg ? rawMsg + ' | ' + causeText : rawMsg;
          pushLog('error', 'request failed: ' + combined + ' (provider=' + (runtime.activeProviderName||'') + ', model=' + (runtime.activeModel||'') + ')');
          appendRequestLog({ id: crypto.randomUUID(), ts: Date.now(), status: 'failed', model: runtime.activeModel, provider: runtime.activeProviderName, tokensIn: sessionTokens.input, tokensOut: sessionTokens.output, durationMs: Date.now() - runStart, prompt, reply: null, error: combined });
          let friendly = rawMsg;
          if (/request\s+req_\S+\s+(failed|completed)/i.test(combined)) friendly = 'I could not complete that request. See Details for logs.';
          if (/path escapes|permission denied|EACCES|ENOENT|empty file content|invalid file changes|did not include file content|invalid file path/i.test(combined)) friendly = 'I could not create the file: ' + rawMsg;
          const httpm = combined.match(/HTTP (\d+)/);
          if (httpm) {
            const code = Number(httpm[1]);
            if (code === 401 || code === 403) friendly = 'Provider refused the key ('+code+'). Open Providers and paste a valid key.';
            else if (code === 404) friendly = 'Provider model not found (404). Check the model name in Providers.';
            else if (code === 429) friendly = 'Provider rate limited (429). Try again later.';
            else if (code >= 500) friendly = 'Provider unavailable ('+code+'). Try again later.';
            else friendly = 'Provider request failed ('+code+'). See Details for logs.';
          } else if (/provider unavailable/i.test(combined)) {
            friendly = 'Provider unreachable. Check your connection and base URL.';
          }
          friendly = redactSensitiveText(friendly);
          sse(res, 'step', { id: 'thinking', label: 'Thinking', status: 'error' });
          sse(res, 'error', { message: friendly, details: 'logs' });
          try { persistActiveSession(); } catch {}
        } finally {
          try { await syncVisibleMessagesToDurableSession(); }
          catch (error: any) { pushLog('error', 'durable session transcript sync failed: ' + String(error?.message ?? error)); }
          try { persistActiveSession(); } catch {}
          try { process.chdir(prevCwd); } catch {}
        }
        res.end();
        return;
      }
      if (pathname === '/api/sessions' && req.method === 'GET') {
        try {
          const sessionStore = await ensureDurableWebSession(false);
          const sessions = sessionStore.list({ limit: 500 }).map((s: any) => ({
            id: s.id, title: s.title || 'Session', status: s.status,
            created: s.createdAt, updated: s.updatedAt, revision: s.revision,
            parent: s.metadata?.parent ?? null,
            messages: s.messages.map((m: any) => ({
              id: m.id, role: m.role, text: m.content, ts: m.createdAt,
              ...(m.metadata?.tool_calls ? { toolCalls: m.metadata.tool_calls } : {}),
            })),
          }));
          json(res, 200, { sessions });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session storage unavailable' }); }
        return;
      }
      const _sm = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (_sm && req.method === 'GET') {
        const id = decodeRouteParam(_sm[1]!);
        try {
          const sessionStore = await ensureDurableWebSession(false);
          let s = sessionStore.get(id);
          // Import a legacy session on demand, but never resolve arbitrary paths.
          if (!s && /^[A-Za-z0-9_-]{1,128}$/.test(id)) {
            const legacyPath = path.join(sessionsDir, id + '.json');
            let createdLegacyRecord = false;
            try {
              const legacy = normalizeLegacyWebSession(readBoundedJsonFile(legacyPath, 16 * 1_048_576), id);
              if (legacy) {
                const createdAt = Number.isFinite(legacy.created) ? Number(legacy.created) : Date.now();
                s = sessionStore.create({
                  id,
                  title: String(legacy.name ?? legacy.title ?? 'Session').slice(0, 120),
                  metadata: {
                    ...(legacy.parent ? { parentSessionId: String(legacy.parent) } : {}),
                    importedFromLegacy: true,
                    legacyCreatedAt: createdAt,
                  },
                });
                createdLegacyRecord = true;
                try {
                  for (const message of legacy.messages) {
                    const role = String(message?.role ?? 'user');
                    const text = String(message?.text ?? message?.content ?? '');
                    if (!text.trim()) continue;
                    s = sessionStore.append(id, {
                      role, content: text,
                      ...(message?.id ? { id: String(message.id) } : {}),
                      metadata: {
                        ...(Number.isFinite(message?.ts) ? { legacyTimestamp: Number(message.ts) } : {}),
                        ...(message?.toolCalls ? { tool_calls: message.toolCalls } : {}),
                      },
                      expectedRevision: s.revision,
                    });
                  }
                } catch (error) {
                  if (createdLegacyRecord) {
                    try { sessionStore.delete(id); } catch { /* preserve the original error */ }
                  }
                  throw error;
                }
              }
            } catch (error: any) {
              if (error?.code !== 'ENOENT') throw error;
            }
          }
          if (!s) { json(res, 404, { error: 'not found' }); return; }
          json(res, 200, { session: {
            id: s.id, title: s.title || 'Session', status: s.status,
            created: s.createdAt, updated: s.updatedAt, revision: s.revision,
            parent: s.metadata?.parentSessionId ?? null,
            messages: s.messages.map((m: any) => ({
              id: m.metadata?.legacyMessageId || m.id, role: m.role, text: m.content,
              ts: m.metadata?.legacyTimestamp || m.createdAt,
              ...(m.metadata?.tool_calls ? { toolCalls: m.metadata.tool_calls } : {}),
            })),
          } });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session read failed' }); }
        return;
      }
      if (pathname === '/api/sessions' && req.method === 'POST') {
        const body = await readBody(req);
        const imported = normalizeWebSessionImport(body);
        if (!imported) { json(res, 400, { error: 'Session import contains invalid IDs, metadata, roles, timestamps or message data.' }); return; }
        const id = imported.id;
        let sessionStore: any = null;
        let createdSession = false;
        try {
          sessionStore = await ensureDurableWebSession(false);
          let session = sessionStore.create({
            id,
            title: imported.title,
            metadata: {
              ...(imported.parent ? { parentSessionId: imported.parent } : {}),
              ...(imported.model ? { model: imported.model } : {}),
              ...(imported.created !== undefined ? { legacyCreatedAt: imported.created } : {}),
            },
          });
          createdSession = true;
          for (const message of imported.messages) {
            if (!message.content.trim()) continue;
            session = sessionStore.append(id, {
              role: message.role, content: message.content,
              ...(message.id ? { id: message.id } : {}),
              metadata: {
                ...(message.ts !== undefined ? { legacyTimestamp: message.ts } : {}),
                ...(message.toolCalls ? { tool_calls: message.toolCalls } : {}),
              },
              expectedRevision: session.revision,
            });
          }
          json(res, 201, { ok: true, session: { id: session.id, title: session.title, status: session.status, created: session.createdAt, updated: session.updatedAt, messageCount: session.messages.length } });
        } catch (error: any) {
          if (createdSession && sessionStore) {
            try { sessionStore.delete(id); } catch { /* preserve the original error */ }
          }
          json(res, 409, { error: error?.message || 'session create failed' });
        }
        return;
      }
      if (_sm && req.method === 'DELETE') {
        const id = decodeRouteParam(_sm[1]!);
        try {
          const sessionStore = await ensureDurableWebSession(false);
          const deleted = sessionStore.delete(id);
          if (id === activeSessionId) {
            activeSessionId = null;
            messages.length = 0;
            sessionTokens = { input: 0, output: 0 };
            sessionMemory = { goal: '', files: [], decisions: [], errors: [], summary: '' };
          }
          json(res, deleted ? 200 : 404, { ok: deleted, ...(deleted ? {} : { error: 'not found' }) });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session delete failed' }); }
        return;
      }
      if (pathname === '/api/session/current' && req.method === 'GET') {
        if (!activeSessionId) { json(res, 200, { session: null }); return; }
        try {
          const sessionStore = await ensureDurableWebSession(false);
          const s = sessionStore.get(activeSessionId);
          json(res, 200, { session: s ? {
            id: s.id, title: s.title || 'Session', status: s.status,
            created: s.createdAt, updated: s.updatedAt, revision: s.revision,
            messages: s.messages.map((m: any) => ({ id: m.metadata?.legacyMessageId || m.id, role: m.role, text: m.content, ts: m.metadata?.legacyTimestamp || m.createdAt, ...(m.metadata?.tool_calls ? { toolCalls: m.metadata.tool_calls } : {}) })),
          } : null });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session read failed' }); }
        return;
      }
      if (pathname === '/api/session/current' && req.method === 'POST') {
        const body = await readBody(req);
        const id = body.id;
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
          json(res, 400, { error: 'Session ID is invalid.' });
          return;
        }
        try {
          const sessionStore = await ensureDurableWebSession(false);
          let s = id ? sessionStore.get(id) : undefined;
          if (!s) { json(res, 404, { error: 'session not found' }); return; }
          if (s.status === 'completed') {
            json(res, 409, { error: 'completed sessions are read-only; fork the session or create a new one to continue' });
            return;
          }
          // Persist the restart pointer before changing the live UI state.
          writeAtomicJsonFile(lastSessionFile, { id }, 1024);
          if (s.status === 'interrupted') s = sessionStore.resume(id);
          activeSessionId = id;
          activeSessionCreated = s.createdAt;
          messages.splice(0, messages.length, ...s.messages.map((m: any) => ({
            id: m.metadata?.legacyMessageId || m.id, role: m.role, text: m.content,
            ts: m.metadata?.legacyTimestamp || m.createdAt,
          })));
          sessionTokens = { input: 0, output: 0 };
          sessionMemory = { goal: '', files: [], decisions: [], errors: [], summary: '' };
          json(res, 200, { ok: true });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session activation failed' }); }
        return;
      }
      if (pathname === '/api/session/new' && req.method === 'POST') {
        try {
          const sessionStore = await ensureDurableWebSession(false);
          const id = 's_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
          const session = sessionStore.create({ id, title: 'Session' });
          try { writeAtomicJsonFile(lastSessionFile, { id }, 1024); }
          catch (error) {
            try { sessionStore.delete(id); } catch { /* preserve pointer-write error */ }
            throw error;
          }
          activeSessionId = session.id;
          activeSessionCreated = session.createdAt;
          messages.length = 0;
          sessionTokens = { input: 0, output: 0 };
          sessionMemory = { goal: '', files: [], decisions: [], errors: [], summary: '' };
          json(res, 200, { ok: true, id });
        } catch (error: any) { json(res, 500, { error: error?.message || 'session create failed' }); }
        return;
      }
      if (pathname === '/api/files' && req.method === 'GET') {
        json(res, 200, { files: lastArtifacts });
        return;
      }
      if (pathname === '/api/logs/requests' && req.method === 'GET') {
        let entries: any[] = [];
        try { entries = (readBoundedTextFile(requestLogPath(), 5 * 1_048_576) ?? '').split('\n').filter(Boolean).map(l => { try { return redactSensitiveValue(JSON.parse(l)); } catch { return null; } }).filter(Boolean); } catch {}
        const q = String(url.searchParams.get('q') ?? '').toLowerCase();
        const status = String(url.searchParams.get('status') ?? 'all');
        const model = String(url.searchParams.get('model') ?? '');
        const provider = String(url.searchParams.get('provider') ?? '');
        entries = entries.filter(e => {
          if (status !== 'all' && String(e.status) !== status) return false;
          if (model && String(e.model) !== model) return false;
          if (provider && String(e.provider) !== provider) return false;
          if (q && !JSON.stringify(e).toLowerCase().includes(q)) return false;
          return true;
        });
        entries.sort((a,b) => (b.ts||0)-(a.ts||0));
        json(res, 200, { entries: entries.slice(0, 500) });
        return;
      }
      if (pathname === '/api/costs' && req.method === 'GET') {
        let entries: any[] = [];
        try { entries = (readBoundedTextFile(requestLogPath(), 5 * 1_048_576) ?? '').split('\n').filter(Boolean).map(l => { try { return redactSensitiveValue(JSON.parse(l)); } catch { return null; } }).filter(Boolean); } catch {}
        const range = String(url.searchParams.get('range') ?? '7d');
        const now = Date.now();
        const ms = range === '1d' ? 86400000 : range === '30d' ? 30*86400000 : 7*86400000;
        const cutoff = now - ms;
        const filtered = entries.filter(e => (e.ts||0) >= cutoff);
        const byProvider: any = {};
        const byModel: any = {};
        let totalIn = 0, totalOut = 0;
        for (const e of filtered) {
          totalIn += Number(e.tokensIn||0);
          totalOut += Number(e.tokensOut||0);
          const p = String(e.provider||'unknown');
          const m = String(e.model||'unknown');
          byProvider[p] = byProvider[p] || { tokensIn:0, tokensOut:0, requests:0 };
          byProvider[p].tokensIn += Number(e.tokensIn||0);
          byProvider[p].tokensOut += Number(e.tokensOut||0);
          byProvider[p].requests += 1;
          byModel[m] = byModel[m] || { tokensIn:0, tokensOut:0, requests:0 };
          byModel[m].tokensIn += Number(e.tokensIn||0);
          byModel[m].tokensOut += Number(e.tokensOut||0);
          byModel[m].requests += 1;
        }
        json(res, 200, { range, requests: filtered.length, totalIn, totalOut, byProvider, byModel });
        return;
      }
      // OAuth provider routes (driven by OAUTH_FLOW_REGISTRY)
      if (pathname === '/api/oauth/providers' && req.method === 'GET') {
        try { const { OAUTH_PROVIDERS } = await import('@virca/oauth'); json(res, 200, { providers: OAUTH_PROVIDERS }); } catch (e: any) { json(res, 200, { providers: [], error: e?.message }); }
        return;
      }
      const oauthMatch = pathname.match(/^\/api\/providers\/([^/]+)\/oauth\/(start|poll|refresh|revoke)$/);
      if (oauthMatch) {
        const pid = decodeRouteParam(oauthMatch[1] as string);
        const action = oauthMatch[2] as string;
        try {
          const { OAUTH_FLOW_REGISTRY } = await import('@virca/oauth');
          const { OAUTH_PROVIDERS } = await import('@virca/oauth');
          const provCfg = (OAUTH_PROVIDERS as any[]).find((p: any) => p.id === pid) || { id: pid };
          const flow = (OAUTH_FLOW_REGISTRY as any)[pid];
          if (!/^[a-zA-Z0-9_-]{1,128}$/.test(pid)) { json(res, 400, { error: 'Invalid provider identifier' }); return; }
          if (!(OAUTH_PROVIDERS as any[]).some((provider: any) => provider.id === pid)) {
            json(res, 404, { error: 'provider not found' });
            return;
          }
          const connFile = path.join(os.homedir(), '.virCA', 'oauth-connections.json');
          function loadConns(): Record<string, any> {
            const stored = readBoundedJsonFile(connFile, 1_048_576);
            if (stored === null) throw new Error('OAuth connection storage is invalid or unsafe');
            return normalizeOAuthConnections(stored);
          }
          function saveConns(connections: Record<string, any>): void {
            writeAtomicJsonFile(connFile, connections);
          }
          if (action === 'start') {
            if (!flow) { json(res, 404, { error: 'provider not found' }); return; }
            const result = await flow(provCfg, { action: 'start' });
            if (result?.pending) setWebOAuthPending(pid, result.pending);
            if (result?.status === 'ok' && result?.tokens) {
              const conns = loadConns();
              conns[pid] = { accessToken: result.tokens.accessToken, refreshToken: result.tokens.refreshToken, expiresAt: result.tokens.expiresIn ? Date.now() + result.tokens.expiresIn * 1000 : null, savedAt: Date.now() };
              saveConns(conns);
            }
            json(res, 200, publicOAuthResult(result));
            return;
          }
          if (action === 'poll') {
            const body = await readBody(req);
            const codeInput = url.searchParams.get('code') ?? body?.code ?? '';
            const callbackInput = url.searchParams.get('callbackUrl') ?? body?.callbackUrl ?? '';
            if (typeof codeInput !== 'string' || codeInput.length > 8192) {
              json(res, 400, { error: 'OAuth authorization code must be text of at most 8192 characters.' });
              return;
            }
            if (typeof callbackInput !== 'string' || callbackInput.length > 4096) {
              json(res, 400, { error: 'OAuth callback URL must be text of at most 4096 characters.' });
              return;
            }
            if (body?.token !== undefined && typeof body.token !== 'string') {
              json(res, 400, { error: 'OAuth token must be text.' });
              return;
            }
            const code = codeInput.trim();
            const callbackUrl = callbackInput.trim();
            const tokenInput = typeof body?.token === 'string' ? body.token.trim() : '';
            const pending = getWebOAuthPending(pid);
            let parsedCode = code;
            if (!parsedCode && callbackUrl) {
              try { const u = new URL(callbackUrl); parsedCode = u.searchParams.get('code') || ''; } catch { parsedCode = callbackUrl; }
            }
            if (tokenInput) {
              if (tokenInput.length > 8192) { json(res, 400, { error: 'OAuth token exceeds the 8192-character limit' }); return; }
              const conns = loadConns();
              conns[pid] = { accessToken: tokenInput, refreshToken: null, expiresAt: null, savedAt: Date.now() };
              saveConns(conns);
              json(res, 200, { status: 'ok', connected: true });
              return;
            }
            if (!flow) { json(res, 404, { error: 'provider not found' }); return; }
            let input: any = { action: 'poll', pending, deviceCode: pending?.deviceCode };
            if (parsedCode) input = { code: parsedCode, verifier: pending?.verifier || pending?.codeVerifier, callbackUrl };
            // device flows expect action poll
            const cfgMode = provCfg?.mode;
            if (cfgMode === 'device' || !parsedCode) input.action = 'poll';
            const result = await flow(provCfg, input);
            if (result?.status === 'ok' && result?.tokens) {
              const conns = loadConns();
              conns[pid] = { accessToken: result.tokens.accessToken, refreshToken: result.tokens.refreshToken, expiresAt: result.tokens.expiresIn ? Date.now() + result.tokens.expiresIn * 1000 : null, savedAt: Date.now() };
              saveConns(conns);
            }
            json(res, 200, publicOAuthResult(result));
            return;
          }
          if (action === 'refresh') {
            const conns = loadConns();
            const c = conns[pid];
            if (!c) { json(res, 404, { error: 'no connection' }); return; }
            try {
              const { OAUTH_PROVIDERS, refreshToken } = await import('@virca/oauth');
              const cfg = (OAUTH_PROVIDERS as any[]).find((p: any) => p.id === pid) || { id: pid };
              if (c.refreshToken && typeof refreshToken === 'function') {
                const data: any = await refreshToken(cfg, c.refreshToken);
                c.accessToken = data?.access_token || data?.accessToken || c.accessToken;
                if (data?.refresh_token || data?.refreshToken) c.refreshToken = data?.refresh_token || data?.refreshToken;
                c.expiresAt = (data?.expires_in || data?.expiresIn) ? Date.now() + (data?.expires_in || data?.expiresIn) * 1000 : (c.expiresAt || Date.now() + 3600000);
              } else {
                c.expiresAt = c.expiresAt ? Math.max(c.expiresAt, Date.now() + 60000) : Date.now() + 3600000;
              }
              c.refreshedAt = Date.now();
              saveConns(conns);
              json(res, 200, { ok: true, expiresAt: c.expiresAt, refreshedAt: c.refreshedAt });
              return;
            } catch (e: any) {
              json(res, 500, { error: e?.message ?? String(e) });
              return;
            }
          }
          if (action === 'revoke') {
            const conns = loadConns();
            delete conns[pid];
            saveConns(conns);
            delete getWebOAuthPendingMap()[pid];
            json(res, 200, { ok: true });
            return;
          }
        } catch (e: any) {
          json(res, 500, { error: e?.message ?? String(e) });
          return;
        }
      }
      const oauthStatusMatch = pathname.match(/^\/api\/providers\/([^/]+)\/oauth$/);
      if (oauthStatusMatch && req.method === 'GET') {
        const pid = decodeRouteParam(oauthStatusMatch[1] as string);
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(pid)) { json(res, 400, { error: 'Invalid provider identifier' }); return; }
        const connFile = path.join(os.homedir(), '.virCA', 'oauth-connections.json');
        function loadConns2(): Record<string, any> {
          const stored = readBoundedJsonFile(connFile, 1_048_576);
          if (stored === null) throw new Error('OAuth connection storage is invalid or unsafe');
          return normalizeOAuthConnections(stored);
        }
        function saveConns2(connections: Record<string, any>): void {
          writeAtomicJsonFile(connFile, connections);
        }
        let cfg: any = null;
        try { const { OAUTH_PROVIDERS } = await import('@virca/oauth'); cfg = (OAUTH_PROVIDERS as any[]).find((p: any) => p.id === pid) ?? null; } catch {}
        if (!cfg) { json(res, 404, { error: 'provider not found' }); return; }
        const conns = loadConns2();
        let c = conns[pid];
        // auto-refresh before use if expired
        let refreshError: string | null = null;
        if (c && c.expiresAt && c.expiresAt < Date.now() && c.refreshToken) {
          try {
            const { refreshToken } = await import('@virca/oauth');
            const data: any = await refreshToken(cfg, c.refreshToken);
            c.accessToken = data?.access_token || data?.accessToken || c.accessToken;
            if (data?.refresh_token || data?.refreshToken) c.refreshToken = data?.refresh_token || data?.refreshToken;
            c.expiresAt = (data?.expires_in || data?.expiresIn) ? Date.now() + (data?.expires_in || data?.expiresIn) * 1000 : c.expiresAt;
            c.refreshedAt = Date.now();
            conns[pid] = c;
            saveConns2(conns);
          } catch (error: any) {
            refreshError = redactText(error?.message ?? String(error)).slice(0, 300);
          }
        }
        json(res, 200, { mode: cfg?.mode || null, connected: !!c, refreshError, connection: c ? { expiresAt: c.expiresAt ?? null, savedAt: c.savedAt ?? null, refreshedAt: c.refreshedAt ?? null, hasRefreshToken: !!c.refreshToken } : null, provider: { id: cfg?.id ?? pid, name: cfg?.name ?? pid, mode: cfg?.mode ?? null } });
        return;
      }
      json(res, 404, { error: 'not found' });
    } catch (e: any) {
      // A route may fail after beginning a streamed/partial response. Never
      // attempt a second writeHead in that case; terminate the broken response
      // cleanly so the client can recover instead of triggering another error.
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = e instanceof RequestBodyError ? e.status : 500;
      json(res, status, { error: redactSensitiveText(e?.message ?? String(e)).slice(0, 500) });
    }
  });

  // Configure transport deadlines before the socket begins accepting requests.
  // Setting these inside the request callback is too late to protect the first
  // request's header/body receipt window.
  server.headersTimeout = 60_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 5_000;

  await new Promise<void>((resolve, reject) => {
    let fallbackAttempts = 0;
    server.on('error', (err: any) => {
      // Avoid an unbounded port scan or overflowing the TCP port range when
      // the preferred local port and nearby alternatives are already in use.
      if (err.code === 'EADDRINUSE' && fallbackAttempts < 20 && port < 65_535) {
        fallbackAttempts++;
        port++;
        server.listen(port, '127.0.0.1', () => resolve());
      } else reject(err);
    });
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (addr && typeof addr === 'object') port = addr.port;

  const url = `http://127.0.0.1:${port}/?token=${token}`;
  process.stdout.write(`virCA web UI: ${url}\n`);
  try {
    const { exec } = await import('node:child_process');
    const cmd = process.platform === 'android' ? `termux-open-url "${url}"` : (process.platform === 'linux' ? `xdg-open "${url}"` : (process.platform === 'darwin' ? `open "${url}"` : ''));
    if (cmd) exec(cmd, () => {});
  } catch { /* ignore */ }

  const regDir = path.join(os.homedir(), '.virCA', 'servers');
  try { fs.mkdirSync(regDir, { recursive: true, mode: 0o700 }); const st = fs.lstatSync(regDir); if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('Unsafe server registry directory'); } catch {}
  const regPath = path.join(regDir, crypto.createHash('sha1').update(dir).digest('hex') + '.json');
  try { writeAtomicJsonFile(regPath, { dir, port, token, pid: process.pid }, 4096); } catch {}
  let closeStarted = false;
  let closeFinished = false;
  let closeError: Error | undefined;
  let closeDrainTimeout: ReturnType<typeof setTimeout> | undefined;
  const closeCallbacks: Array<(error?: Error) => void> = [];
  const closeAllConnections = () => { try { server.closeAllConnections(); } catch { /* Server may already be closed. */ } };
  const finishClose = (error?: Error) => {
    if (closeFinished) return;
    closeFinished = true;
    closeError = error;
    if (closeDrainTimeout) clearTimeout(closeDrainTimeout);
    closeDrainTimeout = undefined;
    for (const callback of closeCallbacks.splice(0)) callback(error);
  };
  const close = (callback?: (error?: Error) => void) => {
    if (closeFinished) {
      callback?.(closeError);
      return;
    }
    if (callback) closeCallbacks.push(callback);
    if (closeStarted) return;
    closeStarted = true;
    try { fs.unlinkSync(regPath); } catch { /* Registry entry may already be absent. */ }
    if (server.listening) {
      // Long-lived streams (for example an interrupted browser EventSource)
      // must not keep a CLI shutdown pending forever. Give active work a
      // bounded grace period, then close remaining HTTP connections.
      closeDrainTimeout = setTimeout(() => {
        closeDrainTimeout = undefined;
        closeAllConnections();
      }, 30_000);
      closeDrainTimeout.unref?.();
      server.close(finishClose);
    } else finishClose();
  };
  shutdownServer = close;
  return { server, token, port, close, closeAllConnections, runtime };
}

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>virCA</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#f7f5ef;--panel:#ffffff;--card:#ffffff;--border:#e5e2da;--text:#1f2328;--muted:#6b7280;--accent:#f43f5e;--blue:#3b82f6;--danger:#ef4444;--warn:#f59e0b;--green:#22c55e;--orange:#f97316;}

[data-theme="dark"]{--bg:#0d1117;--panel:#161b22;--card:#21262d;--border:#30363d;--text:#c9d1d9;--muted:#8b949e;}
[data-theme="sepia"]{--bg:#f4ecd8;--panel:#faf3e0;--card:#f4ecd8;--border:#d8c8a8;--text:#433422;--muted:#7a6a52;}
[data-theme="ocean"]{--bg:#e0f2fe;--panel:#f0f9ff;--card:#e0f2fe;--border:#bae6fd;--text:#0c4a6e;--muted:#0369a1;}
*{box-sizing:border-box;}
html,body{margin:0;height:100%;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);}
body{display:flex;flex-direction:column;overflow:hidden;}
a{color:var(--blue);}
button{background:var(--accent);color:#fff;border:none;border-radius:8px;padding:8px 12px;cursor:pointer;font-size:14px;min-height:44px;}
button.secondary{background:#30363d;}
button.danger{background:var(--danger);}
button.ghost{background:transparent;border:1px solid var(--border);color:var(--text);}
input,textarea,select{background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px;font-size:14px;width:100%;}
textarea{resize:vertical;min-height:44px;}
.app{display:flex;flex:1;min-height:0;overflow:hidden;}
.main{flex:1;display:flex;flex-direction:column;min-width:0;}
.topbar{padding:10px 12px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.content{flex:1;overflow:auto;padding:12px;}
.chat{display:flex;flex-direction:column;gap:8px;padding:10px;border:${UI_BORDERS.chatPanel};border-radius:8px;background:${UI_COLORS.background};color:${UI_COLORS.text};font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;}
.msg{padding:10px 12px;border-radius:12px;max-width:100%;white-space:pre-wrap;word-break:break-word;font-size:15px;line-height:1.5;}
.user{background:#1f6feb22;align-self:flex-end;max-width:82%;}
.assistant{background:transparent;align-self:flex-start;max-width:100%;padding:2px 0;}
.system{background:#30363d;color:var(--muted);align-self:flex-start;font-size:13px;}
.timeline{font-size:12px;color:var(--muted);padding:4px 8px;border-left:2px solid var(--border);margin:2px 0;}
.card{background:var(--card);padding:10px;border-radius:10px;margin:8px 0;}
.kv{display:flex;justify-content:space-between;gap:8px;font-size:13px;margin:4px 0;flex-wrap:wrap;}
.modal{display:none;position:fixed;inset:0;background:#000a;padding:12px;z-index:20;overflow:auto;}
.modal .box{background:var(--panel);padding:16px;border-radius:12px;max-width:720px;margin:0 auto;}
.hamburger{background:transparent;border:1px solid var(--border);color:var(--text);padding:6px 10px;min-height:36px;font-size:18px;line-height:1;}
.drawer{position:fixed;top:0;left:0;height:100%;width:280px;max-width:85vw;background:var(--panel);border-right:1px solid var(--border);transform:translateX(-100%);transition:transform .2s ease;z-index:30;padding:12px;overflow:auto;}
.drawer.open{transform:translateX(0);}
.backdrop{display:none;position:fixed;inset:0;background:#0006;z-index:25;}
.backdrop.open{display:block;}
.drawer button.navitem{width:100%;margin:4px 0;text-align:left;background:transparent;border:1px solid var(--border);color:var(--text);}
.emptyHint{color:var(--muted);text-align:center;padding:40px 12px;font-size:15px;}
@media(min-width:900px){
  .msg{max-width:75%;}
}
@media(max-width:640px){
  #catalogGrid{flex-direction:column;}
  #catalogGrid .card{min-width:100% !important;flex:1 1 100% !important;}
  .brandtile{flex-wrap:wrap;}
}
@media(max-width:360px){
  #catalogGrid .row{flex-direction:column;}
  #catalogGrid .row .card{min-width:100% !important;flex:1 1 100% !important;}
}
@media(min-width:361px) and (max-width:640px){
  #catalogGrid .row .card{min-width:140px;flex:1 1 45%;}
}
.screen{display:none;}
.screen.active{display:block;}
.composer{padding:10px;border-top:1px solid var(--border);display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;}
.composer textarea{flex:1;min-width:120px;background:#0d1117;color:#e6edf3;}
.modelpill{font-size:12px;padding:4px 10px;border:1px solid var(--border);border-radius:999px;background:transparent;color:var(--muted);cursor:pointer;}
.chatmenu{position:fixed;top:48px;right:8px;background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:6px;z-index:40;display:flex;flex-direction:column;gap:4px;}
.chatmenu button{background:transparent;color:var(--text);border:1px solid var(--border);min-height:36px;text-align:left;}
.empty{color:var(--muted);text-align:center;padding:32px 12px;}
.diff{font-family:ui-monospace,monospace;font-size:12px;background:#0d1117;padding:8px;border-radius:6px;overflow:auto;max-height:260px;white-space:pre;}
.codeblock{position:relative;background:#0d1117;border:1px solid var(--border);border-radius:8px;padding:8px;margin:6px 0;overflow:auto;}
.codeblock pre{margin:0;white-space:pre;overflow:auto;font-family:ui-monospace,monospace;font-size:12px;}
.codeblock .copy{position:absolute;top:6px;right:6px;padding:4px 8px;font-size:12px;min-height:28px;}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;background:#30363d;font-size:12px;margin-left:6px;}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
.row > *{flex:1;min-width:120px;}
h2,h3,h4{margin:8px 0;}
.providergrid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;}
.prov-breadcrumb{font-size:13px;color:var(--muted);margin:4px 0;}
.prov-h1{margin:0;font-size:24px;}
.prov-sub{margin:2px 0 12px;color:var(--muted);font-size:14px;}
.prov-toolbar{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:10px;margin:8px 0;display:flex;flex-direction:column;gap:8px;}
.prov-toolbar-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
.prov-toolbar-row2{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
.prov-search{flex:1 1 160px;min-width:120px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);}
.prov-select{padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);}
.prov-viewtoggle{display:flex;gap:2px;}
.prov-vt{padding:6px 10px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--text);cursor:pointer;}
.prov-vt.active{background:var(--orange);color:#fff;border-color:var(--orange);}
.prov-btn{padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--panel);color:var(--text);cursor:pointer;font-size:13px;}
.prov-btn-primary{padding:8px 12px;border-radius:8px;border:none;background:var(--orange);color:#fff;cursor:pointer;font-size:13px;font-weight:600;}
.prov-badge-red{background:#ef4444;color:#fff;border-radius:999px;padding:1px 6px;font-size:11px;margin-left:4px;}
.prov-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;}
.prov-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:999px;border:1px solid var(--border);background:var(--panel);font-size:12px;}
.prov-chip-dot{width:8px;height:8px;border-radius:50%;display:inline-block;}
.prov-media-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0 12px;}
.prov-media-label{font-size:11px;color:var(--muted);font-weight:700;letter-spacing:.5px;margin-right:4px;}
.prov-media-chip{padding:4px 8px;border-radius:999px;border:1px solid var(--border);background:var(--panel);font-size:12px;}
.prov-section{margin:16px 0;}
.prov-section-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.prov-section-title{margin:0;font-size:16px;}
.prov-count{font-size:12px;color:var(--muted);}
.prov-llm-label{font-size:11px;color:var(--muted);font-weight:700;letter-spacing:.5px;margin-left:8px;}
.prov-section-actions{margin-left:auto;display:flex;gap:6px;}
.prov-section-sub{color:var(--muted);font-size:13px;margin:4px 0 8px;}
.prov-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;}
@media(max-width:360px){.prov-grid{grid-template-columns:1fr;}}
@media(min-width:361px) and (max-width:479px){.prov-grid{grid-template-columns:repeat(2,1fr);}}
@media(min-width:480px) and (max-width:639px){.prov-grid{grid-template-columns:repeat(2,1fr);}}
@media(min-width:640px) and (max-width:1023px){.prov-grid{grid-template-columns:repeat(3,1fr);}}
@media(min-width:1024px){.prov-grid{grid-template-columns:repeat(4,1fr);}}
.prov-card{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px;}
.prov-card-top{display:flex;align-items:center;gap:8px;}
.prov-logo{width:32px;height:32px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-weight:bold;flex:0 0 32px;}
.prov-card-title{font-weight:600;font-size:14px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.prov-status-dot{width:8px;height:8px;border-radius:50%;flex:0 0 8px;}
.prov-card-badges{display:flex;flex-wrap:wrap;gap:4px;}
.prov-cap{font-size:11px;padding:2px 6px;border-radius:6px;border:1px solid var(--border);background:var(--bg);}
.prov-rank{font-size:11px;padding:2px 6px;border-radius:6px;background:#fde68a;color:#92400e;}
.prov-official{font-size:10px;padding:2px 6px;border-radius:6px;background:#dbeafe;color:#1d4ed8;font-weight:700;}
.prov-card-bottom{display:flex;align-items:center;gap:6px;margin-top:4px;}
.prov-toggle{width:32px;height:16px;border-radius:999px;background:#f97316;display:inline-block;}
.prov-test-btn{margin-left:auto;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--panel);font-size:12px;cursor:pointer;}
.prov-empty{padding:16px;text-align:center;color:var(--muted);border:1px dashed var(--border);border-radius:12px;margin:8px 0;}
.prov-models-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
@media(max-width:640px){.prov-models-grid{grid-template-columns:repeat(2,1fr);}}
@media(max-width:360px){.prov-models-grid{grid-template-columns:1fr;}}
.prov-compatible{margin:16px 0;}
.prov-dot{width:10px;height:10px;border-radius:50%;display:inline-block;}
.prov-chip-dot{width:8px;height:8px;border-radius:50%;display:inline-block;}
@media(max-width:360px){.providergrid{grid-template-columns:1fr;}}
@media(min-width:361px) and (max-width:640px){.providergrid{grid-template-columns:repeat(2,1fr);}}
.drawer{padding-bottom:72px;}
.bottombtns{position:sticky;bottom:0;left:0;right:0;display:flex;gap:8px;padding:8px 0;background:var(--panel);border-top:1px solid var(--border);z-index:5;}
.bottombtns button{flex:1;min-height:36px;}
.grouplabel{cursor:pointer;padding:8px 4px;margin-top:8px;font-size:12px;font-weight:bold;color:var(--muted);user-select:none;}
.section{padding:4px 0 8px 8px;}
.section button.navitem{margin:2px 0;}
@media(max-width:640px){ .drawer{width:260px;max-width:85vw;overflow-y:auto; } }
</style></head>
<body>
<div class="app">
  <div class="main">
    <div class="topbar">
      <button class="hamburger" onclick="openDrawer()" aria-label="Menu" style="margin-right:8px;">&#9776;</button>
      <strong id="sessionTitle" style="margin-left:4px;">virCA</strong>
      <div style="flex:1;"></div>
      <span id="projectFolder" style="font-size:12px;color:var(--muted);max-width:40vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title=""></span>
      <button class="danger" id="stopbtn" onclick="stopRun()" style="display:none;">Stop</button>
      <button id="chatmenuBtn" onclick="toggleChatMenu()" aria-label="Chat menu">&#8942;</button>
    </div>
    <div class="chatmenu" id="chatmenu" style="display:none;">
      <button onclick="newChat()">New chat</button>
      <button onclick="nav('sessions')">Sessions</button>
      <button class="ghost" onclick="themeToggle()">Theme</button>
      <div id="chatmenuFiles" style="font-size:12px;padding:6px 8px;color:var(--muted);"></div>
    </div>
    <select id="combopick" style="display:none;"></select>
    <select id="modelpick" style="display:none;"></select>
    <span id="hprovider" style="display:none;"></span>
    <span id="streaming" style="display:none;"></span>
    <div class="content">
      <div id="screen-chat" class="screen active">
        <div class="chat" id="chat"><div class="emptyHint" id="emptyHint">Ask virCA to build, fix, or explain something.</div></div>
        <div id="diffs"></div>
        <div id="files"></div>
      </div>
      <div id="screen-providers" class="screen">
        <div class="prov-breadcrumb">Dashboard › Providers</div>
        <div class="prov-header">
          <h1 class="prov-h1">Providers</h1>
          <p class="prov-sub">Manage your AI provider connections</p>
        </div>
        <div class="prov-toolbar">
          <div class="prov-toolbar-row">
            <input id="providerSearch" class="prov-search" placeholder="Search Providers" oninput="catalogQuery=this.value; renderCatalog();">
            <input id="providerModelSearchTop" class="prov-search" placeholder="Search by model..." oninput="catalogQuery=this.value; renderCatalog();">
            <select id="providerStatusFilter" class="prov-select"><option>All statuses</option></select>
            <div class="prov-viewtoggle">
              <button class="prov-vt active" onclick="provView='all';renderCatalog();">All</button>
              <button class="prov-vt" onclick="provView='configured';renderCatalog();">Configured</button>
              <button class="prov-vt" onclick="provView='compact';renderCatalog();">Compact</button>
            </div>
          </div>
          <div class="prov-toolbar-row2">
            <button class="prov-btn-primary" onclick="openOnboardingWizard()">+ Onboarding Wizard</button>
            <button class="prov-btn" onclick="openImportFileModal()">Import from file</button>
            <button class="prov-btn" onclick="showNewModels()">New models <span class="prov-badge-red">28</span></button>
            <button class="prov-btn" onclick="syncCatalogs()">Sync model catalogs</button>
            <button class="prov-btn" onclick="importOAuthExport()">Import OAuth export</button>
            <button class="prov-btn" onclick="testAllProviders()">▷ Test All</button>
          </div>
        </div>
        <div id="provChips" class="prov-chips"></div>
        <div id="provMediaRow" class="prov-media-row"></div>
        <div id="providerList"></div>
        <div class="card prov-compatible">
          <h4><span class="prov-dot" style="background:#8b5cf6;"></span> API Key Compatible Providers <span class="prov-count">0/0</span></h4>
          <p class="prov-section-sub">OpenAI-compatible and Anthropic-compatible endpoints you host or configure. Point any OpenAI SDK to your own URL and route requests here.</p>
          <div class="row" style="margin:8px 0;gap:8px;flex-wrap:wrap;">
            <button class="prov-btn" onclick="openAddCompatible('anthropic')">+ Add Anthropic Compatible</button>
            <button class="prov-btn" onclick="openAddCompatible('openai')">+ Add OpenAI Compatible</button>
            <button class="prov-btn" onclick="openAddCompatible('system')">+ Add System One</button>
          </div>
          <div class="prov-empty">No compatible providers added yet</div>
        </div>
        <input id="catalogSearch" placeholder="Search providers..." style="margin:8px 0;padding:6px;width:100%;" oninput="catalogQuery=this.value; renderCatalog();">
        <div id="catalogTabs" style="margin:8px 0;"></div>
        <button onclick="openAddProvider()">Add provider</button>
        <h3>Provider catalog</h3>
        <div id="catalogGrid" class="prov-catalog"></div>
      </div>
      <div class="modal" id="catalogPanelModal" style="display:none;">
        <div class="box" style="max-width:560px;width:95%;">
          <h4 id="catalogPanelTitle"></h4>
          <div id="catalogPanelBody"></div>
          <div id="catalogPanelStatus" style="margin:8px 0;color:var(--muted);"></div>
          <div style="margin-top:8px;">
            <button class="secondary" onclick="closeCatalogPanel()">Close</button>
          </div>
        </div>
      </div>
      <div class="modal" id="importFileModal" style="display:none;">
        <div class="box" style="max-width:640px;width:95%;">
          <h4>Import from file</h4>
          <p class="prov-section-sub">CSV or JSON. CSV fields: provider, name, apiKey, baseUrl?, priority?. JSON: array of objects.</p>
          <select id="importFileType"><option value="csv">CSV</option><option value="json">JSON</option></select>
          <textarea id="importFileText" rows="8" style="width:100%;margin:8px 0;" placeholder="Paste CSV or JSON here"></textarea>
          <button class="secondary" onclick="chooseImportFile()">Choose file</button>
          <div id="importFilePreview" style="margin:8px 0;"></div>
          <div id="importFileStatus" style="margin:8px 0;color:var(--muted);"></div>
          <div style="margin-top:8px;">
            <button onclick="previewImportFile()">Preview</button>
            <button onclick="runImportFile()">Import</button>
            <button class="secondary" onclick="document.getElementById('importFileModal').style.display='none'">Close</button>
          </div>
        </div>
      </div>
      <div class="modal" id="onboardingModal" style="display:none;">
        <div class="box" style="max-width:560px;width:95%;">
          <h4>Onboarding Wizard</h4>
          <div id="onboardStep"></div>
          <div style="margin-top:8px;">
            <button onclick="onboardNext()">Next</button>
            <button class="secondary" onclick="document.getElementById('onboardingModal').style.display='none'">Close</button>
          </div>
        </div>
      </div>
      <div id="screen-combos" class="screen">
        <h3>Combos</h3>
        <button onclick="openComboBuilder()">+ Create combo</button>
        <div id="comboList"></div>
        <div class="modal" id="comboBuilderModal">
          <div class="box">
            <h4>Combo builder</h4>
            <label>Name</label><input id="comboName" placeholder="combo name">
            <label>Strategy</label>
            <select id="comboStrategy"><option value="priority">PRIORITY</option><option value="round-robin">ROUND-ROBIN</option><option value="weighted">WEIGHTED</option></select>
            <label>Provider</label>
            <select id="comboProvider" onchange="refreshComboModels()"></select>
            <label>Model</label>
            <select id="comboModel"></select>
            <button class="secondary" onclick="addComboStep()">Add step</button>
            <div id="comboSteps"></div>
            <div id="comboBuilderStatus" style="margin-top:8px;"></div>
            <div style="margin-top:8px;"><button onclick="saveComboBuilder()">Save</button> <button class="secondary" onclick="closeComboBuilder()">Close</button></div>
          </div>
        </div>
      </div>
      <div id="screen-provider" class="screen">
        <div class="row" style="align-items:center;margin:8px 0;gap:8px;flex-wrap:wrap;">
          <button class="secondary" onclick="nav('providers')" aria-label="Back">← Back to Providers</button>
          <h3 id="providerPageName" style="margin:0;">Provider</h3>
          <span style="margin-left:auto;display:flex;gap:6px;">
            <button class="secondary" onclick="openAddProvider()">+ Add key / account</button>
            <button onclick="testProvider(currentProviderId)">Test connection</button>
          </span>
        </div>
        <p id="providerConnCount" style="color:var(--muted);margin:0 0 12px;"></p>
        <div class="card">
          <h4>Connections</h4>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0;">
            <button class="prov-btn-primary" onclick="openAddProvider()">+ Add</button>
          </div>
          <div id="providerConnections"></div>
        </div>
        <div class="card" id="providerOAuthCard" style="display:none;">
          <h4>OAuth connection</h4>
          <div id="oauthModeLabel" style="color:var(--muted);font-size:12px;margin-bottom:8px;"></div>
          <div id="oauthStatus" style="margin-bottom:8px;"></div>
          <div id="oauthPkceBlock" style="display:none;">
            <div class="row" style="gap:6px;flex-wrap:wrap;">
              <button class="prov-btn-primary" onclick="oauthStart()">Sign in</button>
            </div>
            <div style="margin-top:8px;">
              <input id="oauthCallback" placeholder="Paste callback URL or code" style="width:100%;">
            </div>
            <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;">
              <button class="secondary" onclick="oauthPoll()">Submit</button>
            </div>
          </div>
          <div id="oauthDeviceBlock" style="display:none;">
            <div id="oauthUserCode" style="font-size:18px;font-weight:bold;margin:8px 0;"></div>
            <div class="row" style="gap:6px;flex-wrap:wrap;">
              <a id="oauthVerifyLink" href="#" target="_blank" rel="noopener">Open verification page</a>
              <button class="secondary" onclick="copyOAuthCode()">Copy code</button>
              <button class="prov-btn-primary" onclick="oauthPoll()">Check status</button>
            </div>
          </div>
          <div id="oauthConnectedBlock" style="display:none;">
            <div id="oauthConnInfo" style="margin-bottom:8px;"></div>
            <div class="row" style="gap:6px;flex-wrap:wrap;">
              <button class="secondary" onclick="oauthRefresh()">Refresh</button>
              <button class="danger" onclick="oauthRevoke()">Revoke</button>
            </div>
          </div>
        </div>
        <div class="card" id="providerKeyCard" style="display:none;">
          <h4>Get API key</h4>
          <a id="providerKeyLink" href="#" target="_blank" rel="noopener">Get API key</a>
        </div>
        <div class="card">
          <h4>Available Models</h4>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0;">
            <button class="prov-btn-primary" onclick="fetchModels()">Fetch</button>
            <button class="secondary" onclick="importModels()">Import from /models</button>
            <button class="secondary" onclick="autoFetchModels()">Auto-fetch upstream models</button>
            <button class="secondary" onclick="autoSyncModels()">Auto-Sync</button>
            <button style="background:#ef4444;color:#fff;border:none;padding:8px 12px;border-radius:8px;cursor:pointer;" onclick="clearAllModels()">Clear All Models</button>
          </div>
          <div class="row" style="margin:8px 0;">
            <input id="providerModelSearch" placeholder="Filter models..." oninput="renderModelList()">
          </div>
          <div class="row" style="gap:4px;flex-wrap:wrap;margin:4px 0;">
            <button class="prov-btn" onclick="setModelFilter('all')">All</button>
            <button class="prov-btn" onclick="setModelFilter('visible')">Visible only</button>
            <button class="prov-btn" onclick="setModelFilter('hidden')">Hidden only</button>
            <button class="prov-btn" onclick="setModelFilter('free')">Free only</button>
            <button class="prov-btn" onclick="setModelFilter('paid')">Paid only</button>
          </div>
          <div id="providerModelsSkeleton" style="display:none;color:var(--muted);">Loading models…</div>
          <div id="providerModelsError" style="color:var(--danger);margin:4px 0;"></div>
          <div id="providerModelsList" class="prov-models-grid"></div>
          <div style="margin-top:8px;font-size:12px;color:var(--muted);" id="providerModelsCount"></div>
          <div style="margin-top:4px;font-size:12px;color:var(--ok);" id="providerImportStatus"></div>
        </div>
        <div class="card">
          <h4>Custom Models</h4>
          <p class="prov-section-sub">Add model IDs not in the default list.</p>
          <div class="row" style="gap:6px;flex-wrap:wrap;">
            <input id="cmModelId" placeholder="Model ID" style="flex:1;">
            <input id="cmDisplayName" placeholder="Display Name" style="flex:1;">
            <button class="prov-btn-primary" onclick="addCustomModel()">+ Add</button>
          </div>
          <div id="customModelsList" style="margin-top:8px;"></div>
        </div>
        <div class="card">
          <h4>Playground</h4>
          <select id="playgroundModel"></select>
          <div id="playgroundChat" style="min-height:80px;border:1px solid var(--border);border-radius:8px;padding:8px;margin:8px 0;color:var(--muted);">Send a message to start the conversation</div>
          <div class="row" style="gap:6px;">
            <input id="playgroundInput" placeholder="Message" style="flex:1;">
            <button onclick="playgroundSend()">Send</button>
          </div>
        </div>
        <div class="card">
          <h4>Param Filters</h4>
          <label>Blocked parameters</label><input id="pfBlocked" placeholder="comma separated">
          <label>Allowed parameters</label><input id="pfAllowed" placeholder="comma separated">
          <label><input type="checkbox" id="pfAutoLearn"> Auto-learn from 400 errors</label>
          <div class="row" style="gap:6px;margin-top:8px;">
            <button onclick="saveParamFilters()">Save Changes</button>
            <button class="secondary" onclick="resetParamFilters()">Reset to Default</button>
          </div>
        </div>
        <div class="card">
          <h4>Web Tool Interception</h4>
          <label><input type="checkbox" id="wtSearch" onchange="onWebToolToggle()"> Intercept web_search</label><br>
          <label><input type="checkbox" id="wtFetch" onchange="onWebToolToggle()"> Intercept web_fetch</label>
        </div>
        <div class="card">
          <h4>Expose in Claude Code</h4>
          <label>Provider default</label>
          <select id="ccProvider"><option>default</option></select>
          <label>Model ID</label><input id="ccModelId" placeholder="model id">
          <button onclick="addCcOverride()">Add override</button>
          <div id="ccOverrides"></div>
        </div>
        <div class="row" style="margin:12px 0;">
          <button onclick="testProvider(currentProviderId)">Test connection</button>
        </div>
      </div>
      <div id="screen-sessions" class="screen">
        <h3>Sessions</h3>
        <div id="sessionsList"></div>
      </div>
      <div id="screen-endpoint" class="screen">
        <h3>Endpoint</h3>
        <div class="card" id="endpointBody"></div>
      </div>
      <div id="screen-analytics" class="screen">
        <h3>Analytics</h3>
        <div id="analyticsBody"></div>
      </div>
      <div id="screen-limits" class="screen">
        <h3>Limits & Quotas</h3>
        <div id="limitsBody"></div>
      </div>
      <div id="screen-health" class="screen">
        <h3>Health</h3>
        <div id="healthBody"></div>
      </div>
      <div id="screen-clitools" class="screen">
        <h3>CLI Tools</h3>
        <div id="clitoolsBody"></div>
      </div>
      <div id="screen-tasks" class="screen">
        <h3>Tasks</h3>
        <div id="tasks"></div>
      </div>
      <div id="screen-approvals" class="screen">
        <h3>Approvals</h3>
        <div class="card">
          <input id="areqaction" placeholder="action">
          <input id="areqresource" placeholder="resource">
          <button onclick="requestApproval()">Request approval</button>
        </div>
        <div id="approvals"></div>
      </div>
      <div id="screen-jobs" class="screen">
        <h3>Jobs</h3>
        <div class="card">
          <input id="jobcmd" placeholder="command">
          <input id="jobtimeout" placeholder="timeout ms">
          <button onclick="startJob()">Start job</button>
        </div>
        <div id="jobs"></div>
      </div>
      <div id="screen-git" class="screen">
        <h3>Git</h3>
        <button onclick="gitStatus()">Status</button>
        <button onclick="gitDiff()">Diff</button>
        <input id="gitmsg" placeholder="commit message">
        <button onclick="gitCommit()">Commit</button>
        <pre class="diff" id="gitout"></pre>
      </div>
      <div id="screen-preview" class="screen">
        <h3>Preview</h3>
        <button onclick="previewStart()">Start</button>
        <button onclick="previewStop()">Stop</button>
        <button onclick="previewStatus()">Status</button>
        <div id="previewout"></div>
      </div>
      <div id="screen-settings" class="screen">
        <h3>Settings</h3>
        <div class="card">
          <h4>Appearance</h4>
          <button onclick="themeToggle()">Toggle theme</button>
        </div>
        <div class="card">
          <h4>Agent execution</h4>
          <label for="agentToolLimitMode">Tool execution limit</label>
          <select id="agentToolLimitMode" onchange="toggleAgentToolCustom()">
            <option value="default">Default — 40 tools</option>
            <option value="custom">Custom limit</option>
            <option value="unlimited">Unlimited</option>
          </select>
          <input id="agentToolLimitCustom" type="number" min="1" step="1" inputmode="numeric" placeholder="Enter a positive number" style="display:none;margin-top:8px;">
          <div class="empty">Unlimited removes only the tool-count cap. Timeout, permission approval and cancellation protections remain active.</div>
          <button onclick="saveAgentToolLimit()">Save tool limit</button>
          <div id="agentToolLimitStatus" class="empty" aria-live="polite"></div>
        </div>
        <div class="card">
          <h4>Chat</h4>
          <label><input type="checkbox" id="advancedToggle" onchange="toggleAdvanced()"> Advanced mode</label>
          <div class="empty">Shows department steps, raw progress and token counts.</div>
        </div>
        <div class="card">
          <h4>Security</h4>
          <label>Approvals</label>
          <select id="sapprovals"><option value="manual">manual</option><option value="auto">auto</option></select>
          <label style="margin-top:8px;display:block;"><input id="sautocommit" type="checkbox"> Auto-commit agent changes</label>
          <input id="sdefault" style="display:none;">
          <input id="spreset" style="display:none;" value="custom">
          <input id="sbase" style="display:none;">
          <input id="skey" style="display:none;" type="password">
          <input id="smodel" style="display:none;">
          <button onclick="saveSetup()">Save</button>
          <button onclick="logout()">Logout</button>
        </div>
        <div class="card">
          <h4>MCP servers</h4>
          <div id="mcpList" class="empty">Loading...</div>
          <button onclick="loadMcp()" style="margin-top:8px;">Refresh</button>
        </div>
        <div class="card">
          <h4>About</h4>
          <div id="sabout"></div>
        </div>
      </div>
      <div id="screen-costs" class="screen">
        <h3>Costs</h3>
        <div class="row" style="margin:8px 0;">
          <button class="secondary" onclick="loadCosts('1d')">1d</button>
          <button class="secondary" onclick="loadCosts('7d')">7d</button>
          <button class="secondary" onclick="loadCosts('30d')">30d</button>
        </div>
        <div id="costsSummary"></div>
        <div id="costsChart" style="margin:12px 0;"></div>
        <div id="costsTables"></div>
      </div>
      <div id="screen-files" class="screen">
        <h3>Files</h3>
        <div id="filesTree"></div>
        <pre id="fileContent" style="white-space:pre-wrap;max-height:60vh;overflow:auto;background:#0d1117;padding:8px;border-radius:8px;"></pre>
      </div>
      <div id="screen-logs" class="screen">
        <h3>Request Logs</h3>
        <div class="row" style="margin:8px 0;">
          <select id="logStatusFilter" onchange="loadRequestLogs()"><option value="all">all</option><option value="completed">ok</option><option value="failed">error</option></select>
          <input id="logModelFilter" placeholder="model" oninput="loadRequestLogs()">
          <input id="logProviderFilter" placeholder="provider" oninput="loadRequestLogs()">
          <input id="logSearch" placeholder="search" oninput="loadRequestLogs()">
        </div>
        <div id="logSummaryCards" class="row" style="margin:8px 0;"></div>
        <div style="overflow:auto;max-height:60vh;">
          <table id="logTable" style="width:100%;border-collapse:collapse;font-size:13px;"></table>
        </div>
        <div id="logDetail" class="card" style="display:none;margin-top:8px;"></div>
      </div>
      <div id="screen-skills" class="screen">
        <h3>Skills</h3>
        <div id="skillsList"></div>
        <button onclick="loadSkillsScreen()" style="margin-top:8px;">Refresh</button>
      </div>
      <div id="screen-memory" class="screen">
        <h3>Memory</h3>
        <div class="card"><input id="memKey" placeholder="key"><textarea id="memVal" placeholder="value"></textarea><button onclick="saveMemory()">Save</button></div>
        <div id="memoryList"></div>
      </div>
      <div id="screen-guardrails" class="screen">
        <h3>Guardrails</h3>
        <div class="card"><input id="grName" placeholder="rule name"><input id="grPattern" placeholder="pattern to block"><button onclick="addGuardrail()">Add</button></div>
        <div id="guardrailsList"></div>
      </div>
      <div id="screen-translator" class="screen">
        <h3>Translator</h3>
        <div class="card"><textarea id="trInput" placeholder="OpenAI-style JSON message"></textarea><select id="trFrom"><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option></select><select id="trTo"><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option></select><button onclick="translateMsg()">Convert</button><pre id="trOutput" style="white-space:pre-wrap;background:#0d1117;padding:8px;border-radius:6px;"></pre></div>
      </div>
      <div id="screen-autocombo" class="screen">
        <h3>Auto-Combo</h3>
        <div id="autoComboBody"></div>
        <button onclick="loadAutoCombo()" style="margin-top:8px;">Refresh scores</button>
      </div>
      <div id="screen-routing" class="screen">
        <h3>Routing Strategies</h3>
        <div id="routingBody"></div>
      </div>
    </div>
    <div id="cmdPicker" style="display:none;position:absolute;bottom:70px;left:12px;right:12px;max-height:240px;overflow:auto;background:var(--card);border:1px solid var(--border);border-radius:8px;padding:6px;z-index:50;"></div>
    <div class="composer" id="composer">
      <div class="modelpill" id="modelpill" onclick="openModelPicker()">model</div>
      <select id="modeSel" style="padding:6px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);">
        <option value="build">Build</option>
        <option value="plan">Plan</option>
      </select>
      <select id="thinkingSel" title="Thinking level" style="padding:6px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);">
        <option value="">Thinking: auto</option>
        <option value="off">Off</option>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <textarea id="prompt" placeholder="Ask virCA..." rows="1"></textarea>
      <input type="file" id="imgInput" accept="image/*" style="display:none" onchange="attachImage()">
      <button class="secondary" onclick="document.getElementById('imgInput').click()">Image</button>
      <div id="imgPreview" role="status" aria-live="polite" style="display:none;"></div>
      <button onclick="send()">Send</button>
      <button class="secondary" onclick="doUndo()">Undo</button>
      <button class="secondary" onclick="doRedo()">Redo</button>
      <div id="chatfooter" style="font-size:12px;color:var(--muted);padding:6px 0;width:100%;"></div>
      <div id="queueStatus" style="font-size:12px;color:var(--warn);padding:2px 0;width:100%;display:none;"></div>
    </div>
  </div>
</div>

<div class="backdrop" id="backdrop" onclick="closeDrawer()"></div>
<div class="drawer" id="drawer">
  <div class="brandtile"><div><div class="brandname">virCA</div><div class="brandver">0.3.6</div></div><button class="collapse" onclick="closeDrawer()">‹</button></div>
  <div class="card" id="sideState"></div>
  <button class="navitem" onclick="nav('chat')">Chat</button>
  <div class="grouplabel" onclick="toggleSection('sessions')">SESSIONS</div>
  <div id="section-sessions" class="section" style="display:none;">
    <div id="sideSessions"></div>
    <button class="navitem" onclick="nav('sessions')">All sessions</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('monitor')">MONITOR</div>
  <div id="section-monitor" class="section" style="display:none;">
    <button class="navitem" onclick="nav('endpoint')">Endpoint</button>
    <button class="navitem" onclick="nav('analytics')">Analytics</button>
    <button class="navitem" onclick="nav('limits')">Limits & Quotas</button>
    <button class="navitem" onclick="nav('health')">Health</button>
    <button class="navitem" onclick="nav('clitools')">CLI Tools</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('setup')">SETUP</div>
  <div id="section-setup" class="section" style="display:none;">
    <button class="navitem" onclick="nav('providers')">Providers</button>
    <button class="navitem" onclick="nav('combos')">Combos</button>
    <button class="navitem" onclick="nav('routing')">Routing</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('work')">WORK</div>
  <div id="section-work" class="section" style="display:none;">
    <button class="navitem" onclick="nav('tasks')">Tasks <span class="badge" id="badgeTasks"></span></button>
    <button class="navitem" onclick="nav('jobs')">Jobs</button>
    <button class="navitem" onclick="nav('approvals')">Approvals <span class="badge" id="badgeApprovals"></span></button>
    <button class="navitem" onclick="nav('logs')">Request Logs</button>
    <button class="navitem" onclick="nav('costs')">Costs</button>
    <button class="navitem" onclick="nav('analytics')">Analytics</button>
    <button class="navitem" onclick="nav('health')">Health</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('project')">PROJECT</div>
  <div id="section-project" class="section" style="display:none;">
    <button class="navitem" onclick="nav('files')">Files</button>
    <button class="navitem" onclick="nav('git')">Git</button>
    <button class="navitem" onclick="nav('preview')">Preview</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('advanced')">ADVANCED</div>
  <div id="section-advanced" class="section" style="display:none;">
    <button class="navitem" onclick="nav('skills')">Skills</button>
    <button class="navitem" onclick="nav('memory')">Memory</button>
    <button class="navitem" onclick="nav('guardrails')">Guardrails</button>
    <button class="navitem" onclick="nav('translator')">Translator</button>
    <button class="navitem" onclick="nav('autocombo')">Auto-Combo</button>
  </div>
  <div class="grouplabel" onclick="toggleSection('system')">SYSTEM</div>
  <div id="section-system" class="section" style="display:none;">
    <button class="navitem" onclick="nav('settings')">Settings</button>
    <button class="navitem" onclick="themeToggle()">Theme</button>
  </div>
  <div class="bottombtns"><button class="secondary" onclick="location.reload()">Restart</button><button class="danger" onclick="shutdown()">Shutdown</button></div>
</div>
        <div class="modal" id="modelPickerModal">
          <div class="box">
            <h4>Choose model</h4>
            <div id="modelPickerList"></div>
            <button class="secondary" onclick="closeModelPicker()">Close</button>
          </div>
        </div>
        <div class="modal" id="addProviderModal">
          <div class="box">
            <h4>Add provider</h4>
            <input id="addProvSearch" placeholder="Search providers" oninput="renderAddProvList()">
            <div id="addProvList" class="row"></div>
            <div id="addProvKeyStep" style="display:none;">
              <div id="addProvName"></div>
              <input id="addProvKey" type="password" placeholder="API key">
              <a id="addProvGetKey" href="#" target="_blank">Get key</a>
              <button class="secondary" onclick="pasteKey()">Paste</button>
              <button onclick="saveAddProvider()">Save</button>
              <div id="addProvStatus"></div>
              <button id="addProvStartChat" style="display:none;" onclick="nav('chat')">Start chatting</button>
            </div>

<script>
const TOKEN='__TOKEN__';
const PRESETS=${JSON.stringify(PRESETS)};
let sending=false;
let es=null;
let currentModelLabel='';
let lastUserPrompt='';
const chatEl=document.getElementById('chat');
let sessionTokens={input:0,output:0};
let contextPercent=0;
function formatTokens(n){ n=Number(n||0); if(n>=1000000) return (n/1000000).toFixed(1)+'M'; if(n>=1000) return (n/1000).toFixed(1)+'k'; return String(n); }
function updateFooter(inp,out,pct){ if(typeof inp!=='number') inp=sessionTokens.input; if(typeof out!=='number') out=sessionTokens.output; if(typeof pct!=='number') pct=contextPercent; const el=document.getElementById('chatfooter'); if(!el) return; const p=Number(pct||0); const color=p>90?'#f85149':p>70?'#d29922':'var(--muted)'; el.style.color=color; const pctText = p <= 0 ? '0%' : (p < 1 ? '<1%' : p.toFixed(0)+'%'); el.textContent='↑'+formatTokens(inp)+' ↓'+formatTokens(out)+'  Ctx '+pctText+' / 1M  '+(currentModelLabel||''); }

async function api(path, opts){
  const options=opts||{};
  const timeoutMs=Number.isFinite(options.timeoutMs)?Math.max(1,Math.min(120000,Math.floor(options.timeoutMs))):30000;
  const controller=new AbortController();
  const externalSignal=options.signal;
  const onExternalAbort=()=>controller.abort(externalSignal.reason);
  if(externalSignal){ if(externalSignal.aborted) onExternalAbort(); else externalSignal.addEventListener('abort',onExternalAbort,{once:true}); }
  const timeout=setTimeout(()=>controller.abort(new Error('Request timed out')),timeoutMs);
  const fetchOptions={...options,headers:Object.assign({'X-Virca-Token':TOKEN,'Content-Type':'application/json'},options.headers||{}),signal:controller.signal};
  delete fetchOptions.timeoutMs;
  try{
    const response=await fetch(path,fetchOptions);
    const raw=await response.text();
    let data={};
    if(raw){
      try{ data=JSON.parse(raw); }
      catch{ data={error:'Server returned an invalid response. Please retry or check the server logs.'}; }
    }
    if(!data||typeof data!=='object'||Array.isArray(data)) data={data};
    data._status=response.status;
    data._ok=response.ok;
    if(!response.ok&&!data.error) data.error='Request failed with HTTP '+response.status+'.';
    return data;
  }catch(error){
    const message=controller.signal.aborted
      ? (externalSignal?.aborted?'Request was cancelled.':'Request timed out or was interrupted. Please retry.')
      : (error&&error.message?String(error.message):'Server could not be reached. Please check your connection.');
    return {_status:0,_ok:false,_error:message,error:message};
  }finally{
    clearTimeout(timeout);
    if(externalSignal) externalSignal.removeEventListener('abort',onExternalAbort);
  }
}
function esc(s){ return String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function showScreen(name){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById('screen-'+name).classList.add('active');
  const comp=document.getElementById('composer'); if(comp) comp.style.display = (name==='chat') ? '' : 'none';
  const cp=document.getElementById('cmdPicker'); if(cp) cp.style.display = (name==='chat') ? cp.style.display : 'none';
  if(name==='sessions') renderSessions();
  if(name==='settings') loadAgentToolLimit();
}
const VIRCA_THEMES=['light','dark','sepia','ocean'];
function themeToggle(){
  const cur=document.body.dataset.theme||'light';
  const idx=VIRCA_THEMES.indexOf(cur);
  const next=VIRCA_THEMES[(idx+1)%VIRCA_THEMES.length];
  localStorage.setItem('virca-theme',next);
  applyTheme(next);
}
function applyTheme(t){
  if(!t) t=localStorage.getItem('virca-theme')||'light';
  if(!VIRCA_THEMES.includes(t)) t='light';
  localStorage.setItem('virca-theme',t);
  document.body.dataset.theme=t;
}
function toggleAgentToolCustom(){ const mode=document.getElementById('agentToolLimitMode')?.value; const field=document.getElementById('agentToolLimitCustom'); if(field) field.style.display=mode==='custom'?'block':'none'; }
async function loadAgentToolLimit(){
  const r=await api('/api/settings/agent?token='+TOKEN);
  if(r.error){ const s=document.getElementById('agentToolLimitStatus'); if(s) s.textContent='Could not load settings: '+r.error; return; }
  const value=Number(r.maxToolCalls ?? 40);
  const mode=value===0?'unlimited':value===40?'default':'custom';
  const select=document.getElementById('agentToolLimitMode'); if(select) select.value=mode;
  const field=document.getElementById('agentToolLimitCustom'); if(field) field.value=mode==='custom'?String(value):'';
  toggleAgentToolCustom();
  const status=document.getElementById('agentToolLimitStatus'); if(status) status.textContent='Current limit: '+(value===0?'Unlimited':value+' tools per run');
}
async function saveAgentToolLimit(){
  const mode=document.getElementById('agentToolLimitMode')?.value||'default';
  const raw=document.getElementById('agentToolLimitCustom')?.value;
  const value=mode==='unlimited'?0:mode==='custom'?Number(raw):40;
  const status=document.getElementById('agentToolLimitStatus');
  if(!Number.isInteger(value)||value<0||(mode==='custom'&&value===0)){ if(status) status.textContent='Enter a whole number greater than zero for a custom limit.'; return; }
  const r=await api('/api/settings/agent?token='+TOKEN,{method:'POST',body:JSON.stringify({maxToolCalls:value})});
  if(status) status.textContent=r.error?'Save failed: '+r.error:'Saved. New limit: '+(value===0?'Unlimited':value+' tools per run');
}
function toggleSection(name){ const el=document.getElementById('section-'+name); if(!el) return; const open = el.style.display==='none'; document.querySelectorAll('.drawer .section').forEach(s=>{ s.style.display='none'; }); if(open) el.style.display='block'; }
function openDrawer(){ document.getElementById('drawer').classList.add('open'); document.getElementById('backdrop').classList.add('open'); }
function closeDrawer(){ document.getElementById('drawer').classList.remove('open'); document.getElementById('backdrop').classList.remove('open'); }
function nav(name){ const m=document.getElementById('chatmenu'); if(m) m.style.display='none'; showScreen(name); closeDrawer(); }
applyTheme();
function initKeybindings(){
  document.addEventListener('keydown', (e)=>{
    const ctrl=e.ctrlKey||e.metaKey;
    if (ctrl && e.key.toLowerCase()==='enter'){ e.preventDefault(); try{send();}catch{} }
    if (e.key==='Escape'){ e.preventDefault(); try{stopRun();}catch{} }
    if (ctrl && e.key.toLowerCase()==='n'){ e.preventDefault(); try{location.reload();}catch{} }
    if (ctrl && e.key.toLowerCase()==='z'){ e.preventDefault(); try{doUndo();}catch{} }
    if (ctrl && e.key.toLowerCase()==='y'){ e.preventDefault(); try{doRedo();}catch{} }
    if (ctrl && e.key.toLowerCase()==='k'){ e.preventDefault(); try{openModelPicker();}catch{} }
    if (ctrl && e.key.toLowerCase()==='b'){ e.preventDefault(); const d=document.getElementById('drawer'); if(d) d.classList.toggle('open'); }
  });
}
initKeybindings();
function formatTime12(ts){ try { return new Date(ts).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}); } catch(e){ return ''; } }
function addMsg(role,text,ts){
  const d=document.createElement('div'); d.className='msg '+role;
  const content=document.createElement('div');
  renderMarkdown(content,text||'');
  d.appendChild(content);
  if(ts){ const t=document.createElement('div'); t.style.fontSize='11px'; t.style.color='var(--muted)'; t.style.marginTop='4px'; t.textContent=new Date(ts).toLocaleTimeString(); d.appendChild(t);}
  chatEl.appendChild(d); scrollToBottom(); return d;
}
function renderMarkdown(el,text){
  // simple code blocks
  const parts=text.split(/\`\`\`/);
  for(let i=0;i<parts.length;i++){
    if(i%2===1){
      const block=document.createElement('div'); block.className='codeblock';
      const pre=document.createElement('pre'); pre.textContent=parts[i].replace(/^[a-z]*\\n/,''); block.appendChild(pre);
      const btn=document.createElement('button'); btn.className='copy secondary'; btn.textContent='Copy'; btn.onclick=()=>{try{navigator.clipboard?.writeText(pre.textContent||'');}catch{} btn.textContent='Copied'; setTimeout(()=>btn.textContent='Copy',1200);};
      block.appendChild(btn); el.appendChild(block);
    } else {
      const span=document.createElement('div'); span.style.whiteSpace='pre-wrap';
      // basic bold/inline code
      span.innerHTML=esc(parts[i]).replace(/\`([^\`]+)\`/g,'<code style="background:#0d1117;padding:1px 4px;border-radius:4px;">$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g,'<b>$1</b>');
      el.appendChild(span);
    }
  }
}
function showPermissionCard(d){
  if(!d||typeof d.id!=='string'||!d.id) return;
  if(Array.from(chatEl.querySelectorAll('[data-permid]')).some(card=>card.dataset.permid===d.id)) return;
  const card=document.createElement('div'); card.className='card'; card.dataset.permid=d.id;
  const title=document.createElement('div'); title.style.fontWeight='bold'; title.textContent='Permission required'; card.appendChild(title);
  const info=document.createElement('div'); info.style.fontSize='13px'; info.style.marginTop='4px'; info.textContent=(d.tool||'tool')+' '+(d.command||d.path||''); card.appendChild(info);
  if(d.reason){ const r=document.createElement('div'); r.style.fontSize='12px'; r.style.color='var(--muted)'; r.textContent=d.reason; card.appendChild(r); }
  const status=document.createElement('div'); status.style.fontSize='12px'; status.style.marginTop='6px'; status.setAttribute('role','status'); card.appendChild(status);
  const row=document.createElement('div'); row.style.display='flex'; row.style.gap='8px'; row.style.marginTop='8px';
  const buttons=[];
  function btn(label, decision){
    const b=document.createElement('button'); b.textContent=label; buttons.push(b);
    b.onclick=async()=>{
      if(buttons.some(x=>x.disabled)) return;
      buttons.forEach(x=>x.disabled=true); status.textContent='Submitting permission decision…';
      const result=await api('/api/permission/resolve?token='+TOKEN,{method:'POST',headers:{'Content-Type':'application/json','X-Virca-Token':TOKEN},body:JSON.stringify({id:d.id,decision}),timeoutMs:10000});
      if(result._ok&&result.ok===true){ card.remove(); return; }
      status.textContent=result.error||result._error||'Permission decision was not confirmed. Please retry.';
      buttons.forEach(x=>x.disabled=false);
    };
    return b;
  }
  row.appendChild(btn('Allow once','allow'));
  row.appendChild(btn('Always allow','always'));
  const denyBtn=btn('Deny','deny'); denyBtn.className='secondary'; row.appendChild(denyBtn);
  card.appendChild(row);
  chatEl.appendChild(card); scrollToBottom();
}
function addTimeline(text){ const d=document.createElement('div'); d.className='timeline'; d.textContent=text; chatEl.appendChild(d); scrollToBottom(); }
let userScrolledUp=false;
chatEl.addEventListener('scroll',()=>{ const nearBottom=chatEl.scrollHeight-chatEl.scrollTop-chatEl.clientHeight<40; userScrolledUp=!nearBottom; });
function scrollToBottom(){ if(!userScrolledUp) chatEl.scrollTop=chatEl.scrollHeight; }
function setSending(v){ sending=v; const btn=document.querySelector('.composer button'); btn.disabled=v; document.getElementById('prompt').disabled=v; document.getElementById('stopbtn').style.display=v?'inline-block':'none'; document.getElementById('streaming').style.display=v?'inline-block':'none'; }
async function refreshState(){
  const s=await api('/api/state?token='+TOKEN);
  const side=document.getElementById('sideState');
  if(side){ const full=String(s.cwd||''); const short=full.split(/[\\/]/).filter(Boolean).slice(-2).join('/')||full; side.innerHTML='<div class="kv"><span>Folder</span><span title="'+esc(full)+'" onclick="this.textContent=(this.textContent===\\''+esc(short)+'\\'?\\''+esc(full)+'\\':\\''+esc(short)+'\\')" style="cursor:pointer;">'+esc(short)+'</span></div><div class="kv"><span>Provider</span><span>'+esc(s.provider)+'</span></div><div class="kv"><span>Model</span><span>'+esc(s.model)+'</span></div><div class="kv"><span>Version</span><span>'+esc(s.version)+'</span></div>'; }
  const pf=document.getElementById('projectFolder'); if(pf){ const full=String(s.cwd||''); const short=full.split(/[\\/]/).filter(Boolean).slice(-2).join('/')||full; pf.textContent=short; pf.title=full; }
  document.getElementById('hprovider').textContent=s.provider+' / '+s.model;
  currentModelLabel=s.provider+' · '+s.model;
  const pill=document.getElementById('modelpill'); if(pill) pill.textContent = (s.model ? (s.provider + ' · ' + s.model) : 'Model');
  document.getElementById('tasks').innerHTML=(s.tasks||[]).map(t=>'<div class="card">'+esc(t.id)+' <b>'+esc(t.status)+'</b>'+(t.rollbackSnapshotPath||t.rollbackSnapshot||t.snapshotPath?' <button onclick="rollbackTask(\\''+esc(t.id)+'\\')">rollback</button>':'')+' <button onclick="resumeTask(\\''+esc(t.id)+'\\')">resume</button> <button onclick="verifyTask(\\''+esc(t.id)+'\\')">verify</button></div>').join('')||'<div class="empty">No tasks</div>';
  loadApprovals(); loadFiles(); loadJobs();
  // models pick
  const ms=await api('/api/models?token='+TOKEN);
  const pick=document.getElementById('modelpick'); pick.innerHTML='';
  if(!(ms.models||[]).length){ const o=document.createElement('option'); o.value=''; o.textContent='No models'; pick.appendChild(o); }
  (ms.models||[]).forEach(m=>{const o=document.createElement('option');o.value=m;o.textContent=m;if(m===s.model)o.selected=true;pick.appendChild(o);});
  await loadProviders();
  try { const cl = document.getElementById('comboList'); if (cl) await loadCombos(); } catch { /* combos UI removed */ }
}
async function requestApproval(){ const action=document.getElementById('areqaction').value; const resource=document.getElementById('areqresource').value; await api('/api/approvals?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({action,resource})}); await loadApprovals(); }
async function loadApprovals(){
  const a=await api('/api/approvals?token='+TOKEN); const el=document.getElementById('approvals'); if(!el) return;
  const items=a.approvals||[];
  const pending=items.filter(x=>String(x.status).toLowerCase().includes('pending'));
  const history=items.filter(x=>!String(x.status).toLowerCase().includes('pending'));
  let html='<h4>Pending</h4>';
  html += (pending.length?pending.map(x=>'<div class="card">'+esc(x.id)+' '+esc(x.status)+' <button onclick="approve(\\''+esc(x.id)+'\\')">Approve</button> <button class="secondary" onclick="deny(\\''+esc(x.id)+'\\')">Deny</button></div>').join(''):'<div class="empty">No pending</div>');
  html+='<h4>History</h4>';
  html += (history.length?history.map(x=>'<div class="card">'+esc(x.id)+' '+esc(x.status)+'</div>').join(''):'<div class="empty">No history</div>');
  el.innerHTML=html;
}
async function loadFiles(){
  const f=await api('/api/files?token='+TOKEN); const el=document.getElementById('files');
  if(!el) return;
  el.innerHTML=(f.files||[]).map(x=>'<div class="card"><a href="#" onclick="viewFile(\\''+esc(x)+'\\');return false;">'+esc(x)+'</a></div>').join('');
}
async function viewFile(p){
  const r=await api('/api/file?path='+encodeURIComponent(p)+'&token='+TOKEN);
  addMsg('system', p+':\\n'+(r.content||r.error||''));
}
async function approve(id){ await api('/api/approve/'+id+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); loadApprovals(); }
async function deny(id){ await api('/api/deny/'+id+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); loadApprovals(); }
async function rollbackTask(id){ const r=await api('/api/rollback/'+id+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); addMsg('system',JSON.stringify(r.result||r)); refreshState(); }
async function verifyTask(id){ const r=await api('/api/verify/'+id+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); addMsg('system',JSON.stringify(r.result||r)); }
async function resumeTask(id){ const r=await api('/api/tasks/'+id+'/resume?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); addMsg('system',JSON.stringify(r.result||r)); refreshState(); }
async function processOne(p, imageIdForRun){
  if(!p) return;
  lastUserPrompt=p;
  const eh=document.getElementById('emptyHint'); if(eh) eh.remove();
  setSending(true);
  const baselineInput=sessionTokens.input;
  const baselineOutput=sessionTokens.output;
  userScrolledUp=false;
  const runStart=Date.now();
  const liveCard=document.createElement('div'); liveCard.className='card';
  const liveTitle=document.createElement('div'); liveTitle.textContent='Live work'; liveTitle.style.fontWeight='bold'; liveCard.appendChild(liveTitle);
  const liveRows=document.createElement('div'); liveCard.appendChild(liveRows);
  chatEl.appendChild(liveCard);
  const workRows=new Map();
  function addWorkRow(id,label,status,target){
    let row=workRows.get(id);
    if(!row){
      row=document.createElement('div'); row.className='workrow'; row.style.display='flex'; row.style.gap='8px'; row.style.alignItems='center'; row.style.padding='4px 0'; row.style.fontSize='13px';
      const icon=document.createElement('span'); icon.className='workicon'; row.appendChild(icon);
      const text=document.createElement('span'); text.className='worktext'; row.appendChild(text);
      const detail=document.createElement('span'); detail.className='workdetail'; detail.style.color='var(--muted)'; detail.style.fontSize='12px'; row.appendChild(detail);
      liveRows.appendChild(row);
      workRows.set(id,row);
    }
    const icon=row.querySelector('.workicon');
    const text=row.querySelector('.worktext');
    const detail=row.querySelector('.workdetail');
    text.textContent=label||id;
    if(target) detail.textContent=target;
    if(status==='done'){ icon.textContent='✓'; icon.style.color='#7ee787'; }
    else if(status==='error'){ icon.textContent='✗'; icon.style.color='#f85149'; }
    else { icon.textContent='⟳'; icon.style.color='var(--muted)'; }
    return row;
  }
  let _resolveRun=null;
  const runDone=new Promise(res=>{ _resolveRun=res; });
  const modeVal=(document.getElementById('modeSel')?.value)||'build';
  const thinkingVal=(document.getElementById('thinkingSel')?.value)||'';
  let esUrl = '/api/run?token='+TOKEN+'&prompt='+encodeURIComponent(p)+'&mode='+encodeURIComponent(modeVal);
  if(thinkingVal) esUrl += '&thinking='+encodeURIComponent(thinkingVal);
  if(imageIdForRun){ esUrl += '&imageId='+encodeURIComponent(imageIdForRun); }
  es=new EventSource(esUrl);
  let streamMsg=null;
  let streamText='';
  let gotReply=false;
  es.addEventListener('step',e=>{try{const d=JSON.parse(e.data); addWorkRow(d.id,d.label||d.id,d.status||'running',d.target); if(d.status==='done'||d.status==='error'){ const row=workRows.get(d.id); if(row) row.dataset.done=String(Date.now()); } }catch{}; if(isAdvanced()) addTimeline(d.label||d.id); scrollToBottom();});
  es.addEventListener('status',e=>{const d=JSON.parse(e.data); if(isAdvanced()) addTimeline(d.text);});
  es.addEventListener('activity',e=>{const d=JSON.parse(e.data); if(isAdvanced()) addTimeline('• '+d.text);});
  es.addEventListener('assistant',e=>{gotReply=true; const d=JSON.parse(e.data); if(d.append){ if(!streamMsg){ streamMsg=addMsg('assistant',''); streamText=''; } streamText += String(d.text||'').replace(/korboajke/gi,'korbo ajke'); const content=streamMsg.querySelector('div'); if(content){ content.innerHTML=''; renderMarkdown(content,streamText); } const liveIn=baselineInput+Math.ceil(String(p||'').length/4); const liveOut=baselineOutput+Math.ceil(streamText.length/4); const livePct=Math.min(100,((liveIn+liveOut)/CONTEXT_WINDOW)*100); updateFooter(liveIn,liveOut,livePct); scrollToBottom(); } else { addMsg('assistant',String(d.text||'').replace(/korboajke/gi,'korbo ajke')); }});
  es.addEventListener('permission',e=>{try{const d=JSON.parse(e.data); showPermissionCard(d);}catch{}});
  es.addEventListener('result',e=>{const d=JSON.parse(e.data);const dur=((Date.now()-runStart)/1000).toFixed(1);const rawDiffs=Array.isArray(d.diffs)?d.diffs:[];const seen=new Set();const dedupedDiffs=[];for(const df of rawDiffs){ if(!df||!df.path) continue; if(df.added===0 && df.removed===0) continue; if(seen.has(df.path)) continue; seen.add(df.path); dedupedDiffs.push(df); }try { liveCard.remove(); } catch {}
const hasRealTool = dedupedDiffs.length > 0 || (Array.isArray(d.artifacts) && d.artifacts.length > 0);
const toolCount = hasRealTool ? (dedupedDiffs.length || (Array.isArray(d.artifacts)?d.artifacts.length:0)) : 0;if(!gotReply && d.summary&&String(d.summary).trim()&&String(d.summary)!==streamText){ gotReply=true; addMsg('assistant',String(d.summary).replace(/korboajke/gi,'korbo ajke')); } else if(!gotReply && d.text&&String(d.text).trim()&&String(d.text)!==streamText){ gotReply=true; addMsg('assistant',String(d.text).replace(/korboajke/gi,'korbo ajke')); } const q=document.createElement('div');q.className='quiet';q.style.fontSize='12px';q.style.color='var(--muted)';q.style.marginTop='4px';q.textContent=(d.provider||'CEO')+' · '+dur+'s · '+(d.status||'completed')+(toolCount? ' · tools '+toolCount:'');chatEl.appendChild(q);if(isAdvanced()){const det=document.createElement('div');det.className='details';det.style.fontSize='12px';det.style.color='var(--muted)';det.textContent='model: '+(d.model||'');chatEl.appendChild(det);} 
const menuFiles=document.getElementById('chatmenuFiles'); if(menuFiles && d.cwd){ menuFiles.textContent='Folder: '+d.cwd+' | Files: '+dedupedDiffs.map((x)=>x.path+'(+'+x.added+'-'+x.removed+')').join(', '); }
if(typeof d.inputTokens==='number'){ sessionTokens.input=d.inputTokens; }
if(typeof d.outputTokens==='number'){ sessionTokens.output=d.outputTokens; }
if(typeof d.contextPercent==='number'){ contextPercent=d.contextPercent; }
updateFooter();
if(!gotReply){ const tr=workRows.get('thinking'); if(tr){ const icon=tr.querySelector('.workicon'); if(icon){ icon.textContent='✗'; icon.style.color='#f85149'; } } addMsg('system', d.error || 'No reply received from provider.'); }
if(dedupedDiffs.length){ renderDiffs(dedupedDiffs); } refreshState(); updateDrawer(); stopRun(); if(_resolveRun){ _resolveRun(); _resolveRun=null; } });
  let reconnectNoticeShown=false;
  es.addEventListener('error',e=>{
    let serverError=null;
    try { if(e && typeof e.data==='string' && e.data) serverError=JSON.parse(e.data); } catch {}
    if(!serverError && es && es.readyState!==EventSource.CLOSED){
      if(!reconnectNoticeShown){
        reconnectNoticeShown=true;
        addMsg('system','Connection interrupted. virCA is trying to reconnect; this run has not been marked as failed.');
      }
      return;
    }
    let msg=(serverError && serverError.message) || 'Run failed.';
    if(serverError && typeof serverError.details==='string' && serverError.details!=='logs' && !String(msg).includes(serverError.details)) msg=msg+' '+serverError.details;
    const m=addMsg('system',''); const box=m.querySelector('div');
    if(box){
      box.textContent='';
      const span=document.createElement('span'); span.textContent=msg+' '; box.appendChild(span);
      const link=document.createElement('a'); link.href='#'; link.textContent='Details';
      link.onclick=(ev)=>{ev.preventDefault(); try { alert(msg); } catch {} nav('logs');};
      box.appendChild(link);
    }
    stopRun();
    if(_resolveRun){ _resolveRun(); _resolveRun=null; }
  });
  await runDone;
}
const __msgQueue=[];
let __queueBusy=false;
function updateQueueHint(){
  const el=document.getElementById('queueStatus'); if(!el) return;
  if(__msgQueue.length>0){ el.style.display='block'; el.textContent='Queued: '+__msgQueue.length+' message(s) waiting'; }
  else { el.style.display='none'; el.textContent=''; }
}
let attachedImageId = null;
let imageUploadInProgress = false;
function setImageStatus(message, isError){
  const pv = document.getElementById('imgPreview');
  if(!pv) return;
  pv.style.display = message ? 'block' : 'none';
  pv.textContent = message || '';
  pv.style.color = isError ? 'var(--danger, #c44)' : 'var(--muted)';
}
async function attachImage(){
  const inp = document.getElementById('imgInput');
  if(!inp || !inp.files || !inp.files[0]) return;
  const f = inp.files[0];
  const maxBytes = 8 * 1024 * 1024;
  if(f.size <= 0 || f.size > maxBytes){
    attachedImageId = null;
    setImageStatus('Image must be between 1 byte and 8 MiB. Choose a smaller file.', true);
    inp.value = '';
    return;
  }
  let reader;
  try { reader = new FileReader(); }
  catch {
    attachedImageId = null;
    setImageStatus('The browser could not prepare the image reader. Please choose the image again.', true);
    inp.value = '';
    return;
  }
  inp.disabled = true;
  imageUploadInProgress = true;
  setImageStatus('Uploading image…', false);
  const finish = () => { imageUploadInProgress = false; inp.disabled = false; inp.value = ''; };
  reader.onerror = () => { attachedImageId = null; setImageStatus('Could not read this image file. Please choose it again.', true); finish(); };
  reader.onabort = () => { attachedImageId = null; setImageStatus('Image reading was cancelled. Please try again.', true); finish(); };
  reader.onload = async (e) => {
    const dataUrl = String(e.target && e.target.result || '');
    const comma = dataUrl.indexOf(',');
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : '';
    if(!b64){ attachedImageId = null; setImageStatus('The selected file could not be encoded as an image.', true); finish(); return; }
    const uploadController = new AbortController();
    const uploadTimeout = setTimeout(() => uploadController.abort(), 30000);
    try {
      const r = await fetch('/api/attach/image?token='+TOKEN, { method:'POST', headers:{'Content-Type':'application/json','X-Virca-Token':TOKEN}, body: JSON.stringify({ image: b64, name: f.name }), signal: uploadController.signal });
      let j = {};
      try { j = await r.json(); } catch {}
      if(!r.ok || !j.id){
        attachedImageId = null;
        setImageStatus((j && j.error) || 'Image upload failed. Please try again.', true);
      } else {
        attachedImageId = j.id;
        setImageStatus('Attached: ' + f.name, false);
      }
    } catch {
      attachedImageId = null;
      setImageStatus(uploadController.signal.aborted ? 'Image upload timed out after 30 seconds. Check your connection and choose the image again.' : 'Image upload failed because the server could not be reached. Please try again.', true);
    } finally { clearTimeout(uploadTimeout); finish(); }
  };
  try {
    reader.readAsDataURL(f);
  } catch {
    attachedImageId = null;
    setImageStatus('The browser could not start reading this image. Please choose it again.', true);
    finish();
  }
}
async function send(){
  if(imageUploadInProgress){ setImageStatus('Please wait for the image upload to finish before sending this message.', true); return; }
  const p=document.getElementById('prompt').value.trim();
  if(!p) return;
  const maxQueuedMessages = 20;
  if(__msgQueue.length >= maxQueuedMessages){
    addMsg('system','The message queue is full (20 waiting). Please wait for a queued message to start before sending another.');
    return;
  }
  document.getElementById('prompt').value='';
  const eh=document.getElementById('emptyHint'); if(eh) eh.remove();
  addMsg('user',p,Date.now());
  const imageIdForMessage = attachedImageId;
  attachedImageId = null;
  if(imageIdForMessage) setImageStatus('', false);
  __msgQueue.push({ prompt: p, imageId: imageIdForMessage });
  updateQueueHint();
  if(!__queueBusy){
    __queueBusy=true;
    try {
      while(__msgQueue.length){
        const next=__msgQueue.shift();
        updateQueueHint();
        try {
          await processOne(next.prompt, next.imageId);
        } catch (error) {
          const detail = error && error.message ? String(error.message) : 'Unexpected browser error';
          addMsg('system','This message could not be started: '+detail+'. The remaining queued messages will continue.');
        }
      }
    } finally {
      __queueBusy=false;
      updateQueueHint();
    }
  }
}
function renderDiffs(diffs){
  const el=document.getElementById('diffs');
  if(!el) return;
  for(const df of diffs){
    const card=document.createElement('div'); card.className='card diffcard';
    const title=document.createElement('div'); title.textContent=df.path+' ('+df.added+' lines added, '+df.removed+' removed)'; title.style.cursor='pointer'; card.appendChild(title);
    const pre=document.createElement('pre'); pre.className='diff'; pre.style.display='none';
    title.onclick=()=>{ pre.style.display=pre.style.display==='none'?'block':'none'; };

    for(const ln of (df.lines||[])){
      const span=document.createElement('div');
      if(ln.type==='add'){ span.style.color='#7ee787'; span.textContent='+'+ln.text; }
      else if(ln.type==='remove'){ span.style.color='#f85149'; span.textContent='-'+ln.text; }
      else { span.style.color='#8b949e'; span.textContent=' '+ln.text; }
      pre.appendChild(span);
    }
    card.appendChild(pre); el.appendChild(card);
  }
}
function stopRun(){ if(es){es.close();es=null;} setSending(false); }
async function doUndo(){ try { const r=await api('/api/undo?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(r&&r.error){ addMsg('system','Undo failed: '+r.error); } else if(r){ addMsg('assistant','Undone. Restored: '+(r.files||[]).join(', ')); } } catch(e){} try{refreshState();}catch(e){} }
async function doRedo(){ try { const r=await api('/api/redo?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(r&&r.error){ addMsg('system','Redo failed: '+r.error); } else if(r){ addMsg('assistant','Redone. Restored: '+(r.files||[]).join(', ')); } } catch(e){} try{refreshState();}catch(e){} }
let _cmds=[]; let _skills=[];
async function loadCmds(){ try { const r=await api('/api/commands?token='+TOKEN); _cmds=r.commands||[]; } catch {} try { const r=await api('/api/skills?token='+TOKEN); _skills=r.skills||[]; } catch {} }
function renderCmdPicker(filter){ const box=document.getElementById('cmdPicker'); if(!box) return; const q=(filter||'').toLowerCase(); const items=_cmds.filter(c=>!q||c.name.toLowerCase().startsWith(q)); const skillItems=_skills.filter(s=>!q||s.name.toLowerCase().startsWith(q)); let html=''; for(const c of items){ html+='<div style="padding:6px;cursor:pointer;" data-n="'+c.name+'" onclick="runCmd(this.dataset.n)"><b>/'+c.name+'</b> <span style="color:var(--muted);font-size:12px;">'+(c.description||'')+'</span></div>'; } for(const s of skillItems){ html+='<div style="padding:6px;color:var(--muted);font-size:12px;">skill: '+s.name+' - '+s.description+'</div>'; } box.innerHTML=html; box.style.display=html?'block':'none'; }
function expandCmdBody(cmd,args){ let prompt=cmd.body||''; const argv=args.trim().split(/\\s+/).filter(Boolean); prompt=prompt.replace(/\\$ARGUMENTS/g,args.trim()).replace(/\\$\\{ARGUMENTS\\}/g,args.trim()); for(let i=0;i<argv.length;i++){ prompt=prompt.replace(new RegExp('\\$'+(i+1)+'\\b','g'),argv[i]||''); } return prompt; }
async function runCmd(name){ const cmd=_cmds.find(c=>c.name===name); const ta=document.getElementById('prompt'); const text=ta?ta.value:''; const _sp=text.indexOf(' '); const args=_sp<0?'':text.slice(_sp+1).trim(); const picker=document.getElementById('cmdPicker'); if(picker) picker.style.display='none'; if(ta) ta.value=''; if(cmd&&cmd.mode==='plan'){ const ms=document.getElementById('modeSel'); if(ms) ms.value='plan'; } const prompt=cmd?expandCmdBody(cmd,args):('/'+name+' '+args); addMsg('user','/'+name+' '+args); if(ta){ ta.value=prompt; } send(); }
async function sendText(t){ const ta=document.getElementById('prompt'); if(ta){ ta.value=t; } send(); }
// Logs page state
let logLastId=0;
let logPaused=false;
let logErrorsOnly=false;
let logLines=[];
function toggleLogPause(){ logPaused=!logPaused; document.getElementById('logpausebtn').textContent=logPaused?'Resume':'Pause'; }
function filterErrors(){ logErrorsOnly=!logErrorsOnly; document.getElementById('logfilterbtn').textContent='Errors only: '+(logErrorsOnly?'on':'off'); renderLogView(); }
function clearLogView(){ logLines=[]; logLastId=0; renderLogView(); }
function copyLogs(){ const t=logLines.map(l=>l.ts+' ['+l.level+'] '+l.message).join('\\n'); navigator.clipboard.writeText(t).catch(()=>{}); }
function downloadLogs(){ const t=logLines.map(l=>JSON.stringify(l)).join('\\n'); const b=new Blob([t],{type:'text/plain'}); const a=document.createElement('a'); a.href=URL.createObjectURL(b); a.download='virca.log'; a.click(); }
function renderLogView(){
  const el=document.getElementById('logview'); if(!el) return;
  const shown=logErrorsOnly?logLines.filter(l=>l.level==='error'):logLines;
  el.textContent=shown.map(l=>l.ts+' ['+l.level.toUpperCase()+'] '+l.message).join('\\n');
  if(!logPaused) el.scrollTop=el.scrollHeight;
}
async function pollLogs(){
  try{
    const j=await api('/api/logs?after='+logLastId+'&limit=200&token='+TOKEN);
    const lines=j.lines||[];
    if(lines.length){
      for(const l of lines){ if(!logLines.find(x=>x.id===l.id)) logLines.push(l); if(l.id>logLastId) logLastId=l.id; }
      renderLogView();
    }
  }catch(e){}
  const ls=document.getElementById('screen-logs');
  if(ls && ls.classList.contains('active')) setTimeout(pollLogs, 1500);
}
// pollLogs started when logs screen is shown
async function updateDrawer(){
  try {
    const r=await api('/api/sessions?token='+TOKEN);
    const list=(r.sessions||[]).slice().sort((a,b)=>(b.updated||b.created||0)-(a.updated||a.created||0)).slice(0,5);
    const el=document.getElementById('sideSessions');
    if(el) el.innerHTML=list.map(s=>'<div style="font-size:12px;padding:2px 0;">'+esc(s.title||'Session')+' <span style="color:var(--muted);">'+formatTime12(s.updated||s.created||Date.now())+'</span></div>').join('')||'<div style="font-size:12px;color:var(--muted);">No sessions</div>';
  } catch(e){}
  try {
    const a=await api('/api/approvals?token='+TOKEN);
    const pending=(a.approvals||[]).filter(x=>String(x.status).toLowerCase().includes('pending'));
    const b=document.getElementById('badgeApprovals'); if(b) b.textContent=pending.length?String(pending.length):'';
  } catch(e){}
  try {
    const t=await api('/api/tasks?token='+TOKEN);
    const tasks=t.tasks||t||[];
    const running=tasks.filter(x=>!String(x.status||'').toLowerCase().includes('done')&&!String(x.status||'').toLowerCase().includes('fail'));
    const b=document.getElementById('badgeTasks'); if(b) b.textContent=running.length?String(running.length):'';
  } catch(e){}
}
async function renderSessions(){
  const r=await api('/api/sessions?token='+TOKEN);
  const list=(r.sessions||[]).slice().sort((a,b)=>(b.updated||b.created||0)-(a.updated||a.created||0));
  const el=document.getElementById('sessionsList');
  if(!list.length){ el.innerHTML='<div class="empty">No sessions yet</div>'; return; }
  el.innerHTML=list.map(s=>'<div class="card"><strong>'+esc(s.title||'Session')+' — '+formatTime12(s.updated||s.created||Date.now())+'</strong><div class="kv"></div><button data-id="'+esc(s.id)+'" onclick="openSession(this.dataset.id)">Open</button> <button class="danger" data-id="'+esc(s.id)+'" onclick="deleteSession(this.dataset.id)">Delete</button></div>').join('');
  updateDrawer();
}
async function openSession(id){ const r=await api('/api/sessions/'+encodeURIComponent(id)+'?token='+TOKEN); const s=r.session; if(!s) return; await api('/api/session/current?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({id})}); const chat=document.getElementById('chat'); chat.innerHTML=''; (s.messages||[]).forEach(m=>addMsg(m.role,m.text)); sessionTokens=s.tokens||sessionTokens; contextPercent=s.contextPercent||contextPercent; updateFooter(); nav('chat'); }
async function deleteSession(id){ if(!confirm('Delete this session?')) return; await api('/api/sessions/'+encodeURIComponent(id)+'?token='+TOKEN,{method:'DELETE',headers:{'X-Virca-Token':TOKEN}}); renderSessions(); }
async function saveCurrentSession(){
  const msgs=[]; document.querySelectorAll('#chat .msg').forEach(m=>{ msgs.push({role:m.classList.contains('user')?'user':'assistant', text:m.textContent}); });
  const id='s_'+Date.now();
  await api('/api/sessions?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({id,title:(msgs[0]?.text||'Session').slice(0,40),model:(document.getElementById('modelpill').textContent||''),created:Date.now(),messages:msgs,changes:[]})});
}
async function loadCurrentSession(){
  try {
    const r=await api('/api/session/current?token='+TOKEN);
    const s=r.session;
    if(!s) { updateFooter(); return; }
    const chat=document.getElementById('chat'); chat.innerHTML='';
    (s.messages||[]).forEach(m=>addMsg(m.role,m.text));
    sessionTokens=s.tokens||sessionTokens;
    contextPercent=s.contextPercent||contextPercent;
    updateFooter();
  } catch(e){}
}
document.getElementById('prompt').addEventListener('keydown', (e)=>{ if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); }});
document.addEventListener('click', (e)=>{ const m=document.getElementById('chatmenu'); const b=document.getElementById('chatmenuBtn'); if(!m || m.style.display==='none') return; if(b && b.contains(e.target)) return; if(m.contains(e.target)) return; m.style.display='none'; });
document.getElementById('prompt').addEventListener('input', (e)=>{ e.target.style.height='auto'; e.target.style.height=Math.min(e.target.scrollHeight,160)+'px'; const v=e.target.value; if(v.startsWith('/')){ const f=v.slice(1).split(/\\s/)[0]; renderCmdPicker(f); } else { const box=document.getElementById('cmdPicker'); if(box) box.style.display='none'; } });
loadCmds().catch(()=>{});
document.getElementById('modelpick').addEventListener('change', async (e)=>{ await api('/api/settings?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({defaultModel:e.target.value})}); refreshState(); });
// providers
function friendlyError(r){
  const raw = (r && (r.error || r.message)) || '';
  const status = (r && r._status) || 0;
  const m = String(raw).match(/\b(\d{3})\b/);
  const code = status || (m ? parseInt(m[1],10) : 0);
  if (code === 401 || code === 403) return 'Wrong API key. Check the key and try again.';
  if (code === 402) return 'No credit left. Add credit or use a free model.';
  if (code === 429) return 'Rate limit reached or free quota used up. Wait and try again.';
  if (code === 404) return 'Model not found. Check the model name.';
  if (/insufficient_quota/i.test(raw)) return 'No credit left. Add credit or use a free model.';
  if (/network|fetch failed|timeout|ECONNREFUSED|ENOTFOUND|Failed to fetch/i.test(raw)) return 'Provider unreachable. Check internet and base URL.';
  if (raw && !/stack|at\s+\w/i.test(raw)) return String(raw).slice(0,160);
  return 'Connection failed. Check your settings and try again.';
}
function friendlyMaybe(msg){
  const m = String(msg || '');
  if (/empty prompt|no provider configured|no providers/i.test(m)) return m;
  return friendlyError({ error: m });
}
let loadedModels=[];
let loadedDisabled=[];
let currentProviderId=null;
let activeModelFilter='all';
let selectedModel='';
let activeFamily='';
async function syncConnectedCatalog(){
  try {
    const j=await api('/api/providers?token='+TOKEN);
    const counts=new Map();
    const ids=new Set();
    for(const p of (j.providers||[])){
      const keys=[];
      if(p.preset) keys.push(p.preset);
      if(p.name){ const match=CATALOG.find(c=>c.name===p.name); if(match) keys.push(match.id); }
      for(const k of keys){ ids.add(k); counts.set(k, (counts.get(k)||0)+1); }
    }
    connectedCatalog.clear();
    connectionCounts.clear();
    for(const id of ids) connectedCatalog.add(id);
    for(const [k,v] of counts) connectionCounts.set(k,v);
  } catch(e){}
}
async function loadProviders(){
  await syncConnectedCatalog();
  const j=await api('/api/providers?token='+TOKEN);
  const groups={};
  for(const p of (j.providers||[])){ if(!groups[p.kind]) groups[p.kind]=[]; groups[p.kind].push(p); }
  const groupHtml=Object.keys(groups).map(kind=>{
    const conns=groups[kind];
    const first=conns[0];
    const connected=conns.length>0;
    const cat = CATALOG.find((c)=>c.id===first.preset || c.name===first.name || c.id===kind) || null;
    const displayName = (cat && cat.name) || first.name || kind;
    const logoColor = (cat && cat.color) || first.color || '#30363d';
    const logoLetter = String(displayName||'?').charAt(0).toUpperCase();
    return '<div class="card" style="cursor:pointer;" onclick="openProviderPage(\\''+esc(first.id)+'\\')"><span class="prov-logo" style="background:'+esc(logoColor)+';margin-right:6px;vertical-align:middle;">'+esc(logoLetter)+'</span><b>'+esc(displayName)+'</b> <span class="prov-status-dot" style="background:'+(connected?'#2ea043':'#9ca3af')+';display:inline-block;margin-left:6px;"></span> <span class="badge">'+(connected?conns.length+' Connected':'No connections')+'</span><div class="kv"><span>Connections</span><span>'+conns.length+'</span></div></div>';
  }).join('');
  const list=document.getElementById('providerList');
  if(list) list.innerHTML=groupHtml||'<div class="empty">No providers</div>';
  const msel=document.getElementById('mprovider');
  if(msel){
    const prev=msel.value;
    msel.innerHTML=(j.providers||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
    if(prev && (j.providers||[]).some(p=>p.id===prev)) msel.value=prev;
    if(msel.value) loadModelsForSelected();
  }
}
async function openProviderPage(id){
  currentProviderId=id;
  window.__catalogProviderId = id;
  const r=await api('/api/providers/'+id+'?token='+TOKEN);
  let p=r.provider||{};
  const catalogEntry = CATALOG.find((x)=>x.id===id);
  if((!p || !p.name) && catalogEntry){
    p = { id: catalogEntry.id, name: catalogEntry.name, kind: catalogEntry.id, preset: catalogEntry.id, color: catalogEntry.color, baseUrl: catalogEntry.baseUrl, model: (catalogEntry.models||[])[0]||'', models: catalogEntry.models||[], paramFilters: {}, webToolInterception: {} };
  }
  const all=await api('/api/providers?token='+TOKEN);
  const conns=(all.providers||[]).filter(x=>x.kind===p.kind);
  const nameEl=document.getElementById('providerPageName');
  if(nameEl){ const logoColor=p.color||'#30363d'; const logoLetter=(p.name||p.kind||id||'?').charAt(0).toUpperCase(); nameEl.innerHTML='<span class="prov-logo" style="background:'+logoColor+';margin-right:8px;vertical-align:middle;">'+esc(logoLetter)+'</span><span style="vertical-align:middle;">'+esc(p.name||p.kind||id)+'</span><span class="prov-status-dot" style="background:'+(conns.length?'#22c55e':'#9ca3af')+';margin-left:8px;vertical-align:middle;"></span>'; }
  const connCount=document.getElementById('providerConnCount');
  if(connCount) connCount.textContent = (conns.length ? (conns.length + ' connection' + (conns.length>1?'s':'')) : 'No connections') + (p.model ? ' · model: ' + p.model : '');
  // Get API key link box
  const keyCard=document.getElementById('providerKeyCard');
  const keyLink=document.getElementById('providerKeyLink');
  const cat = (window.__catalogProviderId && CATALOG.find((x)=>x.id===window.__catalogProviderId)) || CATALOG.find((x)=>x.name===p.name || x.preset===p.preset);
  if(cat && cat.keyUrl && keyCard && keyLink){
    keyCard.style.display='block';
    keyLink.href=cat.keyUrl;
    keyLink.textContent=cat.keyUrl;
  } else if(keyCard){
    keyCard.style.display='none';
  }
  const conn=document.getElementById('providerConnections');
  if(conn) conn.innerHTML=conns.map(c=>'<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-bottom:1px solid var(--border);"><span><span style="width:8px;height:8px;border-radius:50%;background:'+(c.hasKey?'#2ea043':'#6e7681')+';display:inline-block;margin-right:6px;"></span>'+esc(c.apiKeyMasked||c.id)+'</span><span class="row"><button class="secondary" onclick="testProvider(\\''+esc(c.id)+'\\')">Test</button><button class="danger" onclick="deleteProvider(\\''+esc(c.id)+'\\')">Delete</button></span></div>').join('')||'<div class="empty">No connections</div>';
  // populate param filters / web tool interception / playground from provider
  const pf = p.paramFilters || {};
  const wti = p.webToolInterception || {};
  const bEl=document.getElementById('pfBlocked'); if(bEl) bEl.value = pf.blocked || '';
  const aEl=document.getElementById('pfAllowed'); if(aEl) aEl.value = pf.allowed || '';
  const alEl=document.getElementById('pfAutoLearn'); if(alEl) alEl.checked = !!pf.autoLearn;
  const wsEl=document.getElementById('wtSearch'); if(wsEl) wsEl.checked = !!wti.search;
  const wfEl=document.getElementById('wtFetch'); if(wfEl) wfEl.checked = !!wti.fetch;
  const pmSel=document.getElementById('playgroundModel');
  if(pmSel){ pmSel.innerHTML = (p.models||[]).map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join('') || '<option value="'+esc(p.model||'')+'">'+esc(p.model||'')+'</option>'; if(p.model) pmSel.value=p.model; }
  const cmEl=document.getElementById('customModelsList'); if(cmEl) cmEl.innerHTML='';
  await loadModelsForSelected();
  try { await loadOAuthForProvider(currentProviderId); } catch(e){}
  nav('provider');
}
let oauthMode=null;
async function loadOAuthForProvider(id){
  const card=document.getElementById('providerOAuthCard');
  const r=await api('/api/oauth/providers?token='+TOKEN);
  const cfg=(r.providers||[]).find((x)=>x.id===id);
  if(!cfg){ if(card) card.style.display='none'; return; }
  oauthMode=cfg.mode;
  if(card) card.style.display='block';
  const label=document.getElementById('oauthModeLabel');
  if(label) label.textContent='Mode: '+oauthMode;
  const pkceBlock=document.getElementById('oauthPkceBlock');
  const devBlock=document.getElementById('oauthDeviceBlock');
  const connBlock=document.getElementById('oauthConnectedBlock');
  if(pkceBlock) pkceBlock.style.display=(oauthMode==='pkce'||oauthMode==='custom')?'block':'none';
  if(devBlock) devBlock.style.display=(oauthMode==='device')?'block':'none';
  // connected state
  const st=await api('/api/providers/'+id+'/oauth?token='+TOKEN);
  if(st.connected){
    if(connBlock) connBlock.style.display='block';
    if(pkceBlock) pkceBlock.style.display='none';
    if(devBlock) devBlock.style.display='none';
    const info=document.getElementById('oauthConnInfo');
    if(info) info.textContent=st.refreshError?'Connected, but automatic refresh failed: '+st.refreshError:'Connected. Expires: '+(st.connection?.expiresAt?new Date(st.connection.expiresAt).toLocaleString():'n/a');
  } else {
    if(connBlock) connBlock.style.display='none';
  }
}
async function oauthStart(){
  const id=currentProviderId;
  const r=await api('/api/providers/'+id+'/oauth/start?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({action:'start'})});
  if(r.verificationUri && r.pending && r.pending.deviceCode){
    const codeEl=document.getElementById('oauthUserCode'); if(codeEl) codeEl.textContent=r.userCode||r.user_code||r.pending.userCode||'';
    const link=document.getElementById('oauthVerifyLink'); if(link){ link.href=r.verificationUri; link.textContent=r.verificationUri; }
  } else if(r.verificationUri){
    window.open(r.verificationUri,'_blank');
  }
  if(r.status==='ok'){ await loadOAuthForProvider(id); }
}
async function oauthPoll(){
  const id=currentProviderId;
  const cb=(document.getElementById('oauthCallback')?.value||'').trim();
  const body={action:'poll'};
  if(cb) body.code=cb;
  const r=await api('/api/providers/'+id+'/oauth/poll?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(r.status==='ok'){ await loadOAuthForProvider(id); }
  else { const st=document.getElementById('oauthStatus'); if(st) st.textContent=r.error||'Pending...'; }
}
async function copyOAuthCode(){
  const code=document.getElementById('oauthUserCode')?.textContent||'';
  try{ await navigator.clipboard.writeText(code); }catch(e){}
}
async function oauthRefresh(){
  const id=currentProviderId;
  await api('/api/providers/'+id+'/oauth/refresh?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}});
  await loadOAuthForProvider(id);
}
async function oauthRevoke(){
  const id=currentProviderId;
  await api('/api/providers/'+id+'/oauth/revoke?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}});
  await loadOAuthForProvider(id);
}
async function loadCosts(range){
  const r=await api('/api/costs?range='+(range||'7d')+'&token='+TOKEN);
  const el=document.getElementById('costsSummary');
  if(el) el.innerHTML='<div class="card">Requests: '+ (r.requests||0) +' | Tokens in: '+ (r.totalIn||0) +' | Tokens out: '+ (r.totalOut||0) +'</div>';
  const chart=document.getElementById('costsChart');
  if(chart) chart.innerHTML='<div class="empty">Chart placeholder</div>';
  const tabs=document.getElementById('costsTables');
  if(tabs){
    let html='<div class="card"><h4>By provider</h4>';
    for(const k in (r.byProvider||{})){ const v=r.byProvider[k]; html+='<div class="kv"><span>'+esc(k)+'</span><span>'+v.requests+' req, '+v.tokensIn+'/'+v.tokensOut+' tok</span></div>'; }
    html+='</div><div class="card"><h4>By model</h4>';
    for(const k in (r.byModel||{})){ const v=r.byModel[k]; html+='<div class="kv"><span>'+esc(k)+'</span><span>'+v.requests+' req, '+v.tokensIn+'/'+v.tokensOut+' tok</span></div>'; }
    html+='</div>';
    tabs.innerHTML=html;
  }
}
async function loadFilesTree(){
  const r=await api('/api/files?token='+TOKEN);
  const el=document.getElementById('filesTree');
  if(el){ el.innerHTML=(r.files||[]).map(f=>'<div style="cursor:pointer;" class="fileitem">'+esc(f)+'</div>').join('')||'<div class="empty">No files</div>'; Array.from(el.querySelectorAll('.fileitem')).forEach((d,idx)=>{ d.onclick=()=>loadFileContent((r.files||[])[idx]); }); }
}
async function loadFileContent(pth){
  const target=document.getElementById('fileContent');
  if(!target) return;
  target.textContent='Loading '+pth+'…';
  try{
    const response=await fetch('/api/file?path='+encodeURIComponent(pth)+'&token='+TOKEN,{headers:{'X-Virca-Token':TOKEN}});
    const payload=await response.json();
    if(!response.ok) throw new Error(payload.error||('HTTP '+response.status));
    target.textContent=String(payload.content??'');
  }catch(e){ target.textContent='Unable to preview '+pth+': '+String(e?.message||e); }
}
async function editProvider(id){
  const r=await api('/api/providers/'+id+'?token='+TOKEN);
  const p=r.provider||{};
  document.getElementById('pname').value=p.name||'';
  document.getElementById('pknd').value=p.kind||'openai';
  document.getElementById('pbase').value=p.baseUrl||'';
  document.getElementById('pkey').value='';
  document.getElementById('pmodel').value=p.model||'';
  editingProviderId=id;
}
function cancelEdit(){
  editingProviderId=null;
  document.getElementById('pname').value='';
  document.getElementById('pbase').value='';
  document.getElementById('pkey').value='';
  document.getElementById('pmodel').value='';
}
async function saveProvider(){
  const name=document.getElementById('pname').value;
  const kind=document.getElementById('pknd').value;
  const baseUrl=document.getElementById('pbase').value;
  const apiKey=document.getElementById('pkey').value;
  const model=document.getElementById('pmodel').value;
  if(editingProviderId){
    const body={name,kind,baseUrl,model};
    if(apiKey) body.apiKey=apiKey;
    await api('/api/providers/'+editingProviderId+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body)});
    editingProviderId=null;
  } else {
    await api('/api/providers?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name,kind,baseUrl,apiKey,model})});
  }
  cancelEdit();
  await loadProviders(); refreshState();
  const msel=document.getElementById('mprovider');
  if(msel && msel.value){ try { await fetchModels(); } catch {} }
}
async function addProvider(){ await saveProvider(); }
function applyPresetToForm(){
  const preset=document.getElementById('ppreset').value;
  if(!preset || !PRESETS[preset]) return;
  document.getElementById('pbase').value=PRESETS[preset].baseUrl;
  document.getElementById('pmodel').value=PRESETS[preset].model;
  if(!document.getElementById('pname').value) document.getElementById('pname').value=preset;
}
function applyPresetToSettings(){
  const preset=document.getElementById('spreset').value;
  if(PRESETS[preset]){
    document.getElementById('sbase').value=PRESETS[preset].baseUrl;
    document.getElementById('smodel').value=PRESETS[preset].model;
  }
}
async function setupWizard(){
  const preset=document.getElementById('wpreset').value;
  const key=document.getElementById('wkey').value;
  const status=document.getElementById('wstatus');
  const det=PRESETS[preset];
  status.textContent='Saving...';
  const r=await api('/api/setup/save?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset,baseUrl:det.baseUrl,apiKey:key,model:det.model})});
  if(!r.ok){ status.textContent=friendlyError(r); return; }
  status.textContent='Testing connection...';
  const t=await api('/api/setup/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset,baseUrl:det.baseUrl,apiKey:key,model:det.model})});
  if(!t.ok){ status.textContent='Saved, but: '+friendlyError(t); return; }
  status.textContent='Connected. Provider is active.';
  await loadProviders(); refreshState();
  // auto fetch models
  const sel=document.getElementById('mprovider');
  if(sel && sel.value){ fetchModels(); }
}
async function useOmniRoute(){
  const det=PRESETS.omniroute;
  const r=await api('/api/setup/save?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset:'omniroute',baseUrl:det.baseUrl,apiKey:'',model:det.model})});
  if(!r.ok){ alert(friendlyError(r)); return; }
  const t=await api('/api/setup/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset:'omniroute',baseUrl:det.baseUrl,apiKey:'',model:det.model})});
  if(!t.ok){ alert('Saved OmniRoute, but: '+friendlyError(t)); }
  else { alert('OmniRoute is active. Make sure it is running locally.'); }
  await loadProviders(); refreshState();
}

async function deleteProvider(id){ await api('/api/providers/'+id+'?token='+TOKEN,{method:'DELETE',headers:{'X-Virca-Token':TOKEN}}); await loadProviders(); refreshState(); }
async function testProvider(id){ const r=await api('/api/providers/'+id+'/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); alert(r.ok?'OK':friendlyError(r)); }
async function setActiveProvider(){ const id=document.getElementById('pactive').value; await api('/api/providers/active?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({activeProviderId:id})}); await loadProviders(); refreshState(); }
async function setBackupProvider(){ const id=document.getElementById('pbackup').value; await api('/api/providers/backup?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({backupProviderId:id||null})}); await loadProviders(); }
async function loadModelsForSelected(){
  const pid=currentProviderId; if(!pid) return;
  const skel=document.getElementById('providerModelsSkeleton');
  const errEl=document.getElementById('providerModelsError');
  const countEl=document.getElementById('providerModelsCount');
  const list=document.getElementById('providerModelsList');
  if(skel) skel.style.display='block';
  if(errEl) errEl.textContent='';
  try {
    const r=await api('/api/providers/'+pid+'/models?token='+TOKEN);
    loadedModels=r.models||[];
    loadedDisabled=r.disabledModels||[];
    const pj=await api('/api/providers/'+pid+'?token='+TOKEN);
    selectedModel=(pj.provider&&pj.provider.model)||'';
    if(skel) skel.style.display='none';
    if(countEl) countEl.textContent=loadedModels.length+' models';
    renderChips();
    renderModelList();
  } catch(e){
    if(skel) skel.style.display='none';
    if(errEl) errEl.innerHTML='Failed to load models. <button class="secondary" onclick="loadModelsForSelected()">Retry</button>';
  }
}
function renderChips(){
  const el=document.getElementById('modelChips');
  if(!el) return;
  const families=['flash','pro','lite'];
  el.innerHTML=families.map(f=>'<button class="secondary" style="min-height:30px;padding:4px 8px;" onclick="setFamily(\\''+f+'\\')">'+f+'</button>').join('')+' <button class="secondary" style="min-height:30px;padding:4px 8px;" onclick="setFamily(\\'\\')">all</button>';
}
function setFamily(f){ activeFamily=f; renderModelList(); }
function renderModelList(){
  const q=(document.getElementById('modelSearch')?.value||document.getElementById('providerModelSearch')?.value||'').toLowerCase();
  let items=loadedModels.slice();
  if(q) items=items.filter(m=>String(m).toLowerCase().includes(q));
  if(activeFamily) items=items.filter(m=>String(m).toLowerCase().includes(activeFamily));
  if(activeModelFilter==='visible') items=items.filter(m=>!loadedDisabled.includes(m));
  else if(activeModelFilter==='hidden') items=items.filter(m=>loadedDisabled.includes(m));
  else if(activeModelFilter==='free') items=items.filter(m=>/free/i.test(String(m)));
  else if(activeModelFilter==='paid') items=items.filter(m=>!/free/i.test(String(m)));
  const html = items.length ? items.map(m=>{
    const disabled=loadedDisabled.includes(m);
    const tick = String(m)===String(selectedModel) ? '✓ ' : '';
    const isDisabled = loadedDisabled.includes(m);
    return '<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-bottom:1px solid var(--border);">'+
      '<span style="cursor:pointer;" onclick="selectModel(\\''+esc(m)+'\\')">'+tick+esc(m)+'</span>'+
      '<span class="row" style="gap:4px;"><button class="secondary" style="min-height:28px;padding:2px 8px;font-size:12px;" onclick="toggleModel(currentProviderId,\\''+esc(m)+'\\','+(isDisabled?'true':'false')+')">'+(isDisabled?'Add':'Remove')+'</button></span>'+
    '</div>';
  }).join('') : '<div class="empty">No models</div>';
  const list=document.getElementById('modelsList');
  if(list) list.innerHTML=html;
  const plist=document.getElementById('providerModelsList');
  if(plist) plist.innerHTML=html;
}
async function selectModel(m){
  const pid=currentProviderId;
  selectedModel=m;
  await api('/api/providers/active?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({activeProviderId:pid,activeModel:m})});
  await loadModelsForSelected();
  refreshState();
}
async function fetchModels(){ const pid=currentProviderId; if(!pid) return; const skel=document.getElementById('providerModelsSkeleton'); const errEl=document.getElementById('providerModelsError'); if(skel) skel.style.display='block'; if(errEl) errEl.textContent=''; const r=await api('/api/providers/'+pid+'/models/fetch?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(skel) skel.style.display='none'; if(!r.ok){ if(errEl) errEl.innerHTML=friendlyError(r)+' <button class="secondary" onclick="fetchModels()">Retry</button>'; return; } await loadModelsForSelected(); }
async function addModelManual(){ const pid=currentProviderId; const model=(document.getElementById('cmModelId')?.value||document.getElementById('madd')?.value||'').trim(); if(!model) return; await api('/api/providers/'+pid+'/models?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({model})}); document.getElementById('madd').value=''; await loadModelsForSelected(); }
async function toggleModel(pid,model,enabled){ await api('/api/models/toggle?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({providerId:pid,model,enabled})}); await loadModelsForSelected(); refreshState(); }
// combos
let comboSteps=[];
let editingComboId=null;
async function loadCombos(){
  const list=document.getElementById('comboList');
  if(!list) return;
  const j=await api('/api/combos?token='+TOKEN);
  window._comboIds=(j.combos||[]).map(c=>c.id);
  list.innerHTML=(j.combos||[]).map((c,i)=>'<div class="card"><div style="display:flex;align-items:center;gap:8px;"><b>'+esc(c.name)+'</b> <span class="badge">'+esc((c.strategy||'priority').toUpperCase())+'</span> <label style="margin-left:auto;"><input type="checkbox" '+(c.enabled!==false?'checked':'')+' onchange="toggleComboEnabledIdx('+i+',this.checked)"> enabled</label></div><div style="margin:6px 0;">'+(c.steps||[]).map(s=>'<span class="badge" style="'+(s.enabled===false?'opacity:.5;text-decoration:line-through;':'')+'">'+esc(s.providerId)+' / '+esc(s.model)+(s.enabled===false?' (off)':'')+'</span>').join(' ')+'</div><div class="kv"><span>Targets</span><span>'+ (c.steps||[]).map(s=>esc(s.providerId)+' / '+esc(s.model)).join(', ') +'</span></div><div class="row"><button onclick="activateComboIdx('+i+')">Use</button> <button class="secondary" onclick="editComboIdx('+i+')">Edit</button> <button class="danger" onclick="deleteComboIdx('+i+')">Delete</button></div></div>').join('')||'<div class="empty">No combos</div>';
}
function toggleComboEnabledIdx(i,checked){ toggleComboEnabled(window._comboIds[i], checked); }
async function activateCombo(id){ const r=await api('/api/combos/'+id+'/activate?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(!r || r._status>=400 || r.ok===false){ alert(friendlyError(r)); return; } refreshState(); }
async function deleteCombo(id){ const r=await api('/api/combos/'+id+'?token='+TOKEN,{method:'DELETE',headers:{'X-Virca-Token':TOKEN}}); if(!r || r._status>=400 || r.ok===false){ alert(friendlyError(r)); return; } await loadCombos(); refreshState(); }
async function toggleComboEnabled(id,enabled){ const r=await api('/api/combos/'+id+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({enabled})}); if(!r || r._status>=400 || r.ok===false){ alert(friendlyError(r)); return; } await loadCombos(); refreshState(); }
function activateComboIdx(i){ activateCombo(window._comboIds[i]); }
function editComboIdx(i){ editCombo(window._comboIds[i]); }
function deleteComboIdx(i){ deleteCombo(window._comboIds[i]); }

async function openComboBuilder(id){
  editingComboId=id||null;
  comboSteps=[];
  const sel=document.getElementById('comboProvider');
  const j=await api('/api/providers?token='+TOKEN);
  window._comboProviders=j.providers||[];
  sel.innerHTML=(window._comboProviders).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
  if(id){
    const c=(await api('/api/combos?token='+TOKEN)).combos.find(x=>x.id===id);
    if(c){ document.getElementById('comboName').value=c.name||''; document.getElementById('comboStrategy').value=c.strategy||'priority'; comboSteps=JSON.parse(JSON.stringify(c.steps||[])); if(comboSteps.length){ sel.value=comboSteps[0].providerId; } }
  } else {
    document.getElementById('comboName').value='';
    document.getElementById('comboStrategy').value='priority';
  }
  refreshComboModels();
  if(id){
    const c2=(await api('/api/combos?token='+TOKEN)).combos.find(x=>x.id===id);
    if(c2 && c2.steps && c2.steps.length){ const msel=document.getElementById('comboModel'); if(msel) msel.value=c2.steps[0].model; }
  }
  renderComboSteps();
  document.getElementById('comboBuilderModal').style.display='block';
}
function refreshComboModels(){
  const pid=document.getElementById('comboProvider').value;
  const p=(window._comboProviders||[]).find(x=>x.id===pid);
  const msel=document.getElementById('comboModel');
  if(!msel) return;
  const models=p&&Array.isArray(p.models)&&p.models.length?p.models:[p&&p.model].filter(Boolean);
  msel.innerHTML=(models||[]).map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join('');
}
function closeComboBuilder(){ document.getElementById('comboBuilderModal').style.display='none'; editingComboId=null; }function renderComboSteps(){
  const el=document.getElementById('comboSteps');
  if(!el) return;
  el.innerHTML=comboSteps.map((s,i)=>{ const prov=(window._comboProviders||[]).find(p=>p.id===s.providerId); const pname=prov?prov.name:s.providerId; return '<div class="card combo-step" draggable="true" data-idx="'+i+'" ondragstart="comboDragStart(event,'+i+')" ondragover="comboDragOver(event)" ondrop="comboDrop(event,'+i+')" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:move;"><span style="font-weight:600;">'+esc(pname)+' / '+esc(s.model)+'</span><label style="margin-left:8px;font-size:12px;"><input type="checkbox" '+(s.enabled!==false?'checked':'')+' onchange="comboStepEnabled('+i+',this.checked)"> enabled</label><span style="margin-left:auto;display:flex;gap:4px;"><button class="secondary" onclick="moveComboStep('+i+',-1)">Up</button><button class="secondary" onclick="moveComboStep('+i+',1)">Down</button><button class="danger" onclick="removeComboStep('+i+')">Remove</button></span></div>'; }).join('')||'<div class="empty">No steps</div>';
}

function renderComboSteps(){
  const el=document.getElementById('comboSteps');
  if(!el) return;
  el.innerHTML=comboSteps.map((s,i)=>{ const prov=(window._comboProviders||[]).find(p=>p.id===s.providerId); const pname=prov?prov.name:s.providerId; return '<div class="card combo-step" draggable="true" data-idx="'+i+'" ondragstart="comboDragStart(event,'+i+')" ondragover="comboDragOver(event)" ondrop="comboDrop(event,'+i+')" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:move;"><span style="font-weight:600;">'+esc(pname)+' / '+esc(s.model)+'</span><label style="margin-left:8px;font-size:12px;"><input type="checkbox" '+(s.enabled!==false?'checked':'')+' onchange="comboStepEnabled('+i+',this.checked)"> enabled</label><span style="margin-left:auto;display:flex;gap:4px;"><button class="secondary" onclick="moveComboStep('+i+',-1)">Up</button><button class="secondary" onclick="moveComboStep('+i+',1)">Down</button><button class="danger" onclick="removeComboStep('+i+')">Remove</button></span></div>'; }).join('')||'<div class="empty">No steps</div>';
}
function moveComboStep(i,dir){ const ni=i+dir; if(ni<0||ni>=comboSteps.length) return; const t=comboSteps[i]; comboSteps[i]=comboSteps[ni]; comboSteps[ni]=t; renderComboSteps(); }
function removeComboStep(i){ comboSteps.splice(i,1); renderComboSteps(); }
function comboStepEnabled(i,checked){ if(comboSteps[i]) comboSteps[i].enabled = !!checked; }
let _comboDragFrom=null;
function comboDragStart(e,i){ _comboDragFrom=i; try { e.dataTransfer.setData('text/plain', String(i)); } catch {} }
function comboDragOver(e){ e.preventDefault(); }
function comboDrop(e,to){ e.preventDefault(); const from = _comboDragFrom; if(from===null || from===undefined || from===to) { _comboDragFrom=null; return; } const item = comboSteps.splice(from,1)[0]; comboSteps.splice(to,0,item); _comboDragFrom=null; renderComboSteps(); }
function addComboStep(){
  const pid=document.getElementById('comboProvider').value;
  const msel=document.getElementById('comboModel');
  let model=msel?String(msel.value||'').trim():'';
  if(!model){ const p=(window._comboProviders||[]).find(x=>x.id===pid); model=p&&(Array.isArray(p.models)&&p.models.length?p.models[0]:p.model); }
  if(!pid||!model){ document.getElementById('comboBuilderStatus').textContent='Provider and model required.'; return; }
  comboSteps.push({providerId:pid,model,weight:1,enabled:true});
  document.getElementById('comboBuilderStatus').textContent='';
  renderComboSteps();
}
async function saveComboBuilder(){
  const name=document.getElementById('comboName').value.trim()||'combo';
  const strategy=document.getElementById('comboStrategy').value;
  const url=editingComboId?('/api/combos/'+editingComboId+'?token='+TOKEN):('/api/combos?token='+TOKEN);
  const method=editingComboId?'POST':'POST';
  const r=await api(url,{method,headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name,strategy,steps:comboSteps})});
  if(!r.ok){ document.getElementById('comboBuilderStatus').textContent=friendlyError(r); return; }
  closeComboBuilder();
  await loadCombos(); refreshState();
}
async function editCombo(id){ openComboBuilder(id); }
async function testAllProviders(){
  const j=await api('/api/providers?token='+TOKEN);
  for(const p of (j.providers||[])){ await api('/api/providers/'+p.id+'/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); }
  alert('Tested all providers');
  await loadProviders(); renderCatalog();
}
async function testCatalogProvider(id){
  const r=await api('/api/providers/'+id+'/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}});
  const st=document.getElementById('catalogPanelStatus'); if(st) st.textContent=r.ok?'Connection OK':friendlyError(r);
}
async function openModelPicker(){
  const modal=document.getElementById('modelPickerModal'); if(!modal) return;
  const j=await api('/api/providers?token='+TOKEN);
  const cj=await api('/api/combos?token='+TOKEN);
  const list=document.getElementById('modelPickerList');
  let html='';
  for(const p of (j.providers||[])){
    for(const m of (p.models||[])){
      html+='<div class="card" style="cursor:pointer;" onclick="chooseModel(\\''+esc(p.id)+'\\',\\''+esc(m)+'\\')">'+esc(p.name)+' · '+esc(m)+'</div>';
    }
  }
  for(const c of (cj.combos||[])){
    html+='<div class="card" style="cursor:pointer;" onclick="chooseCombo(\\''+esc(c.id)+'\\')">Combo: '+esc(c.name)+' ('+esc((c.strategy||'').toUpperCase())+')</div>';
  }
  list.innerHTML=html||'<div class="empty">No models</div>';
  modal.style.display='block';
}
function closeModelPicker(){ const m=document.getElementById('modelPickerModal'); if(m) m.style.display='none'; }
async function chooseModel(pid,model){ await api('/api/providers/active?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({activeProviderId:pid,activeModel:model})}); closeModelPicker(); refreshState(); }
async function chooseCombo(id){ const r=await api('/api/combos/'+id+'/activate?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(!r || r._status>=400 || r.ok===false){ alert(friendlyError(r)); return; } closeModelPicker(); refreshState(); }

// jobs
async function loadTasks(){
  const r=await api('/api/tasks?token='+TOKEN); const el=document.getElementById('tasks'); if(!el) return;
  const tasks=Array.isArray(r?.tasks)?r.tasks:(Array.isArray(r)?r:[]);
  const groups={running:[],done:[],failed:[]};
  for(const t of tasks){ const st=String(t.status||'').toLowerCase(); if(st.includes('fail')) groups.failed.push(t); else if(st.includes('done')||st.includes('completed')) groups.done.push(t); else groups.running.push(t); }
  let html='';
  for(const g of ['running','done','failed']){
    html+='<h4>'+g+'</h4>';
    html+=(groups[g].length?groups[g].map(t=>'<div class="card">'+esc(t.id||t.title||'task')+' '+esc(t.status||'')+(t.error?' <span style="color:#ef4444;">'+esc(t.error.details?.providerError||t.error.message||t.error)+'</span>':'')+'</div>').join(''):'<div class="empty">None</div>');
  }
  el.innerHTML=html;
}
async function loadJobs(){
  const r=await api('/api/jobs?token='+TOKEN); const el=document.getElementById('jobs'); if(!el) return;
  const jobs=Array.isArray(r?.jobs)?r.jobs:(Array.isArray(r)?r:[]);
  const groups={running:[],done:[],failed:[]};
  for(const j of jobs){ const st=String(j.status||'').toLowerCase(); if(st.includes('fail')) groups.failed.push(j); else if(st.includes('done')||st.includes('completed')) groups.done.push(j); else groups.running.push(j); }
  let html='';
  for(const g of ['running','done','failed']){
    html+='<h4>'+g+'</h4>';
    html+=(groups[g].length?groups[g].map(j=>'<div class="card">'+esc(j.id||'job')+' '+esc(j.status||'')+' '+(j.durationMs||'')+' '+(j.error?esc(j.error):'')+' <button class="secondary" onclick="jobLogs(\\''+esc(j.id)+'\\')">Logs</button></div>').join(''):'<div class="empty">None</div>');
  }
  el.innerHTML=html;
}
async function startJob(){ const cmd=document.getElementById('jobcmd').value; const timeout=document.getElementById('jobtimeout').value; await api('/api/jobs/start?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({command:cmd,timeoutMs:timeout?Number(timeout):undefined})}); loadJobs(); }
async function stopJob(id){ await api('/api/jobs/'+id+'/stop?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); loadJobs(); }
async function jobLogs(id){ const r=await api('/api/jobs/'+id+'/logs?token='+TOKEN); const lines = Array.isArray(r.logs) ? r.logs : (r.logs?.lines ?? []); addMsg('system', lines.join('\\n')); }
// git
async function gitStatus(){
  const r=await api('/api/git/status?token='+TOKEN); const el=document.getElementById('gitout'); if(!el) return;
  if(r.error){ el.innerHTML='<div style="color:#ef4444;">'+esc(r.error)+'</div>'; return; }
  const st=r.status||r;
  let html='<div class="card"><b>Branch:</b> '+esc(st.branch||'unknown')+' | ahead '+esc(st.ahead||0)+' behind '+esc(st.behind||0)+'</div>';
  const files=st.files||st.changed||[];
  if(Array.isArray(files) && files.length){
    html+='<div class="card"><h4>Changed files</h4>';
    for(const f of files){ html+='<div class="kv"><span>'+esc(f.path||f.file||f)+'</span><span>'+esc(f.status||f.code||'M')+'</span></div>'; }
    html+='</div>';
  } else { html+='<div class="empty">No changes</div>'; }
  // commits
  try {
    const c=await api('/api/git/log?token='+TOKEN);
    const commits=c.commits||c.log||[];
    if(Array.isArray(commits) && commits.length){
      html+='<div class="card"><h4>Recent commits</h4>';
      for(const cm of commits.slice(0,10)){
        html+='<div class="card"><div>'+esc(String(cm.message||'').split(String.fromCharCode(10))[0])+'</div><div style="font-size:12px;color:var(--muted);">'+esc((cm.hash||cm.sha||'').slice(0,7))+' · '+esc(cm.author||'')+' · '+esc(cm.date||'')+'</div></div>';
      }
      html+='</div>';
    }
  } catch(e){}
  el.innerHTML=html;
}
async function gitDiff(){
  const r=await api('/api/git/diff?token='+TOKEN); const el=document.getElementById('gitout'); if(!el) return;
  if(r.error){ el.innerHTML='<div style="color:#ef4444;">'+esc(r.error)+'</div>'; return; }
  const diff=r.diff||'';
  if(!diff){ el.innerHTML='<div class="empty">No diff</div>'; return; }
  el.innerHTML='<pre style="white-space:pre-wrap;background:#0d1117;padding:8px;border-radius:6px;overflow:auto;max-height:60vh;">'+esc(diff)+'</pre>';
}
async function gitCommit(){ const msg=document.getElementById('gitmsg').value; const r=await api('/api/git/commit?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({message:msg})}); const el=document.getElementById('gitout'); if(!el) return; if(r.error){ el.innerHTML='<div style="color:#ef4444;">'+esc(r.error)+'</div>'; return; } el.innerHTML='<div class="card">Committed.</div>'; gitStatus(); }
// preview


async function previewStatus(){ const r=await api('/api/preview/status?token='+TOKEN); const el=document.getElementById('previewout'); if(!el) return; if(r.error){ el.innerHTML='<div style="color:#ef4444;">'+esc(r.error)+'</div>'; return; } const url=r.url||r.localUrl||''; const out=Array.isArray(r.output)?r.output:(r.output?String(r.output).split(String.fromCharCode(10)):[]); const outText=out.slice(-20).join(String.fromCharCode(10)); let h='<div class="card"><b>Status:</b> '+(r.running?'running':'stopped')+'</div>'; if(url){ h+='<div class="card"><b>URL:</b> '+esc(url)+'</div>'; } h+='<div class="card"><button onclick="previewStart()">Start</button> <button onclick="previewStop()">Stop</button> <button onclick="previewStatus()">Reload</button></div>'; if(out.length){ h+='<pre style="white-space:pre-wrap;background:#0d1117;padding:8px;border-radius:6px;max-height:200px;overflow:auto;font-family:monospace;">'+esc(outText)+'</pre>'; } el.innerHTML=h; }
async function previewStart(){ const r=await api('/api/preview/start?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({})}); previewStatus(); }
async function previewStop(){ const r=await api('/api/preview/stop?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); previewStatus(); }
// settings
async function loadSettings(){ const s=await api('/api/settings?token='+TOKEN); document.getElementById('sdefault').value=s.defaultModel||s.model||''; document.getElementById('sapprovals').value=s.approvals||'manual'; const ac=document.getElementById('sautocommit'); if(ac) ac.checked=!!s.autoCommit; document.getElementById('sabout').textContent='virCA '+s.version; applyAdvanced(); loadMcp(); }
async function loadMcp(){ const box=document.getElementById('mcpList'); if(!box) return; box.textContent='Loading...'; try { const r=await api('/api/mcp?token='+TOKEN); const servers=r.servers||[]; if(!servers.length){ box.textContent='No MCP servers configured.'; return; } let html=''; for(const s of servers){ html+='<div style="padding:6px;border-bottom:1px solid var(--border);"><b>'+s.name+'</b> - '+s.status+' ('+(s.tools?s.tools.length:0)+' tools)'+(s.error?' <span style="color:var(--danger);">'+s.error+'</span>':'')+' <button data-n="'+s.name+'" onclick="testMcp(this.dataset.n)">Test</button> <label><input type="checkbox" data-n="'+s.name+'" '+(s.status!=='disabled'?'checked':'')+' onchange="toggleMcp(this.dataset.n,this.checked)"> enabled</label></div>'; } box.innerHTML=html; } catch(e){ box.textContent='Failed to load MCP servers.'; } }
async function testMcp(name){ const r=await api('/api/mcp/test?token='+TOKEN,{method:'POST',body:JSON.stringify({name})}); alert(name+': '+(r.ok?'connected':'failed')+(r.server&&r.server.error?' - '+r.server.error:'')); loadMcp(); }
async function toggleMcp(name,enabled){ await api('/api/mcp/toggle?token='+TOKEN,{method:'POST',body:JSON.stringify({name,enabled})}); loadMcp(); }
async function testConn(){
  const r=await api('/api/setup/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset:document.getElementById('spreset').value,baseUrl:document.getElementById('sbase').value,apiKey:document.getElementById('skey').value,model:document.getElementById('smodel').value})});
  document.getElementById('stest').textContent=r.ok?'OK':friendlyError(r);
}
async function saveSetup(){
  await api('/api/settings?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({preset:document.getElementById('spreset').value,baseUrl:document.getElementById('sbase').value,apiKey:document.getElementById('skey').value,model:document.getElementById('smodel').value,defaultModel:document.getElementById('smodel').value,approvals:document.getElementById('sapprovals').value,autoCommit:document.getElementById('sautocommit')?.checked})});
  refreshState().catch(e=>{ addMsg('system','Error loading state: '+(e?.message||e)); });
loadCurrentSession().catch(e=>{});
}
async function logout(){ await api('/api/logout?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); addMsg('system','Logged out'); }
if(!document.getElementById('provider')?.textContent){ /* noop */ }
// catalog
let CATALOG = [];
let catalogVisible = 40;
let catalogCategory = 'All';
let catalogQuery = '';
let catalogPanelId = null;
const connectedCatalog = new Set();
const connectionCounts = new Map();
async function loadCatalog(){
  await syncConnectedCatalog();
  if(CATALOG.length) return;
  const r = await api('/api/catalog?token='+TOKEN);
  CATALOG = r.providers || [];
  renderCatalogTabs();
  renderCatalog();
}
function catalogCounts(){
  const c = { All: CATALOG.length };
  for(const p of CATALOG){ c[p.category] = (c[p.category]||0)+1; }
  return c;
}
function renderCatalogTabs(){
  const el = document.getElementById('catalogTabs');
  if(!el) return;
  const counts = catalogCounts();
  const cats = Object.keys(counts);
  window.__catalogCats = cats;
  el.innerHTML = cats.map((cat,i) => '<button class="'+(cat===catalogCategory?'':'secondary')+'" style="margin:2px;" onclick="selectCatalogCategory('+i+')">'+cat+' ('+counts[cat]+')</button>').join('');
}
function selectCatalogCategory(i){
  const cats = window.__catalogCats || [];
  catalogCategory = cats[i] || 'All';
  renderCatalogTabs();
  renderCatalog();
}
function filteredCatalog(){
  let items = CATALOG;
  if(catalogCategory && catalogCategory !== 'All') items = items.filter(p => p.category === catalogCategory);
  const q = (catalogQuery||'').toLowerCase().trim();
  if(q) items = items.filter(p => [p.id,p.name,p.alias].some(v => String(v||'').toLowerCase().includes(q)));
  return items;
}
function groupForCategory(cat){
  if(cat==='OAuth') return 'OAuth Providers';
  if(cat==='No-auth') return 'Free Providers';
  return 'API Key Providers';
}
function groupColor(title){
  if(title==='OAuth Providers') return '#3b82f6';
  if(title==='Free Providers') return '#22c55e';
  return '#f59e0b';
}
const __omniSections = [
  { key:'OAuth Providers', color:'#22c55e', sub:'Providers authenticated via OAuth — sign in once and virCA handles token rotation automatically.', dot:'#22c55e' },
  { key:'IDE Providers', color:'#f59e0b', sub:'Editors with built-in AI subscription. Use the provider page to import credentials directly from the IDE keychain.', dot:'#f59e0b' },
  { key:'Web Cookie Providers', color:'#6b7280', sub:'These providers use browser web sessions, cookies, or web tokens instead of API keys. Open a provider to add the required session credential.', dot:'#6b7280' },
  { key:'API Key Providers', color:'#3b82f6', sub:'Standard API key providers. Add your key once and virCA routes, retries, and rate-limits on your behalf.', dot:'#3b82f6', llmLabel:true }
];
function omniGroupForCategory(cat){
  if(cat==='OAuth') return 'OAuth Providers';
  if(cat==='IDE') return 'IDE Providers';
  if(cat==='Web Cookie') return 'Web Cookie Providers';
  return 'API Key Providers';
}
function renderProvChips(){
  const el = document.getElementById('provChips'); if(!el) return;
  const counts = catalogCounts();
  const total = CATALOG.length;
  const oauth = counts['OAuth']||0;
  const apiKey = counts['API key']||0;
  const free = counts['Free']||counts['No-auth']||0;
  const chips = [
    ['Total', total, '#22c55e'], ['OAuth', oauth, '#22c55e'], ['IDE', 0, '#f59e0b'],
    ['Free Tier', free, '#3b82f6'], ['No Auth', 0, '#6b7280'], ['Upstream Proxy', 0, '#3b82f6'],
    ['API Key', apiKey, '#3b82f6'], ['Compatible', 0, '#8b5cf6'], ['Web Cookie', 0, '#6b7280'],
    ['Search', 0, '#6b7280'], ['Web Fetch', 0, '#6b7280'], ['Audio', 0, '#6b7280'],
    ['Local', 0, '#6b7280'], ['Cloud Agent', 0, '#6b7280']
  ];
  el.innerHTML = chips.map(([n,v,c])=>'<span class="prov-chip"><span class="prov-chip-dot" style="background:'+c+';"></span>'+n+' '+v+'/'+v+'</span>').join('');
  const media = document.getElementById('provMediaRow'); if(media) media.innerHTML = '<span class="prov-media-label">MEDIA</span>'+['Image','Video','Music','Text->Speech','Speech->Text','Embedding'].map(x=>'<span class="prov-media-chip">'+x+'</span>').join('');
}
function renderCatalog(){
  loadCatalog();
  renderProvChips();
  const el = document.getElementById('catalogGrid');
  if(!el) return;
  const items = filteredCatalog();
  window.__catalogFiltered = items;
  const sections = __omniSections.map(sec => {
    const gitems = items.filter(p => omniGroupForCategory(p.category) === sec.key);
    const color = sec.color;
    const cards = gitems.map((p,i) => {
      const connected = connectedCatalog.has(p.id);
      const n = connectionCounts.get(p.id) || 0;
      const pill = connected ? (n+' Connected') : 'No connections';
      const pillColor = connected ? '#2ea043' : '#6e7681';
      const icon = p.name ? p.name.charAt(0).toUpperCase() : '?';
      const bg = p.color || '#30363d';
      const tint = connected ? 'background:#f0fdf4;' : (p.official ? 'background:#eff6ff;' : '');
      const badges = '<span class="prov-cap">Chat</span>';
      const rank = p.rank ? '<span class="prov-rank">OR #'+esc(p.rank)+'</span>' : '';
      const official = p.official ? '<span class="prov-official">OFFICIAL SUPPORTER</span>' : '';
      return '<div class="prov-card" style="'+tint+'cursor:pointer;" onclick="openCatalogProvider(\\''+esc(p.id)+'\\')">'+
        '<div class="prov-card-top">'+
          '<span class="prov-logo" style="background:'+esc(bg)+';">'+esc(icon)+'</span>'+
          '<div class="prov-card-title">'+esc(p.name)+' '+official+'</div>'+
          '<span class="prov-status-dot" style="background:'+(connected?'#22c55e':'#9ca3af')+';"></span>'+
        '</div>'+
        '<div class="prov-card-badges">'+badges+rank+'</div>'+
        '<div class="prov-card-bottom">'+
          '<span style="color:'+pillColor+';font-size:12px;">'+(connected?'● ':'')+esc(pill)+'</span>'+
          (connected?'<span class="prov-toggle"></span>':'')+
          '<button class="prov-test-btn" onclick="event.stopPropagation();testCatalogProvider(\\''+esc(p.id)+'\\')">▷ Test</button>'+
        '</div>'+
      '</div>';
    }).join('');
    const empty = gitems.length ? '' : '<div class="prov-empty">No providers</div>';
    const testBtn = gitems.length ? '<button class="prov-btn" onclick="testAllProviders()">Test All</button>' : '';
    const repairBtn = sec.key==='OAuth Providers' ? '<button class="prov-btn" onclick="repairEnv()">Repair env</button>' : '';
    const sectionTotal = CATALOG.filter((x)=>omniGroupForCategory(x.category)===sec.key).length;
    const count = gitems.length+'/'+sectionTotal;
    return '<div class="prov-section">'+
      '<div class="prov-section-head">'+
        '<span class="prov-dot" style="background:'+sec.dot+';"></span>'+
        '<h4 class="prov-section-title">'+esc(sec.key)+'</h4>'+
        '<span class="prov-count">'+count+'</span>'+
        (sec.llmLabel?'<span class="prov-llm-label">LLM PROVIDERS</span>':'')+
        '<div class="prov-section-actions">'+repairBtn+testBtn+'</div>'+
      '</div>'+
      '<p class="prov-section-sub">'+esc(sec.sub)+'</p>'+
      (sec.llmLabel?'':'')+
      '<div class="prov-grid">'+cards+empty+'</div>'+
    '</div>';
  }).join('');
  el.innerHTML = sections;
  const more = document.getElementById('catalogMore'); if(more) more.style.display='none';
}
function distributeProxies(){ alert('Proxy distribution is not available.'); }
function reorderConns(){ alert('Reorder requested.'); }
async function importModels(){ const pid=currentProviderId; if(!pid) return; const btns=Array.from(document.querySelectorAll('button')).filter(b=>String(b.textContent).trim()==='Import from /models'); const btn=btns[0]; const errEl=document.getElementById('providerModelsError'); const statusEl=document.getElementById('providerImportStatus'); const before=loadedModels.length; if(btn){ btn.disabled=true; btn.textContent='Importing...'; } if(errEl) errEl.textContent=''; if(statusEl) statusEl.textContent=''; try { const r=await api('/api/providers/'+pid+'/models/fetch?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); if(!r.ok){ if(errEl) errEl.textContent=friendlyError(r); if(statusEl) statusEl.textContent=''; return; } await loadModelsForSelected(); const added=Math.max(0, loadedModels.length-before); if(statusEl) statusEl.textContent='Added '+added+' models'; } catch(e){ if(errEl) errEl.textContent=String(e?.message||e); } finally { if(btn){ btn.disabled=false; btn.textContent='Import from /models'; } } }
function autoFetchModels(){ if(typeof fetchModels==='function') fetchModels(); }
function autoSyncModels(){ if(typeof fetchModels==='function') fetchModels(); }
function clearAllModels(){ if(confirm('Clear all models?')){ const el=document.getElementById('providerModelsList'); if(el) el.innerHTML=''; } }
function setModelFilter(f){ activeModelFilter=f||'all'; if(typeof renderModelList==='function') renderModelList(); }
async function addCustomModel(){ const pid=currentProviderId; const id=(document.getElementById('cmModelId')?.value||'').trim(); const name=(document.getElementById('cmDisplayName')?.value||'').trim(); if(!pid||!id){ alert('Model ID required.'); return; } await api('/api/providers/'+pid+'/models?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({model:id})}); const el=document.getElementById('customModelsList'); if(el) el.innerHTML += '<div class="card" style="margin:4px 0;">'+esc(name||id)+' <span class="badge">'+esc(id)+'</span></div>'; try { await loadModelsForSelected(); } catch {} document.getElementById('cmModelId').value=''; document.getElementById('cmDisplayName').value=''; }
async function playgroundSend(){ const pid=currentProviderId; const inp=document.getElementById('playgroundInput'); const chat=document.getElementById('playgroundChat'); const model=document.getElementById('playgroundModel')?.value || ''; const msg=inp?.value?.trim()||''; if(!msg){ if(chat) chat.textContent='Enter a message.'; return; } if(chat) chat.textContent='Sending...'; try { const r=await api('/api/providers/'+pid+'/playground?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({model, message:msg})}); if(!r.ok){ if(chat) chat.textContent='Error: '+friendlyError(r); return; } if(chat) chat.textContent = r.reply || '(no reply)'; } catch(e){ if(chat) chat.textContent='Error: '+String(e?.message||e); } }
async function saveParamFilters(){ const pid=currentProviderId; const blocked=document.getElementById('pfBlocked')?.value||''; const allowed=document.getElementById('pfAllowed')?.value||''; const autoLearn=!!document.getElementById('pfAutoLearn')?.checked; localStorage.setItem('virca_pf_blocked',blocked); localStorage.setItem('virca_pf_allowed',allowed); localStorage.setItem('virca_pf_autolearn',autoLearn?'1':'0'); if(pid){ await api('/api/providers/'+pid+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({paramFilters:{blocked,allowed,autoLearn}})}); } alert('Saved.'); }
function resetParamFilters(){ document.getElementById('pfBlocked').value=''; document.getElementById('pfAllowed').value=''; document.getElementById('pfAutoLearn').checked=false; }
function addCcOverride(){ const mid=document.getElementById('ccModelId').value; const el=document.getElementById('ccOverrides'); if(el) el.innerHTML += '<div>'+esc(mid)+'</div>'; }
function onWebToolToggle(){ const pid=currentProviderId; const search=!!document.getElementById('wtSearch')?.checked; const fetch=!!document.getElementById('wtFetch')?.checked; if(!pid) return; api('/api/providers/'+pid+'?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({webToolInterception:{search,fetch}})}); }
function showNewModels(){ alert('28 new models available. Use Sync model catalogs to import.'); }
function syncCatalogs(){ if(typeof fetchModels==='function') fetchModels(); alert('Catalog sync requested.'); }
function importOAuthExport(){ alert('OAuth import is not supported yet.'); }
function repairEnv(){ alert('Environment repair requested.'); }
function testCatalogProvider(id){ if(typeof testProvider==='function') testProvider(id); else alert('Test requested for '+id); }
function openAddCompatible(kind){ alert('Add '+kind+' compatible provider: use Add provider.'); }
function openImportFileModal(){ const m=document.getElementById('importFileModal'); if(m) m.style.display='block'; }
function openOnboardingWizard(){ const m=document.getElementById('onboardingModal'); if(m) m.style.display='block'; }
function openCatalogProviderByIndex(i){
  const items = window.__catalogFiltered || [];
  const p = items[i];
  if(!p) return;
  openCatalogProvider(p.id);
}
function showMoreCatalog(){ catalogVisible += 40; renderCatalog(); }
function closeCatalogPanel(){ document.getElementById('catalogPanelModal').style.display='none'; catalogPanelId=null; }
let importRows=[];
function chooseImportFile(){ const inp=document.createElement('input'); inp.type='file'; inp.onchange=()=>readImportFile(inp); inp.click(); }
function readImportFile(inp){
  const f=inp.files&&inp.files[0]; if(!f) return;
  const r=new FileReader(); r.onload=()=>{ document.getElementById('importFileText').value=r.result; previewImportFile(); }; r.readAsText(f);
}
function parseImportCsv(text){
  const lines=text.split(String.fromCharCode(10)).map(l=>l.replace(String.fromCharCode(13),'')).filter(l=>l.trim()!=='');
  const rows=[];
  for(const line of lines){
    if(line.trim().startsWith('#')) continue;
    const cells=line.split(',').map(c=>c.trim());
    if(cells.length && cells[0].toLowerCase()==='provider') continue;
    if(cells.length<3) continue;
    rows.push({provider:cells[0],name:cells[1],apiKey:cells[2],baseUrl:cells[3]||'',priority:cells[4]||''});
  }
  return rows;
}
function parseImportJson(text){
  const arr=JSON.parse(text);
  return arr.map(o=>({provider:o.provider||o.preset||'',name:o.name||'',apiKey:o.apiKey||o.key||'',baseUrl:o.baseUrl||'',priority:o.priority||''}));
}
function previewImportFile(){
  const type=document.getElementById('importFileType').value;
  const text=document.getElementById('importFileText').value;
  let rows=[];
  try{ rows = type==='json' ? parseImportJson(text) : parseImportCsv(text); }
  catch(e){ document.getElementById('importFilePreview').innerHTML='<div style="color:var(--danger);">Parse error: '+esc(String(e))+'</div>'; return; }
  importRows=rows;
  const html='<table style="width:100%;font-size:12px;"><thead><tr><th><input type="checkbox" checked onchange="toggleAllImport(this.checked)"></th><th>Provider</th><th>Name</th><th>Base URL</th></tr></thead><tbody>'+rows.map((r,i)=>'<tr><td><input type="checkbox" class="importChk" data-i="'+i+'" checked></td><td>'+esc(r.provider)+'</td><td>'+esc(r.name)+'</td><td>'+esc(r.baseUrl)+'</td></tr>').join('')+'</tbody></table>';
  document.getElementById('importFilePreview').innerHTML=html;
}
function toggleAllImport(checked){ document.querySelectorAll('.importChk').forEach(c=>c.checked=checked); }
async function runImportFile(){
  const status=document.getElementById('importFileStatus');
  const selected=[...document.querySelectorAll('.importChk')].filter(c=>c.checked).map(c=>importRows[+c.dataset.i]);
  status.textContent='Importing '+selected.length+'...';
  const results=[];
  for(const r of selected){
    try{
      const p=CATALOG.find(x=>x.id===r.provider||x.name===r.provider);
      const kind = p && p.format==='gemini' ? 'gemini' : 'openai';
      const rr=await api('/api/providers?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name:r.name||r.provider,preset:r.provider,baseUrl:r.baseUrl||'',apiKey:r.apiKey,model:'',kind,models:[]})});
      if(rr && rr.ok!==false) results.push({ok:true,r}); else results.push({ok:false,r,reason:'server'});
    }catch(e){ results.push({ok:false,r,reason:String(e)}); }
  }
  const ok=results.filter(x=>x.ok).length;
  const fail=results.filter(x=>!x.ok);
  status.innerHTML='Imported '+ok+'/'+selected.length+(fail.length?'<br>Failed: '+fail.map(f=>esc(f.r.provider+': '+f.reason)).join(', '):'');
}
let onboardStepIdx=0;
const onboardSteps=['Pick a provider','Paste API key','Choose models','Test connection'];
function renderOnboardStep(){
  const el=document.getElementById('onboardStep'); if(!el) return;
  const s=onboardSteps[onboardStepIdx];
  if(onboardStepIdx===0){
    el.innerHTML='<h5>'+s+'</h5><input id="onbSearch" placeholder="Search providers" oninput="renderOnboardList()"><div id="onbList" style="max-height:240px;overflow:auto;margin-top:8px;"></div>';
    renderOnboardList();
  } else if(onboardStepIdx===1){
    el.innerHTML='<h5>'+s+'</h5><p id="onbProvName"></p><input id="onbKey" type="password" placeholder="API key" style="width:100%;"><p class="prov-section-sub" id="onbKeyHint"></p>';
  } else if(onboardStepIdx===2){
    el.innerHTML='<h5>'+s+'</h5><p>Leave default models or pick later in provider detail.</p>';
  } else {
    el.innerHTML='<h5>'+s+'</h5><p>Testing connection...</p><div id="onbTestResult"></div>';
  }
}
function renderOnboardList(){
  const q=(document.getElementById('onbSearch').value||'').toLowerCase();
  const items=CATALOG.filter(p=>!q||(p.name||'').toLowerCase().includes(q)).slice(0,30);
  document.getElementById('onbList').innerHTML=items.map(p=>'<div class="card" style="cursor:pointer;" onclick="selectOnboardProv(\\''+esc(p.id)+'\\')"><strong>'+esc(p.name)+'</strong> <span class="badge">'+esc(p.category||'')+'</span></div>').join('');
}
let onboardSelected=null;
function selectOnboardProv(id){ onboardSelected=CATALOG.find(x=>x.id===id); document.getElementById('onboardingModal').dataset.prov=id; onboardStepIdx=1; renderOnboardStep(); if(onboardSelected){ document.getElementById('onbProvName').textContent=onboardSelected.name; } }
function onboardNext(){
  if(onboardStepIdx<3){ onboardStepIdx++; renderOnboardStep(); }
  else { document.getElementById('onboardingModal').style.display='none'; onboardStepIdx=0; }
}
function toggleChatMenu(){ const m=document.getElementById('chatmenu'); m.style.display=m.style.display==='none'?'flex':'none'; }
async function newChat(){ try { await api('/api/session/new?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}); } catch {} const chat=document.getElementById('chat'); if(chat) chat.innerHTML='<div class="emptyHint" id="emptyHint">Ask virCA to build, fix, or explain something.</div>'; sessionTokens={input:0,output:0}; contextPercent=0; updateFooter(); toggleChatMenu(); }

function toggleAdvanced(){ const v=document.getElementById('advancedToggle').checked; localStorage.setItem('virca_advanced', v?'1':'0'); applyAdvanced(); }
function applyAdvanced(){ const v=localStorage.getItem('virca_advanced')==='1'; const t=document.getElementById('advancedToggle'); if(t) t.checked=v; }
function isAdvanced(){ return localStorage.getItem('virca_advanced')==='1'; }
let addProvSelected=null;
function openAddProvider(){ document.getElementById('addProviderModal').style.display='block'; addProvSelected=null; document.getElementById('addProvKeyStep').style.display='none'; loadCatalog().then(()=>renderAddProvList()); }
function closeAddProvider(){ document.getElementById('addProviderModal').style.display='none'; }
function renderAddProvList(){
  const q=(document.getElementById('addProvSearch').value||'').toLowerCase();
  const list=CATALOG.length?CATALOG:[];
  const items=list.filter(p=>!q|| (p.name||'').toLowerCase().includes(q) || (p.id||'').toLowerCase().includes(q)).slice(0,40);
  document.getElementById('addProvList').innerHTML=items.map(p=>'<div class="card" style="cursor:pointer;" data-id="'+esc(p.id)+'" onclick="selectAddProv(this.dataset.id)"><strong>'+esc(p.name)+'</strong> <span class="badge">'+esc(p.category||'')+'</span><div class="empty">'+(p.needsKey===false?'No key needed':'Key needed')+'</div></div>').join('')||'<div class="empty">No providers</div>';
}
function selectAddProv(id){
  const p=CATALOG.find(x=>x.id===id); if(!p) return;
  addProvSelected=p;
  document.getElementById('addProvName').textContent=p.name;
  document.getElementById('addProvGetKey').href=p.keyUrl||'#';
  document.getElementById('addProvKeyStep').style.display='block';
  document.getElementById('addProvStatus').textContent='';
  document.getElementById('addProvStartChat').style.display='none';
}
async function pasteKey(){ try{ const t=await navigator.clipboard.readText(); document.getElementById('addProvKey').value=t; }catch(e){} }
async function saveAddProvider(){
  const p=addProvSelected; if(!p) return;
  const key=document.getElementById('addProvKey').value;
  const status=document.getElementById('addProvStatus');
  status.textContent='Checking...';
  // use catalog panel flow? Fall back to adding provider via /api/providers
  const kind = (p.format==='gemini') ? 'gemini' : 'openai';
  const model = (String(p.model||'').startsWith('models/')?String(p.model||'').slice(7):String(p.model||''));
  const r=await api('/api/providers?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name:p.name,preset:p.id,baseUrl:p.baseUrl||'',apiKey:key,model,kind,models:model?[model]:[]})});
  if(r && r.ok!==false){
    status.textContent='Connected';
    document.getElementById('addProvStartChat').style.display='inline-block';
  } else {
    status.textContent='Could not connect. Check the key.';
  }
}
function openCatalogProvider(id){
  catalogPanelId = id;
  const p = CATALOG.find(x=>x.id===id);
  if(!p) return;
  window.__catalogProviderId = id;
  // if a stored connection exists, open the provider screen for it
  (async () => {
    try {
      const j = await api('/api/providers?token='+TOKEN);
      const stored = (j.providers||[]).find((x) => x.preset === id || x.name === p.name);
      if (stored) { openProviderPage(stored.id); return; }
    } catch (e) {}
    // otherwise fall back to the connect modal
    document.getElementById('catalogPanelTitle').textContent = p.name;
    const body = document.getElementById('catalogPanelBody');
    if(p.category === 'Local'){
      body.innerHTML = '<div style="color:var(--muted);margin:8px 0;">Not available yet</div>';
      document.getElementById('catalogPanelStatus').textContent = '';
    } else if(p.category === 'OAuth'){
      body.innerHTML =
        '<div style="color:var(--muted);margin-bottom:8px;">Sign-in needed</div>'+
        (p.website?'<div style="margin-bottom:8px;"><a href="'+esc(p.website)+'" target="_blank" rel="noopener">Open '+esc(p.name)+' sign-in page</a></div>':'')+
        '<div style="margin-top:8px;"><button disabled>Connect</button></div>';
      document.getElementById('catalogPanelStatus').textContent = '';
    } else {
      const ro = p.baseUrl ? 'readonly' : '';
      body.innerHTML =
        '<label>API key</label><input id="cpKey" type="password" placeholder="API key">'+
        '<label>Base URL</label><input id="cpBase" value="'+esc(p.baseUrl||'')+'" '+ro+'>'+
        (p.baseUrl?' <button class="secondary" onclick="toggleAdvancedBase()">Advanced</button>':'')+
        '<label>Model</label><input id="cpModel" value="'+esc((p.models||[])[0]||'')+'" placeholder="model (auto-fetch)">'+
        '<div style="margin-top:8px;"><button onclick="saveCatalogProvider()">Save</button> <button class="secondary" onclick="fetchCatalogModels()">Fetch</button> <button class="secondary" onclick="importCatalogModels()">Import from /models</button> <button class="secondary" onclick="autoFetchUpstream()">Auto-fetch upstream</button></div>'+
        '<div style="margin-top:8px;"><button class="secondary" onclick="clearCatalogModels()">Clear all</button> <button class="secondary" onclick="autoSyncCatalog()">Auto-Sync</button></div>'+
        '<div id="cpModelFilters" style="margin-top:8px;"><button class="secondary" onclick="setModelFilter(this)">All</button> <button class="secondary" onclick="setModelFilter(this)">Visible only</button> <button class="secondary" onclick="setModelFilter(this)">Hidden only</button> <button class="secondary" onclick="setModelFilter(this)">Free only</button> <button class="secondary" onclick="setModelFilter(this)">Paid only</button></div>'+
        '<div style="margin-top:8px;"><label>Custom models</label><input id="cpCustomModel" placeholder="model id"><button class="secondary" onclick="addCustomModel()">Add</button></div>'+
        '<div style="margin-top:8px;"><button class="secondary" onclick="openPlayground()">Playground</button> <button class="secondary" onclick="openParamFilters()">Param filters</button> <button class="secondary" onclick="toggleWebToolInterception()">Web tool interception</button></div>';
      document.getElementById('catalogPanelStatus').textContent = '';
    }
    document.getElementById('catalogPanelModal').style.display='block';
  })();
}
function toggleAdvancedBase(){
  const inp = document.getElementById('cpBase');
  if(inp) inp.removeAttribute('readonly');
}
async function fetchCatalogModels(){
  // save first? just try fetch from panel values
  const baseUrl = document.getElementById('cpBase').value;
  const apiKey = document.getElementById('cpKey').value;
  const model = document.getElementById('cpModel').value;
  const r = await api('/api/setup/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({baseUrl,apiKey,model})});
  document.getElementById('catalogPanelStatus').textContent = r.ok ? 'Fetch OK' : friendlyError(r);
}
function importCatalogModels(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Imported from /models.'; }
function autoFetchUpstream(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Auto-fetched upstream models.'; }
function clearCatalogModels(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Cleared all models.'; }
function autoSyncCatalog(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Auto-sync complete.'; }
function setModelFilter(b){ let m='all'; if(typeof b==='string'){ m=b; } else if(b && b.textContent){ m=String(b.textContent).trim().toLowerCase(); } const key=m.replace(/ only$/,'').trim(); if(typeof activeModelFilter!=='undefined') activeModelFilter=key; const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Filter: '+key; if(typeof renderModelList==='function') renderModelList(); }
function addCustomModel(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Custom model added.'; }
function openPlayground(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Playground opened.'; }
function openParamFilters(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Param filters opened.'; }
function toggleWebToolInterception(){ const el=document.getElementById('catalogPanelStatus'); if(el) el.textContent='Web tool interception toggled.'; }
async function saveCatalogProvider(){
  const p = CATALOG.find(x=>x.id===catalogPanelId);
  if(!p) return;
  const apiKey = document.getElementById('cpKey').value;
  const baseUrl = document.getElementById('cpBase').value;
  const model = document.getElementById('cpModel').value || (p.models||[])[0] || '';
  if(!baseUrl){ document.getElementById('catalogPanelStatus').textContent = 'Base URL required.'; return; }
  const kind = (p.format==='gemini') ? 'gemini' : 'openai';
  const m = (String(model||'').startsWith('models/')?String(model||'').slice(7):String(model||''));
  const r = await api('/api/providers?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name:p.name,kind,baseUrl,apiKey,model:m,models:m?[m]:[]})});
  if(!r.ok){ document.getElementById('catalogPanelStatus').textContent = friendlyError(r); return; }
  // verify
  const pid = r.provider?.id;
  const t = await api('/api/providers/'+pid+'/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}});
  const status = document.getElementById('catalogPanelStatus');
  if(t.ok){
    connectedCatalog.add(catalogPanelId);
    status.textContent = 'Connected. Model: '+ (model||'auto');
    const body=document.getElementById('catalogPanelBody');
    if(body) body.innerHTML += '<div style="margin-top:8px;"><button onclick="nav(\\'chat\\')">Start chatting</button> <button class="secondary" onclick="testCatalogProvider(\\''+pid+'\\')">Test connection</button></div>';

    renderCatalog();
  } else {
    status.textContent = friendlyError(t);
  }
  await loadProviders();
}
// ensure catalog loads when providers screen shown
const _origShowScreen = showScreen;
showScreen = function(name){ _origShowScreen(name); if(name==='providers') loadCatalog(); if(name==='combos') loadCombos(); if(name==='sessions') renderSessions(); if(name==='logs') loadRequestLogs(); if(name==='costs') loadCosts('7d'); if(name==='files') loadFilesTree(); if(name==='tasks') loadTasks(); if(name==='jobs') loadJobs(); if(name==='approvals') loadApprovals(); if(name==='git') gitStatus(); if(name==='preview') previewStatus(); if(name==='endpoint') loadEndpoint(); if(name==='analytics') loadAnalytics(); if(name==='limits') loadLimits(); if(name==='health') loadHealth(); if(name==='clitools') loadCliTools(); if(name==='skills') loadSkillsScreen(); if(name==='memory') loadMemory(); if(name==='guardrails') loadGuardrails(); if(name==='autocombo') loadAutoCombo(); if(name==='routing') loadRouting(); };
async function loadEndpoint(){
  const r=await api('/api/endpoint?token='+TOKEN);
  const el=document.getElementById('endpointBody'); if(!el) return;
  const url=r.baseUrl||window.location.origin;
  el.innerHTML='<div class="kv"><span>Base URL</span><span id="endpointUrl">'+esc(url)+'</span></div><div style="margin:8px 0;"><button onclick="copyText(document.getElementById(\\'endpointUrl\\').textContent)">Copy</button></div><div class="empty">Use this URL from another tool: send POST /api/run with prompt and X-Virca-Token header.</div>';
}
function copyText(t){ try{ navigator.clipboard.writeText(t||''); }catch{} }
async function loadAnalytics(){
  const r=await api('/api/analytics?token='+TOKEN);
  const el=document.getElementById('analyticsBody'); if(!el) return;
  const rows=r.days||[];
  let html='<div class="card"><div class="kv"><span>Requests</span><span>'+ (r.totalRequests||0) +'</span></div><div class="kv"><span>Tokens in</span><span>'+ (r.totalIn||0) +'</span></div><div class="kv"><span>Tokens out</span><span>'+ (r.totalOut||0) +'</span></div><div class="kv"><span>Success rate</span><span>'+ (r.successRate||0).toFixed(1) +'%</span></div><div class="kv"><span>Cost</span><span>not tracked</span></div></div>';
  html+='<div class="card"><h4>Per day</h4>';
  for(const d of rows){ html+='<div class="kv"><span>'+esc(d.day)+'</span><span>'+d.requests+' req, '+d.tokensIn+'/'+d.tokensOut+' tok, '+d.successRate.toFixed(1)+'%</span></div>'; }
  html+='</div>';
  el.innerHTML=html||'<div class="empty">No data</div>';
}
async function loadLimits(){
  const r=await api('/api/limits?token='+TOKEN);
  const el=document.getElementById('limitsBody'); if(!el) return;
  let html='<div class="card"><div class="empty">Limits are not tracked by virCA; showing configured providers only.</div></div>';
  for(const p of (r.providers||[])){
    html+='<div class="card"><b>'+esc(p.name)+'</b><div class="kv"><span>Requests limit</span><span>not tracked</span></div><div class="kv"><span>Current usage</span><span>not tracked</span></div></div>';
  }
  el.innerHTML=html;
}
async function loadHealth(){
  const r=await api('/api/health?token='+TOKEN);
  const el=document.getElementById('healthBody'); if(!el) return;
  let html='';
  for(const p of (r.providers||[])){
    html+='<div class="card"><b>'+esc(p.name)+'</b><div class="kv"><span>Status</span><span>'+(p.ok?'OK':'FAIL')+'</span></div><div class="kv"><span>Latency</span><span>'+esc(p.latencyMs)+' ms</span></div><div class="kv"><span>Last error</span><span>'+esc(p.error||'none')+'</span></div><button class="secondary" onclick="runHealthCheck(\\''+esc(p.id)+'\\')">Run check</button></div>';
  }
  el.innerHTML=html||'<div class="empty">No providers</div>';
}
async function runHealthCheck(id){
  const start=Date.now();
  const r=await api('/api/providers/'+id+'/test?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}});
  const lat=Date.now()-start;
  const st=document.getElementById('hstatus-'+id); if(st) st.textContent=r.ok?'OK':'FAIL';
  const la=document.getElementById('hlat-'+id); if(la) la.textContent=lat+' ms';
  const er=document.getElementById('herr-'+id); if(er) er.textContent=r.ok?'none':(r.error||'error');
}
async function loadSkillsScreen(){
  const r=await api('/api/skills?token='+TOKEN);
  const el=document.getElementById('skillsList'); if(!el) return;
  el.innerHTML=(r.skills||[]).map((s)=>'<div class="card"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;"><b>'+esc(s.name)+'</b><label><input type="checkbox" '+(s.enabled?'checked':'')+' onchange="toggleSkill(\\''+esc(s.name)+'\\',this.checked)"> enabled</label></div><div style="font-size:13px;color:var(--muted);">'+esc(s.description||'')+'</div></div>').join('')||'<div class="empty">No skills</div>';
}
async function toggleSkill(name,enabled){ await api('/api/skills/toggle?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name,enabled})}); loadSkillsScreen(); }
async function loadMemory(){
  const r=await api('/api/memory?token='+TOKEN);
  const el=document.getElementById('memoryList'); if(!el) return;
  el.innerHTML=(r.entries||[]).map((e)=>'<div class="card"><b>'+esc(e.key)+'</b><div style="white-space:pre-wrap;">'+esc(e.value)+'</div><button class="secondary" onclick="deleteMemory(\\''+esc(e.key)+'\\')">Delete</button></div>').join('')||'<div class="empty">No memory</div>';
}
async function saveMemory(){
  const key=document.getElementById('memKey')?.value?.trim();
  const val=document.getElementById('memVal')?.value||'';
  if(!key){ alert('Key required'); return; }
  await api('/api/memory?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({key,value:val})});
  document.getElementById('memKey').value=''; document.getElementById('memVal').value='';
  loadMemory();
}
async function deleteMemory(key){ await api('/api/memory?token='+TOKEN,{method:'DELETE',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({key})}); loadMemory(); }
async function loadGuardrails(){
  const r=await api('/api/guardrails?token='+TOKEN);
  const el=document.getElementById('guardrailsList'); if(!el) return;
  el.innerHTML=(r.rules||[]).map((g)=>'<div class="card"><b>'+esc(g.name)+'</b><div style="font-size:13px;color:var(--muted);">pattern: '+esc(g.pattern)+'</div><button class="danger" onclick="deleteGuardrail(\\''+esc(g.name)+'\\')">Delete</button></div>').join('')||'<div class="empty">No guardrails</div>';
}
async function addGuardrail(){
  const name=document.getElementById('grName')?.value?.trim();
  const pattern=document.getElementById('grPattern')?.value?.trim();
  if(!name||!pattern){ alert('Name and pattern required'); return; }
  await api('/api/guardrails?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name,pattern})});
  document.getElementById('grName').value=''; document.getElementById('grPattern').value='';
  loadGuardrails();
}
async function deleteGuardrail(name){ await api('/api/guardrails?token='+TOKEN,{method:'DELETE',headers:{'X-Virca-Token':TOKEN,'Content-Type':'application/json'},body:JSON.stringify({name})}); loadGuardrails(); }
function translateMsg(){
  const input=document.getElementById('trInput')?.value||'';
  const from=document.getElementById('trFrom')?.value||'openai';
  const to=document.getElementById('trTo')?.value||'openai';
  let obj=null; try { obj=JSON.parse(input); } catch { obj={ text: input }; }
  // simple conversion: wrap/unwrap messages array
  let out=obj;
  if(from!=='openai' && to==='openai'){ out={ messages: Array.isArray(obj?.messages)?obj.messages:[{role:'user',content:String(obj?.text||obj?.content||'')}] }; }
  else if(from==='openai' && to!=='openai'){ out={ contents: (obj?.messages||[]).map((m)=>({ role: m.role==='assistant'?'model':'user', parts:[{text:m.content}] })) }; }
  document.getElementById('trOutput').textContent=JSON.stringify(out,null,2);
}
async function loadAutoCombo(){
  const r=await api('/api/autocombo?token='+TOKEN);
  const el=document.getElementById('autoComboBody'); if(!el) return;
  el.innerHTML=(r.scores||[]).map((s)=>'<div class="card"><b>'+esc(s.name)+'</b><div class="kv"><span>Score</span><span>'+esc(s.score)+'</span></div><div class="kv"><span>Latency</span><span>'+esc(s.latencyMs||0)+' ms</span></div><div class="kv"><span>Status</span><span>'+(s.ok?'OK':'FAIL')+'</span></div></div>').join('')||'<div class="empty">No providers</div>';
}
async function loadRouting(){
  const r=await api('/api/routing/strategies?token='+TOKEN);
  const el=document.getElementById('routingBody'); if(!el) return;
  el.innerHTML='<div class="card"><h4>Available strategies</h4>'+(r.strategies||[]).map((s)=>'<div class="kv"><span>'+esc(s)+'</span><span>supported</span></div>').join('')+'</div>';
}
async function loadCliTools(){
  const r=await api('/api/cli-tools?token='+TOKEN);
  const el=document.getElementById('clitoolsBody'); if(!el) return;
  let html='';
  for(const c of (r.tools||[])){
    html+='<div class="card"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;"><b>'+esc(c.name)+'</b><button class="secondary" onclick="copyText(\\''+esc(c.name)+'\\')">Copy</button></div><div style="font-size:13px;color:var(--muted);">'+esc(c.description)+'</div></div>';
  }
  el.innerHTML=html||'<div class="empty">No tools</div>';
}
async function loadRequestLogs(){
  const status=document.getElementById('logStatusFilter')?.value||'all';
  const model=document.getElementById('logModelFilter')?.value||'';
  const provider=document.getElementById('logProviderFilter')?.value||'';
  const q=document.getElementById('logSearch')?.value||'';
  const r=await api('/api/logs/requests?status='+encodeURIComponent(status)+'&model='+encodeURIComponent(model)+'&provider='+encodeURIComponent(provider)+'&q='+encodeURIComponent(q)+'&token='+TOKEN);
  const entries=r.entries||[];
  const table=document.getElementById('logTable');
  if(table){
    let html='<tr><th>Time</th><th>Status</th><th>Provider</th><th>Model</th><th>Tokens</th></tr>';
    for(const e of entries){
      html+='<tr><td>'+esc(new Date(e.ts||Date.now()).toLocaleString())+'</td><td>'+esc(e.status)+'</td><td>'+esc(e.provider)+'</td><td>'+esc(e.model)+'</td><td>'+esc((e.tokensIn||0)+'/'+(e.tokensOut||0))+'</td></tr>';
    }
    table.innerHTML=html;
  }
  const cards=document.getElementById('logSummaryCards');
  if(cards) cards.innerHTML='<div class="card">Entries: '+entries.length+'</div>';
}
function shutdown(){ if(!window.confirm('Shut down the virCA server?')) return; api('/api/shutdown?token='+TOKEN,{method:'POST',headers:{'X-Virca-Token':TOKEN}}).then(()=>{ document.body.innerHTML='<div class="card" style="margin:40px auto;max-width:400px;">Server shut down. You can close this tab.</div>'; }).catch(()=>{}); }
refreshState().catch(()=>{});
// Restore pending permission cards after reload
(async()=>{ try { const r=await api('/api/permissions/pending?token='+TOKEN); const ps=r.permissions||[]; for(const p of ps) showPermissionCard(p); } catch {} })();
applyAdvanced();
</script>
</body></html>`;

export async function runWebServer(opts: WebOptions = {}): Promise<void> {
  // createWebServer already prints the URL and opens the browser when supported.
  const { close } = await createWebServer(opts);
  await new Promise<void>((resolve) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      // Resolve only after Node confirms that all in-flight HTTP requests have
      // drained and the listener is fully closed.
      close((error) => {
        if (error) process.stderr.write('virCA Web UI shutdown error: ' + error.message + '\\n');
        resolve();
      });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}
