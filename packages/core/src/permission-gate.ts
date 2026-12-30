/**
 * Async permission gate for virCA.
 *
 * Allows a tool call to pause and wait for a human answer (web card or
 * TUI prompt) before continuing the same run. Sync paths that cannot
 * wait keep using checkPermission directly.
 */

import { checkPermission, loadPermissionRules, savePermissionRules } from './permissions.js';

export type PermissionAnswer = 'allow' | 'deny' | 'always';

export interface PermissionRequest {
  id: string;
  tool: string;
  path?: string | undefined;
  command?: string | undefined;
  reason: string;
  createdAt: number;
}

type Notifier = (req: PermissionRequest) => void;
type Logger = (msg: string) => void;

let notifier: Notifier | null = null;
let logger: Logger | null = null;

export function setPermissionLogger(l: Logger | null): void { logger = l; }
function safeLog(message: string): void { try { logger?.(message); } catch { /* diagnostics must not change permission outcomes */ } }
const pending = new Map<string, {
  req: PermissionRequest;
  resolve: (a: PermissionAnswer) => void;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  abortHandler?: () => void;
}>();

export function setPermissionNotifier(n: Notifier | null): void {
  notifier = n;
}

export function getPermissionNotifier(): Notifier | null {
  return notifier;
}

export function listPendingPermissions(): PermissionRequest[] {
  return Array.from(pending.values()).map((p) => p.req);
}

export function resolvePendingPermission(id: string, answer: PermissionAnswer): boolean {
  const p = pending.get(id);
  if (!p || (answer !== 'allow' && answer !== 'deny' && answer !== 'always')) return false;
  clearTimeout(p.timer);
  if (p.signal && p.abortHandler) p.signal.removeEventListener('abort', p.abortHandler);
  pending.delete(id);
  safeLog('permission answer: ' + id + ' -> ' + answer);
  p.resolve(answer);
  return true;
}

function timeoutMs(): number {
  const configured = process.env.VIRCA_PERMISSION_TIMEOUT_MS;
  if (configured === undefined || configured.trim() === '') return 60_000;
  const parsed = Number(configured);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 600_000 ? parsed : 60_000;
}

export async function requestPermission(ctx: { tool: string; path?: string; command?: string; signal?: AbortSignal }): Promise<PermissionAnswer> {
  if (ctx.signal?.aborted) return 'deny';
  const root = process.env.VIRCA_ROOT || process.cwd();
  const rules = loadPermissionRules(root);
  const decision = checkPermission(rules, ctx);
  if (decision.effect === 'deny') return 'deny';
  if (decision.effect === 'allow') return 'allow';
  // ask
  if (!notifier) {
    // no human available: deny by default
    return 'deny';
  }
  const req: PermissionRequest = {
    id: 'perm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    tool: ctx.tool,
    path: ctx.path,
    command: ctx.command,
    reason: decision.reason,
    createdAt: Date.now(),
  };
  return new Promise<PermissionAnswer>((resolve) => {
    const timer = setTimeout(() => {
      const entry = pending.get(req.id);
      if (entry) {
        if (entry.signal && entry.abortHandler) entry.signal.removeEventListener('abort', entry.abortHandler);
        pending.delete(req.id);
        safeLog('permission auto-denied (timeout): ' + req.id);
        resolve('deny');
      }
    }, timeoutMs());
    const entry: {
      req: PermissionRequest;
      resolve: (answer: PermissionAnswer) => void;
      timer: NodeJS.Timeout;
      signal?: AbortSignal;
      abortHandler?: () => void;
    } = { req, resolve, timer };
    if (ctx.signal) {
      entry.signal = ctx.signal;
      entry.abortHandler = () => {
        const current = pending.get(req.id);
        if (!current) return;
        clearTimeout(current.timer);
        pending.delete(req.id);
        safeLog('permission cancelled: ' + req.id);
        current.resolve('deny');
      };
      ctx.signal.addEventListener('abort', entry.abortHandler, { once: true });
    }
    pending.set(req.id, entry);
    if (ctx.signal?.aborted) {
      entry.abortHandler?.();
      return;
    }
    safeLog('permission requested: ' + req.tool + ' ' + (req.command || req.path || ''));
    try { notifier!(req); } catch {}
  });
}

export async function applyAlwaysAllow(ctx: { tool: string; path?: string; command?: string }, reason?: string): Promise<void> {
  const root = process.env.VIRCA_ROOT || process.cwd();
  const rules = loadPermissionRules(root);
  const newRule: any = { effect: 'allow', tool: ctx.tool, reason: reason ?? 'always allowed by user' };
  if (ctx.path) newRule.path = ctx.path;
  if (ctx.command) newRule.command = ctx.command;
  rules.unshift(newRule);
  savePermissionRules(root, rules);
}

export const PERMISSION_TIMEOUT_MS = timeoutMs();