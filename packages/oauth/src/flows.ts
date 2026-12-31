import crypto from 'node:crypto';

async function fetchWithDeadline(input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1] = {}): Promise<Response> {
  const response = await fetch(input, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!(response instanceof Response) || !response.body) return response;
  const maxBytes = 2 * 1_048_576;
  const declaredBytes = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
    try { await response.body.cancel('OAuth response size limit exceeded'); } catch { /* preserve size error */ }
    throw new Error('OAuth provider response exceeds the 2 MiB safety limit.');
  }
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
        try { await reader.cancel('OAuth response size limit exceeded'); } catch { /* preserve size error */ }
        throw new Error('OAuth provider response exceeds the 2 MiB safety limit.');
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* stream already released */ }
  }
  return new Response(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), totalBytes), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
export interface ProviderConfig {
  id: string;
  name: string;
  mode: 'pkce' | 'device' | 'token' | 'custom';
  authorizeUrl?: string;
  tokenUrl?: string;
  deviceCodeUrl?: string;
  clientId?: string;
  scopes?: string | string[];
  redirectUri?: string;
}

export interface PendingAuth { providerId: string; state: string; verifier: string; createdAt: number; }

const pending = new Map<string, PendingAuth>();
const PENDING_AUTH_TTL_MS = 10 * 60_000;
const MAX_PENDING_AUTH = 128;

function prunePendingAuth(now = Date.now()): void {
  for (const [state, entry] of pending) {
    if (!Number.isFinite(entry.createdAt) || entry.createdAt > now + 60_000 || now - entry.createdAt > PENDING_AUTH_TTL_MS) {
      pending.delete(state);
    }
  }
  while (pending.size > MAX_PENDING_AUTH) {
    const oldestState = pending.keys().next().value;
    if (oldestState === undefined) break;
    pending.delete(oldestState);
  }
}

export function getPending(state: string): PendingAuth | undefined {
  prunePendingAuth();
  return pending.get(state);
}
export function setPending(p: PendingAuth): void {
  pending.delete(p.state);
  pending.set(p.state, p);
  prunePendingAuth();
}
export function clearPending(state: string): void { pending.delete(state); }

export async function startAuthorizationCode(cfg: ProviderConfig): Promise<{ url: string; state: string; verifier: string }> {
  const { generateCodeVerifier, generateCodeChallenge, generateState } = await import('./pkce.js');
  const verifier = generateCodeVerifier();
  const challenge = generateCodeChallenge(verifier);
  const state = generateState();
  const scopes = Array.isArray(cfg.scopes) ? cfg.scopes.join(' ') : (cfg.scopes || '');
  const redirectUri = cfg.redirectUri || 'http://localhost:3000/oauth/callback';
  const url = new URL(cfg.authorizeUrl || 'https://example.com/auth');
  url.searchParams.set('client_id', cfg.clientId || '');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  setPending({ providerId: cfg.id, state, verifier, createdAt: Date.now() });
  return { url: url.toString(), state, verifier };
}

export async function handleCallback(cfg: ProviderConfig, code: string, state: string): Promise<any> {
  const p = getPending(state);
  if (!p || p.providerId !== cfg.id) throw new Error('invalid state');
  const redirectUri = cfg.redirectUri || 'http://localhost:3000/oauth/callback';
  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('code', code);
  body.set('redirect_uri', redirectUri);
  body.set('client_id', cfg.clientId || '');
  body.set('code_verifier', p.verifier);
  const res = await fetchWithDeadline(cfg.tokenUrl || '', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  const data: any = await res.json().catch(() => ({}));
  clearPending(state);
  if (!res.ok) throw new Error(data?.error_description || data?.error || 'token exchange failed');
  return data;
}

export async function startDeviceCode(cfg: ProviderConfig): Promise<any> {
  const body = new URLSearchParams();
  body.set('client_id', cfg.clientId || '');
  const scopes = Array.isArray(cfg.scopes) ? cfg.scopes.join(' ') : (cfg.scopes || '');
  if (scopes) body.set('scope', scopes);
  const res = await fetchWithDeadline(cfg.deviceCodeUrl || '', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error_description || data?.error || 'device code request failed');
  return data;
}

export async function pollDeviceCode(cfg: ProviderConfig, deviceCode: string): Promise<any> {
  const body = new URLSearchParams();
  body.set('grant_type', 'urn:ietf:params:oauth:grant-type:device_code');
  body.set('device_code', deviceCode);
  body.set('client_id', cfg.clientId || '');
  const res = await fetchWithDeadline(cfg.tokenUrl || '', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  const data: any = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export async function refreshToken(cfg: ProviderConfig, refreshTokenValue: string): Promise<any> {
  const body = new URLSearchParams();
  body.set('grant_type', 'refresh_token');
  body.set('refresh_token', refreshTokenValue);
  body.set('client_id', cfg.clientId || '');
  const res = await fetchWithDeadline(cfg.tokenUrl || '', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error_description || data?.error || 'refresh failed');
  return data;
}

import { generateCodeVerifier, generateCodeChallenge, generateState } from './pkce.js';

// ---------- KiloCode (custom device auth) ----------
export async function startKilocodeDeviceCode(config?: any): Promise<any> {
  const initiateUrl = config?.initiateUrl || config?.deviceCodeUrl || 'https://api.kilo.ai/api/device-auth/codes';
  const response = await fetchWithDeadline(initiateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  if (!response.ok) {
    if (response.status === 429) throw new Error('Too many pending authorization requests. Please try again later.');
    const error = await response.text().catch(() => '');
    throw new Error(`Device auth initiation failed: ${error}`);
  }
  const data: any = await response.json();
  return { device_code: data.code, user_code: data.code, verification_uri: data.verificationUrl, verification_uri_complete: data.verificationUrl, expires_in: data.expiresIn || 300, interval: 3 };
}
export async function pollKilocodeDeviceCode(configOrDeviceCode: any, deviceCode?: string): Promise<any> {
  let dc = deviceCode;
  let pollBase = 'https://api.kilo.ai/api/device-auth/codes';
  if (typeof configOrDeviceCode === 'string') { dc = configOrDeviceCode; }
  else if (configOrDeviceCode && typeof configOrDeviceCode === 'object') {
    if (deviceCode) dc = deviceCode; else dc = configOrDeviceCode.deviceCode || configOrDeviceCode.device_code;
    pollBase = configOrDeviceCode.pollUrlBase || configOrDeviceCode.pollUrl || pollBase;
  }
  const response = await fetchWithDeadline(`${pollBase}/${dc}`);
  if (response.status === 202) return { ok: false, data: { error: 'authorization_pending' } };
  if (response.status === 403) return { ok: false, data: { error: 'access_denied', error_description: 'Authorization denied by user' } };
  if (response.status === 410) return { ok: false, data: { error: 'expired_token', error_description: 'Authorization code expired' } };
  if (!response.ok) return { ok: false, data: { error: 'poll_failed', error_description: `Poll failed: ${response.status}` } };
  const data: any = await response.json();
  if (data?.status === 'approved' && data?.token) return { ok: true, data: { access_token: data.token, _userEmail: data.userEmail } };
  return { ok: false, data: { error: 'authorization_pending' } };
}
export const requestKilocodeDeviceCode = startKilocodeDeviceCode;
export const pollKilocodeToken = pollKilocodeDeviceCode;

// ---------- GitLab Duo (PKCE) ----------
export async function startGitlabDuoAuthorizationCode(config?: any, redirectUri?: string, stateIn?: string, codeChallengeIn?: string): Promise<any> {
  const cfg = config || {};
  const ru = redirectUri || cfg.redirectUri || 'http://localhost:3000/oauth/callback';
  const verifier = codeChallengeIn ? null : generateCodeVerifier();
  const challenge = codeChallengeIn || (verifier ? generateCodeChallenge(verifier) : '');
  const state = stateIn || generateState();
  const v = verifier || (cfg.verifier || '');
  if (!cfg.clientId) return { url: null, state, verifier: v };
  const params = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: ru, response_type: 'code', state, scope: cfg.scope || cfg.scopes || 'ai_features read_user', code_challenge: challenge, code_challenge_method: cfg.codeChallengeMethod || 'S256' });
  const url = `${cfg.authorizeUrl || 'https://gitlab.com/oauth/authorize'}?${params.toString()}`;
  setPending({ providerId: cfg.id || 'gitlab-duo', state, verifier: v || generateCodeVerifier(), createdAt: Date.now() });
  // ensure verifier consistency: regenerate if missing
  return { url, state, verifier: v || getPending(state)?.verifier };
}
export async function exchangeGitlabDuoToken(config?: any, code?: string, redirectUri?: string, codeVerifier?: string): Promise<any> {
  const cfg = config || {};
  const ru = redirectUri || cfg.redirectUri || 'http://localhost:3000/oauth/callback';
  const body = new URLSearchParams({ client_id: cfg.clientId || '', code: code || '', grant_type: 'authorization_code', redirect_uri: ru });
  if (codeVerifier) body.set('code_verifier', codeVerifier);
  if (cfg.clientSecret) body.set('client_secret', cfg.clientSecret);
  const response = await fetchWithDeadline(cfg.tokenUrl || 'https://gitlab.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
  if (!response.ok) { const error = await response.text().catch(() => ''); throw new Error(`GitLab Duo token exchange failed: ${error}`); }
  const tokens: any = await response.json();
  // postExchange (best-effort)
  let userInfo: any = {};
  let directAccess: any = null;
  try {
    const headers = { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' };
    const userRes = await fetchWithDeadline(`${(cfg.baseUrl || 'https://gitlab.com')}/api/v4/user`.replace(/\/$/, '') , { headers });
    if (userRes.ok) userInfo = await userRes.json();
    try {
      const directRes = await fetchWithDeadline(`${(cfg.baseUrl || 'https://gitlab.com').replace(/\/$/, '')}/api/v4/code_suggestions/direct_access`, { method: 'POST', headers });
      if (directRes.ok) directAccess = await directRes.json();
    } catch {}
  } catch {}
  void userInfo; void directAccess;
  return tokens;
}
export async function handleGitlabDuoCallback(config?: any, code?: string, state?: string): Promise<any> {
  const p = getPending(state || '');
  if (!p || p.providerId !== (config?.id || 'gitlab-duo')) throw new Error('invalid state');
  const data = await exchangeGitlabDuoToken(config, code, config?.redirectUri, p.verifier);
  clearPending(state || '');
  return data;
}
export const startGitLabDuoAuth = startGitlabDuoAuthorizationCode;
export const exchangeGitLabDuoToken = exchangeGitlabDuoToken;

// ---------- Cline (custom) ----------
export function startClineAuthorization(redirectUri?: string, config?: any): any {
  const authorizeUrl = config?.authorizeUrl || 'https://api.cline.bot/api/v1/auth/authorize';
  const ru = redirectUri || 'http://localhost:3000/oauth/callback';
  const params = new URLSearchParams({ client_type: 'extension', callback_url: ru, redirect_uri: ru });
  return { url: `${authorizeUrl}?${params.toString()}`, state: null, verifier: null };
}
export async function exchangeClineToken(code: string, redirectUri?: string, config?: any): Promise<any> {
  const cfg = config || {};
  const ru = redirectUri || cfg.redirectUri || 'http://localhost:3000/oauth/callback';
  // try base64 decode first
  try {
    let base64 = code;
    try { base64 = decodeURIComponent(base64); } catch {}
    const padding = 4 - (base64.length % 4);
    if (padding !== 4) base64 += '='.repeat(padding);
    const decoded = Buffer.from(base64, 'base64').toString('utf-8');
    const lastBrace = decoded.lastIndexOf('}');
    if (lastBrace === -1) throw new Error('No JSON');
    const jsonStr = decoded.substring(0, lastBrace + 1);
    const tokenData: any = JSON.parse(jsonStr);
    return { access_token: tokenData.accessToken, refresh_token: tokenData.refreshToken, email: tokenData.email, firstName: tokenData.firstName, lastName: tokenData.lastName, expires_at: tokenData.expiresAt };
  } catch {
    const response = await fetchWithDeadline(cfg.tokenExchangeUrl || 'https://api.cline.bot/api/v1/auth/token', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ grant_type: 'authorization_code', code, client_type: 'extension', redirect_uri: ru }) });
    if (!response.ok) { const error = await response.text().catch(() => ''); throw new Error(`Cline token exchange failed: ${error}`); }
    const data: any = await response.json();
    return { access_token: data?.data?.accessToken || data?.accessToken, refresh_token: data?.data?.refreshToken || data?.refreshToken, email: data?.data?.userInfo?.email || '', expires_at: data?.data?.expiresAt || data?.expiresAt };
  }
}
export const startClineAuth = startClineAuthorization;
export const exchangeClinepassToken = (code: string, redirectUri?: string, config?: any) => exchangeClineToken(code, redirectUri, config);
export const startClinepassAuthorization = startClineAuthorization;
export const startClinepassAuth = startClineAuthorization;

// ---------- MiniMax Code (device) ----------
export async function startMinimaxCodeDeviceCode(config?: any, codeChallenge?: string): Promise<any> {
  const cfg = config || {};
  const accountBase = cfg.accountBase || cfg.accountBase || 'https://account.minimax.io';
  const deviceCodeUrl = cfg.deviceCodeUrl || `${accountBase}/oauth2/device/code`;
  const clientId = cfg.clientId || 'mcode-public';
  const scope = cfg.scope || cfg.scopes || 'agent.default';
  const audience = cfg.audience || 'agent-backend';
  const challenge = codeChallenge || '';
  const params = new URLSearchParams({ client_id: clientId, scope, audience, code_challenge: challenge, code_challenge_method: 'S256' });
  // Actually MiniMax uses POST form; fetch with body
  const response = await fetchWithDeadline(deviceCodeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'minimax-code-cli' }, body: params });
  const data: any = await response.json().catch(() => ({}));
  const deviceCode = data?.device_code;
  const userCode = data?.user_code;
  if (!deviceCode || !userCode) throw new Error(`MiniMax Code device authorization failed: ${data?.error_description || data?.error || 'unknown'}`);
  const verificationUri = data?.verification_uri || '';
  return { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, verification_uri_complete: data?.verification_uri_complete || verificationUri, expires_in: data?.expires_in || 300, interval: data?.interval || 5 };
}
export async function pollMinimaxCodeDeviceCode(configOrDeviceCode: any, deviceCode?: string, codeVerifier?: string): Promise<any> {
  let cfg: any = {};
  let dc = deviceCode;
  let verifier = codeVerifier;
  if (configOrDeviceCode && typeof configOrDeviceCode === 'object' && (configOrDeviceCode.deviceCodeUrl || configOrDeviceCode.tokenUrl || configOrDeviceCode.clientId)) {
    cfg = configOrDeviceCode;
    if (!dc) dc = configOrDeviceCode.deviceCode || configOrDeviceCode.device_code;
  } else if (typeof configOrDeviceCode === 'string') {
    dc = configOrDeviceCode;
  }
  const accountBase = cfg.accountBase || 'https://account.minimax.io';
  const tokenUrl = cfg.tokenUrl || `${accountBase}/oauth2/token`;
  const clientId = cfg.clientId || 'mcode-public';
  const v = verifier || '';
  const params = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: dc || '', client_id: clientId, code_verifier: v });
  const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'minimax-code-cli' }, body: params });
  const data: any = await response.json().catch(() => ({}));
  const accessToken = data?.access_token;
  if (accessToken) return { ok: true, data };
  const error = data?.error;
  if (!error) return { ok: false, data: { error: 'poll_failed', error_description: `Poll failed: ${response.status}` } };
  return { ok: false, data: { error, error_description: data?.error_description || '' } };
}
export const requestMinimaxCodeDeviceCode = startMinimaxCodeDeviceCode;
export const pollMinimaxCodeToken = pollMinimaxCodeDeviceCode;

// ---------- Cursor (import_token) ----------
export function validateCursorToken(token: string): { valid: boolean; reason?: string } {
  const trimmed = (token ?? '').trim();
  if (!trimmed) return { valid: false, reason: 'Token is empty' };
  if (trimmed.length < 8) return { valid: false, reason: 'Token is too short' };
  return { valid: true };
}
export function mapCursorTokens(tokens: any): any {
  return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken ?? null, expiresIn: tokens.expiresIn || 86400, providerSpecificData: { machineId: tokens.machineId, authMethod: tokens.authMethod || (tokens.refreshToken ? 'deep_control' : 'imported') } };
}
export function cursorImport(token: string): any {
  const v = validateCursorToken(token);
  if (!v.valid) throw new Error(v.reason || 'invalid token');
  return { access_token: token.trim(), ...mapCursorTokens({ accessToken: token.trim() }) };
}

// ---------- Zed (import_token) ----------
export function validateZedToken(token: string): { valid: boolean; reason?: string } {
  const trimmed = (token ?? '').trim();
  if (!trimmed) return { valid: false, reason: 'Token is empty' };
  if (trimmed.length < 8) return { valid: false, reason: 'Token is too short' };
  return { valid: true };
}
export function mapZedTokens(tokens: any): any {
  return { accessToken: tokens.accessToken, refreshToken: null, expiresIn: null };
}
export function zedImport(token: string): any {
  const v = validateZedToken(token);
  if (!v.valid) throw new Error(v.reason || 'invalid token');
  return { access_token: token.trim() };
}

// ---------- Zed Hosted (authorization_code with RSA) ----------
const ZED_PRIVATE_PREFIX = 'zed-rsa-pkcs1:';
function b64urlStr(s: string): string { return Buffer.from(s).toString('base64url'); }
export function startZedHostedAuthorization(_redirectUri?: string, _config?: any): any {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'pkcs1', format: 'der' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  const nativeAppPort = 58443;
  const systemId = crypto.randomUUID();
  const publicKeyString = (publicKey as Buffer).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
  const signInUrl = new URL('https://zed.dev/native_app_signin');
  signInUrl.searchParams.set('native_app_port', String(nativeAppPort));
  signInUrl.searchParams.set('native_app_public_key', publicKeyString);
  signInUrl.searchParams.set('system_id', systemId);
  const privateKeyVerifier = ZED_PRIVATE_PREFIX + b64urlStr(String(privateKey));
  return { authUrl: signInUrl.toString(), codeVerifier: privateKeyVerifier, privateKeyVerifier, redirectUri: `http://127.0.0.1:${nativeAppPort}/`, nativeAppPort, systemId };
}
export function parseZedCallbackPayload(input: any): { userId: string; encryptedAccessToken: string } {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Missing Zed callback URL');
  let data: any = {};
  try { data = JSON.parse(raw) ?? {}; }
  catch {
    let url: URL;
    try { url = new URL(raw); }
    catch { try { url = new URL(`http://127.0.0.1/?${raw.replace(/^\?/,'')}`); } catch { throw new Error('Invalid Zed callback URL'); } }
    url.searchParams.forEach((v,k) => { data[k]=v; });
  }
  const userId = data.user_id || data.userId;
  const encryptedAccessToken = data.access_token || data.accessToken || data.token;
  if (!userId || !encryptedAccessToken) throw new Error('Zed callback must include user_id and access_token');
  return { userId: String(userId), encryptedAccessToken: String(encryptedAccessToken) };
}
export function decryptZedAccessToken(encryptedAccessToken: any, privateKeyVerifier: any): string {
  const privateKey = String(privateKeyVerifier).startsWith(ZED_PRIVATE_PREFIX) ? Buffer.from(String(privateKeyVerifier).slice(ZED_PRIVATE_PREFIX.length), 'base64url').toString('utf8') : String(privateKeyVerifier);
  const encrypted = Buffer.from(String(encryptedAccessToken), 'base64url');
  try {
    return crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, encrypted).toString('utf8');
  } catch (e) {
    try {
      const token = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }, encrypted).toString('utf8');
      if (/^[\x20-\x7e]{16,}$/.test(token)) return token;
    } catch {}
    throw new Error('Failed to decrypt Zed access token: ' + (e instanceof Error ? e.message : String(e)));
  }
}
export async function exchangeZedHostedToken(code: any, codeVerifier: any): Promise<any> {
  const { userId, encryptedAccessToken } = parseZedCallbackPayload(code);
  const accessToken = decryptZedAccessToken(encryptedAccessToken, codeVerifier);
  return { access_token: accessToken, user_id: userId, email: undefined, name: undefined, organization_id: '' };
}
export const startZedHostedAuth = startZedHostedAuthorization;
export const exchangeZedHostedTokenAlias = exchangeZedHostedToken;

// ---------- Kiro (device_code) ----------
export async function startKiroDeviceCode(config?: any): Promise<any> {
  const cfg = config || {};
  const registerClientUrl = cfg.registerClientUrl || 'https://oidc.us-east-1.amazonaws.com/client/register';
  const deviceAuthUrl = cfg.deviceAuthUrl || 'https://oidc.us-east-1.amazonaws.com/device_authorization';
  const startUrl = cfg.startUrl || undefined;
  const registerPayload: any = { clientName: cfg.clientName || 'virca', clientType: cfg.clientType || 'public', scopes: cfg.scopes || ['codewhisperer:completions', 'codewhisperer:analysis'], grantTypes: cfg.grantTypes || ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'] };
  if (cfg.issuerUrl && !cfg.skipIssuerUrlForRegistration) registerPayload.issuerUrl = cfg.issuerUrl;
  const registerRes = await fetchWithDeadline(registerClientUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(registerPayload) });
  if (!registerRes.ok) { const error = await registerRes.text(); throw new Error(`Client registration failed: ${error}`); }
  const clientInfo: any = await registerRes.json();
  const deviceRes = await fetchWithDeadline(deviceAuthUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ clientId: clientInfo.clientId, clientSecret: clientInfo.clientSecret, startUrl }) });
  if (!deviceRes.ok) { const error = await deviceRes.text(); throw new Error(`Device authorization failed: ${error}`); }
  const deviceData: any = await deviceRes.json();
  return { device_code: deviceData.deviceCode, user_code: deviceData.userCode, verification_uri: deviceData.verificationUri, verification_uri_complete: deviceData.verificationUriComplete, expires_in: deviceData.expiresIn, interval: deviceData.interval || 5, _clientId: clientInfo.clientId, _clientSecret: clientInfo.clientSecret, _region: 'us-east-1', _authMethod: cfg.skipIssuerUrlForRegistration ? 'idc' : 'builder-id' };
}
export async function pollKiroDeviceCode(configOrDeviceCode: any, deviceCode?: string, extraData?: any): Promise<any> {
  let dc = deviceCode;
  let extra = extraData;
  if (configOrDeviceCode && typeof configOrDeviceCode === 'object' && (configOrDeviceCode.device_code || configOrDeviceCode._clientId)) {
    // could be the device result object
    if (!dc) dc = configOrDeviceCode.device_code;
    if (!extra) extra = configOrDeviceCode;
  } else if (typeof configOrDeviceCode === 'string') {
    dc = configOrDeviceCode;
  }
  const clientId = extra?._clientId;
  const clientSecret = extra?._clientSecret;
  const region = String(extra?._region || 'us-east-1').toLowerCase();
  const tokenUrl = `https://oidc.${region}.amazonaws.com/token`;
  const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ clientId, clientSecret, deviceCode: dc, grantType: 'urn:ietf:params:oauth:grant-type:device_code' }) });
  let data: any;
  try { data = await response.json(); } catch { data = { error: 'invalid_response', error_description: await response.text() }; }
  if (data?.accessToken) {
    return { ok: true, data: { access_token: data.accessToken, refresh_token: data.refreshToken, expires_in: data.expiresIn, _clientId: clientId, _clientSecret: clientSecret, _region: region, _authMethod: extra?._authMethod || 'builder-id' } };
  }
  return { ok: false, data: { error: data?.error || 'authorization_pending', error_description: data?.error_description || data?.message } };
}
export const requestKiroDeviceCode = startKiroDeviceCode;

// ---------- Trae (import_token) ----------
export function mapTraeTokens(tokens: any): any {
  return { accessToken: tokens.accessToken || tokens.access_token, refreshToken: tokens.refreshToken ?? null, expiresIn: tokens.expiresIn || 14 * 24 * 60 * 60, providerSpecificData: { webId: tokens.webId || tokens.web_id || '', bizUserId: tokens.bizUserId || tokens.biz_user_id || '', userUniqueId: tokens.userUniqueId || tokens.user_unique_id || '', scope: tokens.scope || 'marscode-us', tenant: tokens.tenant || 'marscode', region: tokens.region || 'US-East', aiRegion: tokens.aiRegion || tokens.ai_region || tokens.region || 'US-East', appLanguage: tokens.appLanguage || tokens.app_language || 'en', appVersion: tokens.appVersion || tokens.app_version || '1.0.0.1229', userRegion: tokens.userRegion || tokens.user_region || 'US', userTimezone: tokens.userTimezone || tokens.user_timezone, userIdentity: tokens.userIdentity || tokens.user_identity || 'Free', machineId: tokens.machineId, authMethod: 'imported' } };
}
export function traeImport(token: string): any {
  const trimmed = (token || '').trim();
  if (!trimmed) throw new Error('Token is empty');
  return { access_token: trimmed, ...mapTraeTokens({ accessToken: trimmed }) };
}



// ---------- Devin CLI (import_token) ----------
export function devinCliImport(token: string): any {
  const trimmed = (token ?? '').trim();
  if (!trimmed) throw new Error('Token is empty');
  if (trimmed.length < 16) throw new Error('Token is too short');
  const accessToken = trimmed.startsWith('devin-session-token$') ? trimmed : `devin-session-token$${trimmed}`;
  return { access_token: accessToken };
}
export async function devinCliFlow(_config: any, input: any): Promise<any> {
  try {
    const token = input?.token ?? input?.accessToken ?? '';
    const r = devinCliImport(token);
    return { status: 'ok', tokens: { accessToken: r.access_token } };
  } catch (e: any) {
    return { status: 'error', message: e?.message || String(e) };
  }
}

// ---------- Devin Desktop (import_token + browser PKCE) ----------
export function normalizeDevinSessionToken(token: string): string {
  const value = String(token ?? '').trim();
  return value.startsWith('devin-session-token$') ? value : `devin-session-token$${value}`;
}
function resolveDevinCode(raw: string, expectedState?: string): string {
  const value = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(value)) return value;
  const url = new URL(value);
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Devin callback is missing the authorization code');
  const state = url.searchParams.get('state');
  if (expectedState && state !== expectedState) throw new Error('Devin callback state mismatch');
  return code;
}
export function devinDesktopImport(token: string): any {
  const trimmed = (token ?? '').trim();
  if (!trimmed) throw new Error('Token is empty');
  if (trimmed.length < 16) throw new Error('Token is too short');
  return { access_token: normalizeDevinSessionToken(trimmed) };
}
export async function devinDesktopFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  // import token path
  if (input?.token || input?.accessToken) {
    try {
      const r = devinDesktopImport(input.token ?? input.accessToken);
      return { status: 'ok', tokens: { accessToken: r.access_token } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  // browser PKCE path
  if (input?.code && input?.codeVerifier) {
    try {
      const code = resolveDevinCode(input.code, input.state);
      const response = await fetchWithDeadline(cfg.tokenUrl || '', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: input.codeVerifier }) });
      if (!response.ok) throw new Error(`Devin token exchange failed: ${response.status}`);
      const data: any = await response.json().catch(() => null);
      if (typeof data?.token !== 'string' || !data.token.trim()) throw new Error('Devin token exchange returned no token');
      return { status: 'ok', tokens: { accessToken: normalizeDevinSessionToken(data.token) } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  // build auth url
  if (input?.action === 'start') {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = generateState();
    const redirectUri = input.redirectUri || cfg.redirectUri || 'http://localhost:3000/oauth/callback';
    const params = new URLSearchParams({ redirect_uri: redirectUri, state, prompt: 'select_account', code_challenge: challenge, code_challenge_method: cfg.codeChallengeMethod || 'S256' });
    const url = `${cfg.authorizeUrl || ''}?${params.toString()}`;
    return { status: 'pending', pending: { state, verifier }, userCode: null, verificationUri: url, message: url };
  }
  return { status: 'error', message: 'missing token or code' };
}

// ---------- Qoder (authorization_code) ----------
export async function qoderFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  if (!cfg.enabled && !cfg.authorizeUrl) {
    // allow test config without enabled flag
  }
  if (input?.action === 'start') {
    const state = generateState();
    const redirectUri = input.redirectUri || cfg.redirectUri || 'http://localhost:3000/oauth/callback';
    const params = new URLSearchParams({ loginMethod: cfg?.extraParams?.loginMethod || 'device', type: cfg?.extraParams?.type || 'desktop', redirect: redirectUri, state, client_id: cfg.clientId || '' });
    const url = `${cfg.authorizeUrl || ''}?${params.toString()}`;
    return { status: 'pending', pending: { state }, verificationUri: url, message: url };
  }
  if (input?.code) {
    try {
      if (!cfg.enabled && !cfg.tokenUrl) {
        // still attempt
      }
      if (cfg.enabled === false && !cfg.tokenUrl) throw new Error('Qoder browser OAuth is experimental and disabled by default. Configure QODER_OAUTH_* environment variables or use a Personal Access Token.');
      const headers: Record<string,string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
      if (cfg.clientSecret) {
        const basicAuth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
        headers.Authorization = `Basic ${basicAuth}`;
      }
      const bodyParams: Record<string,string> = { grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri || cfg.redirectUri || '', client_id: cfg.clientId || '' };
      if (cfg.clientSecret) bodyParams.client_secret = cfg.clientSecret;
      const response = await fetchWithDeadline(cfg.tokenUrl || '', { method: 'POST', headers, body: new URLSearchParams(bodyParams) });
      if (!response.ok) { const error = await response.text(); throw new Error(`Token exchange failed: ${error}`); }
      const data: any = await response.json();
      return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing code' };
}

// ---------- QwenWork (device_code) ----------
const QWENWORK_GATEWAY = 'https://gateway.qwenwork.cn';
const qwenFlows = (globalThis as any).__qwenworkDeviceFlows ??= new Map();
export async function qwenworkFlow(provider: 'qwenwork' | 'qwenwork-enterprise', config: any, input: any): Promise<any> {
  const cfg = config || {};
  let origin = provider === 'qwenwork' ? QWENWORK_GATEWAY : (input?.enterpriseDomain ? `https://${input.enterpriseDomain}` : null);
  if (input?.action === 'poll') {
    const f = qwenFlows.get(input?.nonce);
    if (f?.origin) origin = f.origin;
  }
  if (!origin) return { status: 'error', message: 'Enter a valid HTTPS enterprise hostname.' };
  if (input?.action === 'start') {
    const crypto = await import('node:crypto');
    const nonce = crypto.randomUUID();
    const machineId = crypto.randomUUID();
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const login = new URL('/device/selectAccounts', origin);
    login.search = new URLSearchParams({ challenge, challenge_method: 'S256', client_id: cfg.clientId || '', machine_id: machineId, nonce }).toString();
    if (cfg.redirectUri) login.searchParams.set('redirect_uri', cfg.redirectUri);
    qwenFlows.set(nonce, { provider, origin, verifier, machineId, expiresAt: Date.now() + 300000 });
    return { status: 'pending', pending: { nonce, verifier }, userCode: nonce.slice(0,8).toUpperCase(), verificationUri: login.href, message: login.href };
  }
  if (input?.action === 'poll') {
    const nonce = input.nonce;
    const verifier = input.verifier;
    const flow = qwenFlows.get(nonce);
    if (!flow || flow.provider !== provider || flow.verifier !== verifier) return { status: 'error', message: 'QwenWork login is invalid or expired.' };
    try {
      const url = new URL('/api/v1/deviceToken/poll', origin);
      url.search = new URLSearchParams({ nonce, verifier, challenge_method: 'S256' }).toString();
      const response = await fetchWithDeadline(url, { headers: { Accept: 'application/json' } });
      if (!response.ok || response.status === 202) {
        return { status: 'pending', message: 'authorization_pending' };
      }
      const data: any = await response.json();
      const accessToken = data.token ?? data.device_token;
      if (!accessToken) return { status: 'error', message: 'QwenWork returned an invalid device token.' };
      const userId = data.user_id ? String(data.user_id) : '';
      qwenFlows.delete(nonce);
      return { status: 'ok', tokens: { accessToken, refreshToken: data.refresh_token, userId, flow, user: null } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing action' };
}
export async function qwenworkFlowWrap(config: any, input: any): Promise<any> { return qwenworkFlow('qwenwork', config, input); }
export async function qwenworkEnterpriseFlowWrap(config: any, input: any): Promise<any> { return qwenworkFlow('qwenwork-enterprise', config, input); }

// ---------- Unified registry ----------
export const OAUTH_FLOW_REGISTRY: Record<string, (config: any, input: any) => Promise<any>> = {
  'kilocode': async (config, input) => {
    if (input?.action === 'start') {
      const dc = await startKilocodeDeviceCode(config);
      return { status: 'pending', pending: { deviceCode: dc.device_code }, userCode: dc.user_code, verificationUri: dc.verification_uri, message: dc.verification_uri };
    }
    if (input?.action === 'poll') {
      const r = await pollKilocodeDeviceCode(input.deviceCode || input.pending?.deviceCode);
      return r.ok ? { status: 'ok', tokens: { accessToken: r.data.access_token } } : { status: 'pending', message: r.data?.error };
    }
    return { status: 'error', message: 'missing action' };
  },
  'gitlab-duo': async (config, input) => {
    if (input?.action === 'start') {
      const s = await startGitlabDuoAuthorizationCode(config, input.redirectUri);
      return { status: 'pending', pending: { state: s.state, verifier: s.verifier }, verificationUri: s.url, message: s.url };
    }
    if (input?.code) {
      const data = await exchangeGitlabDuoToken(config, input.code, input.redirectUri, input.verifier);
      return { status: 'ok', tokens: { accessToken: data.access_token } };
    }
    return { status: 'error', message: 'missing code' };
  },
  'cline': async (config, input) => {
    if (input?.action === 'start') {
      const s = startClineAuthorization(input.redirectUri, config);
      return { status: 'pending', verificationUri: s.url, message: s.url };
    }
    if (input?.code) {
      const data = await exchangeClineToken(input.code, input.redirectUri, config);
      return { status: 'ok', tokens: { accessToken: data.access_token } };
    }
    return { status: 'error', message: 'missing code' };
  },
  'clinepass': async (config, input) => {
    if (input?.action === 'start') {
      const s = startClineAuthorization(input.redirectUri, config);
      return { status: 'pending', verificationUri: s.url, message: s.url };
    }
    if (input?.code) {
      const data = await exchangeClineToken(input.code, input.redirectUri, config);
      return { status: 'ok', tokens: { accessToken: data.access_token } };
    }
    return { status: 'error', message: 'missing code' };
  },
  'minimax-code': async (config, input) => {
    if (input?.action === 'start') {
      const dc = await startMinimaxCodeDeviceCode(config, input.codeChallenge);
      return { status: 'pending', pending: { deviceCode: dc.device_code }, userCode: dc.user_code, verificationUri: dc.verification_uri, message: dc.verification_uri };
    }
    if (input?.action === 'poll') {
      const r = await pollMinimaxCodeDeviceCode(config, input.deviceCode || input.pending?.deviceCode, input.codeVerifier);
      return r.ok ? { status: 'ok', tokens: { accessToken: r.data.access_token } } : { status: 'pending', message: r.data?.error };
    }
    return { status: 'error', message: 'missing action' };
  },
  'cursor': async (_config, input) => {
    if (input?.token) {
      const r = cursorImport(input.token);
      return { status: 'ok', tokens: { accessToken: r.access_token } };
    }
    return { status: 'error', message: 'missing token' };
  },
  'zed': async (_config, input) => {
    if (input?.token) {
      const r = zedImport(input.token);
      return { status: 'ok', tokens: { accessToken: r.access_token } };
    }
    return { status: 'error', message: 'missing token' };
  },
  'zed-hosted': async (config, input) => {
    if (input?.action === 'start') {
      const s = startZedHostedAuthorization(input.redirectUri, config);
      return { status: 'pending', pending: { codeVerifier: s.codeVerifier }, verificationUri: s.authUrl, message: s.authUrl };
    }
    if (input?.code && input?.codeVerifier) {
      const data = await exchangeZedHostedToken(input.code, input.codeVerifier);
      return { status: 'ok', tokens: { accessToken: data.access_token } };
    }
    return { status: 'error', message: 'missing code' };
  },
  'kiro': async (config, input) => {
    if (input?.action === 'start') {
      const dc = await startKiroDeviceCode(config);
      return { status: 'pending', pending: { deviceCode: dc.device_code, extra: dc }, userCode: dc.user_code, verificationUri: dc.verification_uri, message: dc.verification_uri };
    }
    if (input?.action === 'poll') {
      const r = await pollKiroDeviceCode(input.pending || input, input.deviceCode, input.pending);
      return r.ok ? { status: 'ok', tokens: { accessToken: r.data.access_token } } : { status: 'pending', message: r.data?.error };
    }
    return { status: 'error', message: 'missing action' };
  },
  'trae': async (_config, input) => {
    if (input?.token) {
      const r = traeImport(input.token);
      return { status: 'ok', tokens: { accessToken: r.access_token } };
    }
    return { status: 'error', message: 'missing token' };
  },
  'devin-cli': devinCliFlow,
  'devin-desktop': devinDesktopFlow,
  'qoder': qoderFlow,
  'qwenwork': qwenworkFlowWrap,
  'qwenwork-enterprise': qwenworkEnterpriseFlowWrap,
  'amazon-q': amazonQFlow,
  'codebuddy-cn': codebuddyFlow,
  'codebuddy-intl': codebuddyFlow,
  'copilot-m365-web': copilotM365Flow,
  'ghe-copilot': gheCopilotFlow,
  'freebuff': freebuffFlow,
  'google-ai-ultra-hermes': googleAiUltraFlow,
  'inf-code': infCodeFlow,
  'megabrain': megabrainFlow,
  'mistral-vibe': mistralVibeFlow,
  'workbuddy': workbuddyFlow,
};

// ---------- Amazon Q (reuses Kiro device flow) ----------
export async function amazonQFlow(config: any, input: any): Promise<any> {
  if (input?.action === 'start') {
    const dc = await startKiroDeviceCode(config);
    return { status: 'pending', pending: { deviceCode: dc.device_code, extra: dc }, userCode: dc.user_code, verificationUri: dc.verification_uri, message: dc.verification_uri };
  }
  if (input?.action === 'poll') {
    const r = await pollKiroDeviceCode(input.pending || input, input.deviceCode, input.pending);
    return r.ok ? { status: 'ok', tokens: { accessToken: r.data.access_token } } : { status: 'pending', message: r.data?.error };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- CodeBuddy (CN + Intl) device flow ----------
export async function codebuddyFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  if (input?.action === 'start') {
    const stateUrl = `${cfg.stateUrl}?platform=${encodeURIComponent(cfg.platform || 'CLI')}`;
    const domain = cfg.domain || 'copilot.tencent.com';
    const response = await fetchWithDeadline(stateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': cfg.userAgent || '', 'X-Requested-With': 'XMLHttpRequest', 'X-Domain': domain, 'X-No-Authorization': 'true', 'X-No-User-Id': 'true', 'X-Product': 'SaaS' }, body: '{}' });
    if (!response.ok) throw new Error(`CodeBuddy state request failed (${response.status})`);
    const json: any = await response.json();
    if (json.code !== 0 || !json.data?.state) throw new Error(`CodeBuddy state error: ${json.msg || 'no state'}`);
    const state = String(json.data.state);
    const authUrl = String(json.data.authUrl || json.data.url || '');
    return { status: 'pending', pending: { deviceCode: state }, userCode: state, verificationUri: authUrl, message: authUrl };
  }
  if (input?.action === 'poll') {
    const deviceCode = input.deviceCode || input.pending?.deviceCode;
    const domain = cfg.domain || 'copilot.tencent.com';
    const response = await fetchWithDeadline(`${cfg.tokenUrl}?state=${encodeURIComponent(deviceCode)}`, { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': cfg.userAgent || '', 'X-Requested-With': 'XMLHttpRequest', 'X-Domain': domain, 'X-No-Authorization': 'true', 'X-No-User-Id': 'true', 'X-No-Enterprise-Id': 'true', 'X-No-Department-Info': 'true', 'X-Product': 'SaaS' } });
    if (!response.ok) return { status: 'pending', message: 'request_failed' };
    const data: any = await response.json();
    if (data.code === 0 && data.data?.accessToken) {
      return { status: 'ok', tokens: { accessToken: data.data.accessToken, refreshToken: data.data.refreshToken, expiresIn: data.data.expiresIn } };
    }
    if (data.code === 11217) {
      return { status: 'pending', message: data.msg || 'login pending' };
    }
    return { status: 'error', message: data.msg || 'failed' };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- Copilot M365 Web (PKCE) ----------
export async function copilotM365Flow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const clientId = cfg.clientId || '';
  const authorizeUrl = cfg.authorizeUrl || 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
  const tokenUrl = cfg.tokenUrl || 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
  const redirectUri = cfg.redirectUri || 'https://login.microsoftonline.com/common/oauth2/nativeclient';
  const scope = cfg.scope || 'openid profile offline_access';
  if (input?.action === 'start') {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = generateState();
    const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256' });
    const url = `${authorizeUrl}?${params.toString()}`;
    return { status: 'pending', pending: { state, verifier }, verificationUri: url, message: url };
  }
  if (input?.code) {
    try {
      const body = new URLSearchParams({ grant_type: 'authorization_code', code: input.code, redirect_uri: redirectUri, client_id: clientId, code_verifier: input.verifier || input.codeVerifier || '' });
      const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
      if (!response.ok) { const error = await response.text(); throw new Error(`M365 token exchange failed: ${error}`); }
      const data: any = await response.json();
      return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing code' };
}

// ---------- GHE Copilot (device flow) ----------
export async function gheCopilotFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const gheUrl = (input?.gheUrl || cfg.gheUrl || '').replace(/\/+$/, '');
  if (!gheUrl) return { status: 'error', message: 'gheUrl is required for GHE Copilot OAuth' };
  const clientId = cfg.clientId || '';
  const scope = cfg.scopes || cfg.scope || 'read:user';
  if (input?.action === 'start') {
    const response = await fetchWithDeadline(`${gheUrl}/login/device/code`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: clientId, scope }) });
    if (!response.ok) throw new Error(`Device code request failed (HTTP ${response.status})`);
    const data: any = await response.json();
    return { status: 'pending', pending: { deviceCode: data.device_code, gheUrl }, userCode: data.user_code, verificationUri: data.verification_uri, message: data.verification_uri };
  }
  if (input?.action === 'poll') {
    const deviceCode = input.deviceCode || input.pending?.deviceCode;
    const gu = (input?.gheUrl || input?.pending?.gheUrl || gheUrl).replace(/\/+$/, '');
    const response = await fetchWithDeadline(`${gu}/login/oauth/access_token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) });
    const text = await response.text();
    let raw: any;
    try { raw = JSON.parse(text); } catch { return { status: 'error', message: 'Unexpected response from GHE host' }; }
    if (raw?.error) {
      return { status: 'pending', message: raw.error };
    }
    if (raw?.access_token) {
      return { status: 'ok', tokens: { accessToken: raw.access_token, refreshToken: raw.refresh_token, expiresIn: raw.expires_in } };
    }
    return { status: 'error', message: 'no token' };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- Freebuff (device_code fingerprint flow) ----------
export async function freebuffFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const codeUrl = cfg.codeUrl || cfg.code_url || 'https://freebuff.com/api/auth/cli/code';
  const statusUrl = cfg.statusUrl || cfg.status_url || 'https://freebuff.com/api/auth/cli/status';
  if (input?.action === 'start') {
    const fpId = `codebuff-cli-${Math.random().toString(36).slice(2,10)}`;
    const response = await fetchWithDeadline(codeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ fingerprintId: fpId }) });
    if (!response.ok) throw new Error(`Freebuff login URL request failed (${response.status})`);
    const data: any = await response.json();
    const expiresAt = typeof data.expiresAt === 'string' ? data.expiresAt : String(data.expiresAt);
    const state = Buffer.from(JSON.stringify({ fingerprintId: fpId, fingerprintHash: data.fingerprintHash, expiresAt }), 'utf8').toString('base64url');
    return { status: 'pending', pending: { deviceCode: state }, userCode: fpId.replace(/^codebuff-cli-/, ''), verificationUri: data.loginUrl, message: data.loginUrl };
  }
  if (input?.action === 'poll') {
    const deviceCode = input.deviceCode || input.pending?.deviceCode;
    let state: any;
    try { state = JSON.parse(Buffer.from(deviceCode, 'base64url').toString('utf8')); } catch { return { status: 'error', message: 'Malformed Freebuff login state' }; }
    const url = new URL(statusUrl);
    url.searchParams.set('fingerprintId', state.fingerprintId);
    url.searchParams.set('fingerprintHash', state.fingerprintHash);
    url.searchParams.set('expiresAt', state.expiresAt);
    const response = await fetchWithDeadline(url.toString(), { method: 'GET', headers: { Accept: 'application/json' } });
    if (!response.ok) return { status: 'pending', message: 'authorization_pending' };
    const text = await response.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch {}
    const user = body?.user;
    if (user && typeof user === 'object' && typeof user.authToken === 'string' && user.authToken) {
      return { status: 'ok', tokens: { accessToken: user.authToken, email: user.email, name: user.name } };
    }
    return { status: 'pending', message: 'authorization_pending' };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- WorkBuddy (device_code) ----------
export async function workbuddyFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const stateUrl = `${cfg.stateUrl || cfg.state_url || 'https://www.workbuddy.ai/v2/plugin/auth/state'}?platform=${encodeURIComponent(cfg.platform || 'CLI')}`;
  const tokenUrl = cfg.tokenUrl || cfg.token_url || 'https://www.workbuddy.ai/v2/plugin/auth/token';
  if (input?.action === 'start') {
    const response = await fetchWithDeadline(stateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Product': 'SaaS' }, body: JSON.stringify({ platform: cfg.platform || 'CLI' }) });
    if (!response.ok) throw new Error(`WorkBuddy state request failed (${response.status})`);
    const json: any = await response.json();
    if (json.code !== 0 || !json.data?.state) throw new Error(`WorkBuddy state error: ${json.msg || 'no state'}`);
    const state = String(json.data.state);
    const authUrl = String(json.data.authUrl || json.data.url || '');
    return { status: 'pending', pending: { deviceCode: state }, userCode: state, verificationUri: authUrl, message: authUrl };
  }
  if (input?.action === 'poll') {
    const deviceCode = input.deviceCode || input.pending?.deviceCode;
    const response = await fetchWithDeadline(`${tokenUrl}?state=${encodeURIComponent(deviceCode)}`, { method: 'GET', headers: { Accept: 'application/json', 'X-Product': 'SaaS' } });
    if (!response.ok) return { status: 'pending', message: 'request_failed' };
    const data: any = await response.json();
    if (data.code === 0 && data.data?.accessToken) {
      return { status: 'ok', tokens: { accessToken: data.data.accessToken, refreshToken: data.data.refreshToken, expiresIn: data.data.expiresIn } };
    }
    return { status: 'pending', message: 'authorization_pending' };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- MegaBrain (reuses KiloCode device flow) ----------
export async function megabrainFlow(config: any, input: any): Promise<any> {
  if (input?.action === 'start') {
    const dc = await startKilocodeDeviceCode(config);
    return { status: 'pending', pending: { deviceCode: dc.device_code, extra: dc }, userCode: dc.user_code || dc.device_code, verificationUri: dc.verification_uri || dc.verificationUrl, message: dc.verification_uri || dc.verificationUrl };
  }
  if (input?.action === 'poll') {
    const r = await pollKilocodeDeviceCode(input.deviceCode || input.pending?.deviceCode);
    return r.ok ? { status: 'ok', tokens: { accessToken: r.data.access_token, email: r.data.userEmail } } : { status: 'pending', message: r.data?.error };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- InfCode (authorization_code, JSON body) ----------
export async function infCodeFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const authorizeUrl = cfg.authorizeUrl || cfg.authorize_url || '';
  const tokenUrl = cfg.tokenUrl || cfg.token_url || '';
  const redirectUri = cfg.redirectUri || cfg.redirect_uri || 'http://127.0.0.1:0/callback';
  const scope = cfg.scope || cfg.scopes || 'profile';
  const clientId = cfg.clientId || cfg.client_id || 'infcode';
  if (input?.action === 'start') {
    const state = generateState();
    const params = new URLSearchParams({ loginType: '', type: 'editor', redirect: redirectUri, scope, state, client_id: clientId });
    const url = `${authorizeUrl}?${params.toString()}`;
    return { status: 'pending', pending: { state }, verificationUri: url, message: url };
  }
  if (input?.code) {
    try {
      const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ code: input.code }) });
      if (!response.ok) { const err = await response.text(); throw new Error(`InfCode token exchange failed: ${err}`); }
      const data: any = await response.json();
      return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing code' };
}

// ---------- Google AI Ultra Hermes (PKCE + DPoP) ----------
export async function googleAiUltraFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const clientId = cfg.clientId || cfg.client_id || '';
  const clientSecret = cfg.clientSecret || cfg.client_secret || '';
  const authorizeUrl = cfg.authorizeUrl || cfg.authorize_url || 'https://accounts.google.com/o/oauth2/v2/auth';
  const tokenUrl = cfg.tokenUrl || cfg.token_url || 'https://oauth2.googleapis.com/token';
  const redirectUri = cfg.redirectUri || cfg.redirect_uri || 'http://127.0.0.1:0/callback';
  const scopes = Array.isArray(cfg.scopes) ? cfg.scopes : ['openid','email','profile','https://www.googleapis.com/auth/generative-language.peruserquota'];
  if (input?.action === 'start') {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = generateState();
    const params = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: scopes.join(' '), state, access_type: 'offline', prompt: 'consent', nonce: state });
    params.set('code_challenge', challenge);
    params.set('code_challenge_method', 'S256');
    const url = `${authorizeUrl}?${params.toString()}`;
    return { status: 'pending', pending: { state, verifier }, verificationUri: url, message: url };
  }
  if (input?.code) {
    try {
      const { createHash, createPrivateKey, generateKeyPairSync, sign } = await import('node:crypto');
      const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as any;
      const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
      const codeHash = createHash('sha256').update(input.code, 'utf8').digest();
      const jti = codeHash.toString('base64url');
      const claims = { jti, htm: 'POST', htu: tokenUrl, iat: Math.floor(Date.now()/1000) };
      const b64 = (b: Buffer) => b.toString('base64url');
      const inputStr = `${b64(Buffer.from(JSON.stringify(header)))}.${b64(Buffer.from(JSON.stringify(claims)))}`;
      const key = createPrivateKey({ key: jwk, format: 'jwk' });
      const sig = sign('sha256', Buffer.from(inputStr), { key, dsaEncoding: 'ieee-p1363' });
      const proof = `${inputStr}.${b64(sig)}`;
      const form = new URLSearchParams({ grant_type: 'authorization_code', code: input.code, redirect_uri: redirectUri, client_id: clientId });
      if (input.verifier || input.codeVerifier) form.set('code_verifier', input.verifier || input.codeVerifier);
      if (clientSecret) form.set('client_secret', clientSecret);
      const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', DPoP: proof }, body: form });
      if (!response.ok) { const err = await response.text(); throw new Error(`Google AI Ultra token exchange failed: ${err}`); }
      const data: any = await response.json();
      return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, scope: data.scope } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing code' };
}

// ---------- Mistral Vibe (device_code style) ----------
export async function mistralVibeFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const signInUrl = cfg.signInUrl || cfg.sign_in_url || 'https://console.mistral.ai/api/vibe/sign-in';
  if (input?.action === 'start') {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const response = await fetchWithDeadline(signInUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ code_challenge: challenge, code_challenge_method: 'S256' }) });
    if (!response.ok) throw new Error(`Mistral sign-in request failed (${response.status})`);
    const data: any = await response.json();
    const processId = data.process_id;
    const pollUrl = data.poll_url;
    const signUrl = data.sign_in_url;
    return { status: 'pending', pending: { processId, pollUrl, verifier }, userCode: processId, verificationUri: signUrl, message: signUrl };
  }
  if (input?.action === 'poll') {
    const pending = input.pending || {};
    const processId = pending.processId || input.deviceCode;
    const pollUrl = pending.pollUrl || input.pollUrl;
    const verifier = pending.verifier || input.verifier;
    const pollRes = await fetchWithDeadline(pollUrl, { method: 'GET', headers: { Accept: 'application/json' } });
    const pollData: any = await pollRes.json().catch(() => ({}));
    const status = pollData.status || '';
    if (status === 'pending' || (!status && pollRes.status < 300)) {
      return { status: 'pending', message: 'authorization_pending' };
    }
    if (status === 'expired') return { status: 'error', message: 'expired' };
    if (status === 'denied') return { status: 'error', message: 'access_denied' };
    if (status === 'completed') {
      const exchangeToken = pollData.exchange_token;
      const exchangeUrl = `${signInUrl}/${encodeURIComponent(processId)}/exchange`;
      const exRes = await fetchWithDeadline(exchangeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ exchange_token: exchangeToken, code_verifier: verifier }) });
      const exData: any = await exRes.json().catch(() => ({}));
      const apiKey = exData.api_key;
      if (exRes.ok && apiKey) {
        return { status: 'ok', tokens: { accessToken: apiKey } };
      }
      return { status: 'error', message: exData.message || 'exchange failed' };
    }
    return { status: 'pending', message: 'authorization_pending' };
  }
  return { status: 'error', message: 'missing action' };
}

// ---------- Generic PKCE helper ----------
export async function genericPkceFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const clientId = cfg.clientId || cfg.client_id || '';
  const authorizeUrl = cfg.authorizeUrl || cfg.authorize_url || '';
  const tokenUrl = cfg.tokenUrl || cfg.token_url || '';
  const redirectUri = cfg.redirectUri || cfg.redirect_uri || 'http://127.0.0.1:0/callback';
  const scope = cfg.scopes || cfg.scope || '';
  if (input?.action === 'start') {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = generateState();
    const params = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope, state });
    params.set('code_challenge', challenge);
    params.set('code_challenge_method', 'S256');
    const url = `${authorizeUrl}?${params.toString()}`;
    return { status: 'pending', pending: { state, verifier }, verificationUri: url, message: url };
  }
  if (input?.code) {
    try {
      const body = new URLSearchParams({ grant_type: 'authorization_code', code: input.code, redirect_uri: redirectUri, client_id: clientId, code_verifier: input.verifier || input.codeVerifier || '' });
      const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
      if (!response.ok) { const err = await response.text(); throw new Error(`token exchange failed: ${err}`); }
      const data: any = await response.json();
      return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in } };
    } catch (e: any) {
      return { status: 'error', message: e?.message || String(e) };
    }
  }
  return { status: 'error', message: 'missing code' };
}

// ---------- Generic device helper ----------
export async function genericDeviceFlow(config: any, input: any): Promise<any> {
  const cfg = config || {};
  const clientId = cfg.clientId || cfg.client_id || '';
  const deviceCodeUrl = cfg.deviceCodeUrl || cfg.device_code_url || cfg.tokenUrl || '';
  const tokenUrl = cfg.tokenUrl || cfg.token_url || '';
  const scope = cfg.scopes || cfg.scope || '';
  if (input?.action === 'start') {
    const response = await fetchWithDeadline(deviceCodeUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: clientId, scope }) });
    if (!response.ok) throw new Error(`device code request failed (${response.status})`);
    const data: any = await response.json();
    return { status: 'pending', pending: { deviceCode: data.device_code }, userCode: data.user_code, verificationUri: data.verification_uri, message: data.verification_uri };
  }
  if (input?.action === 'poll') {
    const deviceCode = input.deviceCode || input.pending?.deviceCode;
    const response = await fetchWithDeadline(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) });
    const data: any = await response.json().catch(() => ({}));
    if (data.access_token) return { status: 'ok', tokens: { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in } };
    return { status: 'pending', message: data.error || 'authorization_pending' };
  }
  return { status: 'error', message: 'missing action' };
}

Object.assign(OAUTH_FLOW_REGISTRY, {
  'agy': genericPkceFlow,
  'antigravity': genericPkceFlow,
  'claude': genericPkceFlow,
  'codex': genericPkceFlow,
  'github': genericDeviceFlow,
  'grok-cli': genericDeviceFlow,
  'kimi-coding': genericDeviceFlow,
  'muse-code': genericDeviceFlow,
  'openference': genericPkceFlow,
  'renderhour': genericPkceFlow,
  'xai-oauth': genericPkceFlow,
});
